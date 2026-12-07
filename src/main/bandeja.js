// @ts-check
// Icone na bandeja do Windows (perto do relogio): fechar a janela deixa o app
// rodando aqui, e o ciclo de consulta continua. Menu com "Abrir" e "Sair".
// O icone e desenhado em codigo (sem arquivo de imagem): um circulo na cor de
// destaque do app.
'use strict';
const { Tray, Menu, nativeImage } = require('electron');

const TAMANHO = 16;
const COR_DESTAQUE = { r: 0xf0, g: 0x8a, b: 0x57 }; // --accent-dark do tokens.css

/**
 * Bitmap BGRA 16x16 com um circulo cheio, borda suavizada.
 * @returns {Buffer}
 */
function desenharCirculo() {
  const pixels = Buffer.alloc(TAMANHO * TAMANHO * 4);
  const centro = (TAMANHO - 1) / 2;
  const raio = TAMANHO / 2 - 1;
  for (let y = 0; y < TAMANHO; y++) {
    for (let x = 0; x < TAMANHO; x++) {
      const distancia = Math.hypot(x - centro, y - centro);
      const cobertura = Math.max(0, Math.min(1, raio + 0.5 - distancia));
      const i = (y * TAMANHO + x) * 4;
      pixels[i] = COR_DESTAQUE.b;
      pixels[i + 1] = COR_DESTAQUE.g;
      pixels[i + 2] = COR_DESTAQUE.r;
      pixels[i + 3] = Math.round(cobertura * 255);
    }
  }
  return pixels;
}

/**
 * Cria o icone da bandeja. Guarde o retorno numa variavel que viva enquanto o
 * app viver (senao o coletor de lixo some com o icone).
 * @param {{ aoAbrir: () => void, aoSair: () => void }} acoes
 * @returns {Electron.Tray}
 */
function criarBandeja({ aoAbrir, aoSair }) {
  const icone = nativeImage.createFromBitmap(desenharCirculo(), { width: TAMANHO, height: TAMANHO });
  const bandeja = new Tray(icone);
  bandeja.setToolTip('TokenEye');
  bandeja.setContextMenu(
    Menu.buildFromTemplate([{ label: 'Abrir', click: () => aoAbrir() }, { type: 'separator' }, { label: 'Sair', click: () => aoSair() }]),
  );
  bandeja.on('click', () => aoAbrir());
  bandeja.on('double-click', () => aoAbrir());
  return bandeja;
}

module.exports = { criarBandeja };
