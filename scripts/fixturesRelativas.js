// Copia os logs ficticios para uma pasta temporaria deslocando todos os horarios
// para que o mais recente caia na hora de referencia (por padrao, 1 h atras).
// Assim "Hoje", "7 dias" e "Por dia" mostram dados em qualquer data de captura,
// e a fixture original (usada nos testes) continua intacta e com datas fixas.
'use strict';
const fs = require('fs');
const path = require('path');

const PADRAO_TIMESTAMP = /"timestamp":"([^"]+)"/g;

function listarArquivos(pasta) {
  return fs.readdirSync(pasta, { withFileTypes: true }).flatMap((e) => {
    const caminho = path.join(pasta, e.name);
    return e.isDirectory() ? listarArquivos(caminho) : [caminho];
  });
}

function maiorTimestamp(textos) {
  let maior = -Infinity;
  for (const texto of textos) {
    for (const [, valor] of texto.matchAll(PADRAO_TIMESTAMP)) {
      const ms = Date.parse(valor);
      if (!Number.isNaN(ms) && ms > maior) maior = ms;
    }
  }
  return maior;
}

function deslocarTimestamps(texto, deltaMs) {
  return texto.replace(PADRAO_TIMESTAMP, (inteiro, valor) => {
    const ms = Date.parse(valor);
    return Number.isNaN(ms) ? inteiro : `"timestamp":"${new Date(ms + deltaMs).toISOString()}"`;
  });
}

function copiarComDatasRelativas(origem, destino, referenciaMs = Date.now() - 3600 * 1000) {
  const arquivos = listarArquivos(origem);
  const textos = arquivos.map((arquivo) => fs.readFileSync(arquivo, 'utf8'));
  const maior = maiorTimestamp(textos);
  const delta = Number.isFinite(maior) ? referenciaMs - maior : 0;
  arquivos.forEach((arquivo, i) => {
    const saida = path.join(destino, path.relative(origem, arquivo));
    fs.mkdirSync(path.dirname(saida), { recursive: true });
    fs.writeFileSync(saida, deslocarTimestamps(textos[i], delta));
  });
  return delta;
}

module.exports = { copiarComDatasRelativas, deslocarTimestamps, maiorTimestamp };
