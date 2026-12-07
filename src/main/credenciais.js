// @ts-check
// Le o token de acesso que o Claude Code grava no arquivo de credenciais dele.
// So le: nunca grava, nunca renova. Le SO dois campos (claudeAiOauth.accessToken
// e claudeAiOauth.expiresAt); o refreshToken e o resto do arquivo nunca viram
// variavel. O token so existe como valor de retorno, durante a consulta, e
// nunca vai para log, IPC, arquivo nem mensagem de erro.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const NOME_ARQUIVO = '.credentials.json';
const TAMANHO_MAXIMO_ARQUIVO = 64 * 1024;
const MARGEM_VENCIMENTO_MS = 60 * 1000; // vencendo em menos de 1 min = vencida

/**
 * @typedef {{ ok: true, token: string, expiraEm: number|null }
 *   | { ok: false, motivo: 'ausente'|'ilegivel'|'sem-token'|'vencida', expiraEm?: number|null }} ResultadoCredencial
 */

/**
 * Caminho do arquivo: CLAUDE_CONFIG_DIR (se nao vazio) ou ~/.claude.
 * @param {NodeJS.ProcessEnv} [env]
 * @param {string} [home]
 * @returns {string}
 */
function caminhoCredenciais(env = process.env, home = os.homedir()) {
  const configurada = typeof env.CLAUDE_CONFIG_DIR === 'string' ? env.CLAUDE_CONFIG_DIR.trim() : '';
  const pasta = configurada !== '' ? configurada : path.join(home, '.claude');
  return path.join(pasta, NOME_ARQUIVO);
}

/**
 * expiresAt vem em milissegundos; abaixo de 1e12 e tratado como segundos.
 * @param {unknown} valor
 * @returns {number|null}
 */
function normalizarExpiracao(valor) {
  if (typeof valor !== 'number' || !Number.isFinite(valor) || valor <= 0) return null;
  return valor < 1e12 ? valor * 1000 : valor;
}

/**
 * @param {string} caminho
 * @returns {{ texto: string } | { motivo: 'ausente'|'ilegivel' }}
 */
function lerTexto(caminho) {
  try {
    const info = fs.statSync(caminho);
    if (!info.isFile() || info.size > TAMANHO_MAXIMO_ARQUIVO) return { motivo: 'ilegivel' };
    return { texto: fs.readFileSync(caminho, 'utf8') };
  } catch (erro) {
    const codigo = erro && typeof erro === 'object' && 'code' in erro ? erro.code : null;
    return { motivo: codigo === 'ENOENT' || codigo === 'ENOTDIR' ? 'ausente' : 'ilegivel' };
  }
}

/**
 * Le SO claudeAiOauth.accessToken e claudeAiOauth.expiresAt. Arquivo > 64 KB = ilegivel.
 * @param {string} caminho
 * @param {number} [agoraMs]
 * @returns {ResultadoCredencial}
 */
function lerCredencial(caminho, agoraMs = Date.now()) {
  const lido = lerTexto(caminho);
  if ('motivo' in lido) return { ok: false, motivo: lido.motivo };

  let dados;
  try {
    dados = JSON.parse(lido.texto);
  } catch {
    // JSON parcial (o Claude Code pode estar regravando o arquivo): tenta no proximo ciclo.
    return { ok: false, motivo: 'ilegivel' };
  }

  const oauth = dados && typeof dados === 'object' ? dados.claudeAiOauth : null;
  if (!oauth || typeof oauth !== 'object') return { ok: false, motivo: 'sem-token' };

  const expiraEm = normalizarExpiracao(oauth.expiresAt);
  const token = oauth.accessToken;
  if (typeof token !== 'string' || token.trim() === '') return { ok: false, motivo: 'sem-token', expiraEm };
  if (expiraEm !== null && expiraEm <= agoraMs + MARGEM_VENCIMENTO_MS) return { ok: false, motivo: 'vencida', expiraEm };
  return { ok: true, token, expiraEm };
}

module.exports = { NOME_ARQUIVO, caminhoCredenciais, lerCredencial };
