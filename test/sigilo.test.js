'use strict';
// Criterio 4: o token da credencial nunca aparece no estado da consulta, no
// payload da tela, nos arquivos gravados, nos logs nem na saida do prova-api.
// Tudo num processo so, sem Electron e sem rede real (fetch falso).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { caminhoCredenciais, lerCredencial } = require('../src/main/credenciais.js');
const { consultarUso } = require('../src/main/clienteUso.js');
const { criarConsultaUso } = require('../src/main/consultaUso.js');
const { criarConfiguracoes } = require('../src/main/configuracoes.js');
const { criarStore } = require('../src/main/store.js');
const { montarPayloadLimites } = require('../src/main/fontesLimites.js');

const RAIZ = path.join(__dirname, '..');
const FIXTURES_CREDENCIAIS = path.join(RAIZ, 'fixtures', 'credenciais');
const TOKEN = JSON.parse(fs.readFileSync(path.join(FIXTURES_CREDENCIAIS, 'valida', '.credentials.json'), 'utf8')).claudeAiOauth.accessToken;
const CORPO_OK = fs.readFileSync(path.join(RAIZ, 'fixtures', 'api-uso', 'ok.json'), 'utf8');

// Relogio falso: os timers so disparam quando o teste manda.
function criarRelogio() {
  let agora = Date.parse('2026-12-07T15:00:00.000Z');
  let pendente = null;
  return {
    agora: () => agora,
    setTimeout: (funcao, espera) => {
      pendente = { funcao, quando: agora + espera };
      return pendente;
    },
    clearTimeout: (timer) => {
      if (timer === pendente) pendente = null;
    },
    disparar() {
      const atual = pendente;
      assert.ok(atual, 'esperava um timer agendado');
      pendente = null;
      agora = atual.quando;
      atual.funcao();
    },
  };
}

const esperarCiclo = () => new Promise((resolver) => setTimeout(resolver, 5));

test('o token nao vaza para estado, payload, arquivos nem logs', async (t) => {
  const pastaConfig = fs.mkdtempSync(path.join(os.tmpdir(), 'tokeneye-sigilo-cred-'));
  const pastaDados = fs.mkdtempSync(path.join(os.tmpdir(), 'tokeneye-sigilo-dados-'));
  fs.copyFileSync(path.join(FIXTURES_CREDENCIAIS, 'valida', '.credentials.json'), path.join(pastaConfig, '.credentials.json'));

  const envAntigo = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = pastaConfig;

  // Captura tudo o que for para o console durante o teste.
  const capturado = [];
  const originais = { log: console.log, error: console.error, warn: console.warn };
  for (const nome of Object.keys(originais)) console[nome] = (...partes) => capturado.push(partes.map(String).join(' '));

  t.after(() => {
    Object.assign(console, originais);
    if (envAntigo === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = envAntigo;
    fs.rmSync(pastaConfig, { recursive: true, force: true });
    fs.rmSync(pastaDados, { recursive: true, force: true });
  });

  const respostas = [
    async () => new Response(CORPO_OK, { status: 200, headers: { 'content-type': 'application/json' } }),
    async () => {
      throw new Error('falhou Authorization: Bearer ' + TOKEN);
    },
    async () => new Response('{"error":"invalid token ' + TOKEN + '"}', { status: 401 }),
  ];
  let chamada = 0;
  const fetchFalso = async (_url, _init) => respostas[Math.min(chamada++, respostas.length - 1)]();

  const store = criarStore(pastaDados);
  const configuracoes = criarConfiguracoes(pastaDados);
  assert.equal(configuracoes.salvar({ intervaloSegundos: 60 }).ok, true);

  const relogio = criarRelogio();
  const erros = [];
  const consulta = criarConsultaUso({
    lerCredencial: () => lerCredencial(caminhoCredenciais(), relogio.agora()),
    consultar: (token) => consultarUso({ token, fetch: fetchFalso, userAgent: 'TokenEye/teste', agora: relogio.agora }),
    obterConfig: () => configuracoes.obter(),
    aoAtualizar: (estado) => {
      if (estado.estado === 'ok') store.registrarLeitura(estado.leitura, 'api', estado.lidoEm);
    },
    relogio,
    registrarErro: (...partes) => {
      erros.push(partes);
      console.error(...partes);
    },
  });

  function conferirSemToken(etapa) {
    const estado = consulta.obterEstado();
    const payload = montarPayloadLimites({
      consulta: estado,
      statusline: null,
      leituras: store.listarLeituras(),
      eventos: [],
      alerta: store.obterAlerta(),
      config: configuracoes.obter(),
      agora: new Date(relogio.agora()),
    });
    assert.ok(!JSON.stringify(estado).includes(TOKEN), `${etapa}: token no estado da consulta`);
    assert.ok(!JSON.stringify(payload).includes(TOKEN), `${etapa}: token no payload da tela`);
    for (const arquivo of fs.readdirSync(pastaDados)) {
      const texto = fs.readFileSync(path.join(pastaDados, arquivo), 'utf8');
      assert.ok(!texto.includes(TOKEN), `${etapa}: token no arquivo ${arquivo}`);
    }
    assert.ok(!JSON.stringify(erros).includes(TOKEN), `${etapa}: token no registrarErro`);
    assert.ok(!capturado.join('\n').includes(TOKEN), `${etapa}: token no console`);
    return estado;
  }

  consulta.iniciar();
  await esperarCiclo();
  assert.equal(conferirSemToken('leitura ok').estado, 'ok');
  assert.ok(fs.existsSync(path.join(pastaDados, 'limites.json')), 'a leitura ok foi gravada no historico');
  assert.ok(fs.existsSync(path.join(pastaDados, 'configuracoes.json')));

  relogio.disparar();
  await esperarCiclo();
  assert.equal(conferirSemToken('fetch rejeitado com o token na mensagem').estado, 'sem-rede');

  relogio.disparar();
  await esperarCiclo();
  assert.equal(conferirSemToken('401 com o token no corpo').estado, 'aguardando-login');

  consulta.parar();
  assert.equal(chamada, 3);
});

test('prova-api com credencial vencida nao mostra o token (sem rede)', () => {
  const resultado = spawnSync(process.execPath, [path.join(RAIZ, 'scripts', 'prova-api.js')], {
    env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(FIXTURES_CREDENCIAIS, 'vencida') },
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.equal(resultado.status, 1);
  assert.match(resultado.stdout, /vencida/);
  assert.ok(!resultado.stdout.includes(TOKEN), 'token no stdout');
  assert.ok(!resultado.stderr.includes(TOKEN), 'token no stderr');
});
