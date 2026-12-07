'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { criarConsultaUso, esperaRecuo, esperaLimitado } = require('../src/main/consultaUso.js');
const { lerCredencial } = require('../src/main/credenciais.js');

const INICIO = Date.parse('2026-12-07T12:00:00.000Z');
const TOKEN = 'token-falso-de-teste-NAO-E-SEGREDO-0001';
const MIN = 60 * 1000;
const LEITURA = {
  sessao: { percentual: 36, reiniciaEm: '2026-12-07T18:00:00.000Z' },
  semana: { percentual: 66, reiniciaEm: '2026-12-11T07:00:00.000Z' },
};
const OK = { tipo: 'ok', leitura: LEITURA, lidoEm: '2026-12-07T12:00:00.000Z' };
const CREDENCIAL_OK = { ok: true, token: TOKEN, expiraEm: 4102444800000 };

// Deixa as promessas pendentes (o await do consultar) terminarem.
const esvaziar = () => new Promise((resolver) => setImmediate(resolver));

// Relogio falso: setTimeout so dispara quando o teste avanca o tempo.
function criarRelogio() {
  let agora = INICIO;
  let sequencia = 0;
  const timers = new Map();
  return {
    agora: () => agora,
    setTimeout: (fn, ms) => {
      sequencia += 1;
      timers.set(sequencia, { fn, em: agora + ms });
      return sequencia;
    },
    clearTimeout: (id) => timers.delete(id),
    /** Esperas pendentes, em ms a partir de agora. */
    pendentes: () => [...timers.values()].map((t) => t.em - agora),
    async avancar(ms) {
      const alvo = agora + ms;
      for (;;) {
        const vencido = [...timers.entries()].filter(([, t]) => t.em <= alvo).sort((a, b) => a[1].em - b[1].em)[0];
        if (!vencido) break;
        timers.delete(vencido[0]);
        agora = vencido[1].em;
        vencido[1].fn();
        await esvaziar();
      }
      agora = alvo;
      await esvaziar();
    },
  };
}

// Monta a consulta com dependencias falsas. "respostas" e consumida em ordem;
// a ultima se repete.
function montar({ respostas = [OK], credencial = () => CREDENCIAL_OK, config = { intervaloSegundos: 120, consultaRede: true } } = {}) {
  const relogio = criarRelogio();
  const chamadas = [];
  const estados = [];
  const erros = [];
  const cfg = { abrirComWindows: false, ...config };
  const consulta = criarConsultaUso({
    lerCredencial: credencial,
    consultar: async (token) => {
      chamadas.push(token);
      return respostas.length > 1 ? respostas.shift() : respostas[0];
    },
    obterConfig: () => ({ ...cfg }),
    aoAtualizar: (estado) => estados.push(estado),
    relogio,
    registrarErro: (...partes) => erros.push(partes),
  });
  return { consulta, relogio, chamadas, estados, erros, cfg };
}

test('a primeira leitura sai no iniciar e a segunda depois do intervalo', async () => {
  const { consulta, relogio, chamadas } = montar();
  consulta.iniciar();
  await esvaziar();
  assert.equal(chamadas.length, 1);
  assert.equal(consulta.obterEstado().estado, 'ok');
  assert.deepEqual(consulta.obterEstado().leitura, LEITURA);
  assert.equal(consulta.obterEstado().proximaEm, new Date(INICIO + 2 * MIN).toISOString());

  await relogio.avancar(2 * MIN - 1);
  assert.equal(chamadas.length, 1);
  await relogio.avancar(1);
  assert.equal(chamadas.length, 2);
  consulta.parar();
  assert.deepEqual(relogio.pendentes(), []);
});

test('o recuo dobra a cada falha, para em 30 min e zera no ok', async () => {
  const falha = { tipo: 'erro', status: 500 };
  const { consulta, relogio, chamadas } = montar({ respostas: [falha, falha, falha, falha, falha, falha, OK] });
  consulta.iniciar();
  await esvaziar();
  const esperas = [];
  for (let i = 0; i < 6; i += 1) {
    esperas.push(relogio.pendentes()[0]);
    assert.equal(consulta.obterEstado().estado, 'erro');
    await relogio.avancar(relogio.pendentes()[0]);
  }
  assert.deepEqual(esperas, [4 * MIN, 8 * MIN, 16 * MIN, 30 * MIN, 30 * MIN, 30 * MIN]);
  assert.equal(chamadas.length, 7);
  assert.equal(consulta.obterEstado().estado, 'ok');
  assert.equal(consulta.obterEstado().falhasSeguidas, 0);
  assert.deepEqual(relogio.pendentes(), [2 * MIN]);
  consulta.parar();
});

