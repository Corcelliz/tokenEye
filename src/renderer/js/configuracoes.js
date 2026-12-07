// Dialogo de Configuracoes: intervalo da consulta (lista fechada), consulta de
// rede e abrir com o Windows (caixas de marcar). Nenhum campo aceita numero
// digitado. Manda so as chaves que mudaram; sem mudanca, so fecha (nao
// dispara consulta). Mensagens sempre com textContent.
'use strict';

window.DashboardConfiguracoes = (function () {
  let configCarregada = null;
  let salvando = false;

  const el = (id) => document.getElementById(id);

  function mostrarMensagem(texto) {
    el('mensagem-configuracoes').textContent = texto;
  }

  // Intervalo editado a mao no arquivo (fora da lista): aparece como opcao extra.
  function garantirOpcao(select, segundos) {
    const valor = String(segundos);
    if ([...select.options].some((opcao) => opcao.value === valor)) return;
    const extra = document.createElement('option');
    extra.value = valor;
    extra.textContent = `${valor} s (definido no arquivo)`;
    extra.dataset.extra = 'sim';
    select.append(extra);
  }

  function preencher(config) {
    const select = el('config-intervalo');
    select.querySelectorAll('option[data-extra]').forEach((opcao) => opcao.remove());
    garantirOpcao(select, config.intervaloSegundos);
    select.value = String(config.intervaloSegundos);
    el('config-consulta-rede').checked = config.consultaRede;
    el('config-abrir-windows').checked = config.abrirComWindows;
  }

  function lerMudancas() {
    const atual = {
      intervaloSegundos: Number(el('config-intervalo').value),
      consultaRede: el('config-consulta-rede').checked,
      abrirComWindows: el('config-abrir-windows').checked,
    };
    const mudancas = {};
    for (const chave of Object.keys(atual)) {
      if (!configCarregada || atual[chave] !== configCarregada[chave]) mudancas[chave] = atual[chave];
    }
    return mudancas;
  }

  function definirSalvando(valor) {
    salvando = valor;
    el('config-salvar').disabled = valor;
  }

  async function abrir() {
    mostrarMensagem('');
    configCarregada = null;
    el('config-salvar').disabled = true;
    el('dialogo-configuracoes').showModal();
    try {
      configCarregada = await window.tokensApi.getConfig();
      preencher(configCarregada);
      el('config-salvar').disabled = false;
    } catch {
      mostrarMensagem('Não foi possível carregar as configurações. Feche e tente de novo.');
    }
  }

  async function salvar(evento) {
    evento.preventDefault();
    if (salvando || !configCarregada) return;
    const mudancas = lerMudancas();
    if (Object.keys(mudancas).length === 0) {
      el('dialogo-configuracoes').close();
      return;
    }
    definirSalvando(true);
    mostrarMensagem('');
    try {
      const resultado = await window.tokensApi.saveConfig(mudancas);
      if (resultado && resultado.ok) {
        configCarregada = resultado.config;
        el('dialogo-configuracoes').close();
        el('botao-configuracoes').focus();
      } else {
        mostrarMensagem((resultado && resultado.motivo) || 'As configurações não foram salvas.');
      }
    } catch {
      mostrarMensagem('Não foi possível salvar as configurações. Tente de novo.');
    } finally {
      definirSalvando(false);
    }
  }

  function iniciar() {
    el('botao-configuracoes').addEventListener('click', abrir);
    el('form-configuracoes').addEventListener('submit', salvar);
    el('config-cancelar').addEventListener('click', () => el('dialogo-configuracoes').close());
  }

  return { iniciar };
})();
