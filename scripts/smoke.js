// Smoke test: abre o app de verdade (com dados ficticios), confere que
// carregou sem erro, e fecha sozinho. Nunca deixa o terminal preso: se o
// app nao se fechar por conta propria, este script mata o processo depois
// de um tempo limite e reporta falha.
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electronPath = require('electron');

const pastaFixtures = path.join(__dirname, '..', 'fixtures', 'logs-exemplo');
// O app grava historico na pasta de dados: usa uma copia temporaria da
// fixture, para a original continuar intacta. Apagada no fim.
const pastaDadosFixtures = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-tokens-smoke-'));
fs.cpSync(path.join(__dirname, '..', 'fixtures', 'limites-exemplo'), pastaDadosFixtures, { recursive: true });
const raizProjeto = path.join(__dirname, '..');
const TEMPO_LIMITE_MS = 15000;

const processo = spawn(electronPath, [raizProjeto], {
  env: {
    ...process.env,
    DASHBOARD_TOKENS_MODO: 'smoke',
    DASHBOARD_TOKENS_PASTA_LOGS: pastaFixtures,
    DASHBOARD_TOKENS_PASTA_DADOS: pastaDadosFixtures,
  },
  stdio: 'inherit',
});

const temporizador = setTimeout(() => {
  console.error('smoke: tempo limite atingido, o app nao fechou sozinho. Encerrando o processo.');
  processo.kill();
  process.exitCode = 1;
}, TEMPO_LIMITE_MS);

processo.on('exit', (codigo) => {
  clearTimeout(temporizador);
  fs.rmSync(pastaDadosFixtures, { recursive: true, force: true });
  if (codigo === 0) {
    console.log('smoke: app abriu, carregou a tela sem erro e fechou sozinho. OK.');
    process.exitCode = 0;
  } else {
    console.error('smoke: o app saiu com codigo', codigo, '(esperado: 0)');
    process.exitCode = 1;
  }
});
