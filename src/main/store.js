// Historico das leituras AUTOMATICAS dos limites (sessao e semana), vindas da
// API de uso ou da linha de status, num arquivo JSON na pasta de dados do app
// (userData). Nunca fica no repositorio. Nenhuma leitura vem da tela.
//
// Formato do arquivo limites.json:
// {
//   "versao": 1,
//   "alerta": { "atencao": 80, "critico": 95 },   <- pode editar a mao
//   "leituras": [ { "lidoEm": "...", "origem": "api", "sessao": { "percentual": 36, "reiniciaEm": "..." }, "semana": {...} } ]
// }
// Leituras antigas (digitadas na v1) nao tem "origem": sao lidas como
// 'manual-antigo' e continuam no historico; o texto "reinicia" delas e ignorado.
'use strict';
const fs = require('fs');
const path = require('path');

const NOME_ARQUIVO = 'limites.json';
const MAXIMO_LEITURAS = 5000; // historico suficiente sem deixar o arquivo crescer para sempre
const ALERTA_PADRAO = { atencao: 80, critico: 95 };
const JANELA_DEDUP_MS = 30 * 60 * 1000; // mesmo percentual da mesma origem em menos de 30 min nao e gravado de novo
const NOMES = ['sessao', 'semana'];

function dadosVazios() {
  return { versao: 1, alerta: { ...ALERTA_PADRAO }, leituras: [] };
}

/**
 * @param {unknown} janela
 * @returns {{ percentual: number, reiniciaEm: string|null } | null}
 */
function normalizarJanela(janela) {
  if (!janela || typeof janela !== 'object') return null;
  const { percentual, reiniciaEm } = /** @type {{ percentual?: unknown, reiniciaEm?: unknown }} */ (janela);
  if (typeof percentual !== 'number' || !Number.isFinite(percentual)) return null;
  return { percentual, reiniciaEm: typeof reiniciaEm === 'string' ? reiniciaEm : null };
}

function mesmosPercentuais(a, b) {
  return NOMES.every((nome) => (a[nome] ? a[nome].percentual : null) === (b[nome] ? b[nome].percentual : null));
}

/**
 * @param {string} pastaDados
 * @returns {{
 *   obterAlerta(): { atencao: number, critico: number },
 *   registrarLeitura(leitura: { sessao: object|null, semana: object|null }, origem: 'api'|'statusline', lidoEm: string): boolean,
 *   listarLeituras(): Array<{ nome: 'sessao'|'semana', percentual: number, reiniciaEm: string|null, lidoEm: string, origem: string }>,
 * }}
 */
function criarStore(pastaDados) {
  const caminhoArquivo = path.join(pastaDados, NOME_ARQUIVO);

  // Le o arquivo; se nao existir ou estiver corrompido, comeca do zero
  // (sem apagar o arquivo ruim: ele so sera substituido no proximo salvamento).
  function ler() {
    try {
      const dados = JSON.parse(fs.readFileSync(caminhoArquivo, 'utf8'));
      return {
        versao: 1,
        alerta: { ...ALERTA_PADRAO, ...(dados.alerta || {}) },
        leituras: Array.isArray(dados.leituras) ? dados.leituras.filter((l) => l && typeof l === 'object') : [],
      };
    } catch {
      return dadosVazios();
    }
  }

  // Grava primeiro num arquivo temporario e depois troca pelo definitivo:
  // se o app fechar no meio da gravacao, o arquivo antigo continua inteiro.
  function gravar(dados) {
    fs.mkdirSync(pastaDados, { recursive: true });
    const temporario = caminhoArquivo + '.tmp';
    fs.writeFileSync(temporario, JSON.stringify(dados, null, 2), 'utf8');
    fs.renameSync(temporario, caminhoArquivo);
  }

  function obterAlerta() {
    return ler().alerta;
  }

  // Guarda uma leitura automatica. Devolve false quando nao gravou: leitura
  // vazia ou igual a ultima da mesma origem ha menos de 30 min (deduplicada).
  function registrarLeitura(leitura, origem, lidoEm) {
    const instante = Date.parse(lidoEm);
    if (!Number.isFinite(instante)) return false;
    const nova = { lidoEm: new Date(instante).toISOString(), origem };
    for (const nome of NOMES) {
      const janela = normalizarJanela(leitura && leitura[nome]);
      if (janela) nova[nome] = janela;
    }
    if (!nova.sessao && !nova.semana) return false;

    const dados = ler();
    for (let i = dados.leituras.length - 1; i >= 0; i--) {
      const anterior = dados.leituras[i];
      if (anterior.origem !== origem) continue;
      const distancia = Math.abs(instante - Date.parse(anterior.lidoEm));
      if (anterior.lidoEm === nova.lidoEm || (distancia < JANELA_DEDUP_MS && mesmosPercentuais(anterior, nova))) return false;
      break; // so compara com a ultima da mesma origem
    }

    dados.leituras.push(nova);
    if (dados.leituras.length > MAXIMO_LEITURAS) {
      dados.leituras = dados.leituras.slice(-MAXIMO_LEITURAS);
    }
    gravar(dados);
    return true;
  }

  // Todas as leituras guardadas, uma linha por bloco: serve para calibrar a
  // estimativa com a melhor leitura e para a linha do tempo.
  function listarLeituras() {
    const lista = [];
    for (const leitura of ler().leituras) {
      if (typeof leitura.lidoEm !== 'string') continue;
      const origem = typeof leitura.origem === 'string' ? leitura.origem : 'manual-antigo';
      for (const nome of NOMES) {
        const janela = normalizarJanela(leitura[nome]);
        if (!janela) continue;
        // Leitura antiga digitada: o "reinicia" era texto livre e nao entra mais.
        const reiniciaEm = origem === 'manual-antigo' ? null : janela.reiniciaEm;
        lista.push({ nome, percentual: janela.percentual, reiniciaEm, lidoEm: leitura.lidoEm, origem });
      }
    }
    return lista;
  }

  return { obterAlerta, registrarLeitura, listarLeituras };
}

module.exports = { criarStore, NOME_ARQUIVO };
