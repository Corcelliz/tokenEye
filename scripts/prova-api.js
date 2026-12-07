// Prova da API de uso, para rodar na sua maquina: le a credencial do Claude
// Code, faz UMA consulta real a api.anthropic.com/api/oauth/usage e imprime so
// percentuais, horarios, o status HTTP e os NOMES dos campos da resposta.
// Nunca imprime o token, o corpo bruto, valores de outros campos nem cabecalhos.
// Uso: npm run prova-api   (codigo de saida 0 = formato reconhecido)
'use strict';
const { caminhoCredenciais, lerCredencial } = require('../src/main/credenciais.js');
const { consultarUso, lerCorpoLimitado, TAMANHO_MAXIMO_RESPOSTA } = require('../src/main/clienteUso.js');
const { version } = require('../package.json');

const MOTIVOS = {
  ausente: 'arquivo de credenciais não encontrado (abra o Claude Code e faça login)',
  ilegivel: 'arquivo de credenciais ilegível',
  'sem-token': 'accessToken ausente no arquivo',
  vencida: 'credencial vencida (abra o Claude Code para ele renovar)',
};

function duracao(ms) {
  const minutos = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(minutos / 60);
  return h > 0 ? `${h} h ${minutos % 60} min` : `${minutos} min`;
}

function quando(iso) {
  if (!iso) return 'sem horário de reinício';
  const data = new Date(iso);
  const dia = data.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  const hora = data.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return `reinicia ${dia} ${hora}`;
}

function linhaJanela(rotulo, janela) {
  return `${rotulo}: ${janela ? `${janela.percentual}% · ${quando(janela.reiniciaEm)}` : 'sem dados'}`;
}

// So os nomes das chaves de topo (com formato de identificador), nunca os valores.
function chavesDeTopo(texto) {
  try {
    const dados = JSON.parse(texto);
    if (!dados || typeof dados !== 'object' || Array.isArray(dados)) return '(não é um objeto)';
    const chaves = Object.keys(dados).filter((c) => /^[A-Za-z0-9_]{1,40}$/.test(c));
    return chaves.slice(0, 30).join(', ') || '(nenhuma)';
  } catch {
    return '(não é JSON)';
  }
}

async function main() {
  const origem = process.env.CLAUDE_CONFIG_DIR && process.env.CLAUDE_CONFIG_DIR.trim() !== '' ? 'CLAUDE_CONFIG_DIR' : '~/.claude';
  const credencial = lerCredencial(caminhoCredenciais());
  if (!credencial.ok && credencial.motivo === 'ausente') {
    console.log(`Credencial: não encontrada em ${origem}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Credencial: encontrada em ${origem}`);

  const temExpiracao = credencial.expiraEm !== null && credencial.expiraEm !== undefined;
  const vence = temExpiracao
    ? ` · ${credencial.expiraEm > Date.now() ? `vence em ${duracao(credencial.expiraEm - Date.now())}` : 'vencida'}`
    : '';
  const temToken = credencial.ok || credencial.motivo === 'vencida';
  console.log(`Campos: accessToken presente: ${temToken ? 'sim' : 'não'} · expiresAt presente: ${temExpiracao ? 'sim' : 'não'}${vence}`);

  if (!credencial.ok) {
    console.log(`Situação: ${MOTIVOS[credencial.motivo]}. Nenhuma consulta foi feita.`);
    process.exitCode = 1;
    return;
  }

  // Guarda uma copia da resposta so para listar os nomes das chaves de topo.
  let copia = null;
  const buscar = async (url, init) => {
    const resposta = await fetch(url, init);
    copia = resposta.clone();
    return resposta;
  };
  const resultado = await consultarUso({ token: credencial.token, fetch: buscar, userAgent: `TokenEye/${version}` });

  if (resultado.tipo === 'sem-rede') {
    console.log('HTTP: sem resposta (sem rede ou tempo esgotado)');
    process.exitCode = 1;
    return;
  }
  console.log(`HTTP: ${copia ? copia.status : 'desconhecido'}`);

  if (copia && resultado.tipo !== 'nao-autorizado' && resultado.tipo !== 'limitado') {
    try {
      // Mesmo limite de 64 KB do cliente: corpo maior nao e lido ate o fim.
      const texto = await lerCorpoLimitado(copia, TAMANHO_MAXIMO_RESPOSTA);
      console.log(`Campos de topo da resposta: ${texto === null ? '(corpo grande demais, não lido)' : chavesDeTopo(texto)}`);
    } catch {
      console.log('Campos de topo da resposta: (corpo indisponível)');
    }
  }

  if (resultado.tipo !== 'ok') {
    console.log(`Formato: não reconhecido (${resultado.tipo})`);
    process.exitCode = 1;
    return;
  }
  console.log('Formato: reconhecido');
  console.log(linhaJanela('Sessão (5 h)', resultado.leitura.sessao));
  console.log(linhaJanela('Semana (7 d)', resultado.leitura.semana));
  process.exitCode = 0;
}

main().catch(() => {
  // Sem a mensagem do erro: ela poderia conter cabecalhos da requisicao.
  console.log('Falha inesperada na prova (detalhes omitidos por segurança).');
  process.exitCode = 1;
});
