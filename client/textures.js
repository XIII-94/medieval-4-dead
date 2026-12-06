import * as THREE from 'three';

// WHY: Генерируем Heightmap -> Sobel Normal Map + Roughness Map + AO-затемнение швов процедурно на Canvas без внешних ассетов
function buildPBRTextures(baseRGB, grain, pattern, roughBase = 0.85) {
  const size = 256;
  const hData = new Float32Array(size * size);

  const cAlbedo = document.createElement('canvas');
  cAlbedo.width = cAlbedo.height = size;
  const aCtx = cAlbedo.getContext('2d');

  const cRough = document.createElement('canvas');
  cRough.width = cRough.height = size;
  const rCtx = cRough.getContext('2d');

  // Базовая заливка
  aCtx.fillStyle = `rgb(${baseRGB[0]},${baseRGB[1]},${baseRGB[2]})`;
  aCtx.fillRect(0, 0, size, size);
  const baseR = Math.round(roughBase * 255);
  rCtx.fillStyle = `rgb(${baseR},${baseR},${baseR})`;
  rCtx.fillRect(0, 0, size, size);

  // Процедурный шум зернистости + заполнение карты высот
  hData.fill(0.5);
  for (let i = 0; i < grain; i++) {
    const x = Math.floor(Math.random() * size);
    const y = Math.floor(Math.random() * size);
    const w = 2 + Math.floor(Math.random() * 8);
    const h = 2 + Math.floor(Math.random() * 8);
    const delta = (Math.random() - 0.5) * 42;
    aCtx.fillStyle = `rgb(${Math.max(0, Math.min(255, baseRGB[0] + delta))},${Math.max(0, Math.min(255, baseRGB[1] + delta))},${Math.max(0, Math.min(255, baseRGB[2] + delta))})`;
    aCtx.fillRect(x, y, w, h);

    const rv = Math.max(25, Math.min(250, baseR - delta * 0.9));
    rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rCtx.fillRect(x, y, w, h);

    const hDelta = delta / 160;
    for (let yy = y; yy < Math.min(size, y + h); yy++) {
      for (let xx = x; xx < Math.min(size, x + w); xx++) {
        hData[yy * size + xx] = Math.max(0, Math.min(1, hData[yy * size + xx] + hDelta));
      }
    }
  }

  // Швы кладки/досок с мягким AO-затемнением краёв
  const carveLine = (x1, y1, x2, y2, width) => {
    aCtx.strokeStyle = 'rgba(8, 6, 5, 0.52)';
    aCtx.lineWidth = width + 2;
    aCtx.beginPath(); aCtx.moveTo(x1, y1); aCtx.lineTo(x2, y2); aCtx.stroke();

    rCtx.strokeStyle = 'rgb(245,245,245)';
    rCtx.lineWidth = width + 1;
    rCtx.beginPath(); rCtx.moveTo(x1, y1); rCtx.lineTo(x2, y2); rCtx.stroke();

    // Вдавливаем шов в heightmap для рельефной normal map
    const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1));
    for (let s = 0; s <= steps; s++) {
      const px = Math.round(x1 + ((x2 - x1) * s) / (steps || 1));
      const py = Math.round(y1 + ((y2 - y1) * s) / (steps || 1));
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = (px + dx + size) % size;
          const ny = (py + dy + size) % size;
          hData[ny * size + nx] = 0.08;
        }
      }
    }
  };

  if (pattern === 'brick') {
    for (let y = 0; y < size; y += 32) {
      carveLine(0, y, size, y, 2);
      const offset = (y / 32) % 2 === 0 ? 0 : 32;
      for (let x = offset; x < size; x += 64) carveLine(x, y, x, y + 32, 2);
    }
  } else if (pattern === 'plank') {
    for (let x = 0; x < size; x += 32) carveLine(x, 0, x, size, 2);
  }

  // AO-«грязь» по периметру тайла для объёма в стыках стен
  const grad = aCtx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, 'rgba(0,0,0,0.22)');
  grad.addColorStop(0.15, 'rgba(0,0,0,0)');
  grad.addColorStop(0.85, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.28)');
  aCtx.fillStyle = grad;
  aCtx.fillRect(0, 0, size, size);

  // Sobel-фильтр: heightmap -> Tangent-space Normal Map
  const cNorm = document.createElement('canvas');
  cNorm.width = cNorm.height = size;
  const nCtx = cNorm.getContext('2d');
  const nImg = nCtx.createImageData(size, size);
  const strength = 2.6;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      const dx = (hData[y * size + xp] - hData[y * size + xm]) * strength;
      const dy = (hData[yp * size + x] - hData[ym * size + x]) * strength;
      const len = Math.hypot(dx, dy, 1.0);
      const idx = (y * size + x) * 4;
      nImg.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  const map = new THREE.CanvasTexture(cAlbedo);
  const normalMap = new THREE.CanvasTexture(cNorm);
  const roughnessMap = new THREE.CanvasTexture(cRough);
  for (const t of [map, normalMap, roughnessMap]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
  }
  map.colorSpace = THREE.SRGBColorSpace;
  return { map, normalMap, roughnessMap };
}

