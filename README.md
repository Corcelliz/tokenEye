# Dashboard de Tokens (tokenEye)

[![CI](https://github.com/Corcelliz/tokenEye/actions/workflows/ci.yml/badge.svg)](https://github.com/Corcelliz/tokenEye/actions/workflows/ci.yml) ![Electron](https://img.shields.io/badge/Electron-45-47848f) ![Node.js 22+](https://img.shields.io/badge/node-%3E%3D22-3c873a) ![Rede: só api.anthropic.com](https://img.shields.io/badge/rede-s%C3%B3%20api.anthropic.com-lightgrey) [![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-blue)](LICENSE)

Aplicativo desktop que mostra **ao vivo o seu consumo de tokens do Claude**, lendo os logs locais do Claude Code.
Feito com Electron e HTML, CSS e JavaScript puros (sem framework e sem etapa de build). **Só metadados de uso são lidos**: o conteúdo das conversas nunca é acessado, guardado ou exibido.

> **English summary.** TokenEye is a Windows desktop app (Electron, plain HTML/CSS/JS) that shows your Claude usage live
> by reading the local Claude Code logs (usage metadata only, never conversation content). Since v3 the plan limits
> (5-hour session and weekly) come on their own from `api.anthropic.com/api/oauth/usage`, using the access token the
> Claude Code login already stored. The app reads only `accessToken` and `expiresAt`, in the main process, never writes
> or refreshes the credential, and the token never reaches the screen, logs, IPC or any file (covered by
> `test/sigilo.test.js`). Fallbacks: the Claude Code status line, then an estimate from the logs. Every number shows its
> source, age and state. There is no manual input. It runs in the tray, has a single instance, an optional "start with
> Windows" switch and a switch that turns all network calls off. No telemetry. Installer and portable `.exe` via
> `npm run dist`. 117 tests with fictitious fixtures run in CI with ESLint and Prettier.
> **Quick start:** `npm install && npm start`.

## Tecnologias

- **Aplicativo:** Electron (Windows), HTML, CSS e JavaScript puros, gráficos em SVG feitos à mão
- **Leitura de dados:** `~/.claude/projects/**/*.jsonl` (só tokens, modelo, horário, pasta do projeto e id da sessão), observador de pastas com `chokidar` e varredura de segurança a cada minuto
- **Limites do plano:** API de uso da Anthropic (`api.anthropic.com/api/oauth/usage`), com a linha de status do Claude Code e uma estimativa pelos logs como reserva
- **Segurança:** `contextIsolation`, `sandbox`, `nodeIntegration: false`, CSP sem scripts inline, a tela sem rede, sem telemetria
- **Testes:** `node:test`, com logs e limites 100% fictícios em `fixtures/`

## Tela

Captura feita com dados 100% fictícios (`npm run screenshot`).

![Dashboard de Tokens: limites do plano, uso da semana, totais, por dia, por modelo e por projeto](docs/screenshots/dashboard.png)

| Cartão | O que mostra |
| --- | --- |
| **Limites do plano** | Barras da sessão de 5 h e da semana, cada uma com origem, idade e estado da leitura, alerta amarelo (80%) e vermelho (95%) |
| **Uso da semana** | Gráfico de linha, responsivo, com as leituras guardadas dos últimos 14 dias |
| **Hoje · 7 dias · Mês** | Entrada + saída, com o cache e o total bruto no detalhe |
| **Por dia** | Barras dos últimos 14 dias |
| **Por modelo** | Rosca por família (Opus, Sonnet, Haiku), últimos 30 dias |
| **Por projeto** | Barra empilhada e lista dos maiores projetos, últimos 30 dias (só o nome da pasta) |

## Instalar (.exe)

`npm run dist` gera dois arquivos em `dist/`:

- `TokenEye-3.0.0-instalador.exe`: instala para o seu usuário (sem pedir administrador) e cria o atalho no menu Iniciar.
- `TokenEye-3.0.0-portatil.exe`: roda sem instalar, direto de qualquer pasta.

Os dois não têm assinatura digital. Na primeira vez, o SmartScreen do Windows avisa que o aplicativo é desconhecido: clique em **Mais informações → Executar assim mesmo**. Os dados ficam em `%APPDATA%\dashboard-tokens`, a mesma pasta da versão de desenvolvimento e do script da linha de status.

Fechar a janela não encerra o app: ele fica no ícone da bandeja, perto do relógio, e continua consultando os limites. **Abrir** mostra a janela e **Sair** encerra de vez. Abrir o `.exe` de novo só traz a janela que já está aberta.

> Se o `npm run dist` falhar ao extrair o `winCodeSign` (erro de link simbólico), ative o Modo de Desenvolvedor do Windows ou rode o terminal como administrador uma vez. Se o projeto estiver numa pasta sincronizada (OneDrive e parecidos), pause a sincronização durante o build.

## Como rodar

Requisito: **Node.js 22 ou superior**.

```bash
npm install
npm start
```

| Script | O que faz |
| --- | --- |
| `npm start` | Abre a janela do app |
| `npm test` | Roda os testes automatizados |
| `npm run lint` | ESLint |
| `npm run format:check` | Confere a formatação com o Prettier (`npm run format` corrige) |
| `npm run check` | Lint, formatação e testes, como no CI |
| `npm run smoke` | Abre o app, confere que carregou sem erro e fecha sozinho |
| `npm run screenshot` | Gera um PNG com dados fictícios em `docs/screenshots/` |
| `npm run prova-leitura` | Soma os tokens de hoje direto dos logs, para conferência independente |
| `npm run prova-api` | Faz uma consulta real à API de uso e mostra só percentuais, horários, o status HTTP e os nomes dos campos (nunca o token) |
| `npm run dist` | Gera o instalador e o portátil em `dist/` |
| `npm run dist:dir` | Gera só a pasta `dist/win-unpacked/`, mais rápido, para testar o empacotamento |

> **Se `npm start` falhar com `Cannot read properties of undefined (reading 'disableHardwareAcceleration')`:** o terminal tem a variável `ELECTRON_RUN_AS_NODE` definida, e ela faz o Electron rodar como Node puro. Remova-a antes (PowerShell: `Remove-Item Env:ELECTRON_RUN_AS_NODE`).

## Limites do plano (sessão de 5 h e semana)

Os números chegam sozinhos. Nenhum campo da tela aceita número digitado ou colado. Para cada barra, o app usa a primeira fonte que estiver em dia, nesta ordem:

1. **API de uso** (`api.anthropic.com/api/oauth/usage`), consultada pelo processo principal a cada 2 minutos (dá para mudar em Configurações).
2. **Linha de status do Claude Code**, quando a API não respondeu há pouco.
3. **Estimativa pelos logs**, quando as duas estão velhas.

"Em dia" quer dizer até duas vezes o intervalo mais um minuto (5 minutos, com o padrão). Embaixo de cada barra aparece de onde veio o número, há quanto tempo e o estado, por exemplo `API · há 3 min · ok`.

| Estado | O que quer dizer |
| --- | --- |
| ok | Leitura recente |
| desatualizado | A leitura mais nova é velha e não deu para estimar |
| estimado | Calculado pelos logs, com "~" antes do número |
| aguardando login do Claude Code | A credencial venceu, sumiu ou foi recusada (HTTP 401). Abra o Claude Code e o app volta sozinho |
| erro na consulta | A API respondeu com erro, inclusive 403 (acesso negado à rota); o app tenta de novo com espera crescente |
| sem rede | A consulta não chegou à API; o app tenta de novo quando a rede voltar |
| formato desconhecido | A API respondeu algo que o app não reconhece; nada dessa resposta vai para a tela |
| muitas consultas, aguardando | A API pediu para esperar (429); o app respeita o tempo pedido |
| consulta de rede desligada | A chave de rede está desligada em Configurações |

Se a janela de 5 h ou da semana já reiniciou e ainda não chegou leitura nova, a barra mostra "aguardando nova leitura".

### 1. API de uso

O app lê a credencial que o login do Claude Code já gravou em `~/.claude/.credentials.json` (ou na pasta de `CLAUDE_CONFIG_DIR`). Ele lê **só** `accessToken` e `expiresAt`, a cada ciclo, só no processo principal, e nunca grava nem renova a credencial. O token vai apenas no cabeçalho `Authorization` da chamada à `api.anthropic.com` e não aparece na tela, em log, no IPC nem em arquivo.

Para não sobrecarregar a API: uma consulta por vez, no mínimo 30 s entre duas chamadas, recuo exponencial em falha (até 30 min), `Retry-After` respeitado em 429 (até 60 min) e nenhuma chamada com a credencial vencida.

Para conferir na sua máquina, rode `npm run prova-api`. Ele faz uma consulta e mostra só os percentuais, os horários de reinício, o status HTTP e os nomes dos campos da resposta.

**Limitação:** o app não renova o token. Com o Claude Code fechado por muitas horas, o token vence e as barras ficam em "aguardando login do Claude Code" com o último número e a idade dele. Basta abrir o Claude Code para tudo voltar.

**Risco:** esse endpoint não tem documentação oficial da Anthropic. Ele pode mudar de formato ou passar a recusar clientes de terceiros, e usar o token do Claude Code fora dele pode esbarrar nos termos de uso da Anthropic. Se o formato mudar, o app mostra "formato desconhecido" e cai para as outras fontes, sem quebrar. Quem preferir não arriscar pode desligar a consulta de rede.

### 2. Linha de status do Claude Code

O Claude Code entrega ao script da linha de status os percentuais de uso da assinatura (campo `rate_limits`). O `scripts/statusline.js` pega **só** esses números, grava em `%APPDATA%\dashboard-tokens\limites-auto.json` e mostra `sessão 36% · semana 66%` no Claude Code. O app observa o arquivo e atualiza as barras sozinho.

Para ativar em qualquer pasta, adicione ao seu `~/.claude/settings.json`, trocando o caminho pelo da pasta do projeto (com barras `/`):

```json
"statusLine": {
  "type": "command",
  "command": "node \"C:/caminho/para/dashboard-tokens/scripts/statusline.js\""
}
```

Limitações: só roda onde o Claude Code exibe a linha de status (terminal), vale para sessões iniciadas depois da configuração e os números só se renovam enquanto você usa o Claude Code. Para diagnosticar, veja `%APPDATA%\dashboard-tokens\statusline-ultima-chamada.json` (guarda só os nomes dos campos recebidos, nunca os valores).

### 3. Estimativa pelos logs

Quando a API e a linha de status estão velhas, o app **estima** o valor da janela de agora:

1. Das leituras guardadas, escolhe a mais recente com pelo menos 10% e calcula a **taxa**: quantos % cada token (entrada + saída) valeu naquela janela.
2. Multiplica a taxa pelos tokens dos logs na janela atual: o bloco de 5 h em andamento (sessão) e a semana corrente.
3. Mostra o número com "~" e "calibrado com 61% há 2 h". A próxima leitura da API ou da linha de status substitui a estimativa.

Limitações: não enxerga o uso no claude.ai nem os pesos exatos de cada modelo, e sem nenhuma leitura de pelo menos 10% o app não inventa número.

### Histórico

Cada leitura da API e da linha de status entra em `%APPDATA%\dashboard-tokens\limites.json`, com a origem. Leituras repetidas (mesmos percentuais, menos de 30 min depois) não são gravadas de novo. As leituras manuais das versões anteriores continuam no arquivo e aparecem no gráfico "Uso da semana" até saírem da janela de 14 dias.

### Configurações

O botão **Configurações**, no cartão dos limites, abre três opções. Elas ficam em `%APPDATA%\dashboard-tokens\configuracoes.json`.

- **Intervalo entre consultas:** 30 s, 1 min, 2 min (padrão), 5 min ou 10 min.
- **Consultar a API de uso:** ligada por padrão. Desligada, o app não usa a rede e as barras vêm da linha de status ou da estimativa.
- **Abrir com o Windows:** desligada por padrão. Ligada, o app entra na inicialização do Windows e começa só com o ícone na bandeja. Só funciona no app instalado ou no portátil, não no `npm start`.

### Alerta

Amarelo a partir de 80% e vermelho a partir de 95%, com ícone e texto. Para mudar, edite `"alerta": { "atencao": 80, "critico": 95 }` em `%APPDATA%\dashboard-tokens\limites.json`.

## Privacidade e segurança

- Lê somente `~/.claude/projects/**/*.jsonl` e somente metadados de uso. O projeto aparece só pelo **nome da última pasta**, nunca pelo caminho completo.
- Do `.credentials.json` do Claude Code, lê só `accessToken` e `expiresAt`, a cada ciclo, só no processo principal, e nunca grava nem renova. Não lê `settings.json` nem `history.jsonl`.
- A única conexão de rede é a consulta à `api.anthropic.com`, que pode ser desligada em Configurações. A tela não tem acesso à rede (CSP `default-src 'none'`). Sem telemetria, sem CDN: fontes e bibliotecas são locais.
- O token não aparece na tela, em log, no IPC nem em arquivo; o `test/sigilo.test.js` confere isso. Detalhes em [SECURITY.md](SECURITY.md).
- Eventos de erro são capturados e registrados no console, sem derrubar o app; se a pasta de logs não puder ser lida, a tela mostra um estado de erro claro.
- Os testes usam só dados fictícios (`fixtures/`).

## Estrutura

```
src/
  main/             processo principal: leitura de logs, agregação, consulta da API, limites, estimativa, bandeja, janela
  renderer/         interface em HTML, CSS e JavaScript puros (gráficos em SVG)
fixtures/           logs, limites, credenciais e respostas da API fictícios usados nos testes
test/               testes automatizados (node:test)
scripts/            smoke test, captura de tela, prova de leitura, prova da API e linha de status
docs/screenshots/   captura de tela com dados fictícios
```

## Contribuindo e segurança

Veja [CONTRIBUTING.md](CONTRIBUTING.md) e [SECURITY.md](SECURITY.md). As mudanças ficam em [CHANGELOG.md](CHANGELOG.md).

## Licença

[MIT](LICENSE)
