// @ts-check
// Ciclo da consulta de uso: decide QUANDO ler a credencial e chamar a API,
// aplica o recuo em falhas e o Retry-After em 429, e guarda o estado que vai
// para a tela. Nao importa o Electron (timers e relogio vem por injecao).
//
// Regras de carga: uma consulta por vez; no minimo 30 s entre duas chamadas
// reais; credencial vencida nao gera chamada; depois de 401 so chama de
// novo quando o expiresAt do arquivo mudar (o Claude Code renovou).
//
// O token so passa de lerCredencial() para consultar(): nunca fica no estado,
// nunca vai para registrarErro (que so recebe tipo e status).
'use strict';

const INTERVALO_MINIMO_ENTRE_CHAMADAS_MS = 30 * 1000;
const TETO_RECUO_MS = 30 * 60 * 1000;
const TETO_LIMITADO_MS = 60 * 60 * 1000;
const EXPOENTE_MAXIMO = 5;

/** @typedef {import('./clienteUso').LeituraUso} LeituraUso */
/** @typedef {import('./clienteUso').ResultadoConsulta} ResultadoConsulta */
/** @typedef {import('./configuracoes').Configuracoes} Configuracoes */
/** @typedef {'iniciando'|'ok'|'aguardando-login'|'sem-rede'|'formato-desconhecido'|'limitado'|'erro'|'desligada'} EstadoConsulta */
/**
 * @typedef {{
 *   estado: EstadoConsulta,
 *   leitura: LeituraUso|null,
 *   lidoEm: string|null,
 *   ultimaTentativaEm: string|null,
 *   proximaEm: string|null,
 *   falhasSeguidas: number,
 * }} EstadoDaConsulta
 */
/**
 * @typedef {{ agora: () => number, setTimeout: (fn: () => void, ms: number) => unknown, clearTimeout: (id: any) => void }} Relogio
 */

/** @type {Relogio} */
const RELOGIO_REAL = {
  agora: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
};

/**
 * Puro. Espera depois da n-esima falha seguida: intervalo * 2^n, teto de 30 min.
 * @param {number} intervaloMs
 * @param {number} falhas
 * @returns {number}
 */
function esperaRecuo(intervaloMs, falhas) {
  return Math.min(intervaloMs * 2 ** Math.min(falhas, EXPOENTE_MAXIMO), TETO_RECUO_MS);
}

/**
 * Puro. Espera em 429: Retry-After (ou o recuo), com piso no intervalo e teto de 60 min.
 * @param {number} intervaloMs
 * @param {number|null} retryAfterMs
 * @param {number} falhas
 * @returns {number}
 */
function esperaLimitado(intervaloMs, retryAfterMs, falhas) {
  const base = retryAfterMs ?? esperaRecuo(intervaloMs, falhas);
  return Math.min(Math.max(base, intervaloMs), TETO_LIMITADO_MS);
}

/**
 * @param {{
 *   lerCredencial: () => import('./credenciais').ResultadoCredencial,
 *   consultar: (token: string) => Promise<ResultadoConsulta>,
 *   obterConfig: () => Configuracoes,
 *   aoAtualizar: (estado: EstadoDaConsulta) => void,
 *   relogio?: Relogio,
 *   registrarErro?: (...partes: unknown[]) => void,
 * }} deps
 */
