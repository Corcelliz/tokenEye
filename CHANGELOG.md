# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e versionamento semântico.

## [3.0.0] - 2026-12-07

O app agora fala com `api.anthropic.com` para ler os limites do plano. Essa é a única conexão de rede, e dá para desligá-la.

### Adicionado
- Leitura automática dos limites pela API de uso (`api.anthropic.com/api/oauth/usage`), com o token que o login do Claude Code já gravou. O app lê só `accessToken` e `expiresAt` e nunca grava nem renova a credencial.
- Ordem das fontes por barra: API, linha de status, estimativa pelos logs. Cada barra mostra a origem, a idade e o estado da leitura (ok, desatualizado, estimado, aguardando login, sem rede, formato desconhecido).
- Consulta com uma chamada por vez, no mínimo 30 s entre chamadas, recuo exponencial em falha, `Retry-After` respeitado e nova tentativa quando o PC volta do modo de suspensão ou a rede volta.
- Configurações: intervalo da consulta (30 s a 10 min), chave para desligar a rede e "abrir com o Windows".
- Ícone na bandeja (fechar a janela não encerra o app), instância única e opção de iniciar oculto com o Windows.
- Instalador e versão portátil para Windows com `electron-builder` (`npm run dist`).
- `npm run prova-api`, para conferir a API na sua máquina sem mostrar o token.
- Testes novos: credencial, cliente da API, ciclo de consulta, configurações, escolha das fontes, sigilo do token (`test/sigilo.test.js`) e ausência de entrada manual. São 117 testes.

### Removido
- Entrada manual dos limites: o botão "Colar manualmente", o diálogo de colagem, os campos para preencher à mão e o canal IPC `limites:adicionar`. Nenhum campo aceita número digitado.

### Alterado
- Versão 3.0.0. O nome do produto no instalador é TokenEye; os dados continuam em `%APPDATA%\dashboard-tokens`.
- O `limites.json` não é apagado nem migrado. As leituras antigas, inclusive as manuais, seguem no histórico e no gráfico "Uso da semana" até saírem da janela de 14 dias. As leituras novas são gravadas com a origem (`api` ou `statusline`), sem repetir leituras iguais com menos de 30 min.
- A estimativa considera "em dia" a leitura com até duas vezes o intervalo da consulta mais um minuto.
- README e SECURITY explicam o que o app lê, para onde manda e como desligar a rede.

## [1.0.0] - 2026-12-05

### Adicionado
- Dashboard desktop (Electron) com limites do plano (sessão de 5 h e semana), uso da semana, totais de hoje, 7 dias e mês, por dia, por modelo e por projeto.
- Leitura automática dos limites pela linha de status do Claude Code, com estimativa pelos logs como reserva.
- Privacidade: só metadados de uso, sem rede e sem telemetria; `contextIsolation`, `sandbox` e CSP sem scripts inline.
- 69 testes automatizados com dados fictícios.
- CI no GitHub Actions (ESLint, Prettier e testes, sem baixar o Electron), Dependabot, `SECURITY.md`, `CONTRIBUTING.md` e templates.
- Resumo em inglês e badges no README.

### Corrigido
- A captura de tela (`npm run screenshot`) saía com "Hoje", "7 dias" e "Por dia" zerados, porque os logs fictícios têm datas fixas. O script agora copia os logs para uma pasta temporária com os horários deslocados para perto de agora (a fixture original e os testes não mudam).
- `LICENSE` com o nome do autor; `APRESENTACAO.md` atualizada com "Uso da semana" e "Por projeto".

### Alterado
- Versão do pacote ajustada para 1.0.0 e `private: true`. O nome do pacote continua `dashboard-tokens` para não mudar a pasta de dados do app.
- Código formatado com Prettier; fim de linha LF.
