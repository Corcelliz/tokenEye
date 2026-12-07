'use strict';
// Testes do revisor (rodada 2 da v3): conferem as correcoes da rodada de correcao
// e procuram regressao. Sem Electron e sem rede real. Tudo com dados ficticios.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const { consultarUso } = require('../src/main/clienteUso.js');
const { criarConsultaUso } = require('../src/main/consultaUso.js');

const RAIZ = path.join(__dirname, '..');
const ler = (relativo) => fs.readFileSync(path.join(RAIZ, relativo), 'utf8');
const TOKEN = JSON.parse(ler('fixtures/credenciais/valida/.credentials.json')).claudeAiOauth.accessToken;
const MIN = 60 * 1000;

// ---------------------------------------------------------------- format.hora

function carregarFormato() {
  const janela = {};
  vm.runInNewContext(ler('src/renderer/js/format.js'), { window: janela, Intl, Date, Math, Number });
  return janela.DashboardFormato;
}

test('format.hora: data invalida, vazia ou com HTML vira "--:--" e nao lanca; data valida continua certa (UTC-3)', () => {
  const formato = carregarFormato();
  for (const ruim of ['lixo', '', undefined, null, {}, '<img src=x onerror=alert(1)>', 'ontem <script>']) {
    assert.doesNotThrow(() => formato.hora(ruim));
  }
  assert.equal(formato.hora('lixo'), '--:--');
  assert.equal(formato.hora('<img src=x onerror=alert(1)>'), '--:--');
  assert.equal(formato.hora('2026-12-07T15:00:00.000Z'), '12:00');
  assert.equal(formato.hora('2026-12-08T02:30:00.000Z'), '23:30'); // dia anterior em Sao Paulo
});

test('format.idade e rotulos aguentam valor estranho sem lancar', () => {
  const formato = carregarFormato();
  assert.equal(formato.idade('lixo', Date.now()), 'agora');
  assert.equal(formato.rotuloEstado('<b>x</b>'), 'estado desconhecido');
  assert.equal(formato.rotuloOrigem('<b>x</b>'), 'origem desconhecida');
  assert.equal(formato.rotuloEstado('erro'), 'erro na consulta');
});

// ---------------------------------------------------------------- 403

function fetchComStatus(status, corpo = '{"error":"x"}', cabecalhos = {}) {
  return async () => new Response(corpo, { status, headers: cabecalhos });
}

test('clienteUso: 403 vira erro (nao nao-autorizado), com o token no corpo nao vaza; 401 continua nao-autorizado', async () => {
  const opcoes = (buscar) => ({ token: TOKEN, fetch: buscar, userAgent: 'TokenEye/teste' });
  const r403 = await consultarUso(opcoes(fetchComStatus(403, `{"error":"${TOKEN}"}`)));
  assert.deepEqual(r403, { tipo: 'erro', status: 403 });
  assert.ok(!JSON.stringify(r403).includes(TOKEN));
  assert.deepEqual(await consultarUso(opcoes(fetchComStatus(401))), { tipo: 'nao-autorizado', status: 401 });
  assert.deepEqual(await consultarUso(opcoes(fetchComStatus(429, '', { 'retry-after': '90' }))), {
    tipo: 'limitado',
    status: 429,
    retryAfterMs: 90000,
  });
});

test('consultaUso: 403 permanente segue o recuo 4, 8, 16, 30 min e nunca fica em "aguardando-login"; volta a ok sem reiniciar', async () => {
  let agora = Date.parse('2026-12-07T12:00:00.000Z');
  let seq = 0;
  const timers = new Map();
  const relogio = {
    agora: () => agora,
    setTimeout: (fn, ms) => {
      seq += 1;
      timers.set(seq, { fn, em: agora + ms });
      return seq;
    },
    clearTimeout: (id) => timers.delete(id),
  };
  const proxima = () => [...timers.values()].map((t) => t.em - agora)[0];
  const avancar = async () => {
    const [id, t] = [...timers.entries()][0];
    timers.delete(id);
    agora = t.em;
    t.fn();
    await new Promise((r) => setImmediate(r));
  };

  let chamadas = 0;
  let resposta = { tipo: 'erro', status: 403 };
  const estados = [];
  const consulta = criarConsultaUso({
    lerCredencial: () => ({ ok: true, token: TOKEN, expiraEm: 4102444800000 }),
    consultar: async () => {
      chamadas += 1;
      return resposta;
    },
    obterConfig: () => ({ intervaloSegundos: 120, consultaRede: true, abrirComWindows: false }),
    aoAtualizar: (e) => estados.push(e.estado),
    relogio,
    registrarErro: () => undefined,
  });
  consulta.iniciar();
  await new Promise((r) => setImmediate(r));
  const esperas = [];
  for (let i = 0; i < 7; i += 1) {
    esperas.push(proxima());
    assert.equal(consulta.obterEstado().estado, 'erro');
    await avancar();
  }
  assert.deepEqual(esperas, [4 * MIN, 8 * MIN, 16 * MIN, 30 * MIN, 30 * MIN, 30 * MIN, 30 * MIN]);
  assert.ok(!estados.includes('aguardando-login'));
  assert.equal(chamadas, 8);

  resposta = { tipo: 'ok', leitura: { sessao: { percentual: 1, reiniciaEm: null }, semana: null }, lidoEm: new Date(agora).toISOString() };
  await avancar();
  assert.equal(consulta.obterEstado().estado, 'ok');
  assert.equal(consulta.obterEstado().falhasSeguidas, 0);
  consulta.parar();
});

