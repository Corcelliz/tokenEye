// @ts-check
// Cliente da API de uso do Claude (GET /api/oauth/usage). Nao importa o
// Electron: recebe o fetch por injecao (net.fetch no app, fetch do Node no
// scripts/prova-api.js, um fetch falso nos testes).
//
// A resposta e dado NAO confiavel: o corpo e lido com limite de tamanho,
// validado campo a campo e so numeros e datas ISO regeradas saem daqui.
// O token so entra no cabecalho Authorization. Esta funcao nunca lanca e
// nunca devolve mensagem de erro, causa nem cabecalhos (podem ecoar o token):
// so um "tipo" fechado e o status numerico.
'use strict';

const URL_USO = 'https://api.anthropic.com/api/oauth/usage';
const CABECALHO_BETA = 'oauth-2025-04-20';
const TAMANHO_MAXIMO_RESPOSTA = 64 * 1024;
const TIMEOUT_PADRAO_MS = 10000;

/** @typedef {{ percentual: number, reiniciaEm: string|null }} Janela */
/** @typedef {{ sessao: Janela|null, semana: Janela|null }} LeituraUso */
/**
 * @typedef {{ tipo: 'ok', leitura: LeituraUso, lidoEm: string }
 *   | { tipo: 'nao-autorizado', status: 401 }
 *   | { tipo: 'limitado', status: 429, retryAfterMs: number|null }
 *   | { tipo: 'sem-rede' }
 *   | { tipo: 'formato-desconhecido', status: number }
 *   | { tipo: 'erro', status: number }} ResultadoConsulta
 */

/** Marca de "bloco invalido" (diferente de null = bloco ausente). */
const INVALIDO = Symbol('invalido');

/**
 * @param {unknown} bloco
 * @returns {Janela|null|typeof INVALIDO}
 */
function interpretarBloco(bloco) {
  if (bloco === null || bloco === undefined) return null;
  if (typeof bloco !== 'object' || Array.isArray(bloco)) return INVALIDO;
  const { utilization, resets_at: resetsAt } = /** @type {{ utilization?: unknown, resets_at?: unknown }} */ (bloco);
  if (typeof utilization !== 'number' || !Number.isFinite(utilization) || utilization < 0) return INVALIDO;
  const instante = typeof resetsAt === 'string' ? Date.parse(resetsAt) : NaN;
  return {
    percentual: Math.min(100, utilization),
    reiniciaEm: Number.isFinite(instante) ? new Date(instante).toISOString() : null,
  };
}

/**
 * Puro. So five_hour (sessao) e seven_day (semana) sao lidos; o resto e ignorado.
 * @param {unknown} corpo
 * @returns {LeituraUso|null} null = formato desconhecido
 */
function interpretarResposta(corpo) {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return null;
  const dados = /** @type {Record<string, unknown>} */ (corpo);
  const sessao = interpretarBloco(dados.five_hour);
  const semana = interpretarBloco(dados.seven_day);
  if (sessao === INVALIDO || semana === INVALIDO) return null;
  if (!sessao && !semana) return null;
  return { sessao, semana };
}

/**
 * Puro. Retry-After em segundos ("120") ou data HTTP.
 * @param {string|null|undefined} valor
 * @param {number} agoraMs
 * @returns {number|null} ms a esperar (>= 0) ou null se ausente/ilegivel
 */
function lerRetryAfter(valor, agoraMs) {
  if (typeof valor !== 'string' || valor.trim() === '') return null;
  const texto = valor.trim();
  if (/^\d+$/.test(texto)) return Number(texto) * 1000;
  if (/^-\d+$/.test(texto)) return 0;
  const instante = Date.parse(texto);
  if (!Number.isFinite(instante)) return null;
  return Math.max(0, instante - agoraMs);
}

/**
 * Le o corpo como texto, parando se passar do limite.
 * @param {Response} resposta
 * @param {number} limite
 * @returns {Promise<string|null>} null = maior que o limite
 */
async function lerCorpoLimitado(resposta, limite) {
  const declarado = Number(resposta.headers.get('content-length'));
  if (Number.isFinite(declarado) && declarado > limite) return null;
  if (!resposta.body) return '';
  const leitor = resposta.body.getReader();
  /** @type {Uint8Array[]} */
  const partes = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.byteLength;
    if (total > limite) {
      // Cancelar so libera a conexao; se falhar, o resultado ja e "grande demais".
      // Sem await: num corpo clonado (prova-api) o cancel so termina quando a
      // outra copia tambem for cancelada, e esperar aqui travaria a leitura.
      leitor.cancel().catch(() => undefined);
      return null;
    }
    partes.push(value);
  }
  return Buffer.concat(partes).toString('utf8');
}

/**
 * @param {{ token: string, fetch: typeof fetch, userAgent: string, timeoutMs?: number, agora?: () => number }} opcoes
 * @returns {Promise<ResultadoConsulta>} NUNCA lanca; NUNCA inclui message/cause/headers
 */
async function consultarUso({ token, fetch: buscar, userAgent, timeoutMs = TIMEOUT_PADRAO_MS, agora = Date.now }) {
  const controle = new AbortController();
  const temporizador = setTimeout(() => controle.abort(), timeoutMs);
  try {
    /** @type {Response} */
    let resposta;
    try {
      resposta = await buscar(URL_USO, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'anthropic-beta': CABECALHO_BETA,
          Accept: 'application/json',
          'User-Agent': userAgent,
        },
        // Redirecionamento poderia levar o cabecalho Authorization para outro lugar.
        redirect: 'error',
        signal: controle.signal,
      });
    } catch {
      // Inclui timeout (AbortError). A mensagem do erro e descartada de proposito.
      return { tipo: 'sem-rede' };
    }

    const status = resposta.status;
    // So o 401 e credencial recusada. O 403 (sem escopo, cliente recusado) nao se
    // resolve abrindo o Claude Code: vira erro e segue o recuo.
    if (status === 401) return { tipo: 'nao-autorizado', status };
    if (status === 429) return { tipo: 'limitado', status: 429, retryAfterMs: lerRetryAfter(resposta.headers.get('retry-after'), agora()) };
    if (status < 200 || status > 299) return { tipo: 'erro', status };

    let texto;
    try {
      texto = await lerCorpoLimitado(resposta, TAMANHO_MAXIMO_RESPOSTA);
    } catch {
      return { tipo: 'sem-rede' }; // a conexao caiu no meio do corpo (ou timeout)
    }
    if (texto === null) return { tipo: 'formato-desconhecido', status };

    let corpo;
    try {
      corpo = JSON.parse(texto);
    } catch {
      return { tipo: 'formato-desconhecido', status }; // ex.: pagina HTML de erro com status 200
    }
    const leitura = interpretarResposta(corpo);
    if (!leitura) return { tipo: 'formato-desconhecido', status };
    return { tipo: 'ok', leitura, lidoEm: new Date(agora()).toISOString() };
  } finally {
    clearTimeout(temporizador);
  }
}

module.exports = { URL_USO, CABECALHO_BETA, TAMANHO_MAXIMO_RESPOSTA, consultarUso, interpretarResposta, lerRetryAfter, lerCorpoLimitado };