// WHY: Процедурная alpha-текстура мха для стыков стен у пола (Пакет E.1) без внешних ассетов
export function createMossTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);
  const cols = ['rgba(42,68,32,0.85)', 'rgba(58,92,38,0.75)', 'rgba(28,48,22,0.9)', 'rgba(72,96,44,0.65)'];
  for (let i = 0; i < 160; i++) {
    const x = 16 + Math.random() * 96;
    const y = 36 + Math.random() * 84;
    const r = 4 + Math.random() * 14;
    ctx.fillStyle = cols[i % cols.length];
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// WHY: Процедурная alpha-текстура паутины для верхних углов высоких стен (Пакет E.1)
export function createCobwebTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);
  ctx.strokeStyle = 'rgba(215, 220, 228, 0.72)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i <= 7; i++) {
    const ang = (i / 7) * (Math.PI * 0.5);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(ang) * 124, Math.sin(ang) * 124);
    ctx.stroke();
  }
  for (let r = 20; r <= 112; r += 18) {
    ctx.beginPath();
    for (let i = 0; i <= 7; i++) {
      const ang = (i / 7) * (Math.PI * 0.5);
      const sag = i > 0 && i < 7 ? r * 0.92 : r;
      const x = Math.cos(ang) * sag;
      const y = Math.sin(ang) * sag;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createMaterialLibrary() {
  const stone = buildPBRTextures([76, 82, 92], 1900, 'brick', 0.88);
  const wood = buildPBRTextures([94, 65, 42], 1500, 'plank', 0.84);
  const dirt = buildPBRTextures([52, 47, 42], 2600, 'none', 0.96);
  const metal = buildPBRTextures([98, 106, 118], 1000, 'none', 0.42);

  for (const t of [dirt.map, dirt.normalMap, dirt.roughnessMap]) t.repeat.set(22, 120);

  return {
    stone: new THREE.MeshStandardMaterial({
      map: stone.map, normalMap: stone.normalMap, normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: stone.roughnessMap, roughness: 0.9, metalness: 0.08, vertexColors: true
    }),
    roof: new THREE.MeshStandardMaterial({
      map: stone.map, normalMap: stone.normalMap, normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: stone.roughnessMap, roughness: 0.9, metalness: 0.08
    }),
    wood: new THREE.MeshStandardMaterial({
      map: wood.map, normalMap: wood.normalMap, normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: wood.roughnessMap, roughness: 0.85, metalness: 0.04
    }),
    dirt: new THREE.MeshStandardMaterial({
      map: dirt.map, normalMap: dirt.normalMap, normalScale: new THREE.Vector2(0.6, 0.6),
      roughnessMap: dirt.roughnessMap, roughness: 0.96, metalness: 0.0, vertexColors: true
    }),
    metal: new THREE.MeshStandardMaterial({
      map: metal.map, normalMap: metal.normalMap, normalScale: new THREE.Vector2(0.5, 0.5),
      roughnessMap: metal.roughnessMap, roughness: 0.45, metalness: 0.8
    }),
    tree: new THREE.MeshStandardMaterial({ color: 0x3b2c20, roughness: 0.92 }),
    foliage: new THREE.MeshStandardMaterial({ color: 0x1c3123, roughness: 0.9 }),
    fire: new THREE.MeshBasicMaterial({ color: 0xff7722 }),
    oil: new THREE.MeshStandardMaterial({ color: 0x141210, roughness: 0.14, metalness: 0.3 })
  };
}
