'use strict';
// Criterio 3: nenhum campo, botao ou canal IPC aceita numero digitado ou colado.
// Teste estatico: confere o HTML da tela, o preload e o processo principal.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const raiz = path.join(__dirname, '..');
const ler = (relativo) => fs.readFileSync(path.join(raiz, relativo), 'utf8');

test('a tela nao tem textarea nem input que aceite texto ou numero (so checkbox)', () => {
  const html = ler('src/renderer/index.html');
  assert.ok(!/<textarea/i.test(html), 'nao pode haver <textarea>');
  assert.ok(!/contenteditable/i.test(html), 'nao pode haver contenteditable');
  const inputs = html.match(/<input\b[^>]*>/gi) || [];
  for (const input of inputs) {
    assert.match(input, /\btype\s*=\s*["']checkbox["']/i, `input que nao e checkbox: ${input}`);
  }
});

test('preload e main nao tem o canal de entrada manual', () => {
  for (const arquivo of ['src/main/preload.js', 'src/main/main.js']) {
    const texto = ler(arquivo);
    assert.ok(!texto.includes('limites:adicionar'), `${arquivo} ainda cita limites:adicionar`);
    assert.ok(!texto.includes('addManualEntry'), `${arquivo} ainda cita addManualEntry`);
  }
});

test('o modulo de entrada manual foi apagado', () => {
  assert.equal(fs.existsSync(path.join(raiz, 'src', 'main', 'limites.js')), false);
});
