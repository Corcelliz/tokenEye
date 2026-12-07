// Abre o app com dados ficticios, espera a tela desenhar, salva um PNG em
// docs/screenshots/dashboard.png e fecha sozinho. Nunca usa dados reais.
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const electronPath = require('electron');

const os = require('os');
const { copiarComDatasRelativas } = require('./fixturesRelativas');

const pastaLogsOriginal = path.join(__dirname, '..', 'fixtures', 'logs-exemplo');
// Os logs ficticios tem datas fixas; copia com os horarios deslocados para perto de agora,
// senao "Hoje", "7 dias" e "Por dia" saem zerados em qualquer captura feita depois.
const pastaFixtures = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-tokens-screenshot-logs-'));
copiarComDatasRelativas(pastaLogsOriginal, pastaFixtures);
const pastaDadosOriginal = path.join(__dirname, '..', 'fixtures', 'limites-exemplo');
// A linha do tempo mostra os ultimos 14 dias; por isso o historico ficticio
// e gerado com datas relativas a hoje numa pasta temporaria (a fixture fica intacta).
const pastaDadosFixtures = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-tokens-screenshot-'));
fs.copyFileSync(path.join(pastaDadosOriginal, 'limites-auto.json'), path.join(pastaDadosFixtures, 'limites-auto.json'));
const atras = (horas) => new Date(Date.now() - horas * 3600 * 1000).toISOString();
const adiante = (horas) => new Date(Date.now() + horas * 3600 * 1000).toISOString();
// Leitura automatica ficticia (origem "api"), com o reinicio ja em data ISO.
const leitura = (horas, semana, sessao) => ({
  lidoEm: atras(horas),
  origem: 'api',
  semana: { percentual: semana, reiniciaEm: adiante(72 - horas) },
  ...(sessao === undefined ? {} : { sessao: { percentual: sessao, reiniciaEm: adiante(3) } }),
});
fs.writeFileSync(
  path.join(pastaDadosFixtures, 'limites.json'),
  JSON.stringify(
    {
      versao: 1,
      alerta: { atencao: 80, critico: 95 },
      leituras: [leitura(300, 12, 20), leitura(240, 31), leitura(170, 52, 61), leitura(120, 6), leitura(60, 38, 45), leitura(8, 84, 36)],
    },
    null,
    2,
  ),
);
const raizProjeto = path.join(__dirname, '..');
const destinoEsperado = path.join(__dirname, '..', 'docs', 'screenshots', 'dashboard.png');
const TEMPO_LIMITE_MS = 20000;

const processo = spawn(electronPath, [raizProjeto], {
  env: {
    ...process.env,
    DASHBOARD_TOKENS_MODO: 'screenshot',
    DASHBOARD_TOKENS_PASTA_LOGS: pastaFixtures,
    DASHBOARD_TOKENS_PASTA_DADOS: pastaDadosFixtures,
  },
  stdio: 'inherit',
});

const temporizador = setTimeout(() => {
  console.error('screenshot: tempo limite atingido. Encerrando o processo.');
  processo.kill();
  process.exitCode = 1;
}, TEMPO_LIMITE_MS);

processo.on('exit', (codigo) => {
  clearTimeout(temporizador);
  fs.rmSync(pastaDadosFixtures, { recursive: true, force: true });
  fs.rmSync(pastaFixtures, { recursive: true, force: true });
  if (codigo === 0 && fs.existsSync(destinoEsperado)) {
    const tamanho = fs.statSync(destinoEsperado).size;
    console.log(`screenshot: salvo em ${destinoEsperado} (${tamanho} bytes).`);
    process.exitCode = 0;
  } else {
    console.error('screenshot: falhou (codigo', codigo, '), PNG nao encontrado em', destinoEsperado);
    process.exitCode = 1;
  }
});
