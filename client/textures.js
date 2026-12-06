import * as THREE from 'three';

// WHY: Превращаем карту высот (Float32Array) в tangent-space Normal Map через оператор Собеля
function heightToNormalCanvas(hData, size, strength = 3.0) {
  const cNorm = document.createElement('canvas');
  cNorm.width = cNorm.height = size;
  const nCtx = cNorm.getContext('2d');
  const nImg = nCtx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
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
  return cNorm;
}

// WHY: 512x512 процедурные PBR-текстуры (albedo + Sobel normalMap + roughnessMap) без «пиксельных» прямоугольников
function buildPBRTextures(baseRGB, pattern, roughBase = 0.85, anisotropy = 8) {
  const size = 512;
  const hData = new Float32Array(size * size);
  hData.fill(0.5);

  const cAlbedo = document.createElement('canvas');
  cAlbedo.width = cAlbedo.height = size;
  const aCtx = cAlbedo.getContext('2d');

  const cRough = document.createElement('canvas');
  cRough.width = cRough.height = size;
  const rCtx = cRough.getContext('2d');

  const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
  const baseR = Math.round(roughBase * 255);
  aCtx.fillStyle = `rgb(${baseRGB[0]},${baseRGB[1]},${baseRGB[2]})`;
  aCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = `rgb(${baseR},${baseR},${baseR})`;
  rCtx.fillRect(0, 0, size, size);

  const addHeightCircle = (cx, cy, rad, delta) => {
    const r2 = rad * rad;
    const x0 = Math.floor(cx - rad), x1 = Math.ceil(cx + rad);
    const y0 = Math.floor(cy - rad), y1 = Math.ceil(cy + rad);
    for (let y = y0; y <= y1; y++) {
      const wy = ((y % size) + size) % size;
      const dy = y - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const d2 = dx * dx + dy * dy;
        if (d2 >= r2) continue;
        const wx = ((x % size) + size) % size;
        const fall = 1 - Math.sqrt(d2) / rad;
        hData[wy * size + wx] = Math.max(0, Math.min(1, hData[wy * size + wx] + delta * fall));
      }
    }
  };

  if (pattern === 'brick') {
    // Индивидуальная тонировка каждого камня в кладке + фаска + трещины
    const rowH = 64, colW = 128;
    for (let row = 0; row < size / rowH; row++) {
      const y = row * rowH;
      const off = (row % 2 === 0) ? 0 : colW / 2;
      for (let col = -1; col <= size / colW; col++) {
        const x = col * colW + off;
        const tone = (Math.random() - 0.5) * 26;
        const warm = (Math.random() - 0.5) * 10;
        aCtx.fillStyle = `rgb(${clamp255(baseRGB[0] + tone + warm)},${clamp255(baseRGB[1] + tone)},${clamp255(baseRGB[2] + tone - warm * 0.5)})`;
        aCtx.fillRect(x + 3, y + 3, colW - 6, rowH - 6);
        const rv = clamp255(baseR + (Math.random() - 0.5) * 40);
        rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
        rCtx.fillRect(x + 3, y + 3, colW - 6, rowH - 6);
      }
    }
    // Органическая зернистость камня
    for (let i = 0; i < 1400; i++) {
      const x = Math.random() * size, y = Math.random() * size, rad = 3 + Math.random() * 14;
      const d = (Math.random() - 0.5) * 32;
      aCtx.fillStyle = `rgba(${clamp255(baseRGB[0] + d)},${clamp255(baseRGB[1] + d)},${clamp255(baseRGB[2] + d)},0.25)`;
      aCtx.beginPath(); aCtx.arc(x, y, rad, 0, Math.PI * 2); aCtx.fill();
      addHeightCircle(x, y, Math.min(8, rad * 0.6), d / 260);
    }
    // Глубокие швы кладки
    const carveSeam = (x1, y1, x2, y2, w) => {
      aCtx.strokeStyle = 'rgba(10, 8, 7, 0.72)';
      aCtx.lineWidth = w + 3;
      aCtx.beginPath(); aCtx.moveTo(x1, y1); aCtx.lineTo(x2, y2); aCtx.stroke();
      rCtx.strokeStyle = 'rgb(248,248,248)';
      rCtx.lineWidth = w + 2;
      rCtx.beginPath(); rCtx.moveTo(x1, y1); rCtx.lineTo(x2, y2); rCtx.stroke();
      const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1));
      for (let s = 0; s <= steps; s++) {
        const px = Math.round(x1 + ((x2 - x1) * s) / (steps || 1));
        const py = Math.round(y1 + ((y2 - y1) * s) / (steps || 1));
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const nx = ((px + dx) % size + size) % size;
            const ny = ((py + dy) % size + size) % size;
            hData[ny * size + nx] = Math.min(hData[ny * size + nx], 0.08 + (Math.abs(dx) + Math.abs(dy)) * 0.06);
          }
        }
      }
    };
    for (let y = 0; y < size; y += rowH) {
      carveSeam(0, y, size, y, 3);
      const off = ((y / rowH) % 2 === 0) ? 0 : colW / 2;
      for (let x = off; x < size; x += colW) carveSeam(x, y, x, y + rowH, 3);
    }
  } else if (pattern === 'plank' || pattern === 'barrel') {
    const plankW = pattern === 'barrel' ? 42 : 64;
    for (let x = 0; x < size; x += plankW) {
      const tone = (Math.random() - 0.5) * 24;
      aCtx.fillStyle = `rgb(${clamp255(baseRGB[0] + tone)},${clamp255(baseRGB[1] + tone * 0.85)},${clamp255(baseRGB[2] + tone * 0.65)})`;
      aCtx.fillRect(x, 0, plankW, size);
      // Волокна древесины вдоль доски
      for (let f = 0; f < 36; f++) {
        const fx = x + 2 + Math.random() * (plankW - 4);
        const fd = (Math.random() - 0.5) * 28;
        aCtx.strokeStyle = `rgba(${clamp255(baseRGB[0] + fd)},${clamp255(baseRGB[1] + fd * 0.8)},${clamp255(baseRGB[2] + fd * 0.6)},0.45)`;
        aCtx.lineWidth = 1 + Math.random() * 2;
        aCtx.beginPath();
        aCtx.moveTo(fx, 0);
        aCtx.bezierCurveTo(fx + (Math.random() - 0.5) * 8, size * 0.33, fx + (Math.random() - 0.5) * 8, size * 0.66, fx, size);
        aCtx.stroke();
      }
      // Шов между досками
      aCtx.fillStyle = 'rgba(12, 8, 5, 0.72)';
      aCtx.fillRect(x, 0, 3, size);
      for (let y = 0; y < size; y++) {
        hData[y * size + (x % size)] = 0.08;
        hData[y * size + ((x + 1) % size)] = 0.14;
      }
      // Шляпки гвоздей
      if (pattern === 'plank') {
        for (const ny of [24, size - 24]) {
          aCtx.fillStyle = 'rgba(28, 28, 32, 0.85)';
          aCtx.beginPath(); aCtx.arc(x + 10, ny, 3, 0, Math.PI * 2); aCtx.fill();
          aCtx.beginPath(); aCtx.arc(x + plankW - 10, ny, 3, 0, Math.PI * 2); aCtx.fill();
        }
      }
    }
    // Железные обручи с заклёпками для бочек
    if (pattern === 'barrel') {
      for (const hy of [110, 390]) {
        aCtx.fillStyle = 'rgb(44, 48, 54)';
        aCtx.fillRect(0, hy, size, 34);
        rCtx.fillStyle = 'rgb(105, 105, 105)';
        rCtx.fillRect(0, hy, size, 34);
        for (let y = hy; y < hy + 34; y++) {
          for (let x = 0; x < size; x++) hData[y * size + x] = 0.82;
        }
        for (let rx = 20; rx < size; rx += 64) {
          aCtx.fillStyle = 'rgb(74, 80, 90)';
          aCtx.beginPath(); aCtx.arc(rx, hy + 17, 4, 0, Math.PI * 2); aCtx.fill();
          addHeightCircle(rx, hy + 17, 5, 0.25);
        }
      }
    }
  } else if (pattern === 'metal') {
    for (let i = 0; i < 650; i++) {
      const y = Math.random() * size;
      const d = (Math.random() - 0.5) * 34;
      aCtx.strokeStyle = `rgba(${clamp255(baseRGB[0] + d)},${clamp255(baseRGB[1] + d)},${clamp255(baseRGB[2] + d)},0.38)`;
      aCtx.lineWidth = 1 + Math.random() * 1.5;
      aCtx.beginPath(); aCtx.moveTo(0, y); aCtx.lineTo(size, y + (Math.random() - 0.5) * 14); aCtx.stroke();
      const rv = clamp255(baseR - d * 1.1);
      rCtx.strokeStyle = `rgba(${rv},${rv},${rv},0.45)`;
      rCtx.beginPath(); rCtx.moveTo(0, y); rCtx.lineTo(size, y + (Math.random() - 0.5) * 14); rCtx.stroke();
    }
    // Лёгкая патина и заклёпки по краю листа
    for (let rx = 24; rx < size; rx += 64) {
      for (const ry of [18, size - 18]) {
        aCtx.fillStyle = 'rgba(52, 56, 64, 0.9)';
        aCtx.beginPath(); aCtx.arc(rx, ry, 5, 0, Math.PI * 2); aCtx.fill();
        addHeightCircle(rx, ry, 6, 0.3);
      }
    }
  } else {
    // Многослойная земля/грязь с влажными участками и галькой
    for (let i = 0; i < 1800; i++) {
      const x = Math.random() * size, y = Math.random() * size;
      const rad = 3 + Math.random() * 18;
      const d = (Math.random() - 0.5) * 34;
      aCtx.fillStyle = `rgba(${clamp255(baseRGB[0] + d)},${clamp255(baseRGB[1] + d * 0.95)},${clamp255(baseRGB[2] + d * 0.85)},0.32)`;
      aCtx.beginPath(); aCtx.arc(x, y, rad, 0, Math.PI * 2); aCtx.fill();
      const rv = clamp255(baseR - d * 1.4);
      rCtx.fillStyle = `rgba(${rv},${rv},${rv},0.35)`;
      rCtx.beginPath(); rCtx.arc(x, y, rad, 0, Math.PI * 2); rCtx.fill();
      addHeightCircle(x, y, Math.min(8, rad * 0.5), d / 240);
    }
  }

  // Лёгкий вертикальный AO-градиент для стыков стен
  const grad = aCtx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, 'rgba(0,0,0,0.22)');
  grad.addColorStop(0.14, 'rgba(0,0,0,0)');
  grad.addColorStop(0.86, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.28)');
  aCtx.fillStyle = grad;
  aCtx.fillRect(0, 0, size, size);

  const cNorm = heightToNormalCanvas(hData, size, 3.0);
  const map = new THREE.CanvasTexture(cAlbedo);
  const normalMap = new THREE.CanvasTexture(cNorm);
  const roughnessMap = new THREE.CanvasTexture(cRough);
  for (const t of [map, normalMap, roughnessMap]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = anisotropy;
  }
  map.colorSpace = THREE.SRGBColorSpace;
  return { map, normalMap, roughnessMap };
}