// ---------------------------------------------------------------- main.js: sair, desligar e remetente (estatico)

test('main.js: saindo nunca volta a false; session-end e query-session-end nao seguram o sistema; before-quit marca antes de fechar', () => {
  const main = ler('src/main/main.js');
  assert.equal((main.match(/saindo\s*=\s*false/g) || []).length, 1, 'so a declaracao pode por saindo = false');
  assert.ok(!/saindo\s*=\s*false/.test(main.slice(main.indexOf('function criarJanela'))), 'nada religa o hide depois');
  const bloco = main.slice(main.indexOf("on('query-session-end'"), main.indexOf('will-navigate'));
  assert.ok(!/preventDefault|setTimeout|hide\(/.test(bloco), 'os handlers de fim de sessao nao podem barrar nem esconder');
  const antes = main.slice(main.indexOf("app.on('before-quit'"));
  assert.ok(antes.indexOf('saindo = true') < antes.indexOf('encerrarTudo()'));
  // "Sair" da bandeja passa pelo before-quit
  assert.match(main, /aoSair:\s*\(\)\s*=>\s*app\.quit\(\)/);
});

test('veioDaJanelaPrincipal: so o quadro principal da janela viva passa (iframe, outra janela, janela destruida e frame nulo caem)', () => {
  const main = ler('src/main/main.js');
  const inicio = main.indexOf('function veioDaJanelaPrincipal');
  const fim = main.indexOf('\n}\n', inicio) + 3;
  const mk = (janelaPrincipal) =>
    new Function('janelaPrincipal', `${main.slice(inicio, fim)}; return veioDaJanelaPrincipal;`)(janelaPrincipal);

  const quadro = {};
  const conteudo = { mainFrame: quadro };
  const janela = { webContents: conteudo, isDestroyed: () => false };
  const confere = mk(janela);
  assert.equal(confere({ sender: conteudo, senderFrame: quadro }), true);
  assert.equal(confere({ sender: conteudo, senderFrame: {} }), false, 'subquadro (iframe)');
  assert.equal(confere({ sender: conteudo, senderFrame: null }), false, 'frame nulo');
  assert.equal(confere({ sender: {}, senderFrame: quadro }), false, 'outra janela');
  assert.equal(mk(null)({ sender: conteudo, senderFrame: quadro }), false, 'sem janela');
  assert.equal(mk({ ...janela, isDestroyed: () => true })({ sender: conteudo, senderFrame: quadro }), false, 'janela destruida');
});

// ---------------------------------------------------------------- prova-api: corpo grande em resposta nao 2xx e cabecalho

function rodarProvaApi(codigoStub, ambiente) {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'tokeneye-revisao2-'));
  try {
    const pastaCredencial = path.join(pasta, 'cred');
    fs.mkdirSync(pastaCredencial);
    fs.copyFileSync(
      path.join(RAIZ, 'fixtures', 'credenciais', 'valida', '.credentials.json'),
      path.join(pastaCredencial, '.credentials.json'),
    );
    const substituto = path.join(pasta, 'fetch-falso.js');
    fs.writeFileSync(substituto, codigoStub);
    return spawnSync(process.execPath, ['--require', substituto, path.join(RAIZ, 'scripts', 'prova-api.js')], {
      env: { ...process.env, CLAUDE_CONFIG_DIR: pastaCredencial, ...ambiente },
      encoding: 'utf8',
      timeout: 20000,
    });
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
}

function semVazamento(r) {
  const saida = r.stdout + '\n' + r.stderr;
  assert.ok(!saida.includes(TOKEN), 'token na saida');
  assert.ok(!/Bearer/i.test(saida), 'cabecalho na saida');
}

test('prova-api: 403 com o token no corpo imprime "erro" e sai com 1, sem vazar', () => {
  const stub = 'globalThis.fetch = async () => new Response(process.env.STUB_CORPO, { status: 403 });';
  const r = rodarProvaApi(stub, { STUB_CORPO: `{"error":"${TOKEN}"}` });
  assert.equal(r.error, undefined);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /HTTP: 403/);
  assert.match(r.stdout, /\(erro\)/);
  semVazamento(r);
});

test('prova-api: content-length declarado enorme nao e lido e nao vaza', () => {
  const stub = 'globalThis.fetch = async () => new Response("{}", { status: 200, headers: { "content-length": "99999999" } });';
  const r = rodarProvaApi(stub, {});
  assert.equal(r.error, undefined);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /corpo grande demais/);
  semVazamento(r);
});

test('prova-api: 500 com corpo sem fim termina (nao fica preso lendo nem segura o processo)', () => {
  const stub = [
    'globalThis.fetch = async () => {',
    '  const pedaco = new TextEncoder().encode("x".repeat(16384));',
    '  const fluxo = new ReadableStream({ pull: async (c) => { await new Promise((r) => setTimeout(r, 1)); c.enqueue(pedaco); } });',
    '  return new Response(fluxo, { status: 500 });',
    '};',
  ].join('\n');
  const r = rodarProvaApi(stub, {});
  assert.equal(r.error, undefined, 'o prova-api travou ou nao saiu');
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /corpo grande demais/);
  semVazamento(r);
});
