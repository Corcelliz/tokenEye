'use strict';
// Testes do revisor (rodada 1 da v3): conferem pontos que os testes do coder nao
// cobriam. Sem Electron e sem rede real (fetch falso; o prova-api roda com um
// fetch trocado por --require). Tudo com dados ficticios.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { consultarUso } = require('../src/main/clienteUso.js');
const { montarPayloadLimites } = require('../src/main/fontesLimites.js');

const RAIZ = path.join(__dirname, '..');
const ler = (relativo) => fs.readFileSync(path.join(RAIZ, relativo), 'utf8');
const TOKEN = JSON.parse(ler('fixtures/credenciais/valida/.credentials.json')).claudeAiOauth.accessToken;

// ---------------------------------------------------------------- empacotamento

test('package.json: "files" so empacota src e package.json (sem test, fixtures, scripts, docs, .dev-team)', () => {
  const pacote = JSON.parse(ler('package.json'));
  const positivos = pacote.build.files.filter((padrao) => !padrao.startsWith('!'));
  assert.deepEqual(positivos.sort(), ['package.json', 'src/**/*']);
  const texto = JSON.stringify(pacote.build.files);
  for (const proibido of ['test', 'fixtures', 'scripts', 'docs', '.dev-team', 'dist', '.claude']) {
    assert.ok(!positivos.some((padrao) => padrao.startsWith(proibido)), `files inclui ${proibido}: ${texto}`);
  }
  assert.equal(pacote.name, 'dashboard-tokens', 'o name define a pasta de dados padrao do Electron');
});

test('pasta de dados continua %APPDATA%\\dashboard-tokens (main e statusline concordam)', () => {
  const main = ler('src/main/main.js');
  assert.match(main, /app\.setPath\(\s*'userData'\s*,\s*path\.join\(app\.getPath\('appData'\)\s*,\s*'dashboard-tokens'\)\s*\)/);
  const { pastaDadosPadrao } = require('../src/main/limitesAuto.js');
  const anterior = process.env.APPDATA;
  process.env.APPDATA = path.join(os.tmpdir(), 'appdata-ficticio');
  try {
    assert.equal(pastaDadosPadrao(), path.join(process.env.APPDATA, 'dashboard-tokens'));
  } finally {
    if (anterior === undefined) delete process.env.APPDATA;
    else process.env.APPDATA = anterior;
  }
});

// ---------------------------------------------------------------- superficie de IPC