test('esperaRecuo e esperaLimitado: Retry-After com piso no intervalo e teto de 60 min', () => {
  assert.equal(esperaRecuo(2 * MIN, 1), 4 * MIN);
  assert.equal(esperaRecuo(30 * 1000, 10), 16 * MIN); // expoente para em 5
  assert.equal(esperaLimitado(2 * MIN, 0, 1), 2 * MIN);
  assert.equal(esperaLimitado(2 * MIN, -5, 1), 2 * MIN);
  assert.equal(esperaLimitado(2 * MIN, 10 * MIN, 1), 10 * MIN);
  assert.equal(esperaLimitado(2 * MIN, 999999 * 1000, 1), 60 * MIN);
  assert.equal(esperaLimitado(2 * MIN, null, 1), 4 * MIN);
});

test('429 respeita o Retry-After e lerAgora e ignorado enquanto ele manda esperar', async () => {
  const { consulta, relogio, chamadas } = montar({ respostas: [{ tipo: 'limitado', status: 429, retryAfterMs: 10 * MIN }, OK] });
  consulta.iniciar();
  await esvaziar();
  assert.equal(consulta.obterEstado().estado, 'limitado');
  assert.deepEqual(relogio.pendentes(), [10 * MIN]);

  await relogio.avancar(5 * MIN);
  consulta.lerAgora('retomada');
  await esvaziar();
  assert.equal(chamadas.length, 1);

  await relogio.avancar(5 * MIN);
  assert.equal(chamadas.length, 2);
  assert.equal(consulta.obterEstado().estado, 'ok');
  consulta.parar();
});

test('lerAgora e ignorado com consulta no ar e a menos de 30 s da ultima chamada', async () => {
  const relogio = criarRelogio();
  let liberar;
  let chamadas = 0;
  const consulta = criarConsultaUso({
    lerCredencial: () => CREDENCIAL_OK,
    consultar: () => {
      chamadas += 1;
      return new Promise((resolver) => {
        liberar = () => resolver(OK);
      });
    },
    obterConfig: () => ({ intervaloSegundos: 120, abrirComWindows: false, consultaRede: true }),
    aoAtualizar: () => {},
    relogio,
    registrarErro: () => {},
  });
  consulta.iniciar();
  consulta.lerAgora('retomada');
  consulta.lerAgora('rede'); // resume e rede voltando juntos: uma chamada so
  assert.equal(chamadas, 1);
  liberar();
  await esvaziar();

  await relogio.avancar(29 * 1000);
  consulta.lerAgora('retomada');
  assert.equal(chamadas, 1);

  await relogio.avancar(1000);
  consulta.lerAgora('retomada');
  assert.equal(chamadas, 2);
  liberar();
  await esvaziar();
  assert.deepEqual(relogio.pendentes(), [2 * MIN]);
  consulta.parar();
});

test('credencial vencida: aguardando-login sem chamar o consultar, so relendo o arquivo', async () => {
  let leituras = 0;
  const { consulta, relogio, chamadas } = montar({
    credencial: () => {
      leituras += 1;
      return { ok: false, motivo: 'vencida', expiraEm: 1000000000000 };
    },
  });
  consulta.iniciar();
  await esvaziar();
  await relogio.avancar(2 * MIN);
  assert.equal(chamadas.length, 0);
  assert.equal(leituras, 2);
  assert.equal(consulta.obterEstado().estado, 'aguardando-login');
  assert.deepEqual(relogio.pendentes(), [2 * MIN]);
  consulta.parar();
});

test('trocar o arquivo para uma credencial valida volta a ok no proximo ciclo (arquivo real)', async () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-tokens-consulta-'));
  const raiz = path.join(__dirname, '..', 'fixtures', 'credenciais');
  const destino = path.join(pasta, '.credentials.json');
  fs.copyFileSync(path.join(raiz, 'vencida', '.credentials.json'), destino);

  const { consulta, relogio, chamadas } = montar({ credencial: () => lerCredencial(destino, relogio.agora()) });
  consulta.iniciar();
  await esvaziar();
  assert.equal(consulta.obterEstado().estado, 'aguardando-login');
  assert.equal(chamadas.length, 0);

  fs.copyFileSync(path.join(raiz, 'valida', '.credentials.json'), destino);
  await relogio.avancar(2 * MIN);
  assert.equal(consulta.obterEstado().estado, 'ok');
  assert.deepEqual(chamadas, [TOKEN]);
  consulta.parar();
  fs.rmSync(pasta, { recursive: true, force: true });
});