// WHY: Бесшовная процедурная normal map ряби для реки и моря (0 внешних файлов)
function createWaterNormalTexture() {
  const size = 256;
  const hData = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2;
      const v = (y / size) * Math.PI * 2;
      hData[y * size + x] =
        0.5 +
        Math.sin(u * 4 + v * 2) * 0.14 +
        Math.cos(u * 3 - v * 5) * 0.12 +
        Math.sin(u * 9 + v * 7) * 0.06;
    }
  }
  const tex = new THREE.CanvasTexture(heightToNormalCanvas(hData, size, 2.2));
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 16);
  return tex;
}

// WHY: Тканевая текстура багрового знамени с золотым средневековым крестом
function createBannerTexture() {
  const w = 128, h = 256;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#6e1616';
  ctx.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += 3) {
    for (let x = 0; x < w; x += 3) {
      const d = (((x + y) % 6 === 0) ? 10 : -10) + (Math.random() - 0.5) * 12;
      ctx.fillStyle = `rgb(${Math.max(0, 110 + d)},${Math.max(0, 22 + d * 0.4)},${Math.max(0, 22 + d * 0.4)})`;
      ctx.fillRect(x, y, 3, 3);
    }
  }
  ctx.strokeStyle = '#c99a3b';
  ctx.lineWidth = 6;
  ctx.strokeRect(10, 10, w - 20, h - 20);
  ctx.fillStyle = '#d4a644';
  ctx.fillRect(w / 2 - 7, 48, 14, 130);
  ctx.fillRect(28, 92, w - 56, 14);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// WHY: Процедурная ночная PMREM env-карта (лунное небо + тёплый отсвет факелов) оживляет PBR-металл, доспехи и воду
