// Processo principal: cria a janela, le os logs na abertura, observa a
// pasta para o modo "ao vivo" e manda os resumos (so numeros agregados,
// nunca texto de conversa) para a tela via IPC.
'use strict';
const { app, BrowserWindow, ipcMain, net, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const chokidar = require('chokidar');

const { carregarTudo: carregarLogsIniciais } = require('./carregamento.js');
const { parseLinha } = require('./parser.js');
const { criarAgregador } = require('./aggregate.js');
const { criarStore } = require('./store.js');
const { montarPayloadLimites } = require('./fontesLimites.js');
const { protegido } = require('./seguro.js');
const { NOME_ARQUIVO: ARQUIVO_LIMITES_AUTO, lerLimitesAuto } = require('./limitesAuto.js');
const { criarConfiguracoes } = require('./configuracoes.js');
const { criarConsultaUso } = require('./consultaUso.js');
const { caminhoCredenciais, lerCredencial } = require('./credenciais.js');
const { consultarUso } = require('./clienteUso.js');
const { criarBandeja } = require('./bandeja.js');

// Pasta de dados fixa em %APPDATA%\dashboard-tokens: o productName "TokenEye"
// do empacotamento mudaria a pasta, e o scripts/statusline.js grava nesta.
app.setPath('userData', path.join(app.getPath('appData'), 'dashboard-tokens'));

// Variaveis de ambiente usadas pelos scripts de smoke test e screenshot
// (nunca em uso normal): trocam a pasta de logs e a pasta de dados por
// fixtures ficticias e dizem ao app para se fechar sozinho depois de carregar.
const PASTA_LOGS = process.env.DASHBOARD_TOKENS_PASTA_LOGS || path.join(os.homedir(), '.claude', 'projects');
const PASTA_DADOS = process.env.DASHBOARD_TOKENS_PASTA_DADOS || app.getPath('userData');
const MODO_TESTE = process.env.DASHBOARD_TOKENS_MODO || null; // 'smoke' | 'screenshot'

// Aberto pelo "abrir com o Windows": comeca so com o icone na bandeja.
const INICIAR_NA_BANDEJA = process.argv.includes('--na-bandeja');

// Historico das leituras automaticas dos limites do plano (ver store.js).
const store = criarStore(PASTA_DADOS);
// Intervalo da consulta, abrir com o Windows e chave da consulta de rede.
const configuracoes = criarConfiguracoes(PASTA_DADOS);

const INTERVALO_ENVIO_MS = 500; // nunca manda atualizacao mais de 2x por segundo
const INTERVALO_VARREDURA_MS = 60 * 1000; // a cada minuto, confere os logs de novo
const INTERVALO_CHECAGEM_REDE_MS = 15 * 1000; // so enquanto a consulta estiver "sem rede"

// Nos modos de teste automatico (smoke/screenshot), desliga a aceleracao de
// hardware: evita falhas intermitentes do compositor de video do Electron
// (erro "UnknownVizError"/"display surface not available") quando a janela
// e criada e capturada sem ninguem olhando.
if (MODO_TESTE) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('disable-software-rasterizer');
}

let janelaPrincipal = null;
let leitor = null;
const agregador = criarAgregador();
let estadoAtual = { tipo: 'carregando', mensagem: null };
let observador = null;
let observadorDados = null;
let timerEnvio = null;
let timerEnvioLimites = null;
let timerVarredura = null;
let timerChecagemRede = null;
let bandeja = null;
let saindo = false; // true depois de "Sair": o "fechar" deixa de esconder a janela
let ultimaLeituraApiRegistrada = null;

// Config efetiva: nos modos de teste a consulta de rede fica sempre desligada
// (a credencial nem e lida e nada sai para a rede).
function configEfetiva() {
  const config = configuracoes.obter();
  return MODO_TESTE ? { ...config, consultaRede: false } : config;
}

// Ciclo de consulta da API de uso (ver consultaUso.js). O token so passa por
// credenciais.js -> consultaUso.js -> clienteUso.js e nunca chega aqui.
const consultaUso = criarConsultaUso({
  lerCredencial: () => lerCredencial(caminhoCredenciais()),
  consultar: (token) => consultarUso({ token, fetch: (url, init) => net.fetch(url, init), userAgent: `TokenEye/${app.getVersion()}` }),
  obterConfig: configEfetiva,
  aoAtualizar: protegido(aoAtualizarConsulta, 'estado da consulta de uso'),
});

