// @ts-check
// Escolhe, para cada bloco (sessao de 5 h e semana), de onde vem o numero da
// tela: primeiro a API de uso, depois a linha de status do Claude Code e, por
// ultimo, a estimativa feita com os logs. Cada numero sai com a origem, a hora
// da leitura e um estado. Tambem monta o payload EXATO que vai para a tela
// (lista branca de campos: nada de texto vindo de fora).
'use strict';
const { aplicarEstimativa } = require('./estimativa.js');
const { montarLinhaDoTempo } = require('./historico.js');

/** @typedef {'ok'|'desatualizado'|'aguardando-login'|'sem-rede'|'formato-desconhecido'|'estimado'} EstadoNumero */
/** @typedef {'iniciando'|'ok'|'aguardando-login'|'sem-rede'|'formato-desconhecido'|'limitado'|'erro'|'desligada'} EstadoConsulta */
/** @typedef {'api'|'statusline'|'estimado'} Origem */
/** @typedef {{ percentual: number, reiniciaEm: string|null }} Janela */
/** @typedef {{ sessao: Janela|null, semana: Janela|null }} LeituraUso */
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
 * @typedef {{
 *   percentual: number,
 *   reiniciaEm: string|null,
 *   origem: Origem,
 *   lidoEm: string,
 *   estado: EstadoNumero,
 *   expirado?: true,
 *   baseadoEm?: { percentual: number, lidoEm: string },
 * }} Bloco
 */
/** @typedef {{ percentual: number, reiniciaEm: string|null, atualizadoEm: string }} JanelaStatusline */
/** @typedef {{ atualizadoEm: string, sessao: JanelaStatusline|null, semana: JanelaStatusline|null }} LeituraStatusline */
/** @typedef {{ nome: string, percentual: number, reiniciaEm: string|null, lidoEm: string, origem?: string }} LeituraGuardada */

const NOMES = /** @type {const} */ (['sessao', 'semana']);
const ESTADOS_HERDADOS = ['aguardando-login', 'sem-rede', 'formato-desconhecido'];

/** Consulta antes da primeira leitura (ou sem consulta de rede). */
const CONSULTA_VAZIA = Object.freeze({
  estado: /** @type {EstadoConsulta} */ ('desligada'),
  leitura: null,
  lidoEm: null,
  ultimaTentativaEm: null,
  proximaEm: null,
  falhasSeguidas: 0,
});

/**
 * Idade maxima para uma leitura contar como "fresca".
 * @param {{ intervaloSegundos: number }} config
 * @returns {number} 2 * intervaloSegundos * 1000 + 60000
 */
function idadeMaxima(config) {
  return 2 * config.intervaloSegundos * 1000 + 60000;
}

/**
 * Candidata vinda da API para um bloco, ou null.
 * @param {EstadoDaConsulta|null|undefined} consulta
 * @param {'sessao'|'semana'} nome
 */
function candidataApi(consulta, nome) {
  if (!consulta || !consulta.leitura || !consulta.lidoEm) return null;
  const janela = consulta.leitura[nome];
  if (!janela) return null;
  return { percentual: janela.percentual, reiniciaEm: janela.reiniciaEm, origem: /** @type {Origem} */ ('api'), lidoEm: consulta.lidoEm };
}

/**
 * Data ISO regerada pelo app, ou null se o valor nao for uma data valida.
 * Texto vindo de arquivo local nunca vai para a tela como esta.
 * @param {unknown} valor
 * @returns {string|null}
 */
