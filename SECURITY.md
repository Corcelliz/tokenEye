# Política de segurança

O tokenEye é um projeto de estudo e portfólio, mantido por uma pessoa só. Mesmo assim, segredos e dados pessoais merecem
cuidado.

## Como relatar uma vulnerabilidade

Use o **relato privado de vulnerabilidades do GitHub**: aba **Security** do repositório → **Report a vulnerability**.
Por favor, **não abra uma issue pública** com detalhes de uma falha de segurança.

## O que nunca deve ir para o repositório

- Logs reais do Claude Code (`~/.claude/projects/**/*.jsonl`) ou qualquer cópia deles: os testes usam só `fixtures/` fictícios (a pasta `fixtures/reais/` está no `.gitignore`).
- `.claude/settings.local.json` e qualquer arquivo de credenciais do Claude (`.credentials.json`, `settings.json`, `history.jsonl`).
- Caminhos da sua pasta pessoal, o seu e-mail pessoal em commits e capturas de tela com dados reais. As capturas do repositório usam dados fictícios (`npm run screenshot`).

Se algo assim vazar: troque ou revogue a credencial na hora e avise pelo relato privado acima.

## Versões suportadas

Só a versão mais recente da branch `main`.