function aoAtualizarConsulta(estado) {
  if (estado.estado === 'ok' && estado.leitura && estado.lidoEm && estado.lidoEm !== ultimaLeituraApiRegistrada) {
    ultimaLeituraApiRegistrada = estado.lidoEm;
    store.registrarLeitura(estado.leitura, 'api', estado.lidoEm);
  }
  acompanharRede(estado.estado === 'sem-rede');
  agendarEnvioLimites();
}

// O processo principal nao tem evento "online". Enquanto a consulta estiver
// "sem rede", confere net.isOnline() (local, sem trafego) e pede uma leitura
// quando a rede volta.
function acompanharRede(semRede) {
  if (!semRede) {
    if (timerChecagemRede) clearInterval(timerChecagemRede);
    timerChecagemRede = null;
    return;
  }
  if (timerChecagemRede) return;
  let estavaOnline = net.isOnline();
  timerChecagemRede = setInterval(
    protegido(() => {
      const online = net.isOnline();
      if (online && !estavaOnline) consultaUso.lerAgora('rede');
      estavaOnline = online;
    }, 'checagem de rede'),
    INTERVALO_CHECAGEM_REDE_MS,
  );
}

// "Abrir com o Windows": so no app empacotado (nunca registra o electron.exe de
// desenvolvimento). No portatil, registra o .exe portatil, nao a pasta temporaria.
function aplicarAbrirComWindows(config) {
  if (!app.isPackaged || MODO_TESTE) return;
  app.setLoginItemSettings({
    openAtLogin: config.abrirComWindows,
    path: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath,
    args: ['--na-bandeja'],
  });
}

function processarLinhas(linhas) {
  for (const linha of linhas) {
    const resultado = parseLinha(linha);
    if (resultado.ok) agregador.adicionarRegistro(resultado.registro);
    else agregador.registrarLinhaIgnorada();
  }
}

// Le todos os logs existentes, uma vez, na abertura do app (ver carregamento.js).
function carregarTudo() {
  const resultado = carregarLogsIniciais(PASTA_LOGS, processarLinhas);
  estadoAtual = resultado.estado;
  leitor = resultado.leitor;
}

function montarResposta() {
  return {
    estado: estadoAtual,
    resumo: agregador.obterResumo(),
  };
}

function enviarResumoParaTela() {
  if (janelaPrincipal && !janelaPrincipal.isDestroyed()) {
    janelaPrincipal.webContents.send('tokens:update', montarResposta());
  }
}

function agendarEnvioAoVivo() {
  if (timerEnvio) return; // ja tem um envio agendado, nao precisa de outro
  timerEnvio = setTimeout(() => {
    timerEnvio = null;
    enviarResumoParaTela();
  }, INTERVALO_ENVIO_MS);
}

// Limites do plano: cada bloco vem da melhor fonte disponivel (ver
// fontesLimites.js) com origem, hora da leitura e estado. A tela recebe so
// este payload (lista branca), nunca texto vindo de fora.
function montarLimites() {
  return montarPayloadLimites({
    consulta: consultaUso.obterEstado(),
    statusline: lerLimitesAuto(PASTA_DADOS),
    leituras: store.listarLeituras(),
    eventos: agregador.obterEventos(),
    alerta: store.obterAlerta(),
    config: configEfetiva(),
  });
}

// Guarda no historico a leitura que o script da linha de status acabou de
// gravar (so os blocos atualizados nessa gravacao).
function registrarLeituraStatusline() {
  const auto = lerLimitesAuto(PASTA_DADOS);
  if (!auto) return;
  const doMomento = (nome) => (auto[nome] && auto[nome].atualizadoEm === auto.atualizadoEm ? auto[nome] : null);
  store.registrarLeitura({ sessao: doMomento('sessao'), semana: doMomento('semana') }, 'statusline', auto.atualizadoEm);
}

function enviarLimitesParaTela() {
  if (janelaPrincipal && !janelaPrincipal.isDestroyed()) {
    janelaPrincipal.webContents.send('limites:update', montarLimites());
  }
}

function agendarEnvioLimites() {
  if (timerEnvioLimites) return;
  timerEnvioLimites = setTimeout(() => {
    timerEnvioLimites = null;
    enviarLimitesParaTela();
  }, INTERVALO_ENVIO_MS);
}

