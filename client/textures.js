import * as THREE from 'three';

// WHY: Детерминированный 256-элементный градиентный шум Перлина + fBm для богатых процедурных PBR-текстур
const PERM = new Uint8Array(512);
(() => {
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  let seed = 133742;
  for (let i = 255; i > 0; i--) {
    seed = (seed * 16807) % 2147483647;
    const j = seed % (i + 1);
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
})();

function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a, b, t) {
  return a + t * (b - a);
}

function grad1(hash, x) {
  return (hash & 1) === 0 ? x : -x;
}

function grad2(hash, x, y) {
  switch (hash & 7) {
    case 0: return x + y;
    case 1: return -x + y;
    case 2: return x - y;
    case 3: return -x - y;
    case 4: return x;
    case 5: return -x;
    case 6: return y;
    default: return -y;
  }
}

export function perlin1D(x) {
  const X = Math.floor(x) & 255;
  const xf = x - Math.floor(x);
  const u = fade(xf);
  return lerp(grad1(PERM[X], xf), grad1(PERM[X + 1], xf - 1), u);
}

export function perlin2D(x, y) {
  const X = Math.floor(x) & 255;
  const Y = Math.floor(y) & 255;
  const xf = x - Math.floor(x);
  const yf = y - Math.floor(y);
  const u = fade(xf);
  const v = fade(yf);

  const aa = PERM[PERM[X] + Y];
  const ab = PERM[PERM[X] + Y + 1];
  const ba = PERM[PERM[X + 1] + Y];
  const bb = PERM[PERM[X + 1] + Y + 1];

  const x1 = lerp(grad2(aa, xf, yf), grad2(ba, xf - 1, yf), u);
  const x2 = lerp(grad2(ab, xf, yf - 1), grad2(bb, xf - 1, yf - 1), u);
  return lerp(x1, x2, v);
}

// WHY: Многооктавный фрактальный шум (fBm) в диапазоне примерно [-1, 1] с бесшовным периодическим сэмплингом
export function fbm2D(x, y, octaves = 4, lacunarity = 2.0, gain = 0.5) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += perlin2D(x * freq, y * freq) * amp;
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return norm > 0 ? sum / norm : 0;
}

