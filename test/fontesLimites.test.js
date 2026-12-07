'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { escolherFontes, montarPayloadLimites, idadeMaxima } = require('../src/main/fontesLimites.js');

const MIN = 60 * 1000;
const HORA = 60 * MIN;
const agora = new Date('2026-12-07T15:00:00.000Z');
const antes = (ms) => new Date(agora.getTime() - ms).toISOString();
const depois = (ms) => new Date(agora.getTime() + ms).toISOString();
const IDADE = idadeMaxima({ intervaloSegundos: 120 }); // 5 min

function consultaCom(estado, lidoEm, sessao, semana) {
  return {
    estado,
    leitura: { sessao, semana },
    lidoEm,
    ultimaTentativaEm: lidoEm,
    proximaEm: null,
    falhasSeguidas: 0,
  };
}

function statuslineCom(atualizadoEm, sessao, semana) {
  const janela = (j) => (j ? { ...j, atualizadoEm } : null);
  return { atualizadoEm, sessao: janela(sessao), semana: janela(semana) };
}

const janela = (percentual, reiniciaEm = depois(2 * HORA)) => ({ percentual, reiniciaEm });

test('idadeMaxima acompanha o intervalo da consulta', () => {
  assert.equal(idadeMaxima({ intervaloSegundos: 120 }), 5 * MIN);
  assert.equal(idadeMaxima({ intervaloSegundos: 30 }), 2 * MIN);
  assert.equal(idadeMaxima({ intervaloSegundos: 600 }), 21 * MIN);
});

test('a API fresca vence a statusline mais nova', () => {
  const r = escolherFontes({
    consulta: consultaCom('ok', antes(2 * MIN), janela(36), janela(66)),
    statusline: statuslineCom(antes(1 * MIN), janela(50), janela(70)),
    agora,
    idadeMaximaMs: IDADE,
  });
  assert.equal(r.sessao.origem, 'api');
  assert.equal(r.sessao.percentual, 36);
  assert.equal(r.sessao.estado, 'ok');
  assert.equal(r.semana.origem, 'api');
});

test('API velha com statusline fresca: vence a statusline', () => {
  const r = escolherFontes({
    consulta: consultaCom('sem-rede', antes(20 * MIN), janela(36), janela(66)),
    statusline: statuslineCom(antes(1 * MIN), janela(50), janela(70)),
    agora,
    idadeMaximaMs: IDADE,
  });
  assert.equal(r.sessao.origem, 'statusline');
  assert.equal(r.sessao.percentual, 50);
  assert.equal(r.sessao.estado, 'ok');
});

test('as duas velhas, com calibracao: estimado', () => {
  // Semana reinicia em 3 dias; leitura da API de 1 h atras com 40% depois de 100 mil tokens.
  const lidoEm = antes(1 * HORA);
  const eventos = [
    { ts: agora.getTime() - 2 * HORA, tokens: 100000 },
    { ts: agora.getTime() - 30 * MIN, tokens: 50000 },
  ];
  const r = escolherFontes({
    consulta: consultaCom('ok', lidoEm, null, janela(40, depois(3 * 24 * HORA))),
    statusline: null,
    agora,
    idadeMaximaMs: IDADE,
    eventos,
  });
  assert.equal(r.semana.origem, 'estimado');
  assert.equal(r.semana.estado, 'estimado');
  assert.equal(r.semana.percentual, 60); // 40% + 0,0004%/token x 50 mil
  assert.deepEqual(r.semana.baseadoEm, { percentual: 40, lidoEm });
  assert.equal(r.sessao, null);
});

test('as duas velhas, sem calibracao: mostra a mais recente como desatualizado', () => {
  const r = escolherFontes({
    consulta: consultaCom('ok', antes(30 * MIN), janela(36), janela(66)),
    statusline: statuslineCom(antes(20 * MIN), janela(50), janela(70)),
    agora,
    idadeMaximaMs: IDADE,
  });
  assert.equal(r.sessao.origem, 'statusline');
  assert.equal(r.sessao.percentual, 50);
  assert.equal(r.sessao.estado, 'desatualizado');
});

for (const estado of ['aguardando-login', 'sem-rede', 'formato-desconhecido']) {
  test(`leitura velha durante "${estado}": o bloco herda o estado da consulta`, () => {
    const r = escolherFontes({
      consulta: consultaCom(estado, antes(30 * MIN), janela(36), janela(66)),
      statusline: null,
      agora,
      idadeMaximaMs: IDADE,
    });
    assert.equal(r.sessao.origem, 'api');
    assert.equal(r.sessao.estado, estado);
    assert.equal(r.semana.estado, estado);
  });
}

test('reiniciaEm no passado marca o bloco como expirado', () => {
  const r = escolherFontes({
    consulta: consultaCom('ok', antes(1 * MIN), janela(90, antes(1 * MIN)), janela(66)),
    statusline: null,
    agora,
    idadeMaximaMs: IDADE,
  });
  assert.equal(r.sessao.expirado, true);
  assert.equal(r.semana.expirado, undefined);
});

test('idadeMaxima maior mantem fresca a leitura que com 2 min seria velha', () => {
  const entrada = {
    consulta: consultaCom('ok', antes(10 * MIN), janela(36), janela(66)),
    statusline: null,
    agora,
  };
  assert.equal(escolherFontes({ ...entrada, idadeMaximaMs: idadeMaxima({ intervaloSegundos: 120 }) }).sessao.estado, 'desatualizado');
  assert.equal(escolherFontes({ ...entrada, idadeMaximaMs: idadeMaxima({ intervaloSegundos: 600 }) }).sessao.estado, 'ok');
});

test('bloco null na API cai para a statusline, e o outro segue da API', () => {
  const r = escolherFontes({
    consulta: consultaCom('ok', antes(1 * MIN), null, janela(66)),
    statusline: statuslineCom(antes(1 * MIN), janela(50), janela(70)),
    agora,
    idadeMaximaMs: IDADE,
  });
  assert.equal(r.sessao.origem, 'statusline');
  assert.equal(r.semana.origem, 'api');
});

test('o payload so tem as chaves da lista branca', () => {
  const consulta = consultaCom('ok', antes(1 * MIN), janela(36), janela(66));
  consulta.extra = 'nao pode vazar';
  consulta.leitura.sessao.lixo = '<b>texto</b>';
  const payload = montarPayloadLimites({
    consulta,
    statusline: null,
    leituras: [],
    eventos: [],
    alerta: { atencao: 80, critico: 95, outro: 1 },
    config: { intervaloSegundos: 120 },
    agora,
  });
  assert.deepEqual(Object.keys(payload).sort(), ['alerta', 'consulta', 'historico', 'semana', 'sessao']);
  assert.deepEqual(Object.keys(payload.sessao).sort(), ['estado', 'lidoEm', 'origem', 'percentual', 'reiniciaEm']);
  assert.deepEqual(Object.keys(payload.alerta).sort(), ['atencao', 'critico']);
  assert.deepEqual(Object.keys(payload.consulta).sort(), ['estado', 'lidoEm', 'proximaEm', 'ultimaTentativaEm']);
  assert.ok(!JSON.stringify(payload).includes('nao pode vazar'));
  assert.ok(!JSON.stringify(payload).includes('<b>'));
});

test('sem consulta, o payload mostra a consulta desligada', () => {
  const payload = montarPayloadLimites({ alerta: { atencao: 80, critico: 95 }, config: { intervaloSegundos: 120 }, agora });
  assert.equal(payload.consulta.estado, 'desligada');
  assert.equal(payload.sessao, null);
  assert.equal(payload.semana, null);
});
