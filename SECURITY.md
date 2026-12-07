# Política de segurança

O tokenEye é um projeto de estudo e portfólio, mantido por uma pessoa só. Mesmo assim, segredos e dados pessoais merecem
cuidado.

## Como relatar uma vulnerabilidade

Use o **relato privado de vulnerabilidades do GitHub**: aba **Security** do repositório → **Report a vulnerability**.
Por favor, **não abra uma issue pública** com detalhes de uma falha de segurança.

## O que o app lê e para onde manda

- **Logs do Claude Code** (`~/.claude/projects/**/*.jsonl`): só metadados de uso (tokens, modelo, horário, nome da pasta do projeto, id da sessão). O conteúdo das conversas nunca é lido.
- **Credencial do Claude Code** (`~/.claude/.credentials.json`, ou a pasta de `CLAUDE_CONFIG_DIR`): só os campos `accessToken` e `expiresAt`, lidos a cada ciclo, só no processo principal. O app nunca grava, copia nem renova esse arquivo, e não lê o `refreshToken`.
- **Rede:** a única chamada é `GET https://api.anthropic.com/api/oauth/usage`. O token vai só no cabeçalho `Authorization`. Da resposta, o app aproveita só os percentuais e os horários de reinício, validados um a um; texto vindo da API nunca chega à tela. A tela em si não tem acesso à rede (CSP `default-src 'none'`).
- **Como desligar a rede:** Configurações → desmarque **Consultar a API de uso**. Desligada, o app não lê a credencial nem faz nenhuma chamada.
- **Arquivos gravados**, em `%APPDATA%\dashboard-tokens`: `limites.json` (histórico de percentuais), `limites-auto.json` (gravado pelo script da linha de status) e `configuracoes.json`. Nenhum deles guarda o token.

## Garantia sobre o token

O token não aparece na tela, em log, no IPC nem em arquivo. Nas falhas, o app guarda só um tipo fechado (`sem-rede`, `erro`, `formato-desconhecido`...) e o código HTTP, nunca a mensagem do erro, os cabeçalhos ou o corpo da resposta. O teste `test/sigilo.test.js` simula uma leitura boa, um erro de rede cuja mensagem contém o token e um 401, e confere que o token não está no estado da consulta, no que vai para a tela, nos arquivos gravados nem no console. Ele também roda o `scripts/prova-api.js` e confere a saída.

O endpoint de uso não tem documentação oficial da Anthropic. Se ele mudar, o app mostra "formato desconhecido" e não quebra.

## O que nunca deve ir para o repositório

- Logs reais do Claude Code (`~/.claude/projects/**/*.jsonl`) ou qualquer cópia deles: os testes usam só `fixtures/` fictícios (a pasta `fixtures/reais/` está no `.gitignore`).
- `.claude/settings.local.json` e qualquer arquivo de credenciais real do Claude (`.credentials.json`, `settings.json`, `history.jsonl`). As credenciais em `fixtures/credenciais/` são falsas, com o token `token-falso-de-teste-NAO-E-SEGREDO-0001`.
- A pasta `dist/` com os executáveis gerados, caminhos da sua pasta pessoal, o seu e-mail pessoal em commits e capturas de tela com dados reais. As capturas do repositório usam dados fictícios (`npm run screenshot`).

Se algo assim vazar: troque ou revogue a credencial na hora e avise pelo relato privado acima.

## Versões suportadas

Só a versão mais recente da branch `main`.
