'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { copiarComDatasRelativas, deslocarTimestamps, maiorTimestamp } = require('../scripts/fixturesRelativas');

const linha = (ts) => `{"type":"assistant","timestamp":"${ts}","message":{"id":"m"}}`;

test('deslocarTimestamps soma o delta e preserva o resto da linha', () => {
  const saida = deslocarTimestamps(linha('2026-01-01T00:00:00.000Z'), 3600 * 1000);
  assert.equal(saida, linha('2026-01-01T01:00:00.000Z'));
});

test('copiarComDatasRelativas leva o horario mais recente para a referencia e mantem os intervalos', () => {
  const origem = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-rel-origem-'));
  const destino = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-rel-destino-'));
  try {
    fs.mkdirSync(path.join(origem, 'proj'));
    const antigo = linha('2026-10-27T14:00:00.000Z');
    const recente = linha('2026-11-09T16:00:00.000Z');
    fs.writeFileSync(path.join(origem, 'proj', 'a.jsonl'), `${antigo}\n${recente}\n`);
    const referencia = Date.parse('2030-05-05T12:00:00.000Z');

    copiarComDatasRelativas(origem, destino, referencia);

    const texto = fs.readFileSync(path.join(destino, 'proj', 'a.jsonl'), 'utf8');
    assert.equal(maiorTimestamp([texto]), referencia);
    const tempos = [...texto.matchAll(/"timestamp":"([^"]+)"/g)].map((m) => Date.parse(m[1]));
    assert.equal(tempos[1] - tempos[0], Date.parse('2026-11-09T16:00:00.000Z') - Date.parse('2026-10-27T14:00:00.000Z'));
    assert.equal(fs.readFileSync(path.join(origem, 'proj', 'a.jsonl'), 'utf8'), `${antigo}\n${recente}\n`, 'a fixture original nao muda');
  } finally {
    fs.rmSync(origem, { recursive: true, force: true });
    fs.rmSync(destino, { recursive: true, force: true });
  }
});
