# Como contribuir

Obrigado pelo interesse! Este é um projeto de estudo, então sugestões e correções são bem-vindas.

## Rodando localmente

```bash
npm install
npm run check     # lint + formatação + testes
npm start         # abre o app (Windows)
```

## Antes de abrir um Pull Request

1. Crie uma branch a partir da `main`.
2. Rode `npm run check`: o CI roda os mesmos passos.
3. Escreva commits curtos no formato `tipo: descrição` (`feat`, `fix`, `docs`, `chore`, `test`, `style`, `ci`).
4. Inclua teste para o que mudou, quando houver comportamento novo.

## Regras importantes

- **Nunca** envie logs reais, credenciais, o `settings.local.json` nem dados pessoais. Teste só com `fixtures/`.
- O app não pode fazer rede nem telemetria: mudanças que adicionem isso não serão aceitas.
- Use `npm run format` antes de commitar. Se `npm install` baixar o Electron e você só quer rodar os testes, defina `ELECTRON_SKIP_BINARY_DOWNLOAD=1`.