function isoOuNull(valor) {
  if (typeof valor !== 'string') return null;
  const ms = Date.parse(valor);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * Candidata vinda da linha de status para um bloco, ou null.
 * Datas invalidas: reiniciaEm vira null; sem lidoEm valido nao ha candidata.
 * @param {LeituraStatusline|null|undefined} statusline
 * @param {'sessao'|'semana'} nome
 */
function candidataStatusline(statusline, nome) {
  if (!statusline || !statusline[nome]) return null;
  const janela = /** @type {JanelaStatusline} */ (statusline[nome]);
  const lidoEm = isoOuNull(janela.atualizadoEm) || isoOuNull(statusline.atualizadoEm);
  if (!lidoEm) return null;
  return {
    percentual: janela.percentual,
    reiniciaEm: isoOuNull(janela.reiniciaEm),
    origem: /** @type {Origem} */ ('statusline'),
    lidoEm,
  };
}

/**
 * @param {{ lidoEm: string }|null} candidata
 * @param {number} agoraMs
 * @param {number} idadeMaximaMs
 */
function fresca(candidata, agoraMs, idadeMaximaMs) {
  return Boolean(candidata) && agoraMs - Date.parse(/** @type {{ lidoEm: string }} */ (candidata).lidoEm) <= idadeMaximaMs;
}

/**
 * @param {{ reiniciaEm: string|null }} candidata
 * @param {number} agoraMs
 */
function expirou(candidata, agoraMs) {
  return Boolean(candidata.reiniciaEm) && Date.parse(/** @type {string} */ (candidata.reiniciaEm)) <= agoraMs;
}

/**
 * Escolhe a fonte de cada bloco. Puro.
 * Fresca = idade <= idadeMaximaMs. Ordem: API fresca, statusline fresca,
 * estimativa sobre a mais recente das duas (se houver calibracao) e, por fim,
 * a leitura velha marcada com o estado da consulta ou "desatualizado".
 * @param {{
 *   consulta?: EstadoDaConsulta|null,
 *   statusline?: LeituraStatusline|null,
 *   agora: Date,
 *   idadeMaximaMs: number,
 *   eventos?: Array<{ ts: number, tokens: number }>,
 *   calibracoes?: LeituraGuardada[],
 * }} entrada
 * @returns {{ sessao: Bloco|null, semana: Bloco|null }}
 */
function escolherFontes({ consulta, statusline, agora, idadeMaximaMs, eventos = [], calibracoes = [] }) {
  const agoraMs = agora.getTime();
  /** @type {{ sessao: Bloco|null, semana: Bloco|null }} */
  const resultado = { sessao: null, semana: null };

  for (const nome of NOMES) {
    const api = candidataApi(consulta, nome);
    const linha = candidataStatusline(statusline, nome);

    const escolhidaFresca = fresca(api, agoraMs, idadeMaximaMs) ? api : fresca(linha, agoraMs, idadeMaximaMs) ? linha : null;
    if (escolhidaFresca) {
      /** @type {Bloco} */
      const bloco = { ...escolhidaFresca, estado: 'ok' };
      if (expirou(bloco, agoraMs)) bloco.expirado = true;
      resultado[nome] = bloco;
      continue;
    }

    // Nenhuma fresca: a base e a mais recente das duas (datas ISO comparam como texto).
    const base = api && linha ? (api.lidoEm >= linha.lidoEm ? api : linha) : api || linha;
    /** @type {Omit<Bloco, 'estado'>|null} */
    const atual = base ? { ...base, ...(expirou(base, agoraMs) ? { expirado: true } : {}) } : null;

    const extras = [api, linha].filter(Boolean).map((c) => ({ nome, .../** @type {object} */ (c) }));
    const estimado = aplicarEstimativa({ [nome]: atual }, eventos, [...calibracoes, ...extras], agora, idadeMaximaMs)[nome];
    if (estimado && estimado.origem === 'estimado') {
      resultado[nome] = estimado;
      continue;
    }
    if (!atual) continue;

    const estadoConsulta = consulta ? consulta.estado : null;
    const estado = /** @type {EstadoNumero} */ (
      estadoConsulta && ESTADOS_HERDADOS.includes(estadoConsulta) ? estadoConsulta : 'desatualizado'
    );
    resultado[nome] = { ...atual, estado };
  }
  return resultado;
}

/**
 * Copia so os campos permitidos de um bloco (lista branca).
 * @param {Bloco|null} bloco
 */
function blocoParaTela(bloco) {
  if (!bloco) return null;
  /** @type {Bloco} */
  const saida = {
    percentual: Number(bloco.percentual),
    reiniciaEm: isoOuNull(bloco.reiniciaEm),
    origem: bloco.origem,
    lidoEm: String(bloco.lidoEm),
    estado: bloco.estado,
  };
  if (bloco.expirado === true) saida.expirado = true;
  if (bloco.baseadoEm) saida.baseadoEm = { percentual: Number(bloco.baseadoEm.percentual), lidoEm: String(bloco.baseadoEm.lidoEm) };
  return saida;
}

/**
 * Monta EXATAMENTE o payload do IPC "limites:obter"/"limites:update". Puro.
 * @param {{
 *   consulta?: EstadoDaConsulta|null,
 *   statusline?: LeituraStatusline|null,
 *   leituras?: LeituraGuardada[],
 *   eventos?: Array<{ ts: number, tokens: number }>,
 *   alerta: { atencao: number, critico: number },
 *   config: { intervaloSegundos: number },
 *   agora?: Date,
 * }} entrada
 */
function montarPayloadLimites({ consulta, statusline, leituras = [], eventos = [], alerta, config, agora = new Date() }) {
  const c = consulta || CONSULTA_VAZIA;
  const blocos = escolherFontes({ consulta: c, statusline, agora, idadeMaximaMs: idadeMaxima(config), eventos, calibracoes: leituras });
  return {
    sessao: blocoParaTela(blocos.sessao),
    semana: blocoParaTela(blocos.semana),
    alerta: { atencao: Number(alerta.atencao), critico: Number(alerta.critico) },
    consulta: { estado: c.estado, lidoEm: c.lidoEm, ultimaTentativaEm: c.ultimaTentativaEm, proximaEm: c.proximaEm },
    historico: montarLinhaDoTempo(leituras, agora),
  };
}

module.exports = { CONSULTA_VAZIA, escolherFontes, montarPayloadLimites, idadeMaxima };
