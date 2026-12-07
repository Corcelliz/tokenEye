'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { criarStore } = require('../src/main/store.js');

function pastaTemporaria() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-tokens-store-'));
}

const LEITURA = {
  sessao: { percentual: 36, reiniciaEm: '2026-11-14T03:30:00.000Z' },
  semana: { percentual: 66, reiniciaEm: '2026-11-15T07:00:00.000Z' },
};

test('sem arquivo ainda: nenhuma leitura e alerta padrao 80/95', () => {
  const pasta = pastaTemporaria();
  const store = criarStore(pasta);
  assert.deepEqual(store.listarLeituras(), []);
  assert.deepEqual(store.obterAlerta(), { atencao: 80, critico: 95 });
  fs.rmSync(pasta, { recursive: true, force: true });
});

test('registra a leitura automatica com origem e devolve uma linha por bloco', () => {
  const pasta = pastaTemporaria();
  const store = criarStore(pasta);

  assert.equal(store.registrarLeitura(LEITURA, 'api', '2026-11-13T21:00:00.000Z'), true);
  assert.equal(
    store.registrarLeitura({ sessao: { percentual: 50, reiniciaEm: null }, semana: null }, 'statusline', '2026-11-13T22:00:00.000Z'),
    true,
  );

  assert.deepEqual(store.listarLeituras(), [
    { nome: 'sessao', percentual: 36, reiniciaEm: '2026-11-14T03:30:00.000Z', lidoEm: '2026-11-13T21:00:00.000Z', origem: 'api' },
    { nome: 'semana', percentual: 66, reiniciaEm: '2026-11-15T07:00:00.000Z', lidoEm: '2026-11-13T21:00:00.000Z', origem: 'api' },
    { nome: 'sessao', percentual: 50, reiniciaEm: null, lidoEm: '2026-11-13T22:00:00.000Z', origem: 'statusline' },
  ]);

  // O historico fica no arquivo, e uma nova instancia le o mesmo resultado.
  const arquivo = JSON.parse(fs.readFileSync(path.join(pasta, 'limites.json'), 'utf8'));
  assert.equal(arquivo.leituras.length, 2);
  assert.deepEqual(arquivo.leituras[0], { lidoEm: '2026-11-13T21:00:00.000Z', origem: 'api', ...LEITURA });
  assert.deepEqual(criarStore(pasta).listarLeituras(), store.listarLeituras());
  assert.ok(!fs.existsSync(path.join(pasta, 'limites.json.tmp')), 'gravacao atomica nao deixa o .tmp');
  fs.rmSync(pasta, { recursive: true, force: true });
});

test('deduplica: mesmos percentuais da mesma origem em menos de 30 min nao sao gravados de novo', () => {
  const pasta = pastaTemporaria();
  const store = criarStore(pasta);
  assert.equal(store.registrarLeitura(LEITURA, 'api', '2026-11-13T21:00:00.000Z'), true);
  assert.equal(store.registrarLeitura(LEITURA, 'api', '2026-11-13T21:02:00.000Z'), false); // igual, 2 min depois
  assert.equal(store.registrarLeitura(LEITURA, 'statusline', '2026-11-13T21:03:00.000Z'), true); // outra origem
  assert.equal(store.registrarLeitura(LEITURA, 'api', '2026-11-13T21:31:00.000Z'), true); // igual, mas 31 min depois
  const mudou = { ...LEITURA, sessao: { percentual: 37, reiniciaEm: LEITURA.sessao.reiniciaEm } };
  assert.equal(store.registrarLeitura(mudou, 'api', '2026-11-13T21:33:00.000Z'), true); // percentual mudou: grava
  assert.equal(store.registrarLeitura(mudou, 'api', '2026-11-13T21:33:00.000Z'), false); // mesmo horario
  assert.equal(store.listarLeituras().length, 8);
  fs.rmSync(pasta, { recursive: true, force: true });
});

test('leitura vazia, percentual invalido ou data invalida nao sao gravados', () => {
  const pasta = pastaTemporaria();
  const store = criarStore(pasta);
  assert.equal(store.registrarLeitura({ sessao: null, semana: null }, 'api', '2026-11-13T21:00:00.000Z'), false);
  assert.equal(store.registrarLeitura({ sessao: { percentual: '36' }, semana: null }, 'api', '2026-11-13T21:00:00.000Z'), false);
  assert.equal(store.registrarLeitura(LEITURA, 'api', 'nao-e-data'), false);
  assert.ok(!fs.existsSync(path.join(pasta, 'limites.json')));
  fs.rmSync(pasta, { recursive: true, force: true });
});

test('leituras antigas da v1 (sem origem, com "reinicia" texto) seguem no historico como manual-antigo', () => {
  const pasta = pastaTemporaria();
  fs.writeFileSync(
    path.join(pasta, 'limites.json'),
    JSON.stringify({
      versao: 1,
      alerta: { atencao: 80, critico: 95 },
      leituras: [{ lidoEm: '2026-11-09T23:40:00.000Z', sessao: { percentual: 36, reinicia: 'sáb., 00:30' } }],
    }),
  );
  const store = criarStore(pasta);
  assert.deepEqual(store.listarLeituras(), [
    { nome: 'sessao', percentual: 36, reiniciaEm: null, lidoEm: '2026-11-09T23:40:00.000Z', origem: 'manual-antigo' },
  ]);
  // Uma leitura nova nao apaga a antiga.
  store.registrarLeitura(LEITURA, 'api', '2026-11-13T21:00:00.000Z');
  assert.equal(store.listarLeituras().length, 3);
  fs.rmSync(pasta, { recursive: true, force: true });
});

test('respeita o alerta editado a mao no arquivo', () => {
  const pasta = pastaTemporaria();
  fs.writeFileSync(path.join(pasta, 'limites.json'), JSON.stringify({ alerta: { atencao: 70 }, leituras: [] }));
  const store = criarStore(pasta);
  assert.deepEqual(store.obterAlerta(), { atencao: 70, critico: 95 });
  store.registrarLeitura(LEITURA, 'api', '2026-11-13T21:00:00.000Z');
  assert.deepEqual(criarStore(pasta).obterAlerta(), { atencao: 70, critico: 95 }, 'gravar nao perde o alerta editado');
  fs.rmSync(pasta, { recursive: true, force: true });
});

test('arquivo corrompido nao quebra o app: comeca do zero', () => {
  const pasta = pastaTemporaria();
  fs.writeFileSync(path.join(pasta, 'limites.json'), '{ isto nao e json');
  const store = criarStore(pasta);
  assert.deepEqual(store.listarLeituras(), []);
  assert.equal(
    store.registrarLeitura({ sessao: null, semana: { percentual: 10, reiniciaEm: null } }, 'api', '2026-11-13T21:00:00.000Z'),
    true,
  );
  assert.equal(store.listarLeituras()[0].percentual, 10);
  fs.rmSync(pasta, { recursive: true, force: true });
});