// WHY: Превращаем карту высот (Float32Array) в tangent-space Normal Map через оператор Собеля 3x3
function heightToNormalCanvas(hData, size, strength = 3.2) {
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
      // WHY: Полное ядро Собеля 3x3 даёт более чистый и детализированный рельеф, чем 2-точечная разность
      const tl = hData[ym * size + xm], t = hData[ym * size + x], tr = hData[ym * size + xp];
      const l = hData[y * size + xm], r = hData[y * size + xp];
      const bl = hData[yp * size + xm], b = hData[yp * size + x], br = hData[yp * size + xp];
      const dx = ((tr + 2 * r + br) - (tl + 2 * l + bl)) * 0.25 * strength;
      const dy = ((bl + 2 * b + br) - (tl + 2 * t + tr)) * 0.25 * strength;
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

// WHY: Улучшенные 512x512 процедурные PBR-текстуры (fBm + слоистость + edge wear + Sobel normalMap + roughnessMap)
function buildPBRTextures(baseRGB, pattern, roughBase = 0.85, anisotropy = 8, size = 512) {
  const hData = new Float32Array(size * size);
  hData.fill(0.5);

  const cAlbedo = document.createElement('canvas');
  cAlbedo.width = cAlbedo.height = size;
  const aCtx = cAlbedo.getContext('2d');
  const aImg = aCtx.createImageData(size, size);

  const cRough = document.createElement('canvas');
  cRough.width = cRough.height = size;
  const rCtx = cRough.getContext('2d');
  const rImg = rCtx.createImageData(size, size);

  const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

  // WHY: Пиксельный проход с Perlin/fBm даёт органическую слоистость, микрорельеф и потёртость краёв
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p4 = idx * 4;

      let r = baseRGB[0];
      let g = baseRGB[1];
      let b = baseRGB[2];
      let rough = roughBase;
      let h = 0.5;

      if (pattern === 'brick') {
        const rowH = 64, colW = 128;
        const row = Math.floor(y / rowH);
        const off = (row % 2 === 0) ? 0 : colW * 0.5;
        const bx = (x + off) % colW;
        const by = y % rowH;
        const col = Math.floor((x + off) / colW);
        const cellSeed = (row * 17 + col * 31) * 0.37;
        const cellTone = perlin1D(cellSeed) * 24;
        const nMacro = fbm2D(u * 6 + cellSeed, v * 6, 4);
        const nMicro = fbm2D(u * 28, v * 28, 3);
        const edgeDist = Math.min(bx, colW - bx, by, rowH - by);
        const isMortar = edgeDist < 3.5 + nMicro * 1.4;
        const edgeWear = edgeDist >= 3.5 && edgeDist < 10 ? (1 - (edgeDist - 3.5) / 6.5) * 16 : 0;

        if (isMortar) {
          r = 26 + nMicro * 10;
          g = 24 + nMicro * 9;
          b = 22 + nMicro * 8;
          rough = 0.96;
          h = 0.12 + nMicro * 0.05;
        } else {
          const delta = cellTone + nMacro * 26 + nMicro * 12 + edgeWear;
          r += delta + cellTone * 0.18;
          g += delta;
          b += delta - cellTone * 0.12;
          rough = clamp01(roughBase - edgeWear * 0.008 - nMacro * 0.12 + nMicro * 0.06);
          h = clamp01(0.58 + nMacro * 0.22 + nMicro * 0.09 - (edgeDist < 7 ? (7 - edgeDist) * 0.04 : 0));
        }
      } else if (pattern === 'plank' || pattern === 'barrel') {
        const plankW = pattern === 'barrel' ? 42 : 64;
        const plankIdx = Math.floor(x / plankW);
        const px = x % plankW;
        const warp = fbm2D(u * 3 + plankIdx * 1.7, v * 2.5, 3) * 0.35;
        const rings = Math.sin((u * 18 + warp * 5) * Math.PI * 2) * 0.5 + 0.5;
        const grain = fbm2D(u * 26, v * 5 + plankIdx * 2.1, 4);
        const plankTone = perlin1D(plankIdx * 3.17) * 20;
        const seam = px < 2 || px > plankW - 2;

        if (seam) {
          r = 16; g = 11; b = 7;
          rough = 0.96;
          h = 0.1;
        } else {
          const d = plankTone + (rings - 0.5) * 18 + grain * 22;
          r += d; g += d * 0.82; b += d * 0.6;
          rough = clamp01(roughBase - grain * 0.12 + (rings - 0.5) * 0.08);
          h = clamp01(0.55 + grain * 0.2 + (rings - 0.5) * 0.08);
        }
      } else if (pattern === 'metal' || pattern === 'knight_armor') {
        const isArmor = pattern === 'knight_armor';
        const brush = fbm2D(u * 4, v * 34, 3);
        const hammer = fbm2D(u * 14, v * 14, 4);
        const scratch = Math.abs(fbm2D(u * 30 + v * 12, v * 6, 2));
        const edgeDist = Math.min(x, size - x, y, size - y);
        const edgeWear = isArmor && edgeDist < 16 ? (1 - edgeDist / 16) * 34 : 0;
        const patina = isArmor ? Math.max(0, fbm2D(u * 5 + 9.2, v * 5 + 3.1, 3) - 0.25) : 0;
        const d = brush * 22 + hammer * (isArmor ? 18 : 12) + edgeWear + (scratch < 0.06 ? 26 : 0);
        r += d - patina * 26;
        g += d - patina * 20;
        b += d + (isArmor ? 6 : 0) - patina * 14;
        rough = clamp01(roughBase - (edgeWear * 0.006) - (scratch < 0.06 ? 0.16 : 0) + patina * 0.42 + hammer * 0.1);
        h = clamp01(0.52 + hammer * 0.16 + brush * 0.08 - (scratch < 0.06 ? 0.1 : 0));
      } else if (pattern === 'dirt') {
        const nMacro = fbm2D(u * 5, v * 5, 4);
        const nMid = fbm2D(u * 16, v * 16, 4);
        const nPebble = fbm2D(u * 42, v * 42, 2);
        const wet = Math.max(0, -nMacro - 0.12);
        const d = nMacro * 26 + nMid * 18 + (nPebble > 0.35 ? 16 : 0);
        r += d - wet * 22;
        g += d * 0.92 - wet * 20;
        b += d * 0.82 - wet * 16;
        rough = clamp01(roughBase - wet * 0.48 + nMid * 0.1);
        h = clamp01(0.5 + nMacro * 0.22 + nMid * 0.14 + (nPebble > 0.35 ? 0.15 : 0));
      } else if (pattern === 'leather' || pattern === 'plague_doctor') {
        const isPlague = pattern === 'plague_doctor';
        const pebble = fbm2D(u * 38, v * 38, 3);
        const crease = Math.abs(fbm2D(u * 6, v * 6, 3));
        const wear = Math.max(0, fbm2D(u * 10 + 4.2, v * 10, 3) - 0.18);
        const seam = isPlague && (Math.abs((x % 128) - 64) < 2);
        const d = pebble * 14 + wear * 26 - (crease < 0.07 ? 20 : 0) - (seam ? 24 : 0);
        r += d + (isPlague ? 2 : 6);
        g += d;
        b += d - (isPlague ? 2 : 4);
        rough = clamp01(roughBase - wear * 0.22 + (crease < 0.07 ? 0.16 : 0) + (isPlague ? -0.08 : 0));
        h = clamp01(0.54 + pebble * 0.12 - (crease < 0.07 ? 0.2 : 0) - (seam ? 0.24 : 0));
      } else if (pattern === 'cloth' || pattern === 'executioner_cloth') {
        const isExec = pattern === 'executioner_cloth';
        const freq = isExec ? 48 : 64;
        const warp = Math.sin(u * freq * Math.PI * 2);
        const weft = Math.sin(v * freq * Math.PI * 2);
        const weave = (warp * weft) * 0.5 + 0.5;
        const fold = fbm2D(u * 5, v * 5, 4);
        const stain = isExec ? Math.max(0, fbm2D(u * 4 + 7.1, v * 4 + 2.3, 3) - 0.22) : 0;
        const d = (weave - 0.5) * 20 + fold * 22;
        r += d + stain * 26;
        g += d - stain * 18;
        b += d - stain * 18;
        rough = clamp01(roughBase - stain * 0.25 + (weave - 0.5) * 0.1);
        h = clamp01(0.5 + (weave - 0.5) * 0.18 + fold * 0.16);
      } else if (pattern === 'flesh') {
        const mottle = fbm2D(u * 7, v * 7, 4);
        const vein = Math.abs(fbm2D(u * 14 + mottle * 1.4, v * 14, 3));
        const pores = fbm2D(u * 44, v * 44, 2);
        const isVein = vein < 0.055;
        const d = mottle * 24 + pores * 8;
        r += d - (isVein ? 14 : 0);
        g += d + (isVein ? 8 : 2);
        b += d + (isVein ? 16 : -2);
        rough = clamp01(roughBase - (isVein ? 0.14 : 0) + pores * 0.08);
        h = clamp01(0.5 + mottle * 0.14 + (isVein ? 0.12 : 0) + pores * 0.06);
      } else if (pattern === 'witch_hair') {
        const wave = fbm2D(u * 4, v * 3, 3) * 0.15;
        const strand = Math.sin((u * 95 + wave * 28) * Math.PI * 2);
        const clumping = fbm2D(u * 18, v * 4, 4);
        const d = strand * 22 + clumping * 28;
        r += d; g += d * 0.98; b += d * 1.04;
        rough = clamp01(roughBase - Math.abs(strand) * 0.14 + clumping * 0.08);
        h = clamp01(0.5 + strand * 0.22 + clumping * 0.15);
      }

      aImg.data[p4] = clamp255(r);
      aImg.data[p4 + 1] = clamp255(g);
      aImg.data[p4 + 2] = clamp255(b);
      aImg.data[p4 + 3] = 255;

      const rv = clamp255(rough * 255);
      rImg.data[p4] = rv;
      rImg.data[p4 + 1] = rv;
      rImg.data[p4 + 2] = rv;
      rImg.data[p4 + 3] = 255;

      hData[idx] = h;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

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
        hData[wy * size + wx] = clamp01(hData[wy * size + wx] + delta * fall);
      }
    }
  };

  // Детали поверх fBm-базы: заклёпки, обручи, шляпки гвоздей
  if (pattern === 'plank') {
    for (let x = 0; x < size; x += 64) {
      for (const ny of [24, size - 24]) {
        aCtx.fillStyle = 'rgba(28, 28, 32, 0.85)';
        aCtx.beginPath(); aCtx.arc(x + 10, ny, 3, 0, Math.PI * 2); aCtx.fill();
        aCtx.beginPath(); aCtx.arc(x + 54, ny, 3, 0, Math.PI * 2); aCtx.fill();
        addHeightCircle(x + 10, ny, 4, 0.22);
        addHeightCircle(x + 54, ny, 4, 0.22);
      }
    }
  } else if (pattern === 'barrel') {
    for (const hy of [110, 390]) {
      aCtx.fillStyle = 'rgb(44, 48, 54)';
      aCtx.fillRect(0, hy, size, 34);
      rCtx.fillStyle = 'rgb(105, 105, 105)';
      rCtx.fillRect(0, hy, size, 34);
      for (let y = hy; y < hy + 34; y++) {
        for (let x = 0; x < size; x++) hData[y * size + x] = 0.84;
      }
      for (let rx = 20; rx < size; rx += 64) {
        aCtx.fillStyle = 'rgb(78, 84, 94)';
        aCtx.beginPath(); aCtx.arc(rx, hy + 17, 4, 0, Math.PI * 2); aCtx.fill();
        addHeightCircle(rx, hy + 17, 5, 0.25);
      }
    }
  } else if (pattern === 'metal' || pattern === 'knight_armor') {
    for (let rx = 24; rx < size; rx += 64) {
      for (const ry of [18, size - 18]) {
        aCtx.fillStyle = 'rgba(56, 60, 68, 0.92)';
        aCtx.beginPath(); aCtx.arc(rx, ry, 5, 0, Math.PI * 2); aCtx.fill();
        addHeightCircle(rx, ry, 6, 0.28);
      }
    }
  }

  // Лёгкий вертикальный AO-градиент для стыков стен
  if (pattern === 'brick' || pattern === 'plank' || pattern === 'barrel') {
    const grad = aCtx.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0, 'rgba(0,0,0,0.20)');
    grad.addColorStop(0.14, 'rgba(0,0,0,0)');
    grad.addColorStop(0.86, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.26)');
    aCtx.fillStyle = grad;
    aCtx.fillRect(0, 0, size, size);
  }

  const cNorm = heightToNormalCanvas(hData, size, pattern === 'brick' ? 3.4 : 2.8);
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
      const d = (((x + y) % 6 === 0) ? 10 : -10) + perlin2D(x * 0.12, y * 0.12) * 14;
      ctx.fillStyle = `rgb(${Math.max(0, Math.round(110 + d))},${Math.max(0, Math.round(22 + d * 0.4))},${Math.max(0, Math.round(22 + d * 0.4))})`;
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

