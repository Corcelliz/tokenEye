# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e versionamento semântico.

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
