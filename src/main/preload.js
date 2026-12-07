// Preload: a unica ponte entre a janela (renderer, sem acesso ao sistema de
// arquivos) e o processo principal. Expoe só o que a tela precisa, nunca o
// Node inteiro. Roda com contextIsolation + sandbox, mesmo assim.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tokensApi', {
  // Pede o resumo atual (estado da tela + totais agregados).
  getSummary: () => ipcRenderer.invoke('tokens:getSummary'),

  // Assina atualizacoes ao vivo. Devolve uma funcao para cancelar a assinatura.
  onUpdate: (callback) => {
    const ouvinte = (_evento, resumo) => callback(resumo);
    ipcRenderer.on('tokens:update', ouvinte);
    return () => ipcRenderer.removeListener('tokens:update', ouvinte);
  },

  // Limites do plano (so percentuais, horarios, origem e estado; nunca o token).
  getLimits: () => ipcRenderer.invoke('limites:obter'),

  // Assina as atualizacoes automaticas dos limites.
  onLimitsUpdate: (callback) => {
    const ouvinte = (_evento, limites) => callback(limites);
    ipcRenderer.on('limites:update', ouvinte);
    return () => ipcRenderer.removeListener('limites:update', ouvinte);
  },

  // Configuracoes (intervalo, abrir com o Windows, consulta de rede).
  getConfig: () => ipcRenderer.invoke('config:obter'),

  // Salva so as chaves mudadas; o main valida e devolve { ok, config } ou { ok: false, motivo }.
  saveConfig: (parcial) => ipcRenderer.invoke('config:salvar', parcial),
});