// WHY: Сохраняем ссылку на процедурную normalMap в userData для переключения пресетов качества (LOW/MEDIUM vs HIGH/ULTRA)
function makeStdMat(maps, params) {
  const mat = new THREE.MeshStandardMaterial({
    map: maps.map,
    normalMap: maps.normalMap,
    roughnessMap: maps.roughnessMap,
    ...params
  });
  mat.userData._procNormalMap = maps.normalMap;
  mat.userData._pbrManaged = true;
  return mat;
}

export function createMaterialLibrary(maxAniso = 8) {
  const aniso = Math.min(8, Math.max(1, maxAniso));
  const stone = buildPBRTextures([76, 82, 92], 'brick', 0.88, aniso, 512);
  const wood = buildPBRTextures([96, 66, 42], 'plank', 0.84, aniso, 512);
  const barrel = buildPBRTextures([90, 60, 36], 'barrel', 0.82, aniso, 512);
  const dirt = buildPBRTextures([52, 47, 42], 'dirt', 0.95, aniso, 512);
  const metal = buildPBRTextures([102, 110, 122], 'metal', 0.36, aniso, 512);

  // WHY: Дополнительные PBR-наборы (fallback под CDN leather/cloth + процедурные flesh и уникальные материалы врагов)
  const leather = buildPBRTextures([96, 52, 34], 'leather', 0.68, aniso, 256);
  const cloth = buildPBRTextures([82, 74, 66], 'cloth', 0.88, aniso, 256);
  const flesh = buildPBRTextures([94, 108, 86], 'flesh', 0.72, aniso, 256);
  const knightArmor = buildPBRTextures([122, 128, 138], 'knight_armor', 0.32, aniso, 256);
  const executionerCloth = buildPBRTextures([38, 30, 28], 'executioner_cloth', 0.9, aniso, 256);
  const witchHair = buildPBRTextures([182, 188, 198], 'witch_hair', 0.58, aniso, 256);
  const plagueDoctor = buildPBRTextures([34, 30, 28], 'plague_doctor', 0.54, aniso, 256);

  const waterNormal = createWaterNormalTexture();
  const bannerTex = createBannerTexture();

  for (const t of [dirt.map, dirt.normalMap, dirt.roughnessMap]) t.repeat.set(28, 28);

  return {
    stone: makeStdMat(stone, { normalScale: new THREE.Vector2(1.0, 1.0), roughness: 0.9, metalness: 0.08, vertexColors: true }),
    roof: makeStdMat(stone, { normalScale: new THREE.Vector2(1.0, 1.0), roughness: 0.9, metalness: 0.08 }),
    wood: makeStdMat(wood, { normalScale: new THREE.Vector2(0.88, 0.88), roughness: 0.84, metalness: 0.05 }),
    barrel: makeStdMat(barrel, { normalScale: new THREE.Vector2(0.92, 0.92), roughness: 0.82, metalness: 0.18 }),
    banner: new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.86, metalness: 0.08 }),
    dirt: makeStdMat(dirt, { normalScale: new THREE.Vector2(0.75, 0.75), roughness: 0.95, metalness: 0.0, vertexColors: true }),
    metal: makeStdMat(metal, { normalScale: new THREE.Vector2(0.65, 0.65), roughness: 0.36, metalness: 0.86 }),
    leather: makeStdMat(leather, { normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.68, metalness: 0.08 }),
    cloth: makeStdMat(cloth, { normalScale: new THREE.Vector2(0.75, 0.75), roughness: 0.88, metalness: 0.04 }),
    flesh: makeStdMat(flesh, { normalScale: new THREE.Vector2(0.7, 0.7), roughness: 0.72, metalness: 0.05 }),
    knight_armor: makeStdMat(knightArmor, { normalScale: new THREE.Vector2(0.75, 0.75), roughness: 0.32, metalness: 0.88 }),
    executioner_cloth: makeStdMat(executionerCloth, { normalScale: new THREE.Vector2(0.85, 0.85), roughness: 0.9, metalness: 0.05 }),
    witch_hair: makeStdMat(witchHair, { normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.58, metalness: 0.12 }),
    plague_doctor: makeStdMat(plagueDoctor, { normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.54, metalness: 0.16 }),
    waterNormal,
    tree: new THREE.MeshStandardMaterial({ color: 0x3b2c20, roughness: 0.92 }),
    foliage: new THREE.MeshStandardMaterial({ color: 0x1c3123, roughness: 0.9 }),
    fire: new THREE.MeshBasicMaterial({ color: 0xff7722 }),
    oil: new THREE.MeshStandardMaterial({ color: 0x141210, roughness: 0.14, metalness: 0.3 })
  };
}
