'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { URL_USO, consultarUso, interpretarResposta, lerRetryAfter } = require('../src/main/clienteUso.js');

const TOKEN_FALSO = 'token-falso-de-teste-NAO-E-SEGREDO-0001';
const AGORA = Date.parse('2026-12-07T14:02:00.000Z');
const fixture = (nome) => fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'api-uso', nome), 'utf8');

// Fetch falso: guarda a requisicao e devolve a resposta montada pelo teste.
function fetchFalso(responder) {
  const chamadas = [];
  const buscar = async (url, init) => {
    chamadas.push({ url, init });
    return responder(url, init);
  };
  return { buscar, chamadas };
}

const consultar = (buscar, extras = {}) =>
  consultarUso({ token: TOKEN_FALSO, fetch: buscar, userAgent: 'TokenEye/3.0.0', agora: () => AGORA, ...extras });

test('chama a URL exata com os cabecalhos esperados e User-Agent sem dado pessoal', async () => {
  const { buscar, chamadas } = fetchFalso(() => new Response(fixture('ok.json'), { status: 200 }));
  await consultar(buscar);
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].url, URL_USO);
  assert.equal(URL_USO, 'https://api.anthropic.com/api/oauth/usage');
  const cabecalhos = chamadas[0].init.headers;
  assert.equal(cabecalhos.Authorization, `Bearer ${TOKEN_FALSO}`);
  assert.equal(cabecalhos['anthropic-beta'], 'oauth-2025-04-20');
  assert.equal(cabecalhos.Accept, 'application/json');
  assert.equal(cabecalhos['User-Agent'], 'TokenEye/3.0.0');
  assert.equal(chamadas[0].init.method, 'GET');
});

test('200 com o formato conhecido da ok com percentuais e ISO normalizado', async () => {
  const { buscar } = fetchFalso(() => new Response(fixture('ok.json'), { status: 200, headers: { 'content-type': 'application/json' } }));
  assert.deepEqual(await consultar(buscar), {
    tipo: 'ok',
    leitura: {
      sessao: { percentual: 36, reiniciaEm: '2026-12-07T18:00:00.123Z' },
      semana: { percentual: 66, reiniciaEm: '2026-12-11T07:00:00.000Z' },
    },
    lidoEm: '2026-12-07T14:02:00.000Z',
  });
});

test('so-semana.json da sessao null', async () => {
  const { buscar } = fetchFalso(() => new Response(fixture('so-semana.json'), { status: 200 }));
  const r = await consultar(buscar);
  assert.equal(r.tipo, 'ok');
  assert.equal(r.leitura.sessao, null);
  assert.equal(r.leitura.semana.percentual, 66);
});

test('formato novo, utilization texto, corpo nao JSON, HTML e corpo acima de 64 KB dao formato-desconhecido', async () => {
  const corpos = [
    fixture('formato-novo.json'),
    fixture('utilizacao-texto.json'),
    'isto nao e json',
    '<html><body>Just a moment...</body></html>',
    JSON.stringify({ five_hour: { utilization: 1, resets_at: null }, lixo: 'x'.repeat(70 * 1024) }),
    '',
  ];
  for (const corpo of corpos) {
    const { buscar } = fetchFalso(() => new Response(corpo, { status: 200, headers: { 'content-type': 'text/html' } }));
    assert.deepEqual(await consultar(buscar), { tipo: 'formato-desconhecido', status: 200 }, corpo.slice(0, 40));
  }
});

test('interpretarResposta: hostil vira null; acima de 100 vira 100; resets_at estranho vira null', () => {
  const bloco = (utilization, resetsAt = null) => ({ five_hour: { utilization, resets_at: resetsAt }, seven_day: null });
  assert.equal(interpretarResposta(bloco('36')), null);
  assert.equal(interpretarResposta(bloco(-1)), null);
  assert.equal(interpretarResposta(bloco(NaN)), null);
  assert.equal(interpretarResposta(JSON.parse('{"five_hour":{"utilization":1e309}}')), null);
  assert.equal(interpretarResposta({ five_hour: 'texto', seven_day: { utilization: 1 } }), null);
  assert.equal(interpretarResposta({ five_hour: null, seven_day: null }), null);
  assert.equal(interpretarResposta([]), null);
  assert.equal(interpretarResposta(null), null);
  assert.deepEqual(interpretarResposta(bloco(130)).sessao, { percentual: 100, reiniciaEm: null });
  assert.deepEqual(interpretarResposta(bloco(10, '<img src=x onerror=alert(1)>')).sessao, { percentual: 10, reiniciaEm: null });
  assert.deepEqual(interpretarResposta(bloco(10, 1767580200)).sessao, { percentual: 10, reiniciaEm: null });
});

test('401 da nao-autorizado; 403 e 500 dao erro (403 nao e "aguardando login")', async () => {
  const recusada = fetchFalso(() => new Response('{"error":"' + TOKEN_FALSO + '"}', { status: 401 })).buscar;
  assert.deepEqual(await consultar(recusada), { tipo: 'nao-autorizado', status: 401 });
  for (const status of [403, 500]) {
    const { buscar } = fetchFalso(() => new Response('{"error":"' + TOKEN_FALSO + '"}', { status }));
    assert.deepEqual(await consultar(buscar), { tipo: 'erro', status });
  }
});

test('429 com Retry-After em segundos, data HTTP ou sem cabecalho', async () => {
  const com = (valor) =>
    fetchFalso(() => new Response('', { status: 429, headers: valor === null ? {} : { 'retry-after': valor } })).buscar;
  assert.deepEqual(await consultar(com('120')), { tipo: 'limitado', status: 429, retryAfterMs: 120000 });
  const data = new Date(AGORA + 90 * 1000).toUTCString();
  assert.deepEqual(await consultar(com(data)), { tipo: 'limitado', status: 429, retryAfterMs: 90000 });
  assert.deepEqual(await consultar(com(null)), { tipo: 'limitado', status: 429, retryAfterMs: null });
});

test('lerRetryAfter: segundos, data, zero, negativo e lixo', () => {
  assert.equal(lerRetryAfter('120', AGORA), 120000);
  assert.equal(lerRetryAfter(' 0 ', AGORA), 0);
  assert.equal(lerRetryAfter('-5', AGORA), 0);
  assert.equal(lerRetryAfter(new Date(AGORA - 1000).toUTCString(), AGORA), 0);
  assert.equal(lerRetryAfter('daqui a pouco', AGORA), null);
  assert.equal(lerRetryAfter(null, AGORA), null);
  assert.equal(lerRetryAfter('', AGORA), null);
});

test('fetch que rejeita (mesmo com o token na mensagem) da sem-rede, sem lancar e sem repassar a mensagem', async () => {
  const buscar = async () => {
    throw new Error('falhou Authorization: Bearer ' + TOKEN_FALSO);
  };
  const r = await consultar(buscar);
  assert.deepEqual(r, { tipo: 'sem-rede' });
  assert.ok(!JSON.stringify(r).includes(TOKEN_FALSO));
});

test('o timeout aborta a requisicao e vira sem-rede', async () => {
  let abortado = false;
  const buscar = (_url, init) =>
    new Promise((_resolver, rejeitar) => {
      init.signal.addEventListener('abort', () => {
        abortado = true;
        rejeitar(new DOMException('This operation was aborted', 'AbortError'));
      });
    });
  const r = await consultar(buscar, { timeoutMs: 20 });
  assert.equal(abortado, true);
  assert.deepEqual(r, { tipo: 'sem-rede' });
});
