import * as THREE from 'three';

export interface SceneTextureBundle {
  blueTileMap: THREE.CanvasTexture;
  greenTileMap: THREE.CanvasTexture;
  tileBumpMap: THREE.CanvasTexture;
  latticeMap: THREE.CanvasTexture;
  latticeEmissiveMap: THREE.CanvasTexture;
  marbleMap: THREE.CanvasTexture;
  marbleBumpMap: THREE.CanvasTexture;
  rockBumpMap: THREE.CanvasTexture;
  friezeMap: THREE.CanvasTexture;
  contactShadowMap: THREE.CanvasTexture;
  particleMap: THREE.CanvasTexture;
  snowflakeMap: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function configureTexture(
  canvas: HTMLCanvasElement,
  anisotropy: number,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function createGlazedTileColor(baseHex: string, highlightHex: string, grooveHex: string): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);

  const cols = 16;
  const colW = 256 / cols;
  for (let i = 0; i < cols; i++) {
    const x = i * colW;
    const grad = ctx.createLinearGradient(x, 0, x + colW, 0);
    grad.addColorStop(0, grooveHex);
    grad.addColorStop(0.28, baseHex);
    grad.addColorStop(0.55, highlightHex);
    grad.addColorStop(0.82, baseHex);
    grad.addColorStop(1, grooveHex);
    ctx.fillStyle = grad;
    ctx.fillRect(x, 0, colW, 256);
  }

  // Horizontal overlapping tile courses
  const rows = 12;
  const rowH = 256 / rows;
  ctx.strokeStyle = grooveHex;
  ctx.lineWidth = 2;
  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(0, y + 1, 256, 3);
  }
  return canvas;
}

function createTileBump(): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 256, 256);
  const cols = 16;
  const colW = 256 / cols;
  for (let i = 0; i < cols; i++) {
    const x = i * colW;
    const grad = ctx.createLinearGradient(x, 0, x + colW, 0);
    grad.addColorStop(0, '#282828');
    grad.addColorStop(0.5, '#f2f2f2');
    grad.addColorStop(1, '#282828');
    ctx.fillStyle = grad;
    ctx.fillRect(x, 0, colW, 256);
  }
  const rows = 12;
  const rowH = 256 / rows;
  for (let r = 0; r < rows; r++) {
    ctx.fillStyle = '#303030';
    ctx.fillRect(0, r * rowH, 256, 3);
  }
  return canvas;
}

function createLatticeCanvas(emissiveOnly: boolean): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(256, 256);
  // Soft warm silk-paper backing (low-saturation antique rice paper)
  ctx.fillStyle = emissiveOnly ? '#d99e52' : '#e0d3bc';
  ctx.fillRect(0, 0, 256, 256);

  // Delicate vertical paper mullion backing shadow
  ctx.fillStyle = emissiveOnly ? 'rgba(225,135,55,0.14)' : 'rgba(135,105,70,0.10)';
  for (let x = 0; x < 256; x += 32) {
    ctx.fillRect(x, 0, 2, 256);
  }

  // Calm lacquer cinnabar wood frame & orderly vertical/horizontal 格栅 mullions
  const wood = emissiveOnly ? '#000000' : '#6c2621';
  const goldTrim = emissiveOnly ? '#000000' : '#967a48';

  ctx.strokeStyle = wood;
  ctx.lineWidth = 12;
  ctx.strokeRect(6, 6, 244, 244);

  // Lower solid wainscot panel (裙板) with subtle inner molding
  ctx.fillStyle = wood;
  ctx.fillRect(0, 176, 256, 80);
  ctx.strokeStyle = goldTrim;
  ctx.lineWidth = 3;
  ctx.strokeRect(22, 192, 212, 48);

  // Orderly vertical stiles & horizontal muntins (工整直棂与横档，无杂乱斜交叉)
  ctx.strokeStyle = wood;
  ctx.lineWidth = 6;
  for (const x of [64, 128, 192]) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 176);
    ctx.stroke();
  }

  ctx.lineWidth = 4;
  for (const x of [32, 96, 160, 224]) {
    ctx.beginPath();
    ctx.moveTo(x, 10);
    ctx.lineTo(x, 176);
    ctx.stroke();
  }
  for (const y of [44, 88, 132]) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }

  return canvas;
}

function createMarbleCanvas(isBump: boolean): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(256, 256);
  // Warm antique stone ivory-grey rather than stark pure white
  ctx.fillStyle = isBump ? '#989898' : '#dbd2c1';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle ashlar stone block joints
  const rows = 4;
  const rowH = 256 / rows;
  ctx.strokeStyle = isBump ? '#4c4c4c' : '#bdb099';
  ctx.lineWidth = 2;
  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
    const offset = (r % 2) * 64;
    for (let c = 0; c < 2; c++) {
      const x = (c * 128 + offset) % 256;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + rowH);
      ctx.stroke();
    }
  }

  // Delicate mineral veins
  ctx.strokeStyle = isBump ? 'rgba(110,110,110,0.2)' : 'rgba(165,150,126,0.24)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 16; i++) {
    ctx.beginPath();
    const sy = (i * 37) % 256;
    ctx.moveTo(0, sy);
    ctx.bezierCurveTo(85, sy + 14, 170, sy - 16, 256, sy + 6);
    ctx.stroke();
  }
  return canvas;
}

function createRockBumpCanvas(): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 256, 256);

  // Chiseled brush-stroke striations (斧劈皴 - traditional Chinese landscape rock texture)
  for (let i = 0; i < 140; i++) {
    const x = ((i * 73) % 256);
    const y = ((i * 137) % 256);
    const len = 18 + (i % 36);
    const shade = i % 2 === 0 ? 'rgba(235,235,235,0.22)' : 'rgba(40,40,40,0.24)';
    ctx.strokeStyle = shade;
    ctx.lineWidth = 2 + (i % 3);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (i % 10) - 5, y + len);
    ctx.stroke();
  }
  return canvas;
}