test('IPC: so os canais previstos, em main e preload, e nenhum aceita numero de limite', () => {
  const main = ler('src/main/main.js');
  const preload = ler('src/main/preload.js');
  const canais = (texto, regex) => [...texto.matchAll(regex)].map((m) => m[1]).sort();

  assert.deepEqual(canais(main, /ipcMain\.(?:handle|on|once)\(\s*'([^']+)'/g), [
    'config:obter',
    'config:salvar',
    'limites:obter',
    'tokens:getSummary',
  ]);
  assert.deepEqual(canais(main, /webContents\.send\(\s*'([^']+)'/g), ['limites:update', 'tokens:update']);
  assert.deepEqual(canais(preload, /ipcRenderer\.invoke\(\s*'([^']+)'/g), [
    'config:obter',
    'config:salvar',
    'limites:obter',
    'tokens:getSummary',
  ]);
  assert.deepEqual(canais(preload, /ipcRenderer\.on\(\s*'([^']+)'/g), ['limites:update', 'tokens:update']);
  assert.ok(!/ipcRenderer\.send(Sync)?\(/.test(preload), 'preload nao pode ter send/sendSync');

  const expostas = [...preload.matchAll(/^\s{2}(\w+):\s/gm)].map((m) => m[1]).sort();
  assert.deepEqual(expostas, ['getConfig', 'getLimits', 'getSummary', 'onLimitsUpdate', 'onUpdate', 'saveConfig']);
});

// ---------------------------------------------------------------- bandeja e encerramento (estatico)

test('fechar a janela esconde; Sair marca saindo e encerra; window-all-closed nao sai fora do modo de teste', () => {
  const main = ler('src/main/main.js');
  assert.match(
    main,
    /janelaPrincipal\.on\('close',\s*\(evento\)\s*=>\s*\{\s*if \(saindo \|\| MODO_TESTE\) return;\s*evento\.preventDefault\(\);\s*janelaPrincipal\.hide\(\);/,
  );
  assert.match(main, /app\.on\('before-quit',\s*\(\)\s*=>\s*\{\s*saindo = true;\s*encerrarTudo\(\);/);
  assert.match(main, /aoSair:\s*\(\)\s*=>\s*app\.quit\(\)/);
  assert.match(main, /app\.on\('window-all-closed',\s*\(\)\s*=>\s*\{\s*if \(MODO_TESTE\) app\.quit\(\);/);
  assert.match(main, /MODO_TESTE \|\| app\.requestSingleInstanceLock\(\)/);
  // encerrarTudo precisa parar o ciclo de consulta e destruir a bandeja.
  const encerrar = main.slice(main.indexOf('function encerrarTudo'), main.indexOf('function iniciarApp'));
  assert.match(encerrar, /consultaUso\.parar\(\)/);
  assert.match(encerrar, /bandeja\.destroy\(\)/);
});

test('desligamento do Windows libera o fechar; config:salvar confere o remetente', () => {
  const main = ler('src/main/main.js');
  assert.match(main, /janelaPrincipal\.on\('query-session-end',\s*\(\)\s*=>\s*\{\s*saindo = true;/);
  assert.match(main, /janelaPrincipal\.on\('session-end',\s*\(\)\s*=>\s*\{\s*saindo = true;\s*app\.quit\(\);/);
  assert.match(
    main,
    /ipcMain\.handle\('config:salvar',\s*\(evento, parcial\)\s*=>\s*\{\s*if \(!veioDaJanelaPrincipal\(evento\)\) return \{ ok: false/,
  );
  const conferir = main.slice(main.indexOf('function veioDaJanelaPrincipal'), main.indexOf("ipcMain.handle('config:salvar'"));
  assert.match(conferir, /evento\.sender === janelaPrincipal\.webContents/);
  assert.match(conferir, /evento\.senderFrame === janelaPrincipal\.webContents\.mainFrame/);
});

// ---------------------------------------------------------------- cliente: carga e redirecionamento

test('clienteUso: nao segue redirecionamento (o cabecalho Authorization nao pode ir para outro host)', async () => {
  let init;
  const buscar = async (_url, opcoes) => {
    init = opcoes;
    return new Response('{}', { status: 200 });
  };
  await consultarUso({ token: TOKEN, fetch: buscar, userAgent: 'TokenEye/teste' });
  assert.equal(init.redirect, 'error');
  assert.ok(init.signal, 'precisa de signal para o timeout');
  assert.ok(!('credentials' in init) || init.credentials !== 'include');
});

// ---------------------------------------------------------------- resposta hostil ate a tela

test('resposta hostil da API: campos extras e texto nao chegam ao payload da tela', async () => {
  const corpo = JSON.stringify({
    five_hour: { utilization: 50, resets_at: '2026-12-07T18:00:00Z', html: '<img src=x onerror=alert(1)>', outro: { a: 1 } },
    seven_day: { utilization: 130, resets_at: '<script>alert(2)</script>' },
    evil: '<script>alert(3)</script>',
    __proto__: { polui: true },
  });
  const resposta = await consultarUso({
    token: TOKEN,
    fetch: async () => new Response(corpo, { status: 200 }),
    userAgent: 'TokenEye/teste',
    agora: () => Date.parse('2026-12-07T15:00:00Z'),
  });
  assert.equal(resposta.tipo, 'ok');
  const payload = montarPayloadLimites({
    consulta: {
      estado: 'ok',
      leitura: resposta.leitura,
      lidoEm: resposta.lidoEm,
      ultimaTentativaEm: resposta.lidoEm,
      proximaEm: null,
      falhasSeguidas: 0,
    },
    statusline: null,
    leituras: [],
    eventos: [],
    alerta: { atencao: 80, critico: 95 },
    config: { intervaloSegundos: 120 },
    agora: new Date('2026-12-07T15:01:00Z'),
  });
  const json = JSON.stringify(payload);
  for (const proibido of ['<img', '<script', 'onerror', 'evil', 'polui', 'outro'])
    assert.ok(!json.includes(proibido), `payload contem ${proibido}`);
  assert.deepEqual(Object.keys(payload.sessao).sort(), ['estado', 'lidoEm', 'origem', 'percentual', 'reiniciaEm']);
  assert.equal(payload.semana.percentual, 100);
  assert.equal(payload.semana.reiniciaEm, null);
  assert.deepEqual(Object.keys(payload).sort(), ['alerta', 'consulta', 'historico', 'semana', 'sessao']);
  assert.deepEqual(Object.keys(payload.consulta).sort(), ['estado', 'lidoEm', 'proximaEm', 'ultimaTentativaEm']);
});

// ---------------------------------------------------------------- prova-api com fetch trocado

function rodarProvaApi(ambiente) {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'tokeneye-revisao-'));
  try {
    const pastaCredencial = path.join(pasta, 'cred');
    fs.mkdirSync(pastaCredencial);
    fs.copyFileSync(
      path.join(RAIZ, 'fixtures', 'credenciais', 'valida', '.credentials.json'),
      path.join(pastaCredencial, '.credentials.json'),
    );
    const substituto = path.join(pasta, 'fetch-falso.js');
    fs.writeFileSync(
      substituto,
      [
        'globalThis.fetch = async () => {',
        '  if (process.env.STUB_REJEITA) throw new Error(process.env.STUB_REJEITA);',
        '  if (process.env.STUB_INFINITO) {',
        '    const pedaco = new TextEncoder().encode("x".repeat(16384));',
        '    const espera = () => new Promise((r) => setTimeout(r, 1));',
        '    const fluxo = new ReadableStream({ pull: async (c) => { await espera(); c.enqueue(pedaco); } });',
        '    return new Response(fluxo, { status: 200 });',
        '  }',
        '  return new Response(process.env.STUB_CORPO, { status: Number(process.env.STUB_STATUS || 200) });',
        '};',
      ].join('\n'),
    );
    return spawnSync(process.execPath, ['--require', substituto, path.join(RAIZ, 'scripts', 'prova-api.js')], {
      env: { ...process.env, CLAUDE_CONFIG_DIR: pastaCredencial, ...ambiente },
      encoding: 'utf8',
      timeout: 20000,
    });
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
}

function semVazamento(resultado, extras = []) {
  const saida = resultado.stdout + '\n' + resultado.stderr;
  assert.ok(!saida.includes(TOKEN), 'token na saida do prova-api');
  assert.ok(!/Bearer/i.test(saida), 'cabecalho Authorization na saida');
  for (const trecho of extras) assert.ok(!saida.includes(trecho), `trecho bruto na saida: ${trecho}`);
}

test('prova-api: resposta boa imprime so percentuais e nomes de campo (nunca o corpo nem o token)', () => {
  const corpo = JSON.stringify({
    five_hour: { utilization: 36, resets_at: '2026-12-07T18:00:00Z' },
    seven_day: { utilization: 66, resets_at: null },
    extra_usage: { is_enabled: false, nota: 'SEGREDO-DO-CORPO <script>x</script>' },
    nota: TOKEN,
  });
  const r = rodarProvaApi({ STUB_CORPO: corpo, STUB_STATUS: '200' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Sess.o \(5 h\): 36%/);
  assert.match(r.stdout, /Semana \(7 d\): 66%/);
  assert.match(r.stdout, /HTTP: 200/);
  semVazamento(r, ['SEGREDO-DO-CORPO', '<script', 'is_enabled', '"utilization"']);
});

test('prova-api: 500 com corpo que ecoa o token, HTML 200 e fetch que rejeita com o token nao vazam', () => {
  const casos = [
    { STUB_CORPO: `{"error":"falhou com ${TOKEN}"}`, STUB_STATUS: '500' },
    { STUB_CORPO: `<html>Just a moment... ${TOKEN}</html>`, STUB_STATUS: '200' },
    { STUB_REJEITA: `connect falhou, Authorization: Bearer ${TOKEN}` },
  ];
  for (const ambiente of casos) {
    const r = rodarProvaApi(ambiente);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    semVazamento(r, ['Just a moment', 'connect falhou']);
  }
});

test('prova-api: corpo sem fim e lido so ate o limite de 64 KB (nao trava nem carrega tudo)', () => {
  const r = rodarProvaApi({ STUB_INFINITO: '1' });
  assert.equal(r.error, undefined, 'o prova-api travou lendo o corpo');
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /corpo grande demais/);
  assert.match(r.stdout, /formato-desconhecido/);
  semVazamento(r);
});

// ---------------------------------------------------------------- defeito #1 da rodada 1 (corrigido)

test('linha de status: reiniciaEm/lidoEm invalidos nao chegam a tela como texto livre', () => {
  const montar = (statusline) =>
    montarPayloadLimites({
      consulta: null,
      statusline,
      leituras: [],
      eventos: [],
      alerta: { atencao: 80, critico: 95 },
      config: { intervaloSegundos: 120 },
      agora: new Date('2026-12-07T15:01:00Z'),
    });

  const payload = montar({
    atualizadoEm: '2026-12-07T15:00:00.000Z',
    sessao: { percentual: 40, reiniciaEm: '<img src=x onerror=alert(1)>', atualizadoEm: '2026-12-07T15:00:00.000Z' },
    semana: null,
  });
  assert.ok(payload.sessao, 'a leitura com lidoEm valido continua aparecendo');
  assert.equal(payload.sessao.reiniciaEm, null);
  assert.equal(payload.sessao.lidoEm, '2026-12-07T15:00:00.000Z');

  const semData = montar({
    atualizadoEm: 'ontem <script>',
    sessao: { percentual: 40, reiniciaEm: null, atualizadoEm: 'nao e data' },
    semana: null,
  });
  assert.equal(semData.sessao, null, 'sem lidoEm valido a leitura da linha de status e descartada');
  assert.ok(!JSON.stringify([payload, semData]).includes('<'), 'nenhum texto bruto no payload');
});
