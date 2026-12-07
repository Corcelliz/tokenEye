'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { caminhoCredenciais, lerCredencial } = require('../src/main/credenciais.js');

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'credenciais');
const TOKEN_FALSO = 'token-falso-de-teste-NAO-E-SEGREDO-0001';
const AGORA = Date.parse('2026-12-07T12:00:00.000Z');
const fixture = (nome) => caminhoCredenciais({ CLAUDE_CONFIG_DIR: path.join(FIXTURES, nome) });

test('CLAUDE_CONFIG_DIR tem precedencia sobre ~/.claude; vazio conta como ausente', () => {
  const home = path.join('C:', 'Users', 'exemplo');
  assert.equal(caminhoCredenciais({ CLAUDE_CONFIG_DIR: path.join('D:', 'conf') }, home), path.join('D:', 'conf', '.credentials.json'));
  assert.equal(caminhoCredenciais({}, home), path.join(home, '.claude', '.credentials.json'));
  assert.equal(caminhoCredenciais({ CLAUDE_CONFIG_DIR: '' }, home), path.join(home, '.claude', '.credentials.json'));
  assert.equal(caminhoCredenciais({ CLAUDE_CONFIG_DIR: '   ' }, home), path.join(home, '.claude', '.credentials.json'));
});

test('credencial valida devolve so token e expiraEm (sem refreshToken)', () => {
  const r = lerCredencial(fixture('valida'), AGORA);
  assert.deepEqual(r, { ok: true, token: TOKEN_FALSO, expiraEm: 4102444800000 });
  assert.deepEqual(Object.keys(r).sort(), ['expiraEm', 'ok', 'token']);
  assert.ok(!JSON.stringify(r).includes('refresh'));
});

test('ausente, quebrada, sem token e vencida dao o motivo certo', () => {
  assert.deepEqual(lerCredencial(fixture('nao-existe'), AGORA), { ok: false, motivo: 'ausente' });
  assert.deepEqual(lerCredencial(fixture('quebrada'), AGORA), { ok: false, motivo: 'ilegivel' });
  assert.deepEqual(lerCredencial(fixture('sem-token'), AGORA), { ok: false, motivo: 'sem-token', expiraEm: 4102444800000 });
  const vencida = lerCredencial(fixture('vencida'), AGORA);
  assert.deepEqual(vencida, { ok: false, motivo: 'vencida', expiraEm: 1000000000000 });
  assert.ok(!JSON.stringify(vencida).includes(TOKEN_FALSO), 'credencial vencida nao devolve o token');
});

test('expiresAt em segundos e aceito; vencendo em menos de 1 min conta como vencida; sem expiresAt tenta', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-tokens-cred-'));
  try {
    const arquivo = path.join(pasta, '.credentials.json');
    const gravar = (oauth) => fs.writeFileSync(arquivo, JSON.stringify({ claudeAiOauth: oauth }));

    gravar({ accessToken: TOKEN_FALSO, expiresAt: 4102444800 }); // segundos
    assert.deepEqual(lerCredencial(arquivo, AGORA), { ok: true, token: TOKEN_FALSO, expiraEm: 4102444800000 });

    gravar({ accessToken: TOKEN_FALSO, expiresAt: AGORA + 30 * 1000 });
    assert.equal(lerCredencial(arquivo, AGORA).motivo, 'vencida');

    gravar({ accessToken: TOKEN_FALSO });
    assert.deepEqual(lerCredencial(arquivo, AGORA), { ok: true, token: TOKEN_FALSO, expiraEm: null });

    gravar({ accessToken: '', expiresAt: 4102444800000 });
    assert.equal(lerCredencial(arquivo, AGORA).motivo, 'sem-token');

    fs.writeFileSync(arquivo, JSON.stringify({ outro: {} }));
    assert.equal(lerCredencial(arquivo, AGORA).motivo, 'sem-token');

    fs.writeFileSync(arquivo, '{"claudeAiOauth":{"accessToken":"' + TOKEN_FALSO); // JSON parcial (gravacao em andamento)
    assert.equal(lerCredencial(arquivo, AGORA).motivo, 'ilegivel');

    fs.writeFileSync(arquivo, ' '.repeat(65 * 1024));
    assert.equal(lerCredencial(arquivo, AGORA).motivo, 'ilegivel');
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});
