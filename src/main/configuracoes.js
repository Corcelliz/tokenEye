// @ts-check
// Configuracoes do app (intervalo da consulta, abrir com o Windows e chave da
// consulta de rede) num arquivo proprio, configuracoes.json, na pasta de dados.
//
// Pela tela (IPC) so entram valores de lista fechada e booleanos estritos:
// nenhum campo aceita numero digitado. Lendo do arquivo, o intervalo pode ser
// qualquer inteiro de 30 a 3600 s (o usuario pode ter editado a mao).
'use strict';
const fs = require('fs');
const path = require('path');

const NOME_ARQUIVO = 'configuracoes.json';
const INTERVALOS_PERMITIDOS = [30, 60, 120, 300, 600];
const INTERVALO_MINIMO_ARQUIVO = 30;
const INTERVALO_MAXIMO_ARQUIVO = 3600;
const PADRAO = Object.freeze({ versao: 1, intervaloSegundos: 120, abrirComWindows: false, consultaRede: true });
const CHAVES = ['intervaloSegundos', 'abrirComWindows', 'consultaRede'];

/** @typedef {{ intervaloSegundos: number, abrirComWindows: boolean, consultaRede: boolean }} Configuracoes */

/** @returns {Configuracoes} */
function padrao() {
  return { intervaloSegundos: PADRAO.intervaloSegundos, abrirComWindows: PADRAO.abrirComWindows, consultaRede: PADRAO.consultaRede };
}

/**
 * Puro. Aceita so as 3 chaves; intervalo so da lista; booleanos estritos; chave desconhecida = recusa.
 * @param {unknown} parcial
 * @returns {{ ok: true, valores: Partial<Configuracoes> } | { ok: false, motivo: string }}
 */
function validarParcial(parcial) {
  if (!parcial || typeof parcial !== 'object' || Array.isArray(parcial)) return { ok: false, motivo: 'Configuração inválida.' };
  const entrada = /** @type {Record<string, unknown>} */ (parcial);
  const chaves = Object.keys(entrada);
  if (chaves.length === 0) return { ok: false, motivo: 'Nenhuma configuração enviada.' };
  if (chaves.some((chave) => !CHAVES.includes(chave))) return { ok: false, motivo: 'Configuração desconhecida.' };

  /** @type {Partial<Configuracoes>} */
  const valores = {};
  if ('intervaloSegundos' in entrada) {
    const intervalo = entrada.intervaloSegundos;
    if (typeof intervalo !== 'number' || !INTERVALOS_PERMITIDOS.includes(intervalo)) {
      return { ok: false, motivo: 'Intervalo fora das opções permitidas.' };
    }
    valores.intervaloSegundos = intervalo;
  }
  for (const chave of /** @type {const} */ (['abrirComWindows', 'consultaRede'])) {
    if (!(chave in entrada)) continue;
    const valor = entrada[chave];
    if (typeof valor !== 'boolean') return { ok: false, motivo: 'Valor de opção inválido.' };
    valores[chave] = valor;
  }
  return { ok: true, valores };
}

/**
 * Normaliza o que veio do arquivo: cada campo invalido volta ao padrao.
 * @param {unknown} dados
 * @returns {Configuracoes}
 */
function normalizarDoArquivo(dados) {
  const config = padrao();
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) return config;
  const lido = /** @type {Record<string, unknown>} */ (dados);
  const intervalo = lido.intervaloSegundos;
  if (
    typeof intervalo === 'number' &&
    Number.isInteger(intervalo) &&
    intervalo >= INTERVALO_MINIMO_ARQUIVO &&
    intervalo <= INTERVALO_MAXIMO_ARQUIVO
  ) {
    config.intervaloSegundos = intervalo;
  }
  if (typeof lido.abrirComWindows === 'boolean') config.abrirComWindows = lido.abrirComWindows;
  if (typeof lido.consultaRede === 'boolean') config.consultaRede = lido.consultaRede;
  return config;
}

/**
 * @param {string} pastaDados
 * @returns {{ obter(): Configuracoes, salvar(parcial: unknown): { ok: true, config: Configuracoes } | { ok: false, motivo: string } }}
 */
function criarConfiguracoes(pastaDados) {
  const caminhoArquivo = path.join(pastaDados, NOME_ARQUIVO);

  /** @returns {Configuracoes} */
  function obter() {
    let texto;
    try {
      texto = fs.readFileSync(caminhoArquivo, 'utf8');
    } catch {
      return padrao(); // ainda nao existe (ou sem permissao): vale o padrao
    }
    try {
      return normalizarDoArquivo(JSON.parse(texto));
    } catch {
      return padrao(); // corrompido: vale o padrao ate o proximo salvamento
    }
  }

  // Gravacao atomica: temporario + rename, para nunca deixar o arquivo pela metade.
  /** @param {Configuracoes} config */
  function gravar(config) {
    fs.mkdirSync(pastaDados, { recursive: true });
    const temporario = caminhoArquivo + '.tmp';
    fs.writeFileSync(temporario, JSON.stringify({ versao: PADRAO.versao, ...config }, null, 2), 'utf8');
    fs.renameSync(temporario, caminhoArquivo);
  }

  /** @param {unknown} parcial */
  function salvar(parcial) {
    const validado = validarParcial(parcial);
    if (!validado.ok) return validado;
    const config = { ...obter(), ...validado.valores };
    try {
      gravar(config);
    } catch {
      return { ok: false, motivo: 'Não foi possível gravar as configurações.' };
    }
    return { ok: true, config };
  }

  return { obter, salvar };
}

module.exports = { NOME_ARQUIVO, INTERVALOS_PERMITIDOS, PADRAO, criarConfiguracoes, validarParcial };