test('401 nao volta a chamar a API ate o expiresAt mudar', async () => {
  let credencial = { ok: true, token: TOKEN, expiraEm: 4102444800000 };
  const { consulta, relogio, chamadas } = montar({
    respostas: [{ tipo: 'nao-autorizado', status: 401 }, OK],
    credencial: () => credencial,
  });
  consulta.iniciar();
  await esvaziar();
  assert.equal(consulta.obterEstado().estado, 'aguardando-login');

  await relogio.avancar(2 * MIN);
  await relogio.avancar(2 * MIN);
  assert.equal(chamadas.length, 1);
  assert.equal(consulta.obterEstado().estado, 'aguardando-login');

  credencial = { ok: true, token: TOKEN, expiraEm: 4102444900000 }; // o Claude Code renovou
  await relogio.avancar(2 * MIN);
  assert.equal(chamadas.length, 2);
  assert.equal(consulta.obterEstado().estado, 'ok');
  consulta.parar();
});

test('consultaRede=false: estado desligada, sem timer, sem chamada e sem ler a credencial', async () => {
  let leituras = 0;
  const { consulta, relogio, chamadas, cfg } = montar({
    config: { intervaloSegundos: 120, consultaRede: false },
    credencial: () => {
      leituras += 1;
      return CREDENCIAL_OK;
    },
  });
  consulta.iniciar();
  await esvaziar();
  assert.equal(consulta.obterEstado().estado, 'desligada');
  assert.deepEqual(relogio.pendentes(), []);
  await relogio.avancar(60 * MIN);
  assert.equal(chamadas.length, 0);
  assert.equal(leituras, 0);

  cfg.consultaRede = true; // ligar a rede dispara leitura imediata
  consulta.aoMudarConfig();
  await esvaziar();
  assert.equal(chamadas.length, 1);
  assert.equal(consulta.obterEstado().estado, 'ok');

  cfg.consultaRede = false; // desligar para o timer
  consulta.aoMudarConfig();
  assert.equal(consulta.obterEstado().estado, 'desligada');
  assert.deepEqual(relogio.pendentes(), []);
  consulta.parar();
});

test('aoMudarConfig sem mudanca nao consulta; intervalo novo reagenda', async () => {
  const { consulta, relogio, chamadas, cfg } = montar();
  consulta.iniciar();
  await esvaziar();
  consulta.aoMudarConfig();
  await esvaziar();
  assert.equal(chamadas.length, 1);
  assert.deepEqual(relogio.pendentes(), [2 * MIN]);

  cfg.intervaloSegundos = 600;
  consulta.aoMudarConfig();
  assert.deepEqual(relogio.pendentes(), [10 * MIN]);
  consulta.parar();
});

test('a leitura antiga e mantida quando a consulta falha', async () => {
  const { consulta, relogio } = montar({ respostas: [OK, { tipo: 'sem-rede' }, { tipo: 'formato-desconhecido', status: 200 }] });
  consulta.iniciar();
  await esvaziar();
  await relogio.avancar(2 * MIN);
  assert.equal(consulta.obterEstado().estado, 'sem-rede');
  assert.deepEqual(consulta.obterEstado().leitura, LEITURA);
  assert.equal(consulta.obterEstado().lidoEm, OK.lidoEm);

  await relogio.avancar(relogio.pendentes()[0]);
  assert.equal(consulta.obterEstado().estado, 'formato-desconhecido');
  assert.deepEqual(consulta.obterEstado().leitura, LEITURA);
  assert.equal(consulta.obterEstado().falhasSeguidas, 2);
  consulta.parar();
});

test('registrarErro, aoAtualizar e o estado nunca recebem o token', async () => {
  const respostas = [{ tipo: 'sem-rede' }, { tipo: 'limitado', status: 429, retryAfterMs: null }, { tipo: 'nao-autorizado', status: 401 }];
  const { consulta, relogio, estados, erros, chamadas } = montar({ respostas: [...respostas, OK] });
  consulta.iniciar();
  await esvaziar();
  for (let i = 0; i < 3; i += 1) await relogio.avancar(relogio.pendentes()[0]);
  assert.equal(chamadas.length, 3); // a 4a volta nao chama: mesma credencial recusada pelo 401
  assert.equal(erros.length, 3);
  const tudo = JSON.stringify([erros, estados, consulta.obterEstado()]);
  assert.equal(tudo.includes(TOKEN), false);
  consulta.parar();
});

test('consultar que lanca nao derruba o ciclo e o erro cru nao vai para o log', async () => {
  const relogio = criarRelogio();
  const erros = [];
  const consulta = criarConsultaUso({
    lerCredencial: () => CREDENCIAL_OK,
    consultar: async () => {
      throw new Error('falhou Authorization: Bearer ' + TOKEN);
    },
    obterConfig: () => ({ intervaloSegundos: 120, abrirComWindows: false, consultaRede: true }),
    aoAtualizar: () => {},
    relogio,
    registrarErro: (...partes) => erros.push(partes),
  });
  consulta.iniciar();
  await esvaziar();
  assert.equal(consulta.obterEstado().estado, 'erro');
  assert.deepEqual(relogio.pendentes(), [4 * MIN]);
  assert.equal(JSON.stringify(erros).includes(TOKEN), false);
  consulta.parar();
});