export function createNightEnvMap(renderer) {
  if (!renderer) return null;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const skyGeo = new THREE.SphereGeometry(20, 16, 12);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: 'varying vec3 vPos; void main(){ vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `
      varying vec3 vPos;
      void main() {
        vec3 d = normalize(vPos);
        vec3 col = mix(vec3(0.06, 0.05, 0.05), vec3(0.14, 0.22, 0.36), smoothstep(-0.2, 0.7, d.y));
        float moon = pow(max(dot(d, normalize(vec3(0.35, 0.65, 0.45))), 0.0), 28.0);
        float torch = pow(max(dot(d, normalize(vec3(-0.6, -0.1, -0.5))), 0.0), 6.0) * 0.55;
        col += vec3(0.75, 0.85, 1.0) * moon + vec3(1.0, 0.52, 0.18) * torch;
        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));
  const rt = pmrem.fromScene(envScene, 0.04);
  skyGeo.dispose();
  skyMat.dispose();
  pmrem.dispose();
  return rt.texture;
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

export function createMaterialLibrary(maxAniso = 8) {
  const aniso = Math.min(8, Math.max(1, maxAniso));
  const stone = buildPBRTextures([76, 82, 92], 'brick', 0.88, aniso);
  const wood = buildPBRTextures([96, 66, 42], 'plank', 0.84, aniso);
  const barrel = buildPBRTextures([90, 60, 36], 'barrel', 0.82, aniso);
  const dirt = buildPBRTextures([52, 47, 42], 'dirt', 0.95, aniso);
  const metal = buildPBRTextures([102, 110, 122], 'metal', 0.36, aniso);
  const waterNormal = createWaterNormalTexture();
  const bannerTex = createBannerTexture();

  for (const t of [dirt.map, dirt.normalMap, dirt.roughnessMap]) t.repeat.set(28, 28);

  return {
    stone: new THREE.MeshStandardMaterial({
      map: stone.map, normalMap: stone.normalMap, normalScale: new THREE.Vector2(1.05, 1.05),
      roughnessMap: stone.roughnessMap, roughness: 0.9, metalness: 0.08, vertexColors: true
    }),
    roof: new THREE.MeshStandardMaterial({
      map: stone.map, normalMap: stone.normalMap, normalScale: new THREE.Vector2(1.05, 1.05),
      roughnessMap: stone.roughnessMap, roughness: 0.9, metalness: 0.08
    }),
    wood: new THREE.MeshStandardMaterial({
      map: wood.map, normalMap: wood.normalMap, normalScale: new THREE.Vector2(0.9, 0.9),
      roughnessMap: wood.roughnessMap, roughness: 0.84, metalness: 0.05
    }),
    barrel: new THREE.MeshStandardMaterial({
      map: barrel.map, normalMap: barrel.normalMap, normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: barrel.roughnessMap, roughness: 0.82, metalness: 0.18
    }),
    banner: new THREE.MeshStandardMaterial({
      map: bannerTex, roughness: 0.86, metalness: 0.08
    }),
    dirt: new THREE.MeshStandardMaterial({
      map: dirt.map, normalMap: dirt.normalMap, normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: dirt.roughnessMap, roughness: 0.95, metalness: 0.0, vertexColors: true
    }),
    metal: new THREE.MeshStandardMaterial({
      map: metal.map, normalMap: metal.normalMap, normalScale: new THREE.Vector2(0.65, 0.65),
      roughnessMap: metal.roughnessMap, roughness: 0.36, metalness: 0.86
    }),
    waterNormal,
    tree: new THREE.MeshStandardMaterial({ color: 0x3b2c20, roughness: 0.92 }),
    foliage: new THREE.MeshStandardMaterial({ color: 0x1c3123, roughness: 0.9 }),
    fire: new THREE.MeshBasicMaterial({ color: 0xff7722 }),
    oil: new THREE.MeshStandardMaterial({ color: 0x141210, roughness: 0.14, metalness: 0.3 })
  };
}