// Observa a pasta de dados do app: quando o script da linha de status grava
// um limites-auto.json novo, a barra de limites atualiza sozinha.
function iniciarObservadorDeLimites() {
  try {
    fs.mkdirSync(PASTA_DADOS, { recursive: true });
    observadorDados = chokidar.watch(PASTA_DADOS, { ignoreInitial: true, depth: 0 });
    const aoMudar = protegido((caminhoArquivo) => {
      if (path.basename(caminhoArquivo) !== ARQUIVO_LIMITES_AUTO) return;
      registrarLeituraStatusline();
      agendarEnvioLimites();
    }, 'observador da pasta de dados');
    observadorDados.on('add', aoMudar);
    observadorDados.on('change', aoMudar);
  } catch (erro) {
    // Sem observador, a varredura de 1 minuto ainda atualiza os limites.
    console.error('Nao foi possivel observar a pasta de dados:', erro.message);
  }
}

// Rede de seguranca do modo "ao vivo": o observador de pastas do Windows
// pode parar de avisar (ex.: depois que o PC suspende). A cada minuto, este
// timer varre todos os logs por conta propria, le so o que foi acrescentado
// (o leitor guarda o offset de cada arquivo) e manda o resumo para a tela,
// mesmo que nada tenha mudado: assim o horario "atualizado as" se renova e
// o "hoje" vira sozinho na virada do dia.
function iniciarVarreduraPeriodica() {
  if (estadoAtual.tipo !== 'pronto') return;
  // protegido(): um erro numa varredura nao derruba o app; a proxima tenta de novo.
  timerVarredura = setInterval(
    protegido(() => {
      for (const arquivo of leitor.listarArquivos()) {
        processarLinhas(leitor.lerNovidades(arquivo).linhas);
      }
      enviarResumoParaTela();
      // Tambem reenvia os limites: cobre o observador falhar e faz a barra
      // perceber sozinha quando a janela de 5 h ou da semana reinicia.
      enviarLimitesParaTela();
    }, 'varredura periodica'),
    INTERVALO_VARREDURA_MS,
  );
}

// Comeca a observar a pasta de logs; quando um arquivo .jsonl muda, le so
// o que foi acrescentado e agenda o envio do novo resumo para a tela.
function iniciarObservador() {
  if (estadoAtual.tipo !== 'pronto') return;
  // Observa a pasta inteira (nao um padrao glob): no Windows, as barras
  // invertidas do caminho atrapalham o casamento de padroes glob do
  // chokidar. Filtra por .jsonl aqui dentro, no evento.
  observador = chokidar.watch(PASTA_LOGS, { ignoreInitial: true });
  const aoMudar = protegido((caminhoArquivo) => {
    if (!caminhoArquivo.endsWith('.jsonl')) return;
    processarLinhas(leitor.lerNovidades(caminhoArquivo).linhas);
    agendarEnvioAoVivo();
    agendarEnvioLimites(); // tokens novos mexem na estimativa dos limites
  }, 'observador de logs');
  observador.on('add', aoMudar);
  observador.on('change', aoMudar);
}

