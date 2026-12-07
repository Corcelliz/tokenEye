'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { criarConfiguracoes, validarParcial, NOME_ARQUIVO } = require('../src/main/configuracoes.js');

const PADRAO = { intervaloSegundos: 120, abrirComWindows: false, consultaRede: true };

function pastaTemporaria() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-tokens-config-'));
}

function escreverArquivo(pasta, conteudo) {
  fs.writeFileSync(path.join(pasta, NOME_ARQUIVO), typeof conteudo === 'string' ? conteudo : JSON.stringify(conteudo), 'utf8');
}

test('sem arquivo: vale o padrao', () => {
  const pasta = pastaTemporaria();
  assert.deepEqual(criarConfiguracoes(pasta).obter(), PADRAO);
  fs.rmSync(pasta, { recursive: true, force: true });
});

test('arquivo corrompido: vale o padrao', () => {
  const pasta = pastaTemporaria();
  escreverArquivo(pasta, '{ isto nao e json');
  assert.deepEqual(criarConfiguracoes(pasta).obter(), PADRAO);
  fs.rmSync(pasta, { recursive: true, force: true });
});

test('salvar grava, rele e nao deixa o .tmp para tras', () => {
  const pasta = pastaTemporaria();
  const config = criarConfiguracoes(pasta);
  const resultado = config.salvar({ intervaloSegundos: 60 });
  assert.deepEqual(resultado, { ok: true, config: { ...PADRAO, intervaloSegundos: 60 } });
  assert.deepEqual(criarConfiguracoes(pasta).obter(), { ...PADRAO, intervaloSegundos: 60 });

  assert.deepEqual(config.salvar({ consultaRede: false, abrirComWindows: true }), {
    ok: true,
    config: { intervaloSegundos: 60, abrirComWindows: true, consultaRede: false },
  });
  assert.deepEqual(fs.readdirSync(pasta), [NOME_ARQUIVO]);
  fs.rmSync(pasta, { recursive: true, force: true });
});

test('intervalo fora da lista, em texto ou de outro tipo e recusado', () => {
  for (const intervaloSegundos of [45, '60', 10, null, true, 120.5, NaN]) {
    const resultado = validarParcial({ intervaloSegundos });
    assert.equal(resultado.ok, false, `deveria recusar ${String(intervaloSegundos)}`);
    assert.equal(typeof resultado.motivo, 'string');
  }
  for (const intervaloSegundos of [30, 60, 120, 300, 600]) {
    assert.deepEqual(validarParcial({ intervaloSegundos }), { ok: true, valores: { intervaloSegundos } });
  }
});

test('chave extra, objeto vazio e entrada que nao e objeto sao recusados', () => {
  assert.equal(validarParcial({ intervaloSegundos: 60, pastaLogs: 'C:/x' }).ok, false);
  assert.equal(validarParcial({}).ok, false);
  assert.equal(validarParcial(null).ok, false);
  assert.equal(validarParcial('intervaloSegundos=60').ok, false);
  assert.equal(validarParcial([60]).ok, false);
});

test('booleanos estritos: "true", 1 e null sao recusados', () => {
  for (const valor of ['true', 1, null]) {
    assert.equal(validarParcial({ consultaRede: valor }).ok, false);
    assert.equal(validarParcial({ abrirComWindows: valor }).ok, false);
  }
  assert.deepEqual(validarParcial({ consultaRede: false }), { ok: true, valores: { consultaRede: false } });
});

test('salvar com valor invalido nao grava nada', () => {
  const pasta = pastaTemporaria();
  const config = criarConfiguracoes(pasta);
  assert.equal(config.salvar({ intervaloSegundos: 45 }).ok, false);
  assert.equal(fs.existsSync(path.join(pasta, NOME_ARQUIVO)), false);
  fs.rmSync(pasta, { recursive: true, force: true });
});

test('do arquivo: 45 e aceito (editado a mao), 10 e 4000 voltam ao padrao, tipo errado volta ao padrao', () => {
  const pasta = pastaTemporaria();
  escreverArquivo(pasta, { versao: 1, intervaloSegundos: 45, abrirComWindows: true, consultaRede: false });
  assert.deepEqual(criarConfiguracoes(pasta).obter(), { intervaloSegundos: 45, abrirComWindows: true, consultaRede: false });

  escreverArquivo(pasta, { intervaloSegundos: 10, abrirComWindows: 'sim' });
  assert.deepEqual(criarConfiguracoes(pasta).obter(), PADRAO);

  escreverArquivo(pasta, { intervaloSegundos: 4000 });
  assert.deepEqual(criarConfiguracoes(pasta).obter(), PADRAO);
  fs.rmSync(pasta, { recursive: true, force: true });
});