function createFriezeCanvas(): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(512, 128);
  // Desaturated antique Qinglv bracket beam painting (低饱和青绿旧金彩画)
  ctx.fillStyle = '#2d4e5a';
  ctx.fillRect(0, 0, 512, 128);

  // Top & bottom calm cinnabar/old-gold borders
  ctx.fillStyle = '#6c2520';
  ctx.fillRect(0, 0, 512, 18);
  ctx.fillRect(0, 110, 512, 18);

  ctx.fillStyle = '#977b47';
  ctx.fillRect(0, 18, 512, 6);
  ctx.fillRect(0, 104, 512, 6);

  // Repeating muted celadon & antique gold medallions
  for (let x = 32; x < 512; x += 64) {
    ctx.fillStyle = '#366052';
    ctx.fillRect(x - 22, 32, 44, 64);
    ctx.strokeStyle = '#9e824e';
    ctx.lineWidth = 3;
    ctx.strokeRect(x - 22, 32, 44, 64);

    ctx.beginPath();
    ctx.arc(x, 64, 12, 0, Math.PI * 2);
    ctx.fillStyle = '#927644';
    ctx.fill();
  }
  return canvas;
}

function createContactShadowCanvas(): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(128, 128);
  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(18, 14, 10, 0.58)');
  grad.addColorStop(0.55, 'rgba(18, 14, 10, 0.22)');
  grad.addColorStop(1, 'rgba(18, 14, 10, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  return canvas;
}

function createParticleCanvas(): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(64, 64);
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.78)');
  grad.addColorStop(1, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return canvas;
}

function createSnowflakeCanvas(): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(64, 64);
  ctx.translate(32, 32);

  // Soft outer glow halo
  const halo = ctx.createRadialGradient(0, 0, 2, 0, 0, 28);
  halo.addColorStop(0, 'rgba(255,255,255,0.85)');
  halo.addColorStop(0.45, 'rgba(235,245,255,0.32)');
  halo.addColorStop(1, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, 28, 0, Math.PI * 2);
  ctx.fill();

  // Delicate 6-branch snow crystal arms
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.lineCap = 'round';
  ctx.lineWidth = 2.4;
  for (let i = 0; i < 6; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 3);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -22);
    ctx.stroke();

    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(-5, -16);
    ctx.moveTo(0, -11);
    ctx.lineTo(5, -16);
    ctx.moveTo(0, -16);
    ctx.lineTo(-3.5, -20);
    ctx.moveTo(0, -16);
    ctx.lineTo(3.5, -20);
    ctx.stroke();
    ctx.restore();
  }
  return canvas;
}

export function createSceneTextures(renderer: THREE.WebGLRenderer): SceneTextureBundle {
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  // Calm low-saturation slate-grey-blue & ash-celadon roof tiles (沉稳灰青与灰绿瓦面，零玩具感)
  const blueTileMap = configureTexture(
    createGlazedTileColor('#445e6e', '#587383', '#2d414e'),
    anisotropy,
    true,
    4,
    2,
  );
  const greenTileMap = configureTexture(
    createGlazedTileColor('#3d5f53', '#517568', '#294239'),
    anisotropy,
    true,
    4,
    2,
  );
  const tileBumpMap = configureTexture(createTileBump(), anisotropy, false, 4, 2);

  const latticeMap = configureTexture(createLatticeCanvas(false), anisotropy, true, 2, 1);
  const latticeEmissiveMap = configureTexture(createLatticeCanvas(true), anisotropy, true, 2, 1);

  const marbleMap = configureTexture(createMarbleCanvas(false), anisotropy, true, 3, 3);
  const marbleBumpMap = configureTexture(createMarbleCanvas(true), anisotropy, false, 3, 3);

  const rockBumpMap = configureTexture(createRockBumpCanvas(), anisotropy, false, 4, 4);
  const friezeMap = configureTexture(createFriezeCanvas(), anisotropy, true, 4, 1);

  const contactShadowMap = configureTexture(createContactShadowCanvas(), 1, true, 1, 1);
  contactShadowMap.wrapS = THREE.ClampToEdgeWrapping;
  contactShadowMap.wrapT = THREE.ClampToEdgeWrapping;

  const particleMap = configureTexture(createParticleCanvas(), 1, true, 1, 1);
  particleMap.wrapS = THREE.ClampToEdgeWrapping;
  particleMap.wrapT = THREE.ClampToEdgeWrapping;

  const snowflakeMap = configureTexture(createSnowflakeCanvas(), 1, true, 1, 1);
  snowflakeMap.wrapS = THREE.ClampToEdgeWrapping;
  snowflakeMap.wrapT = THREE.ClampToEdgeWrapping;

  return {
    blueTileMap,
    greenTileMap,
    tileBumpMap,
    latticeMap,
    latticeEmissiveMap,
    marbleMap,
    marbleBumpMap,
    rockBumpMap,
    friezeMap,
    contactShadowMap,
    particleMap,
    snowflakeMap,
    dispose: () => {
      blueTileMap.dispose();
      greenTileMap.dispose();
      tileBumpMap.dispose();
      latticeMap.dispose();
      latticeEmissiveMap.dispose();
      marbleMap.dispose();
      marbleBumpMap.dispose();
      rockBumpMap.dispose();
      friezeMap.dispose();
      contactShadowMap.dispose();
      particleMap.dispose();
      snowflakeMap.dispose();
    },
  };
}