function criarJanela() {
  janelaPrincipal = new BrowserWindow({
    width: 1100,
    height: 720,
    minWidth: 760,
    minHeight: 520,
    backgroundColor: '#161b26',
    show: !(INICIAR_NA_BANDEJA && !MODO_TESTE),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  janelaPrincipal.removeMenu();

  // Fechar a janela so a esconde: o app segue na bandeja (fora dos modos de teste).
  janelaPrincipal.on('close', (evento) => {
    if (saindo || MODO_TESTE) return;
    evento.preventDefault();
    janelaPrincipal.hide();
  });

  // Desligamento, reinicio ou logoff do Windows nao passam pelo before-quit:
  // libera o "fechar" para nao barrar o sistema e encerra de verdade.
  janelaPrincipal.on('query-session-end', () => {
    saindo = true;
  });
  janelaPrincipal.on('session-end', () => {
    saindo = true;
    app.quit();
  });

  // Seguranca: nunca navegar para fora do app nem abrir janelas novas.
  janelaPrincipal.webContents.on('will-navigate', (evento) => evento.preventDefault());
  janelaPrincipal.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  janelaPrincipal.webContents.on('did-fail-load', (_evento, codigoErro, descricao) => {
    console.error('Falha ao carregar a janela:', codigoErro, descricao);
    if (MODO_TESTE === 'smoke') app.exit(1);
  });

  janelaPrincipal.webContents.on('did-finish-load', () => {
    if (MODO_TESTE === 'smoke') {
      setTimeout(() => app.exit(0), 1200);
    } else if (MODO_TESTE === 'screenshot') {
      setTimeout(capturarTela, 1000);
    }
  });

  janelaPrincipal.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

async function capturarTela() {
  try {
    // Estica a janela ate caber a pagina inteira (a pagina rola), para a
    // captura mostrar todos os cartoes.
    const alturaPagina = await janelaPrincipal.webContents.executeJavaScript('document.documentElement.scrollHeight');
    janelaPrincipal.setContentSize(1100, Math.min(Math.max(alturaPagina, 720), 4000));
    await new Promise((resolver) => setTimeout(resolver, 400));
    const imagem = await janelaPrincipal.webContents.capturePage();
    const pastaDestino = path.join(__dirname, '..', '..', 'docs', 'screenshots');
    fs.mkdirSync(pastaDestino, { recursive: true });
    const destino = path.join(pastaDestino, 'dashboard.png');
    fs.writeFileSync(destino, imagem.toPNG());
    console.log('Captura salva em:', destino);
    app.exit(0);
  } catch (erro) {
    console.error('Falha ao capturar a tela:', erro.message);
    app.exit(1);
  }
}

ipcMain.handle('tokens:getSummary', () => montarResposta());

ipcMain.handle('limites:obter', () => montarLimites());

ipcMain.handle('config:obter', () => configuracoes.obter());

/**
 * true se a mensagem IPC veio do quadro principal da janela do app.
 * @param {Electron.IpcMainInvokeEvent} evento
 */
function veioDaJanelaPrincipal(evento) {
  return Boolean(
    janelaPrincipal &&
    !janelaPrincipal.isDestroyed() &&
    evento.sender === janelaPrincipal.webContents &&
    evento.senderFrame === janelaPrincipal.webContents.mainFrame,
  );
}

// Remetente conferido; entrada validada em configuracoes.js: so valores da lista e booleanos estritos.
ipcMain.handle('config:salvar', (evento, parcial) => {
  if (!veioDaJanelaPrincipal(evento)) return { ok: false, motivo: 'Origem da mensagem não permitida.' };
  const resultado = configuracoes.salvar(parcial);
  if (resultado.ok) {
    consultaUso.aoMudarConfig(); // sem mudanca real, nao consulta
    protegido(aplicarAbrirComWindows, 'abrir com o Windows')(resultado.config);
    agendarEnvioLimites();
  }
  return resultado;
});

function mostrarJanela() {
  if (!janelaPrincipal || janelaPrincipal.isDestroyed()) {
    criarJanela();
    return;
  }
  if (janelaPrincipal.isMinimized()) janelaPrincipal.restore();
  janelaPrincipal.show();
  janelaPrincipal.focus();
}

// Para todos os timers e observadores (usado ao sair).
function encerrarTudo() {
  consultaUso.parar();
  acompanharRede(false);
  if (observador) observador.close();
  if (observadorDados) observadorDados.close();
  if (timerVarredura) clearInterval(timerVarredura);
  if (timerEnvio) clearTimeout(timerEnvio);
  if (timerEnvioLimites) clearTimeout(timerEnvioLimites);
  if (bandeja && !bandeja.isDestroyed()) bandeja.destroy();
  bandeja = null;
  observador = null;
  observadorDados = null;
  timerVarredura = null;
}

function iniciarApp() {
  app.whenReady().then(() => {
    carregarTudo();
    protegido(registrarLeituraStatusline, 'historico da linha de status')();
    criarJanela();
    iniciarObservador();
    iniciarObservadorDeLimites();
    iniciarVarreduraPeriodica();
    consultaUso.iniciar();
    powerMonitor.on(
      'resume',
      protegido(() => consultaUso.lerAgora('retomada'), 'retomada do suspenso'),
    );
    if (!MODO_TESTE) {
      bandeja = criarBandeja({ aoAbrir: mostrarJanela, aoSair: () => app.quit() });
      const config = configuracoes.obter();
      // Ligado: regrava a entrada (o .exe portatil pode ter mudado de lugar).
      if (config.abrirComWindows) protegido(aplicarAbrirComWindows, 'abrir com o Windows')(config);
    }
  });

  app.on('second-instance', () => {
    if (app.isReady()) mostrarJanela();
  });

  app.on('before-quit', () => {
    saindo = true;
    encerrarTudo();
  });

  // Com a bandeja, fechar a janela nao encerra o app. So os modos de teste
  // (que nao tem bandeja) saem aqui; o smoke normalmente sai antes, com app.exit.
  app.on('window-all-closed', () => {
    if (MODO_TESTE) app.quit();
  });
}

// Instancia unica: abrir o .exe de novo so traz a janela da primeira. Os
// modos de teste pulam a trava, para o smoke rodar com o app instalado aberto.
if (MODO_TESTE || app.requestSingleInstanceLock()) {
  iniciarApp();
} else {
  app.quit();
}
