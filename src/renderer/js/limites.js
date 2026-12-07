// Cartao "Limites do plano". Os numeros chegam sozinhos do processo principal,
// de uma de tres fontes (API de uso, linha de status do Claude Code ou
// estimativa feita com os logs). Cada barra mostra a origem, a idade e o
// estado da leitura; o selo do cartao mostra o estado da consulta.
// Nenhum campo aceita numero digitado: a tela so exibe.
'use strict';

window.DashboardLimites = (function () {
  const formato = window.DashboardFormato;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const INTERVALO_IDADE_MS = 30 * 1000; // so redesenha para a idade andar (sem IPC)

  let ultimoPayload = null;
  let timerIdade = null;

  // Icone de triangulo com "!", feito em SVG para nao depender de emoji.
  // O alerta nunca e so cor: sempre vem com este icone e um texto.
  function criarIconeAlerta() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', '12');
    svg.setAttribute('height', '12');
    svg.setAttribute('aria-hidden', 'true');
    const triangulo = document.createElementNS(SVG_NS, 'path');
    triangulo.setAttribute('d', 'M8 1.5 15 14.5H1z');
    triangulo.setAttribute('fill', 'currentColor');
    const exclamacao = document.createElementNS(SVG_NS, 'path');
    exclamacao.setAttribute('d', 'M8 6v4M8 11.6v.9');
    exclamacao.setAttribute('class', 'icone-alerta-marca'); // cor vem do CSS
    svg.append(triangulo, exclamacao);
    return svg;
  }

  function nivelDoAlerta(percentual, alerta) {
    if (percentual >= alerta.critico) return 'critico';
    if (percentual >= alerta.atencao) return 'atencao';
    return 'normal';
  }

  const TEXTO_DO_NIVEL = { atencao: 'atenção', critico: 'quase no limite' };

  // "API · há 3 min · ok" ou "estimado · calibrado com 60% há 2 h".
  function textoOrigem(dados, agoraMs) {
    if (dados.origem === 'estimado' && dados.baseadoEm) {
      return `estimado · calibrado com ${formato.numero(dados.baseadoEm.percentual)}% ${formato.idade(dados.baseadoEm.lidoEm, agoraMs)}`;
    }
    return [formato.rotuloOrigem(dados.origem), formato.idade(dados.lidoEm, agoraMs), formato.rotuloEstado(dados.estado)].join(' · ');
  }

  function preencherLimite(elemento, dados, alerta, agoraMs) {
    if (!dados) {
      elemento.hidden = true;
      return;
    }
    elemento.hidden = false;
    const campo = (nome) => elemento.querySelector(`[data-campo="${nome}"]`);

    // Sempre textContent (nunca innerHTML).
    if (dados.expirado) {
      // A janela ja reiniciou: o numero antigo nao vale mais.
      campo('reinicio').textContent = `Reiniciou ${formato.reinicio(dados.reiniciaEm)} · aguardando nova leitura`;
    } else {
      campo('reinicio').textContent = dados.reiniciaEm ? `Reinicia ${formato.reinicio(dados.reiniciaEm)}` : '';
    }
    campo('origem').textContent = textoOrigem(dados, agoraMs);
    elemento.dataset.estado = dados.estado;

    const percentualAtual = dados.expirado ? 0 : dados.percentual;
    const prefixo = dados.origem === 'estimado' ? '~' : '';
    const percentualTexto = dados.expirado ? '—' : `${prefixo}${formato.numero(dados.percentual)}% usado`;
    campo('percentual').textContent = percentualTexto;
    campo('barra').style.width = `${Math.min(100, Math.max(0, percentualAtual))}%`;

    const trilho = elemento.querySelector('.trilho-limite');
    trilho.setAttribute('aria-valuenow', String(percentualAtual));
    trilho.setAttribute('aria-valuetext', dados.expirado ? 'reiniciou, sem leitura nova' : percentualTexto);

    const nivel = nivelDoAlerta(percentualAtual, alerta);
    elemento.classList.remove('nivel-atencao', 'nivel-critico');
    const seloAlerta = campo('alerta');
    seloAlerta.replaceChildren();
    if (nivel === 'normal') {
      seloAlerta.hidden = true;
    } else {
      elemento.classList.add(`nivel-${nivel}`);
      seloAlerta.append(criarIconeAlerta(), document.createTextNode(TEXTO_DO_NIVEL[nivel]));
      seloAlerta.hidden = false;
    }
  }

  // Selo do cartao e linha de estado: como esta a consulta da API.
  function atualizarConsulta(consulta, agoraMs) {
    const estado = (consulta && consulta.estado) || 'desligada';
    const selo = document.getElementById('selo-origem-limites');
    selo.textContent = formato.rotuloEstado(estado);
    selo.dataset.estado = estado;

    const partes = [`Consulta à API: ${formato.rotuloEstado(estado)}`];
    if (consulta && consulta.lidoEm) partes.push(`última leitura ${formato.idade(consulta.lidoEm, agoraMs)}`);
    if (consulta && consulta.proximaEm && estado !== 'desligada') partes.push(`próxima às ${formato.hora(consulta.proximaEm)}`);
    document.getElementById('estado-consulta').textContent = partes.join(' · ');
  }

  function desenhar(limites, agoraMs) {
    const dados = limites || {};
    const alerta = dados.alerta || { atencao: 80, critico: 95 };
    window.DashboardHistorico.desenhar(dados.historico, alerta);
    document.getElementById('limites-vazio').hidden = Boolean(dados.sessao || dados.semana);
    atualizarConsulta(dados.consulta, agoraMs);
    preencherLimite(document.getElementById('limite-sessao'), dados.sessao, alerta, agoraMs);
    preencherLimite(document.getElementById('limite-semana'), dados.semana, alerta, agoraMs);
  }

  function renderizarLimites(limites) {
    ultimoPayload = limites;
    desenhar(limites, Date.now());
    if (!timerIdade) {
      timerIdade = setInterval(() => {
        if (ultimoPayload) desenhar(ultimoPayload, Date.now());
      }, INTERVALO_IDADE_MS);
    }
  }

  return { renderizarLimites };
})();