function criarConsultaUso({ lerCredencial, consultar, obterConfig, aoAtualizar, relogio = RELOGIO_REAL, registrarErro = console.error }) {
  /** @type {EstadoDaConsulta} */
  const estado = { estado: 'iniciando', leitura: null, lidoEm: null, ultimaTentativaEm: null, proximaEm: null, falhasSeguidas: 0 };
  let ativo = false;
  let emAndamento = false;
  /** @type {unknown} */
  let temporizador = null;
  /** @type {number|null} */
  let proximaMs = null;
  /** @type {number|null} */
  let ultimaChamadaMs = null;
  /** @type {number|null} */
  let ultimaTentativaMs = null;
  // expiresAt da credencial recusada com 401 (undefined = nenhuma recusa pendente).
  /** @type {number|null|undefined} */
  let expiraRecusada = undefined;
  /** @type {Configuracoes|null} */
  let configVista = null;

  function copia() {
    return { ...estado, leitura: estado.leitura ? { ...estado.leitura } : null };
  }

  function avisar() {
    try {
      aoAtualizar(copia());
    } catch {
      registrarErro('Consulta de uso: falha ao repassar o estado.');
    }
  }

  function cancelarTimer() {
    if (temporizador !== null) relogio.clearTimeout(temporizador);
    temporizador = null;
    proximaMs = null;
    estado.proximaEm = null;
  }

  /** @param {number} esperaMs */
  function agendar(esperaMs) {
    cancelarTimer();
    if (!ativo) return;
    proximaMs = relogio.agora() + esperaMs;
    estado.proximaEm = new Date(proximaMs).toISOString();
    temporizador = relogio.setTimeout(() => {
      temporizador = null;
      executar();
    }, esperaMs);
  }

  /** @param {Configuracoes} config */
  function intervaloDe(config) {
    return config.intervaloSegundos * 1000;
  }

  function desligar() {
    cancelarTimer();
    estado.estado = 'desligada';
    avisar();
  }

  /**
   * Aplica o resultado da chamada real ao estado e agenda a proxima.
   * @param {ResultadoConsulta} resultado
   * @param {number|null} expiraEm
   * @param {number} intervaloMs
   */
  function aplicarResultado(resultado, expiraEm, intervaloMs) {
    if (resultado.tipo === 'ok') {
      estado.estado = 'ok';
      estado.leitura = resultado.leitura;
      estado.lidoEm = resultado.lidoEm;
      estado.falhasSeguidas = 0;
      agendar(intervaloMs);
      return;
    }
    if (resultado.tipo === 'nao-autorizado') {
      estado.estado = 'aguardando-login';
      expiraRecusada = expiraEm;
      registrarErro('Consulta de uso: credencial recusada pela API, status', resultado.status);
      agendar(intervaloMs);
      return;
    }
    estado.falhasSeguidas += 1;
    if (resultado.tipo === 'limitado') {
      estado.estado = 'limitado';
      registrarErro('Consulta de uso: limitada pela API, status', resultado.status);
      agendar(esperaLimitado(intervaloMs, resultado.retryAfterMs, estado.falhasSeguidas));
      return;
    }
    estado.estado = resultado.tipo; // 'sem-rede' | 'erro' | 'formato-desconhecido'
    registrarErro('Consulta de uso: falhou com', resultado.tipo, 'status' in resultado ? resultado.status : '');
    agendar(esperaRecuo(intervaloMs, estado.falhasSeguidas));
  }

  async function ciclo() {
    if (!ativo || emAndamento) return;
    const config = obterConfig();
    configVista = config;
    if (!config.consultaRede) {
      desligar();
      return;
    }
    const intervaloMs = intervaloDe(config);
    ultimaTentativaMs = relogio.agora();
    estado.ultimaTentativaEm = new Date(ultimaTentativaMs).toISOString();

    const credencial = lerCredencial();
    // Vencida, ausente ou recusada antes com o mesmo expiresAt: so rele o arquivo no proximo ciclo.
    const recusadaDeNovo = credencial.ok && expiraRecusada !== undefined && credencial.expiraEm === expiraRecusada;
    if (!credencial.ok || recusadaDeNovo) {
      estado.estado = 'aguardando-login';
      agendar(intervaloMs);
      avisar();
      return;
    }
    expiraRecusada = undefined;

    emAndamento = true;
    ultimaChamadaMs = relogio.agora();
    /** @type {ResultadoConsulta} */
    let resultado;
    try {
      resultado = await consultar(credencial.token);
    } catch {
      resultado = { tipo: 'erro', status: 0 }; // consultar nao deveria lancar; o erro cru e descartado
    } finally {
      emAndamento = false;
    }
    if (!ativo) return;
    if (!obterConfig().consultaRede) {
      desligar(); // a rede foi desligada enquanto a chamada estava no ar
      return;
    }
    aplicarResultado(resultado, credencial.expiraEm, intervaloMs);
    avisar();
  }

  function executar() {
    ciclo().catch(() => {
      emAndamento = false;
      registrarErro('Consulta de uso: falha inesperada no ciclo.');
      if (ativo && configVista && configVista.consultaRede) agendar(intervaloDe(configVista));
    });
  }

  function iniciar() {
    if (ativo) return;
    ativo = true;
    executar();
  }

  function parar() {
    ativo = false;
    cancelarTimer();
  }

  /**
   * Leitura fora de hora (voltou do suspenso, rede voltou, config mudou).
   * Ignorada com consulta no ar, a menos de 30 s da ultima chamada real ou
   * enquanto um 429 ainda manda esperar.
   * @param {'retomada'|'rede'|'config'} _motivo
   */
  function lerAgora(_motivo) {
    if (!ativo || emAndamento) return;
    const agora = relogio.agora();
    if (ultimaChamadaMs !== null && agora - ultimaChamadaMs < INTERVALO_MINIMO_ENTRE_CHAMADAS_MS) return;
    if (estado.estado === 'limitado' && proximaMs !== null && proximaMs > agora) return;
    cancelarTimer();
    executar();
  }

  // Reage a uma mudanca salva nas configuracoes. Sem mudanca real, nao faz nada.
  function aoMudarConfig() {
    if (!ativo) return;
    const anterior = configVista;
    const atual = obterConfig();
    configVista = atual;
    if (!atual.consultaRede) {
      if (estado.estado !== 'desligada') desligar();
      return;
    }
    const ligouAgora = !anterior || !anterior.consultaRede;
    if (ligouAgora) {
      const agora = relogio.agora();
      const minimo = ultimaChamadaMs === null ? 0 : Math.max(0, ultimaChamadaMs + INTERVALO_MINIMO_ENTRE_CHAMADAS_MS - agora);
      if (minimo === 0) {
        cancelarTimer();
        executar();
      } else {
        agendar(minimo);
        avisar();
      }
      return;
    }
    if (anterior.intervaloSegundos === atual.intervaloSegundos || emAndamento) return;
    // Intervalo novo: reagenda so os estados de ciclo normal (falhas seguem o proprio recuo).
    if (estado.estado === 'ok' || estado.estado === 'aguardando-login') {
      const base = ultimaTentativaMs ?? relogio.agora();
      agendar(Math.max(0, base + intervaloDe(atual) - relogio.agora()));
      avisar();
    }
  }

  return { iniciar, parar, lerAgora, aoMudarConfig, obterEstado: copia };
}

module.exports = { criarConsultaUso, esperaRecuo, esperaLimitado, INTERVALO_MINIMO_ENTRE_CHAMADAS_MS };
