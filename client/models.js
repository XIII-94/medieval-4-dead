import * as THREE from 'three';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { CONFIG } from '/shared/config.js';

// WHY: 256x256 процедурные PBR-карты (albedo + Sobel normalMap + roughnessMap) для персонажей и зомби: кольчуга, кожа, ткань, гниющая плоть, кость
function _makeSurfaceMaps(rgb, mode = 'noise', contrast = 28, roughBase = 0.8) {
  if (typeof document === 'undefined') return { map: null, normalMap: null, roughnessMap: null };
  const s = 256;
  const c = document.createElement('canvas'); c.width = c.height = s;
  const ctx = c.getContext('2d');
  const rC = document.createElement('canvas'); rC.width = rC.height = s;
  const rCtx = rC.getContext('2d');
  const hData = new Float32Array(s * s);
  hData.fill(0.5);

  const cl = (v) => Math.max(0, Math.min(255, Math.round(v)));
  const bR = cl(roughBase * 255);
  ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
  ctx.fillRect(0, 0, s, s);
  rCtx.fillStyle = `rgb(${bR},${bR},${bR})`;
  rCtx.fillRect(0, 0, s, s);

  if (mode === 'chainmail') {
    // Кольчужные кольца + царапины кованого железа
    for (let y = 0; y < s; y += 12) {
      const off = ((y / 12) % 2 === 0) ? 0 : 6;
      for (let x = -6; x < s + 6; x += 12) {
        const d = (Math.random() - 0.5) * contrast;
        ctx.strokeStyle = `rgb(${cl(rgb[0] + d + 18)},${cl(rgb[1] + d + 18)},${cl(rgb[2] + d + 20)})`;
        ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.arc(x + off, y, 5, 0, Math.PI * 2); ctx.stroke();
        const rv = cl(bR - 35 + d);
        rCtx.strokeStyle = `rgb(${rv},${rv},${rv})`;
        rCtx.lineWidth = 2.2;
        rCtx.beginPath(); rCtx.arc(x + off, y, 5, 0, Math.PI * 2); rCtx.stroke();
        const cx = ((x + off) % s + s) % s, cy = (y % s + s) % s;
        hData[cy * s + cx] = 0.25;
        hData[cy * s + ((cx + 4) % s)] = 0.85;
      }
    }
  } else if (mode === 'metal') {
    for (let i = 0; i < 420; i++) {
      const y = Math.random() * s;
      const d = (Math.random() - 0.5) * contrast;
      ctx.strokeStyle = `rgba(${cl(rgb[0] + d)},${cl(rgb[1] + d)},${cl(rgb[2] + d)},0.38)`;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(s, y + (Math.random() - 0.5) * 8); ctx.stroke();
      const rv = cl(bR - d * 1.2);
      rCtx.strokeStyle = `rgba(${rv},${rv},${rv},0.4)`;
      rCtx.beginPath(); rCtx.moveTo(0, y); rCtx.lineTo(s, y + (Math.random() - 0.5) * 8); rCtx.stroke();
      const yi = Math.floor(y) % s;
      for (let x = 0; x < s; x += 4) hData[yi * s + x] = Math.max(0, Math.min(1, 0.5 + d / 140));
    }
  } else if (mode === 'wood') {
    for (let i = 0; i < 180; i++) {
      const x = Math.random() * s;
      const d = (Math.random() - 0.5) * contrast;
      ctx.strokeStyle = `rgba(${cl(rgb[0] + d)},${cl(rgb[1] + d * 0.85)},${cl(rgb[2] + d * 0.65)},0.45)`;
      ctx.lineWidth = 1 + Math.random() * 2.2;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + (Math.random() - 0.5) * 10, s); ctx.stroke();
      const xi = Math.floor(x) % s;
      for (let y = 0; y < s; y += 3) hData[y * s + xi] = Math.max(0, Math.min(1, 0.5 + d / 120));
    }
  } else if (mode === 'cloth') {
    for (let y = 0; y < s; y += 4) {
      for (let x = 0; x < s; x += 4) {
        const weave = ((x + y) % 8 === 0) ? 12 : -12;
        const d = weave + (Math.random() - 0.5) * contrast;
        ctx.fillStyle = `rgb(${cl(rgb[0] + d)},${cl(rgb[1] + d)},${cl(rgb[2] + d)})`;
        ctx.fillRect(x, y, 4, 4);
        hData[y * s + x] = 0.5 + weave / 60;
      }
    }
  } else if (mode === 'zombie') {
    // Пятнистая гниющая кожа с синяками, венами и влажными участками
    for (let i = 0; i < 650; i++) {
      const x = Math.random() * s, y = Math.random() * s, rad = 3 + Math.random() * 14;
      const d = (Math.random() - 0.5) * contrast;
      const bruise = i % 9 === 0 ? -24 : 0;
      ctx.fillStyle = `rgba(${cl(rgb[0] + d + bruise * 0.4)},${cl(rgb[1] + d + bruise)},${cl(rgb[2] + d - bruise * 0.3)},0.38)`;
      ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
      const rv = cl(bR - d * 1.4);
      rCtx.fillStyle = `rgba(${rv},${rv},${rv},0.4)`;
      rCtx.beginPath(); rCtx.arc(x, y, rad, 0, Math.PI * 2); rCtx.fill();
      const xi = Math.floor(x) % s, yi = Math.floor(y) % s;
      hData[yi * s + xi] = Math.max(0, Math.min(1, 0.5 + d / 110));
    }
    // Тонкие тёмные вены и царапины
    for (let i = 0; i < 28; i++) {
      let vx = Math.random() * s, vy = Math.random() * s;
      ctx.strokeStyle = 'rgba(42, 22, 26, 0.5)';
      ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.moveTo(vx, vy);
      for (let k = 0; k < 5; k++) { vx += (Math.random() - 0.5) * 24; vy += (Math.random() - 0.5) * 24; ctx.lineTo(vx, vy); }
      ctx.stroke();
    }
  } else {
    // Кожа/кость с мягкой органической фактурой
    for (let i = 0; i < 680; i++) {
      const x = Math.random() * s, y = Math.random() * s, rad = 2 + Math.random() * 10;
      const d = (Math.random() - 0.5) * contrast;
      ctx.fillStyle = `rgba(${cl(rgb[0] + d)},${cl(rgb[1] + d)},${cl(rgb[2] + d)},0.4)`;
      ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
      const xi = Math.floor(x) % s, yi = Math.floor(y) % s;
      hData[yi * s + xi] = Math.max(0, Math.min(1, 0.5 + d / 120));
    }
  }

  // Sobel -> Tangent-space Normal Map
  const nC = document.createElement('canvas'); nC.width = nC.height = s;
  const nCtx = nC.getContext('2d');
  const nImg = nCtx.createImageData(s, s);
  for (let y = 0; y < s; y++) {
    const ym = (y - 1 + s) % s, yp = (y + 1) % s;
    for (let x = 0; x < s; x++) {
      const xm = (x - 1 + s) % s, xp = (x + 1) % s;
      const dx = (hData[y * s + xp] - hData[y * s + xm]) * 2.4;
      const dy = (hData[yp * s + x] - hData[ym * s + x]) * 2.4;
      const len = Math.hypot(dx, dy, 1.0);
      const idx = (y * s + x) * 4;
      nImg.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  const map = new THREE.CanvasTexture(c);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  const normalMap = new THREE.CanvasTexture(nC);
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  const roughnessMap = new THREE.CanvasTexture(rC);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  return { map, normalMap, roughnessMap };
}

const _texMetal = _makeSurfaceMaps([188, 198, 212], 'metal', 36, 0.24);
const _texChainmail = _makeSurfaceMaps([82, 90, 102], 'chainmail', 32, 0.34);
const _texWood = _makeSurfaceMaps([98, 64, 38], 'wood', 32, 0.84);
const _texLeather = _makeSurfaceMaps([72, 48, 32], 'noise', 28, 0.82);
const _texCloth = _makeSurfaceMaps([64, 58, 48], 'cloth', 24, 0.92);
const _texSkin = _makeSurfaceMaps([205, 174, 148], 'noise', 20, 0.78);
const _texZombie = _makeSurfaceMaps([115, 122, 102], 'zombie', 42, 0.82);
const _texBone = _makeSurfaceMaps([214, 206, 188], 'noise', 28, 0.84);

// WHY: Кешируем процедурные материалы оружия/элементов, чтобы не плодить лишние shader programs на каждого зомби
const SHARED_MATS = {
  steel: new THREE.MeshStandardMaterial({ map: _texMetal.map, normalMap: _texMetal.normalMap, normalScale: new THREE.Vector2(0.7, 0.7), roughnessMap: _texMetal.roughnessMap, metalness: 0.88, roughness: 0.24 }),
  darkSteel: new THREE.MeshStandardMaterial({ map: _texChainmail.map, normalMap: _texChainmail.normalMap, normalScale: new THREE.Vector2(0.85, 0.85), roughnessMap: _texChainmail.roughnessMap, metalness: 0.84, roughness: 0.34 }),
  wood: new THREE.MeshStandardMaterial({ map: _texWood.map, normalMap: _texWood.normalMap, normalScale: new THREE.Vector2(0.8, 0.8), roughnessMap: _texWood.roughnessMap, roughness: 0.84, metalness: 0.04 }),
  gold: new THREE.MeshStandardMaterial({ color: 0xc99a3b, normalMap: _texMetal.normalMap, normalScale: new THREE.Vector2(0.5, 0.5), metalness: 0.86, roughness: 0.24 }),
  leather: new THREE.MeshStandardMaterial({ map: _texLeather.map, normalMap: _texLeather.normalMap, normalScale: new THREE.Vector2(0.7, 0.7), roughnessMap: _texLeather.roughnessMap, roughness: 0.84 }),
  boot: new THREE.MeshStandardMaterial({ color: 0x261d17, normalMap: _texLeather.normalMap, normalScale: new THREE.Vector2(0.65, 0.65), roughness: 0.88 }),
  skin: new THREE.MeshStandardMaterial({ map: _texSkin.map, normalMap: _texSkin.normalMap, normalScale: new THREE.Vector2(0.45, 0.45), roughness: 0.78 }),
  crimson: new THREE.MeshStandardMaterial({ color: 0x7c1a1a, normalMap: _texCloth.normalMap, normalScale: new THREE.Vector2(0.75, 0.75), roughness: 0.82 }),
  hoodDark: new THREE.MeshStandardMaterial({ color: 0x231c1a, normalMap: _texCloth.normalMap, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.92 }),
  ragCloth: new THREE.MeshStandardMaterial({ map: _texCloth.map, normalMap: _texCloth.normalMap, normalScale: new THREE.Vector2(0.85, 0.85), roughness: 0.92, side: THREE.DoubleSide }),
  fletch: new THREE.MeshBasicMaterial({ color: 0xd8ccb8 }),
  fletchFire: new THREE.MeshBasicMaterial({ color: 0xff7722 }),
  // WHY: Приглушённый оттенок старой кости, чтобы скелет-лучник не светился белым в темноте
  bone: new THREE.MeshStandardMaterial({ color: 0xa89a80, map: _texBone.map, normalMap: _texBone.normalMap, normalScale: new THREE.Vector2(0.85, 0.85), roughness: 0.88, metalness: 0.04 }),
  knightArmor: new THREE.MeshStandardMaterial({ map: _texChainmail.map, normalMap: _texChainmail.normalMap, normalScale: new THREE.Vector2(0.9, 0.9), roughnessMap: _texChainmail.roughnessMap, roughness: 0.3, metalness: 0.88 }),
  eyeSocket: new THREE.MeshStandardMaterial({ color: 0x100c0b, roughness: 0.95 }),
  // WHY: Мягкая тёплая вспышка попадания (0.28) читается чётко и не засвечивает весь экран под Bloom
  hitFlash: new THREE.MeshStandardMaterial({ color: 0xffe4d0, emissive: 0xff9966, emissiveIntensity: 0.28, roughness: 0.5 }),
  // WHY: Единый материал кровяных декалей для игроков и Палача исключает утечку материалов при пересоздании пятен
  bloodDecal: new THREE.MeshStandardMaterial({
    color: 0x5a0808, transparent: true, opacity: 0.85,
    depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4
  })
};

// WHY: Подключаем загруженные Poly Haven PBR и улучшенные fBm-текстуры к общим материалам персонажей, врагов и оружия
export function syncSharedMaterialsWithPBR(mats) {
  if (!mats) return;
  const apply = (dst, src, keepTint = false, normalScale = 0.8) => {
    if (!dst || !src) return;
    if (!keepTint && src.map) dst.map = src.map;
    if (src.normalMap) {
      dst.normalMap = src.normalMap;
      dst.userData._pbrNormalMap = src.normalMap;
      if (dst.normalScale) dst.normalScale.set(normalScale, normalScale);
    }
    if (src.roughnessMap) dst.roughnessMap = src.roughnessMap;
    if (src.aoMap) {
      dst.aoMap = src.aoMap;
      dst.aoMapIntensity = 0.5;
    }
    dst.userData._pbrManaged = true;
    dst.needsUpdate = true;
  };
  apply(SHARED_MATS.wood, mats.wood, false, 0.82);
  apply(SHARED_MATS.steel, mats.metal, false, 0.7);
  apply(SHARED_MATS.darkSteel, mats.metal, true, 0.8);
  apply(SHARED_MATS.gold, mats.metal, true, 0.55);
  apply(SHARED_MATS.leather, mats.leather, false, 0.78);
  apply(SHARED_MATS.boot, mats.leather, true, 0.7);
  apply(SHARED_MATS.ragCloth, mats.cloth, false, 0.82);
  apply(SHARED_MATS.crimson, mats.cloth, true, 0.75);
  apply(SHARED_MATS.hoodDark, mats.executioner_cloth || mats.cloth, true, 0.82);
  apply(SHARED_MATS.knightArmor, mats.knight_armor || mats.metal, false, 0.85);
}

// WHY: Синхронное переключение normalMap у моделей персонажей при смене пресета качества (LOW/MEDIUM vs HIGH/ULTRA)
export function setSharedMaterialsNormalQuality(useNormals) {
  for (const mat of Object.values(SHARED_MATS)) {
    if (!mat || !mat.isMeshStandardMaterial || !mat.userData?._pbrManaged) continue;
    const activeNormal = mat.userData._pbrNormalMap || null;
    const nextNormal = useNormals ? activeNormal : null;
    if (mat.normalMap !== nextNormal) {
      mat.normalMap = nextNormal;
      mat.needsUpdate = true;
    }
    if (mat.normalScale) {
      const s = useNormals ? 0.8 : 0.0;
      mat.normalScale.set(s, s);
    }
  }
}

// WHY: Переиспользуемые временные векторы исключают аллокации (new THREE.Vector3) в горячем цикле animateCharacter
const _tmpV1 = new THREE.Vector3();
const _tmpV2 = new THREE.Vector3();
const _tmpV3 = new THREE.Vector3();
const _tmpLook = new THREE.Vector3();
const _decalDummy = new THREE.Object3D();
const _decalInvMat = new THREE.Matrix4();
const _decalSize = new THREE.Vector3();
const _ikDown = new THREE.Vector3(0, -1, 0);
const _ikFootPos = new THREE.Vector3();
const _ikRayOrigin = new THREE.Vector3();

// WHY: Один динамический quad-меш на персонажа даёт читаемый след клинка за O(1) без аллокаций и лишних draw calls
export function createSwingTrail(color = 0xffe0a0) {
  const geo = new THREE.BufferGeometry();
  const positions = new Float32Array(4 * 3);
  const uvs = new Float32Array([0, 0, 0, 1, 1, 0, 1, 1]);
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex([0, 1, 2, 2, 1, 3]);
  const mat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0,
    depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.userData.trailState = {
    active: false, initialized: false, t: 0, dur: 0.18,
    baseA: new THREE.Vector3(), baseB: new THREE.Vector3(),
    tipA: new THREE.Vector3(), tipB: new THREE.Vector3(),
    fade: 1
  };
  return mesh;
}

// WHY: Палитра из 6 закешированных материалов кожи (Пакет 4.2) даёт вариативность орды без 60+ shader-программ
const SKIN_PALETTE = [
  { h: 0.22, s: 0.14, l: 0.30 },
  { h: 0.24, s: 0.18, l: 0.34 },
  { h: 0.20, s: 0.10, l: 0.28 },
  { h: 0.26, s: 0.20, l: 0.32 },
  { h: 0.23, s: 0.16, l: 0.36 },
  { h: 0.25, s: 0.12, l: 0.29 }
].map(({ h, s, l }) => {
  const m = new THREE.MeshStandardMaterial({ map: _texZombie.map, normalMap: _texZombie.normalMap, normalScale: new THREE.Vector2(0.85, 0.85), roughnessMap: _texZombie.roughnessMap, roughness: 0.84, metalness: 0.06 });
  m.color.setHSL(h, s, l);
  return m;
});

const ZOMBIE_EYE_COLORS = {
  peasant: 0xff3300,
  pitchfork: 0xffaa00,
  runner: 0xffaa00,
  knight: 0xff2200,
  brute: 0xff2200,
  archer: 0x22ffcc,
  spitter: 0x22ffcc,
  monk: 0xcc33ff,
  alchemist: 0x55ff55,
  bomber: 0x88ff22,
  executioner: 0xff00aa
};

// Кеш emissive-материалов глаз (1 материал на тип зомби)
const EYE_MAT_CACHE = {};
function getZombieEyeMat(type) {
  if (!EYE_MAT_CACHE[type]) {
    const col = ZOMBIE_EYE_COLORS[type] || 0xff3300;
    EYE_MAT_CACHE[type] = new THREE.MeshStandardMaterial({
      color: 0x0a0000,
      emissive: col,
      emissiveIntensity: 1.8,
      roughness: 0.4
    });
  }
  return EYE_MAT_CACHE[type];
}

// WHY: Процедурный шум на нижнем крае ткани (Пакет 2.2) убирает «стерильность» цилиндров плащей и юбок
function tatterCloth(geo, amount = 0.03) {
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const edge = Math.max(0, -y * 0.5);
    pos.setX(i, pos.getX(i) + (Math.random() - 0.5) * amount * edge);
    pos.setZ(i, pos.getZ(i) + (Math.random() - 0.5) * amount * edge);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

// WHY: Сегментированная конечность upper -> joint -> lower (9 граней) + опциональный сапог на стопе для реалистичного силуэта
function makeLimb(upperLen, lowerLen, thick, mat, taper = 0.85, addBoot = false) {
  const root = new THREE.Group();
  const upper = new THREE.Mesh(new THREE.CylinderGeometry(thick * taper, thick, upperLen, 9), mat);
  upper.position.y = -upperLen * 0.5;
  upper.castShadow = true;
  upper.userData.length = upperLen;
  root.add(upper);

  const joint = new THREE.Group();
  joint.position.y = -upperLen;
  const pivot = new THREE.Mesh(new THREE.SphereGeometry(thick * 0.96, 8, 6), mat);
  joint.add(pivot);

  const lower = new THREE.Mesh(new THREE.CylinderGeometry(thick * 0.76, thick * taper, lowerLen, 9), mat);
  lower.position.y = -lowerLen * 0.5;
  lower.castShadow = true;
  lower.userData.length = lowerLen;
  joint.add(lower);

  if (addBoot) {
    const foot = new THREE.Mesh(new THREE.BoxGeometry(thick * 1.45, thick * 0.95, thick * 2.65), SHARED_MATS.boot);
    foot.position.set(0, -lowerLen + thick * 0.35, -thick * 0.55);
    foot.castShadow = true;
    joint.add(foot);
  }

  root.add(joint);
  return { root, upper, joint, lower };
}

// WHY: Spring-цепочка для плаща/юбки (Пакет 3.1) создаёт вторичное движение при беге и поворотах за 0 полигонов
function animateCloth(cloth, dt, angularVel) {
  const s = cloth.state;
  if (Math.abs(angularVel) < 0.001 && Math.abs(s.angle) < 0.005 && Math.abs(s.vel) < 0.005) {
    s.angle = 0; s.vel = 0; s.ax = 0; s.velX = 0;
    cloth.bone.rotation.z = 0;
    cloth.bone.rotation.x = 0.14;
    return;
  }
  const stiffness = 42;
  const damping = 8;
  s.vel += (-stiffness * s.angle - damping * s.vel) * dt;
  s.velX += (-stiffness * s.ax - damping * s.velX) * dt;
  s.angle += s.vel * dt;
  s.ax += (angularVel * 0.4) * dt;
  s.angle = Math.max(-0.55, Math.min(0.55, s.angle));
  s.ax = Math.max(-0.45, Math.min(0.45, s.ax));
  cloth.bone.rotation.z = s.angle;
  cloth.bone.rotation.x = 0.14 + s.ax;
}

function createLatheHelmet(style, mat) {
  let pts;
  if (style === 'kettle') {
    pts = [
      new THREE.Vector2(0.01, 0.26),
      new THREE.Vector2(0.16, 0.22),
      new THREE.Vector2(0.21, 0.1),
      new THREE.Vector2(0.31, 0.02),
      new THREE.Vector2(0.29, 0.0)
    ];
  } else if (style === 'hood') {
    pts = [
      new THREE.Vector2(0.01, 0.42),
      new THREE.Vector2(0.12, 0.28),
      new THREE.Vector2(0.23, 0.12),
      new THREE.Vector2(0.26, -0.02)
    ];
  } else {
    pts = [
      new THREE.Vector2(0.01, 0.3),
      new THREE.Vector2(0.17, 0.24),
      new THREE.Vector2(0.21, 0.1),
      new THREE.Vector2(0.19, -0.04)
    ];
  }
  const mesh = new THREE.Mesh(new THREE.LatheGeometry(pts, 8), mat);
  mesh.castShadow = true;
  return mesh;
}

// --- ПАКЕТ G: 9 уникальных процедурных мешей оружия ---
export function createSwordMesh(mats = SHARED_MATS) {
  const g = new THREE.Group();
  const metal = mats?.steel || SHARED_MATS.steel;
  const leather = mats?.leather || SHARED_MATS.leather;
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.75, 0.008), metal);
  blade.position.y = 0.375;
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.025, 0.12, 4), metal);
  tip.position.y = 0.81;
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.04), SHARED_MATS.gold);
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.14, 6), leather);
  grip.position.y = -0.07;
  const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.028, 6, 4), SHARED_MATS.gold);
  pommel.position.y = -0.15;
  g.add(blade, tip, guard, grip, pommel);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

export function createAxeMesh(mats = SHARED_MATS) {
  const g = new THREE.Group();
  const metal = mats?.steel || SHARED_MATS.steel;
  const wood = mats?.wood || SHARED_MATS.wood;
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.028, 0.96, 8), wood);
  const gripWrap = new THREE.Mesh(new THREE.CylinderGeometry(0.029, 0.03, 0.24, 8), SHARED_MATS.leather);
  gripWrap.position.y = -0.26;
  const socket = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.034, 0.14, 8), SHARED_MATS.darkSteel);
  socket.position.y = 0.41;
  // WHY: Бородатое лезвие развёрнуто вдоль -Z (вперёд по направлению удара), а не вбок
  const bShape = new THREE.Shape();
  bShape.moveTo(0, -0.06);
  bShape.quadraticCurveTo(0.18, -0.18, 0.24, -0.02);
  bShape.quadraticCurveTo(0.22, 0.16, 0, 0.09);
  bShape.closePath();
  const bGeo = new THREE.ExtrudeGeometry(bShape, { depth: 0.022, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.006, bevelSegments: 1 });
  bGeo.center();
  const blade = new THREE.Mesh(bGeo, metal);
  blade.position.set(0, 0.41, -0.12);
  blade.rotation.y = Math.PI / 2;
  const poll = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.075, 0.065), SHARED_MATS.darkSteel);
  poll.position.set(0, 0.41, 0.055);
  g.add(handle, gripWrap, socket, blade, poll);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

export function createMaceMesh(mats = SHARED_MATS) {
  const g = new THREE.Group();
  const metal = mats?.steel || SHARED_MATS.steel;
  const wood = mats?.wood || SHARED_MATS.wood;
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.75, 6), wood);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), SHARED_MATS.darkSteel);
  head.position.y = 0.42;
  const spikeGeo = new THREE.ConeGeometry(0.025, 0.09, 4);
  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2;
    const sp = new THREE.Mesh(spikeGeo, metal);
    sp.position.set(Math.cos(ang) * 0.11, 0.42, Math.sin(ang) * 0.11);
    sp.rotation.z = -Math.PI * 0.5;
    sp.rotation.y = -ang;
    g.add(sp);
  }
  const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 4), SHARED_MATS.gold);
  pommel.position.y = -0.38;
  g.add(handle, head, pommel);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

export function createSpearMesh(mats = SHARED_MATS) {
  const g = new THREE.Group();
  const metal = mats?.steel || SHARED_MATS.steel;
  const wood = mats?.wood || SHARED_MATS.wood;
  const leather = mats?.leather || SHARED_MATS.leather;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 2.0, 6), wood);
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.18, 4), metal);
  tip.position.y = 1.09;
  const binding = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.06, 6), leather);
  binding.position.y = 0.95;
  g.add(shaft, tip, binding);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

export function createBowMesh(mats = SHARED_MATS) {
  const g = new THREE.Group();
  const wood = mats?.wood || SHARED_MATS.wood;
  const leather = mats?.leather || SHARED_MATS.leather;
  const limb = new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.015, 4, 12, Math.PI), wood);
  limb.rotation.set(0, Math.PI / 2, -Math.PI / 2);
  const string = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 1.35, 3), SHARED_MATS.fletch);
  string.position.z = 0.02;
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.12, 0.04), leather);
  grip.position.z = -0.68;
  const arrowMount = new THREE.Group();
  const loadedArrow = new THREE.Group();
  const aShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.72, 4), wood);
  aShaft.rotation.x = Math.PI / 2;
  const aTip = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.08, 4), SHARED_MATS.steel);
  aTip.rotation.x = -Math.PI / 2;
  aTip.position.z = -0.38;
  loadedArrow.add(aShaft, aTip);
  loadedArrow.visible = false;
  arrowMount.add(loadedArrow);
  g.add(limb, string, grip, arrowMount);
  g.userData = { limb, string, arrowMount, loadedArrow };
  return g;
}

export function createCrossbowMesh(mats = SHARED_MATS) {
  const g = new THREE.Group();
  const wood = mats?.wood || SHARED_MATS.wood;
  const metal = mats?.steel || SHARED_MATS.steel;
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.7, 0.04), wood);
  const prod = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.04, 0.04), wood);
  prod.position.y = 0.25;
  const tipGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.1, 6);
  const tipL = new THREE.Mesh(tipGeo, wood);
  tipL.position.set(-0.34, 0.22, 0);
  tipL.rotation.z = 0.4;
  const tipR = new THREE.Mesh(tipGeo, wood);
  tipR.position.set(0.34, 0.22, 0);
  tipR.rotation.z = -0.4;
  const string = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.62, 3), metal);
  string.rotation.z = Math.PI / 2;
  string.position.set(0, 0.16, 0.015);
  const trigger = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.08, 0.02), metal);
  trigger.position.set(0, -0.2, -0.03);
  const loadedBolt = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.35, 4), wood);
  loadedBolt.position.set(0, 0.18, 0.03);
  g.add(stock, prod, tipL, tipR, string, trigger, loadedBolt);
  g.userData = { stock, prod, string, loadedBolt };
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

export function createSlingMesh(mats = SHARED_MATS) {
  const g = new THREE.Group();
  const leather = mats?.leather || SHARED_MATS.leather;
  const cord = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.005, 3, 8, Math.PI), leather);
  const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.02, 0.04), leather);
  pouch.position.y = 0.25;
  g.add(cord, pouch);
  return g;
}

export function createThrowingAxeMesh(mats = SHARED_MATS) {
  const g = createAxeMesh(mats);
  g.scale.setScalar(0.6);
  return g;
}

export function createFireArrowMesh(mats = SHARED_MATS) {
  const g = new THREE.Group();
  const wood = mats?.wood || SHARED_MATS.wood;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.88, 5), wood);
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.12, 4), SHARED_MATS.steel);
  tip.position.y = 0.48;
  const ember = new THREE.Mesh(new THREE.SphereGeometry(0.03, 4, 3), mats?.fire || SHARED_MATS.fletchFire);
  ember.position.y = 0.44;
  g.add(shaft, tip, ember);
  return g;
}

const WEAPON_MESH_FACTORY = {
  melee: {
    sword: createSwordMesh,
    axe: createAxeMesh,
    mace: createMaceMesh,
    spear: createSpearMesh,
    dagger: createSwordMesh
  },
  ranged: {
    bow: createBowMesh,
    crossbow: createCrossbowMesh,
    sling: createSlingMesh,
    throwing_axe: createThrowingAxeMesh,
    fire_arrow: createFireArrowMesh
  }
};

export function createWeaponMesh(category, type, mats = SHARED_MATS) {
  const factory = WEAPON_MESH_FACTORY[category]?.[type];
  return factory ? factory(mats) : null;
}

export function createWeaponModel(weaponId) {
  const g = new THREE.Group();

  if (weaponId === 'axe') {
    const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.036, 1.08, 6), SHARED_MATS.wood);
    haft.position.y = 0.36;
    const shape = new THREE.Shape();
    shape.moveTo(0, -0.1);
    shape.quadraticCurveTo(0.24, -0.22, 0.32, -0.02);
    shape.quadraticCurveTo(0.26, 0.22, 0, 0.12);
    shape.closePath();
    const bladeGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.035, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 1 });
    bladeGeo.center();
    const blade = new THREE.Mesh(bladeGeo, SHARED_MATS.steel);
    blade.position.set(0, 0.72, -0.12);
    blade.rotation.y = Math.PI / 2;
    g.add(haft, blade);
  } else if (weaponId === 'mace') {
    const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.036, 0.96, 6), SHARED_MATS.wood);
    haft.position.y = 0.32;
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.24, 6), SHARED_MATS.darkSteel);
    core.position.y = 0.8;
    g.add(haft, core);
    for (let i = 0; i < 6; i++) {
      const flange = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.22, 0.14), SHARED_MATS.steel);
      flange.position.y = 0.8;
      flange.rotation.y = (i / 6) * Math.PI;
      g.add(flange);
    }
  } else if (weaponId === 'spear') {
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.032, 2.05, 6), SHARED_MATS.wood);
    shaft.position.y = 0.65;
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.034, 0.14, 6), SHARED_MATS.darkSteel);
    collar.position.y = 1.66;
    const leaf = new THREE.Shape();
    leaf.moveTo(0, 0);
    leaf.quadraticCurveTo(0.09, 0.14, 0, 0.42);
    leaf.quadraticCurveTo(-0.09, 0.14, 0, 0);
    const tipGeo = new THREE.ExtrudeGeometry(leaf, { depth: 0.02, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.006, bevelSegments: 1 });
    tipGeo.center();
    const tip = new THREE.Mesh(tipGeo, SHARED_MATS.steel);
    tip.position.y = 1.88;
    g.add(shaft, collar, tip);
  } else {
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 0.26, 6), SHARED_MATS.leather);
    const pommel = new THREE.Mesh(new THREE.OctahedronGeometry(0.048, 0), SHARED_MATS.gold);
    pommel.position.y = -0.14;
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.045, 0.065), SHARED_MATS.gold);
    guard.position.y = 0.14;

    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(-0.042, 0);
    bladeShape.lineTo(0.042, 0);
    bladeShape.lineTo(0.03, 0.82);
    bladeShape.lineTo(0, 0.98);
    bladeShape.lineTo(-0.03, 0.82);
    bladeShape.closePath();
    const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, { depth: 0.018, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.006, bevelSegments: 1 });
    bladeGeo.translate(0, 0.15, -0.009);
    const blade = new THREE.Mesh(bladeGeo, SHARED_MATS.steel);
    g.add(grip, pommel, guard, blade);
  }

  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

function makeSculptedTorso(scale, mat, isSkeleton = false) {
  if (isSkeleton) {
    const g = new THREE.Group();
    const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.05 * scale, 0.05 * scale, 0.65 * scale, 5), mat);
    spine.position.y = 0.33 * scale;
    g.add(spine);
    for (let i = 0; i < 4; i++) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(0.18 * scale, 0.024 * scale, 4, 8, Math.PI * 1.45), mat);
      rib.position.y = (0.24 + i * 0.1) * scale;
      rib.rotation.x = Math.PI / 2;
      rib.rotation.z = -Math.PI * 0.22;
      g.add(rib);
    }
    return g;
  }
  const pts = [
    new THREE.Vector2(0.19 * scale, 0.0),
    new THREE.Vector2(0.24 * scale, 0.18 * scale),
    new THREE.Vector2(0.3 * scale, 0.56 * scale),
    new THREE.Vector2(0.2 * scale, 0.68 * scale),
    new THREE.Vector2(0.01, 0.7 * scale)
  ];
  const geo = new THREE.LatheGeometry(pts, 12);
  geo.scale(1.05, 1.0, 0.68);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function createPlayerMesh(cls) {
  const cfg = CONFIG.CLASSES[cls] || CONFIG.CLASSES.swordsman;
  const group = new THREE.Group();
  const root = new THREE.Group();
  group.add(root);

  const tunicMat = new THREE.MeshStandardMaterial({ color: cfg.color, roughness: 0.72, metalness: 0.22, side: THREE.DoubleSide });
  const detailObjects = [];

  const torso = new THREE.Group();
  const baseTorsoY = 0.06;
  torso.position.y = baseTorsoY;
  const chest = makeSculptedTorso(1.0, tunicMat, false);

  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.09, 7), SHARED_MATS.leather);
  belt.scale.set(1.06, 1, 0.72);
  belt.position.y = 0.1;
  belt.userData.layer = 'detail';
  detailObjects.push(belt);

  const pauldronGeo = new THREE.SphereGeometry(0.14, 7, 6, 0, Math.PI * 2, 0, Math.PI * 0.62);
  const pL = new THREE.Mesh(pauldronGeo, SHARED_MATS.darkSteel);
  pL.position.set(-0.34, 0.62, 0);
  pL.rotation.z = 0.35;
  pL.userData.layer = 'detail';
  const pR = new THREE.Mesh(pauldronGeo, SHARED_MATS.darkSteel);
  pR.position.set(0.34, 0.62, 0);
  pR.rotation.z = -0.35;
  pR.userData.layer = 'detail';
  detailObjects.push(pL, pR);

  // Плащ с рваным краем и spring-анимацией (Пакет 2.2 + 3.1)
  const capePivot = new THREE.Group();
  capePivot.position.set(0, 0.62, 0.19);
  const capeGeo = tatterCloth(new THREE.CylinderGeometry(0.22, 0.36, 0.78, 8, 4, true, -0.75, 1.5), 0.04);
  const capeMesh = new THREE.Mesh(capeGeo, tunicMat);
  capeMesh.position.y = -0.38;
  capePivot.add(capeMesh);
  torso.add(chest, belt, pL, pR, capePivot);
  root.add(torso);

  const head = new THREE.Group();
  head.position.set(0, 0.71, 0);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.09, 0.1, 8), SHARED_MATS.skin);
  neck.position.y = 0.03;
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.165, 10, 8), SHARED_MATS.skin);
  skull.scale.set(0.92, 1.12, 0.96);
  skull.position.y = 0.18;
  skull.castShadow = true;
  head.add(neck, skull);

  let helmet = null;
  if (cls === 'archer') {
    helmet = createLatheHelmet('hood', tunicMat);
    helmet.position.set(0, 0.08, 0.02);
    head.add(helmet);
  } else if (cls === 'swordsman') {
    helmet = createLatheHelmet('knight', SHARED_MATS.darkSteel);
    helmet.position.y = 0.08;
    const plume = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.34), SHARED_MATS.crimson);
    plume.position.set(0, 0.38, 0.02);
    plume.userData.layer = 'detail';
    detailObjects.push(plume);
    head.add(helmet, plume);
  } else {
    helmet = createLatheHelmet('kettle', SHARED_MATS.darkSteel);
    helmet.position.y = 0.14;
    head.add(helmet);
  }
  torso.add(head);

  // Сегментированные руки (Пакет 2.1)
  const armR = makeLimb(0.28, 0.26, 0.072, tunicMat);
  armR.root.position.set(0.36, 0.6, 0);
  const weaponMount = new THREE.Group();
  weaponMount.position.set(0, -0.25, -0.05);
  weaponMount.rotation.x = -Math.PI / 2.2;
  weaponMount.add(createWeaponModel(cfg.startMelee));
  armR.joint.add(weaponMount);
  torso.add(armR.root);

  const armL = makeLimb(0.28, 0.26, 0.072, tunicMat);
  armL.root.position.set(-0.36, 0.6, 0);
  const shieldMount = new THREE.Group();
  if (cfg.hasShield) {
    const shShape = new THREE.Shape();
    shShape.moveTo(-0.22, 0.34);
    shShape.lineTo(0.22, 0.34);
    shShape.lineTo(0.2, -0.1);
    shShape.quadraticCurveTo(0, -0.38, -0.2, -0.1);
    shShape.closePath();
    const shGeo = new THREE.ExtrudeGeometry(shShape, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 1 });
    shGeo.center();
    const shield = new THREE.Mesh(shGeo, SHARED_MATS.wood);
    shield.rotation.y = Math.PI / 2;
    const boss = new THREE.Mesh(new THREE.SphereGeometry(0.08, 7, 6), SHARED_MATS.darkSteel);
    boss.position.x = -0.04;
    shieldMount.add(shield, boss);
    shieldMount.position.set(-0.1, -0.14, -0.14);
  }
  armL.joint.add(shieldMount);
  torso.add(armL.root);

  // Сегментированные ноги (Пакет 2.1)
  const legL = makeLimb(0.36, 0.36, 0.09, SHARED_MATS.leather, 0.85, true);
  legL.root.position.set(-0.15, 0.06, 0);
  legL.lower.material = SHARED_MATS.boot;
  const legR = makeLimb(0.36, 0.36, 0.09, SHARED_MATS.leather, 0.85, true);
  legR.root.position.set(0.15, 0.06, 0);
  legR.lower.material = SHARED_MATS.boot;
  root.add(legL.root, legR.root);
  // WHY: Центр капсулы игрока на ровном полу = 1.07 м; -0.41 + 0.06 - 0.72 = -1.07 м -> ступни точно на y=0
  root.position.y = -0.41;

  const trailColor = (cfg.startMelee === 'axe' || cfg.startMelee === 'mace') ? 0xff8844 : 0xffe0a0;
  const swingTrail = createSwingTrail(trailColor);
  group.add(swingTrail);

  group.userData.rig = {
    root, torso, chest, head, armL, armR, legL, legR, weaponMount, shieldMount,
    helmet, cape: { bone: capePivot, state: { angle: 0, vel: 0, ax: 0, velX: 0 } },
    bloodDecals: [], _idleVariant: -1, _wasIdle: false,
    swingTrail,
    swingTrailSamples: [
      { a: new THREE.Vector3(), b: new THREE.Vector3() },
      { a: new THREE.Vector3(), b: new THREE.Vector3() }
    ],
    swingTrailHead: 0,
    skinMat: tunicMat, flashMeshes: [chest, skull], detailObjects, baseTorsoY, baseTorsoScaleY: torso.scale.y,
    currentWeapon: cfg.startMelee,
    currentCategory: 'melee',
    crossbowLoaded: true,
    throwPhase: 0,
    walkPhase: 0, swingPhase: 0, swingActive: false, swingSpeedMult: 1.0,
    lookAtYaw: 0, lookAtPitch: 0,
    hurtT: 0, flinchSign: 1, flinch: null, flashState: null,
    rollAngle: 0, prevX: null, prevZ: null,
    weights: { move: 0, run: 0, block: 0, draw: 0, downed: 0 }
  };
  return group;
}

export function updatePlayerWeapon(mesh, weaponId, category = 'melee', mats = SHARED_MATS) {
  const rig = mesh?.userData?.rig;
  if (!rig || (rig.currentWeapon === weaponId && rig.currentCategory === category)) return;
  rig.currentWeapon = weaponId;
  rig.currentCategory = category;
  // WHY: dispose только тех материалов, что НЕ из SHARED_MATS, иначе сломаем стены/бочки/другие оружия
  const sharedMats = new Set(Object.values(SHARED_MATS));
  rig.weaponMount.traverse((child) => {
    if (!child.isMesh) return;
    child.geometry?.dispose();
    if (child.material && !sharedMats.has(child.material)) {
      child.material.dispose();
    }
  });
  rig.weaponMount.clear();
  const nextMesh = createWeaponMesh(category, weaponId, mats) || createWeaponModel(weaponId);
  rig.weaponMount.add(nextMesh);
  if (rig.swingTrail) {
    rig.swingTrail.material.color.setHex(weaponId === 'axe' || weaponId === 'mace' ? 0xff8844 : 0xffe0a0);
  }
}

export function triggerMeleeSwing(mesh, windup = 0) {
  const rig = mesh?.userData?.rig;
  if (!rig) return;
  rig.swingActive = true;
  // WHY: При windup > 0 удар стартует с фазы замаха и ускоряется, делая выпад после telegraph хлёстким
  rig.swingPhase = windup > 0 ? Math.max(0.001, Math.min(0.45, windup * 0.45)) : 0.001;
  rig.swingSpeedMult = windup > 0 ? 1.55 : 1.0;
  if (rig.swingTrail) {
    const ts = rig.swingTrail.userData.trailState;
    ts.active = true;
    ts.initialized = false;
    ts.t = 0;
    rig.swingTrail.visible = true;
    rig.swingTrail.material.opacity = 0.85;
  }
}

// WHY: Обратно совместимый triggerFlinch(mesh, weight, opts): включает 60 мс белый hit-flash + направленный flinch без setTimeout
export function triggerFlinch(mesh, amount = 1.0, opts = {}) {
  const rig = mesh?.userData?.rig;
  if (!rig) return;
  const resist = rig.type === 'executioner' ? 0.25 : rig.type === 'knight' ? 0.55 : 1.0;
  const mag = Math.min(1.0, amount * resist);

  if (!rig.flinch) rig.flinch = { t: 0, dur: 0.35, mag: 0, dir: 'front' };
  rig.flinch.t = 0;
  rig.flinch.mag = mag;
  rig.flinch.dir = opts.dir || 'front';

  if (rig.flashMeshes && rig.flashMeshes.length > 0) {
    if (!rig.flashState) rig.flashState = { t: 0, dur: 0.06, active: false, _originals: new Map() };
    if (!rig.flashState._originals) rig.flashState._originals = new Map();
    rig.flashState.t = 0;
    rig.flashState.active = true;
    for (let i = 0; i < rig.flashMeshes.length; i++) {
      const m = rig.flashMeshes[i];
      if (!rig.flashState._originals.has(m)) rig.flashState._originals.set(m, m.material);
      m.material = SHARED_MATS.hitFlash;
    }
  }
}

// WHY: Плавный коллапс тела (0.85 с) перед передачей в ZombieCorpseManager без рывка позы и без setTimeout
export function triggerDeath(mesh, opts = {}) {
  const rig = mesh?.userData?.rig;
  if (!rig || rig.death) return;
  rig.death = {
    t: 0,
    dur: 0.85,
    dirX: opts.dirX ?? 0,
    dirZ: opts.dirZ ?? 1,
    phase: 0
  };
  rig.swingActive = false;
  if (rig.swingTrail) rig.swingTrail.visible = false;
  if (rig.hpBar) rig.hpBar.visible = false;
  if (rig.flashState?.active && rig.flashMeshes) {
    rig.flashState.active = false;
    for (let i = 0; i < rig.flashMeshes.length; i++) {
      const m = rig.flashMeshes[i];
      const orig = rig.flashState._originals?.get(m);
      if (orig) m.material = orig;
    }
  }
}

export function clearBloodDecals(mesh) {
  const rig = mesh?.userData?.rig;
  if (!rig?.bloodDecals) return;
  for (let i = 0; i < rig.bloodDecals.length; i++) {
    const d = rig.bloodDecals[i];
    d.parent?.remove(d);
    d.geometry.dispose();
    if (d.material && d.material !== SHARED_MATS.bloodDecal) d.material.dispose();
  }
  rig.bloodDecals.length = 0;
}

// WHY: Накопительные кровяные пятна (до 6 шт.) только на игроках и Палаче; поддерживаем и Mesh, и Group chest
export function applyBloodDecal(mesh, hitPoint, hitNormal, severity = 1) {
  const rig = mesh?.userData?.rig;
  if (!rig?.bloodDecals) return;
  let target = rig.chest;
  if (!target) return;
  if (!target.isMesh) {
    // WHY: C-2: если chest — THREE.Group, ищем первый дочерний Mesh с геометрией
    target = target.children.find((c) => c.isMesh && c.geometry);
  }
  if (!target?.geometry) return;
  if (rig.bloodDecals.length >= 6) {
    const old = rig.bloodDecals.shift();
    old.parent?.remove(old);
    old.geometry.dispose();
    if (old.material && old.material !== SHARED_MATS.bloodDecal) old.material.dispose();
  }
  target.updateWorldMatrix(true, false);
  let orientation;
  if (hitNormal && hitNormal.isEuler) {
    orientation = hitNormal;
  } else {
    const nx = hitNormal?.x ?? 0;
    const ny = hitNormal?.y ?? 0;
    const nz = hitNormal?.z ?? 1;
    _decalDummy.position.copy(hitPoint);
    _decalDummy.lookAt(hitPoint.x + nx, hitPoint.y + ny, hitPoint.z + nz);
    orientation = _decalDummy.rotation;
  }
  _decalSize.set(0.18, 0.18, 0.35).multiplyScalar(severity);
  const geo = new DecalGeometry(target, hitPoint, orientation, _decalSize);
  _decalInvMat.copy(target.matrixWorld).invert();
  geo.applyMatrix4(_decalInvMat);
  // WHY: C-6: ступенчатый polygonOffsetFactor предотвращает z-fighting при наложении до 6 пятен
  const mat = SHARED_MATS.bloodDecal.clone();
  mat.polygonOffsetFactor = -4 - rig.bloodDecals.length * 0.1;
  const decal = new THREE.Mesh(geo, mat);
  target.add(decal);
  rig.bloodDecals.push(decal);
}

// WHY: rig — единый контейнер костей и runtime-состояния.
// Кости:          root, torso, head, armL, armR, legL, legR
// Крепления:      weaponMount, shieldMount
// UI над головой: hpBar, hpFill
// Анимация:       walkPhase, swingPhase, swingActive,
//                 baseTorsoY, baseTorsoScaleY, baseLeanOffset
// Вариативность:  skinMat, eyeMat, eyes, helmet, skirt, variationSeed
// Secondary:      cape { bone, state }
// Реакции:        flinch { t, dur, mag, dir },
//                 flashState { t, dur, active }, flashMeshes
// LOD:            detailObjects (userData.layer === 'detail')
export function createZombieMesh(type) {
  const group = new THREE.Group();
  const root = new THREE.Group();
  group.add(root);

  const seed = Math.random();
  group.userData.variationSeed = seed;

  const scale = type === 'executioner' ? 1.5 : type === 'knight' ? 1.14 : 1.0;
  const isSkeleton = type === 'archer';
  const detailObjects = [];

  // Пакет 4.2: переиспользуемая палитра из 6 материалов кожи (0 новых клонированных шейдеров)
  const skinMat = isSkeleton
    ? SHARED_MATS.bone
    : type === 'knight'
      ? SHARED_MATS.knightArmor
      : SKIN_PALETTE[Math.floor(seed * SKIN_PALETTE.length)];

  const torso = new THREE.Group();
  const baseTorsoY = 0.06 * scale;
  torso.position.y = baseTorsoY;
  const chest = makeSculptedTorso(scale, skinMat, isSkeleton);
  torso.add(chest);

  // Пакет 2.2 + 3.1: рваная юбка/тряпки для крестьянина и монаха
  let skirt = null;
  if (type === 'peasant' || type === 'monk' || type === 'pitchfork') {
    const skGeo = tatterCloth(new THREE.CylinderGeometry(0.22 * scale, 0.34 * scale, 0.55 * scale, 7, 3, true), 0.04);
    skirt = new THREE.Mesh(skGeo, type === 'monk' ? SHARED_MATS.crimson : SHARED_MATS.ragCloth);
    skirt.position.y = -0.18 * scale;
    skirt.rotation.x += (seed - 0.5) * 0.2;
    skirt.userData.layer = 'detail';
    detailObjects.push(skirt);
    torso.add(skirt);
  }
  root.add(torso);

  const head = new THREE.Group();
  head.position.set(0, 0.7 * scale, 0);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.072 * scale, 0.088 * scale, 0.1 * scale, 8), skinMat);
  neck.position.y = 0.03 * scale;
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.162 * scale, 10, 8), skinMat);
  skull.scale.set(0.92, 1.12, 0.96);
  skull.position.y = 0.18 * scale;
  skull.castShadow = true;
  const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.16 * scale, 0.09 * scale, 0.14 * scale), skinMat);
  jaw.position.set(0, 0.09 * scale, -0.04 * scale);
  head.add(neck, skull, jaw);

  // Пакет 1.1: Впалые тёмные глазницы + острые светящиеся зрачки (убираем вид «шариков для пинг-понга»)
  const sockGeo = new THREE.SphereGeometry(0.038 * scale, 7, 5);
  const sockL = new THREE.Mesh(sockGeo, SHARED_MATS.eyeSocket);
  const sockR = new THREE.Mesh(sockGeo, SHARED_MATS.eyeSocket);
  sockL.position.set(-0.058 * scale, 0.2 * scale, -0.138 * scale);
  sockR.position.set(0.058 * scale, 0.2 * scale, -0.138 * scale);
  const eyeMat = getZombieEyeMat(type);
  const eyeGeo = new THREE.SphereGeometry(0.02 * scale, 6, 4);
  const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
  const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
  eyeL.position.set(-0.058 * scale, 0.2 * scale, -0.162 * scale);
  eyeR.position.set(0.058 * scale, 0.2 * scale, -0.162 * scale);
  head.add(sockL, sockR, eyeL, eyeR);

  // Шлем / капюшон (для части крестьян — случайный шлем 30%)
  let helmet = null;
  if (type === 'knight') {
    helmet = createLatheHelmet('knight', SHARED_MATS.darkSteel);
    helmet.scale.setScalar(scale);
    helmet.position.y = 0.08 * scale;
    const crest = new THREE.Mesh(new THREE.BoxGeometry(0.09 * scale, 0.22 * scale, 0.38 * scale), SHARED_MATS.crimson);
    crest.position.set(0, 0.38 * scale, 0);
    crest.userData.layer = 'detail';
    detailObjects.push(crest);
    head.add(helmet, crest);
  } else if (type === 'monk') {
    // WHY: SP-2: Ведьма — длинные тёмные волосы сзади + фиолетовые глаза
    const hair = new THREE.Mesh(new THREE.CylinderGeometry(0.14 * scale, 0.19 * scale, 0.55 * scale, 7), SHARED_MATS.hoodDark);
    hair.position.set(0, -0.04 * scale, 0.1 * scale);
    head.add(hair);
  } else if (type === 'alchemist') {
    helmet = createLatheHelmet('hood', SHARED_MATS.hoodDark);
    helmet.scale.setScalar(scale);
    helmet.position.y = 0.08 * scale;
    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.045 * scale, 0.16 * scale, 5), SHARED_MATS.bone);
    beak.rotation.x = -Math.PI / 2;
    beak.position.set(0, 0.14 * scale, -0.2 * scale);
    const flask = new THREE.Mesh(
      new THREE.SphereGeometry(0.09 * scale, 8, 6),
      new THREE.MeshStandardMaterial({ color: 0x38d842, emissive: 0x1a8822, emissiveIntensity: 0.7, roughness: 0.25 })
    );
    flask.position.set(0.24 * scale, 0.15 * scale, -0.1 * scale);
    torso.add(flask);
    head.add(helmet, beak);
  } else if (type === 'executioner') {
    helmet = createLatheHelmet('hood', SHARED_MATS.hoodDark);
    helmet.scale.setScalar(scale * 1.05);
    helmet.position.y = 0.06 * scale;
    head.add(helmet);
  } else if (type !== 'pitchfork' && type !== 'archer') {
    helmet = createLatheHelmet('kettle', SHARED_MATS.darkSteel);
    helmet.scale.setScalar(scale * 0.95);
    helmet.position.y = 0.14 * scale;
    helmet.visible = seed < 0.3;
    helmet.rotation.y = seed * Math.PI * 2;
    helmet.userData.layer = 'detail';
    detailObjects.push(helmet);
    head.add(helmet);
  }
  torso.add(head);

  // Пакет 2.1: Сегментированные руки зомби
  const armThick = (isSkeleton ? 0.044 : 0.072) * scale;
  const armL = makeLimb(0.3 * scale, 0.28 * scale, armThick, skinMat);
  armL.root.position.set(-0.34 * scale, 0.6 * scale, 0);
  const armR = makeLimb(0.3 * scale, 0.28 * scale, armThick, skinMat);
  armR.root.position.set(0.34 * scale, 0.6 * scale, 0);

  if (type === 'pitchfork') {
    const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 1.85, 6), SHARED_MATS.wood);
    staff.position.set(0, -0.24, -0.45);
    staff.rotation.x = Math.PI / 2;
    const prong = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.3), SHARED_MATS.steel);
    prong.position.set(0, -0.24, -1.35);
    armR.joint.add(staff, prong);
  } else if (type === 'knight') {
    const sword = createWeaponModel('sword');
    sword.position.set(0, -0.24 * scale, -0.05);
    sword.rotation.x = -Math.PI / 2.2;
    armR.joint.add(sword);
  } else if (type === 'archer') {
    const bow = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.032, 6, 12, Math.PI), SHARED_MATS.wood);
    bow.position.set(0, -0.2, -0.25);
    bow.rotation.y = Math.PI / 2;
    armL.joint.add(bow);
  } else if (type === 'executioner') {
    const axe = createWeaponModel('axe');
    axe.scale.setScalar(1.65);
    axe.position.set(0, -0.26 * scale, -0.1);
    axe.rotation.x = -Math.PI / 2.2;
    armR.joint.add(axe);
    group.userData._execWeaponMount = axe;
  }
  torso.add(armL.root, armR.root);

  // Пакет 1.2: 12% шанс потери предплечья (5% у тяжёлых)
  if (type === 'peasant' && Math.random() < 0.12) {
    const limb = Math.random() < 0.5 ? armL : armR;
    if (limb.lower) { limb.lower.visible = false; limb.lower.userData.amputated = true; }
    if (limb.joint) { limb.joint.visible = false; limb.joint.userData.amputated = true; }
  }

  // Пакет 2.1: Сегментированные ноги зомби
  const legThick = (isSkeleton ? 0.048 : 0.088) * scale;
  const legL = makeLimb(0.36 * scale, 0.36 * scale, legThick, SHARED_MATS.hoodDark, 0.85, !isSkeleton);
  legL.root.position.set(-0.15 * scale, 0.06 * scale, 0);
  legL.lower.material = SHARED_MATS.boot;
  const legR = makeLimb(0.36 * scale, 0.36 * scale, legThick, SHARED_MATS.hoodDark, 0.85, !isSkeleton);
  legR.root.position.set(0.15 * scale, 0.06 * scale, 0);
  legR.lower.material = SHARED_MATS.boot;
  root.add(legL.root, legR.root);

  // WHY: Компактная полоска HP выше головы, чтобы в ближнем бою не перекрывать экран
  const hpBg = new THREE.Mesh(new THREE.PlaneGeometry(0.56 * scale, 0.055), new THREE.MeshBasicMaterial({ color: 0x141414, side: THREE.DoubleSide }));
  const hpFill = new THREE.Mesh(new THREE.PlaneGeometry(0.53 * scale, 0.036), new THREE.MeshBasicMaterial({ color: 0xd9362b, side: THREE.DoubleSide }));
  hpFill.position.z = 0.004;
  const hpBar = new THREE.Group();
  hpBar.add(hpBg, hpFill);
  hpBar.position.y = 1.45 * scale;
  hpBar.visible = false;
  root.add(hpBar);

  // WHY: baseRootY вычисляется от реальной длины ноги, чтобы соотношение baseRootY/legLen не плыло от scale
  const legLen = (legL.upper.userData.length || 0.36 * scale) + (legL.lower.userData.length || 0.36 * scale);
  const baseRootY = -(legLen / 2) - 0.04;
  root.position.y = baseRootY;

  // Пакет 1.2: вариативность роста ±12% и наклона корпуса ±0.15 рад
  const heightScale = 0.88 + seed * 0.24;
  group.scale.setScalar(heightScale);
  const baseLeanOffset = (seed - 0.5) * 0.3;

  // WHY: Фильтруем только реальные Mesh и исключаем hpBar/hpFill, чтобы hit-flash не затрагивал UI и группы
  const flashMeshes = isSkeleton
    ? [skull, ...(chest.isMesh ? [chest] : []), ...chest.children.filter((c) => c.isMesh && c !== hpBar && c !== hpFill)]
    : [chest, skull, armL.upper, armR.upper];
  // WHY: Глаза — главный маркер «враг», явно страхуем их от попадания в detailObjects для LOD
  const safeDetails = detailObjects.filter((o) => o !== eyeL && o !== eyeR);

  // WHY: Trail нужен только игрокам и боссу-Палачу, чтобы не перегружать кадр на орде из 60+ обычных зомби
  const swingTrail = type === 'executioner' ? createSwingTrail(0xff8844) : null;
  if (swingTrail) group.add(swingTrail);

  group.userData.rig = {
    root, torso, chest, head, armL, armR, legL, legR, hpBar, hpFill,
    weaponMount: group.userData._execWeaponMount || null,
    bloodDecals: type === 'executioner' ? [] : null,
    death: null, _idleVariant: -1, _wasIdle: false,
    swingTrail,
    swingTrailSamples: swingTrail
      ? [{ a: new THREE.Vector3(), b: new THREE.Vector3() }, { a: new THREE.Vector3(), b: new THREE.Vector3() }]
      : null,
    swingTrailHead: 0,
    eyeMat, eyes: [eyeL, eyeR], skinMat, helmet, skirt,
    cape: skirt ? { bone: skirt, state: { angle: 0, vel: 0, ax: 0, velX: 0 } } : null,
    flashMeshes, detailObjects: safeDetails, baseTorsoY, baseTorsoScaleY: torso.scale.y, baseRootY, baseLeanOffset,
    isZombie: true, type, scale,
    walkPhase: Math.random() * Math.PI * 2,
    swingPhase: 0, swingActive: false, swingSpeedMult: 1.0,
    lookAtYaw: 0, lookAtPitch: 0, _prevWindup: 0,
    flinch: null, flashState: null,
    prevX: null, prevZ: null,
    weights: { move: 0, run: 0 }
  };
  return group;
}

function evalSwingCurve(phase) {
  if (phase <= 0 || phase >= 1) return { pitch: 0, yaw: 0, torsoYaw: 0 };
  if (phase < 0.24) {
    const t = phase / 0.24;
    const e = t * t;
    return { pitch: -0.55 * e, yaw: 0.45 * e, torsoYaw: 0.32 * e };
  }
  if (phase < 0.52) {
    const t = (phase - 0.24) / 0.28;
    const e = 1 - Math.pow(1 - t, 3);
    return { pitch: -0.55 + 2.25 * e, yaw: 0.45 - 1.35 * e, torsoYaw: 0.32 - 0.85 * e };
  }
  const t = (phase - 0.52) / 0.48;
  const e = 1 - Math.pow(1 - t, 2);
  return { pitch: 1.7 * (1 - e), yaw: -0.9 * (1 - e), torsoYaw: -0.53 * (1 - e) };
}

// WHY: Уникальные траектории замаха по типу оружия (рубящий топор, колющее копьё, дробящая булава, классический меч)
function getSwingCurve(weaponType) {
  switch (weaponType) {
    case 'axe':
      return (p) => ({
        armX: -1.4 + p * 2.6,
        armZ: 0,
        armTranslateZ: 0,
        torsoY: (1 - p) * 0.3,
        torsoX: -0.2 + p * 0.4
      });
    case 'mace':
      return (p) => ({
        armX: -1.2 + p * 2.2,
        armZ: -0.6 + p * 1.0,
        armTranslateZ: 0,
        torsoY: (1 - p) * 0.4,
        torsoX: 0
      });
    case 'spear':
      return (p) => ({
        armX: -0.3 - p * 0.5,
        armZ: 0,
        armTranslateZ: Math.sin(p * Math.PI) * 0.25,
        torsoY: 0,
        torsoX: -0.1 - p * 0.15
      });
    case 'sword':
    default:
      return (p) => ({
        armX: -0.8 + p * 1.6,
        armZ: -0.4 + p * 0.8,
        armTranslateZ: 0,
        torsoY: (1 - p) * 0.25,
        torsoX: -0.1 + p * 0.2
      });
  }
}

// WHY: O(1) по костям, 0 аллокаций (new) в горячем цикле; поддерживает LOD-флаг state.lodSimple
export function animateCharacter(mesh, state, dt, cameraPos = null, onStep = null) {
  const rig = mesh.userData.rig;
  if (!rig) return;

  // Пакет 1.3: Hit-flash строго через dt без setTimeout
  const fs = rig.flashState;
  if (fs && fs.active) {
    fs.t += dt;
    if (fs.t >= fs.dur) {
      fs.active = false;
      for (let i = 0; i < rig.flashMeshes.length; i++) {
        const m = rig.flashMeshes[i];
        const orig = fs._originals?.get(m);
        if (orig) m.material = orig;
      }
    }
  }

  // Под-пакет C.1: 3-фазный коллапс тела (0.15 с замирание -> 0.4 с падение -> 0.3 с финальная поза)
  if (rig.death) {
    const d = rig.death;
    d.t += dt;
    d.phase = Math.min(1, d.t / d.dur);
    rig.weights.move *= Math.exp(-dt * 8);
    rig.weights.run *= Math.exp(-dt * 8);

    const localAng = Math.atan2(d.dirX, d.dirZ) - mesh.rotation.y;
    const fallPitch = Math.cos(localAng);
    const fallRoll = Math.sin(localAng);

    const p1 = Math.min(1, d.t / 0.15);
    const p2 = Math.max(0, Math.min(1, (d.t - 0.15) / 0.4));
    const ease2 = p2 * p2;
    const p3 = Math.max(0, Math.min(1, (d.t - 0.55) / 0.3));
    const ease3 = 1 - (1 - p3) * (1 - p3);

    rig.torso.rotation.x = -0.25 * p1 * (1 - ease2) + fallPitch * 1.25 * ease2;
    rig.torso.rotation.z = fallRoll * 0.9 * ease2;
    rig.torso.position.y = rig.baseTorsoY - 0.35 * ease2;
    rig.root.position.y = (-0.22 * (rig.scale || 1)) - 0.25 * ease2;
    if (rig.legL?.joint) rig.legL.joint.rotation.x = 0.55 * ease2;
    if (rig.legR?.joint) rig.legR.joint.rotation.x = 0.55 * ease2;
    rig.head.rotation.z = (fallRoll >= 0 ? 0.4 : -0.4) * ease3;
    rig.armL.root.rotation.x = 0.4 + 0.6 * ease3;
    rig.armR.root.rotation.x = 0.3 + 0.7 * ease3;
    return;
  }

  const px = mesh.position.x;
  const pz = mesh.position.z;
  let speed = 0;
  if (rig.prevX !== null) {
    speed = Math.hypot(px - rig.prevX, pz - rig.prevZ) / Math.max(dt, 0.001);
  }
  rig.prevX = px;
  rig.prevZ = pz;

  const blend = (cur, target, rate) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
  const isMoving = speed > 0.3 && state.lifeState !== 'downed';
  rig.weights.move = blend(rig.weights.move, isMoving ? 1 : 0, 10);
  rig.weights.run = blend(rig.weights.run, speed > 6.8 ? 1 : 0, 8);
  if (!rig.isZombie) {
    rig.weights.block = blend(rig.weights.block, state.blocking ? 1 : 0, 14);
    rig.weights.draw = blend(rig.weights.draw, state.drawing > 0 ? 1 : 0, 14);
    rig.weights.downed = blend(rig.weights.downed, state.lifeState === 'downed' ? 1 : 0, 10);
  }

  const prevSin = Math.sin(rig.walkPhase);
  rig.walkPhase += dt * (isMoving ? Math.min(14, 4.5 + speed * 1.1) : 1.7);
  const curSin = Math.sin(rig.walkPhase);
  const curCos = Math.cos(rig.walkPhase);

  if (onStep && isMoving && ((prevSin < 0 && curSin >= 0) || (prevSin > 0 && curSin <= 0))) {
    onStep(px, mesh.position.y, pz, speed > 6.8);
  }

  // Пакет A.2: если attackWindup завершился (был > 0 и стал 0), запускаем быстрый выпад после замаха
  const wu = rig.isZombie ? (state.attackWindup || 0) : 0;
  if (rig.isZombie) {
    if (rig._prevWindup > 0.3 && wu <= 0 && !state.stunned) {
      // WHY: Порог 0.3 отсекает микро-переходы 0.1->0 при сетевых скачках, которые не являются ударом
      triggerMeleeSwing(mesh, rig._prevWindup);
    }
    rig._prevWindup = wu;
  }

  if (rig.swingActive) {
    const weightSpeed = (rig.currentWeapon === 'axe' || rig.currentWeapon === 'mace' ? 1.85 : rig.isZombie ? 2.1 : 2.55) * (rig.swingSpeedMult || 1.0);
    rig.swingPhase += dt * weightSpeed;
    if (rig.swingPhase >= 1) {
      rig.swingPhase = 0;
      rig.swingActive = false;
      rig.swingSpeedMult = 1.0;
    }
  }

  if (!rig.isZombie && state.rolling) {
    rig.rollAngle += dt * Math.PI * 5.6;
    rig.root.rotation.x = -rig.rollAngle;
    rig.root.position.y = -0.35;
    return;
  } else if (!rig.isZombie) {
    rig.rollAngle = 0;
  }

  // Пакет 3.2: Idle breathing + «задыхается» в downed
  const nowSec = performance.now() * 0.001;
  const isDowned = !rig.isZombie && state.lifeState === 'downed';
  const breath = isDowned
    ? Math.sin(nowSec * 0.56) * 0.008 + Math.sin(nowSec * 7.0) * 0.003
    : Math.sin(nowSec * 1.4) * 0.008;
  rig.torso.position.y = rig.baseTorsoY + breath;
  rig.torso.scale.y = (rig.baseTorsoScaleY ?? 1) + breath * 0.5;

  const baseRootY = rig.isZombie ? -0.37 * (rig.scale || 1) : -0.41;
  const bob = rig.weights.move * Math.abs(curSin) * 0.085;
  const downedW = rig.isZombie ? 0 : rig.weights.downed;
  rig.root.rotation.x = downedW * (Math.PI / 2.15);
  rig.root.position.y = THREE.MathUtils.lerp(baseRootY + bob, -0.58, downedW);

  // Ноги + коленный сустав (Пакет 2.1)
  const legAmp = (0.34 + rig.weights.run * 0.44) * rig.weights.move;
  rig.legL.root.rotation.x = curSin * legAmp;
  rig.legR.root.rotation.x = -curSin * legAmp;
  if (!state.lodSimple) {
    rig.legL.joint.rotation.x = isMoving ? Math.max(0, -curCos) * legAmp * 1.1 : Math.sin(rig.walkPhase) * 0.04;
    rig.legR.joint.rotation.x = isMoving ? Math.max(0, curCos) * legAmp * 1.1 : -Math.sin(rig.walkPhase) * 0.04;

  }

  // Пакет 3.3: Слоистый направленный hit-reaction (front / back)
  let flinchPitch = 0;
  let headZ = 0;
  const f = rig.flinch;
  if (f && f.t < f.dur) {
    f.t += dt;
    const k = Math.max(0, 1 - f.t / f.dur);
    const ease = k * k;
    flinchPitch = (f.dir === 'back' ? -0.4 : 0.4) * ease * f.mag;
    headZ = Math.sin(f.t * 48) * 0.22 * ease * f.mag;
  }

  const baseLean = (rig.isZombie ? 0.24 + (rig.baseLeanOffset || 0) : (rig.weights.move * (0.1 + rig.weights.run * 0.14)));
  const telegraphTorsoX = wu > 0 ? -0.15 * wu : 0;
  rig.torso.rotation.x = baseLean + flinchPitch + telegraphTorsoX;
  rig.torso.rotation.z = rig.isZombie ? curSin * 0.11 * rig.weights.move : 0;

  // Пакет A.3: Head look-at с плавным возвратом и аддитивным сложением telegraph + flinch оффсетов
  if (state.lookAt && !isDowned && !state.stunned) {
    _tmpLook.copy(state.lookAt).sub(mesh.position);
    let localYaw = Math.atan2(_tmpLook.x, _tmpLook.z) - mesh.rotation.y;
    while (localYaw > Math.PI) localYaw -= Math.PI * 2;
    while (localYaw < -Math.PI) localYaw += Math.PI * 2;
    const clampedYaw = Math.max(-0.8, Math.min(0.8, localYaw));
    rig.lookAtYaw += (clampedYaw - rig.lookAtYaw) * 0.15;

    const localPitch = Math.atan2(_tmpLook.y - 1.5, Math.hypot(_tmpLook.x, _tmpLook.z));
    const clampedPitch = Math.max(-0.5, Math.min(0.4, localPitch));
    rig.lookAtPitch += (clampedPitch - rig.lookAtPitch) * 0.15;
  } else {
    rig.lookAtYaw += (0 - rig.lookAtYaw) * 0.08;
    rig.lookAtPitch += (0 - rig.lookAtPitch) * 0.08;
  }

  const telegraphHeadX = wu > 0 ? -0.2 * wu : 0;
  const flinchHeadX = flinchPitch * 0.35;
  if (state.stunned) {
    rig.torso.rotation.z = Math.sin(nowSec * 22) * 0.3;
    rig.head.rotation.y = Math.sin(nowSec * 18) * 0.45;
    rig.head.rotation.x = telegraphHeadX + flinchHeadX;
    rig.head.rotation.z = headZ;
  } else {
    rig.head.rotation.y = rig.lookAtYaw;
    rig.head.rotation.x = rig.lookAtPitch + telegraphHeadX + flinchHeadX;
    rig.head.rotation.z = headZ;
  }

  // Пакет 3.1: Spring-анимация плаща / юбки (пропускается на дальнем LOD)
  const yaw = mesh.rotation.y;
  if (mesh.userData._lastYaw === undefined) mesh.userData._lastYaw = yaw;
  let dyaw = yaw - mesh.userData._lastYaw;
  if (dyaw > Math.PI) dyaw -= Math.PI * 2;
  if (dyaw < -Math.PI) dyaw += Math.PI * 2;
  mesh.userData._lastYaw = yaw;
  if (rig.cape && !state.lodSimple) {
    animateCloth(rig.cape, dt, dyaw / Math.max(dt, 0.008));
  }

  const swing = evalSwingCurve(rig.swingPhase);

  if (rig.isZombie) {
    rig.armL.root.rotation.x = 1.25 - curSin * 0.22 * rig.weights.move - swing.pitch * 0.35;
    rig.armR.root.rotation.x = 1.25 + curSin * 0.22 * rig.weights.move - swing.pitch * 0.7;
    if (!state.lodSimple) {
      rig.armL.joint.rotation.x = isMoving ? curSin * 0.35 : 0.05 * curSin;
      if (wu > 0) {
        // Пакет A.2: правая рука заводится за спину/над плечом для читаемого замаха в силуэте
        rig.armR.joint.rotation.x = -1.2 * wu;
        rig.armR.joint.rotation.z = 0.4 * wu;
      } else {
        rig.armR.joint.rotation.x = rig.swingActive ? -0.9 * Math.sin(rig.swingPhase * Math.PI) : -curSin * 0.35;
        rig.armR.joint.rotation.z = 0;
      }
    }
    rig.torso.rotation.y = swing.torsoYaw * 0.6;

    if (rig.hpBar && state.hp !== undefined && state.maxHp) {
      const ratio = Math.max(0, Math.min(1, state.hp / state.maxHp));
      rig.hpBar.visible = ratio < 0.99 && ratio > 0;
      if (rig.hpBar.visible) {
        rig.hpFill.scale.x = Math.max(0.01, ratio);
        rig.hpFill.position.x = -(1 - ratio) * 0.41 * rig.scale;
        if (cameraPos) {
          rig.hpBar.lookAt(cameraPos);
          // WHY: На дистанции < 2.8 м плавно уменьшаем hpBar, чтобы в упор не занимал пол-экрана
          const dCam = mesh.position.distanceTo(cameraPos);
          const sBar = Math.max(0.45, Math.min(1.0, dCam / 2.8));
          rig.hpBar.scale.setScalar(sBar);
        }
      }
    }
  } else {
    const armSwing = curSin * legAmp * 0.75;
    const drawW = rig.weights.draw;
    const blkW = rig.weights.block;

    const wPose = rig.swingActive ? getSwingCurve(rig.currentWeapon)(rig.swingPhase) : null;
    const baseArmRX = wPose ? wPose.armX : (0.28 + armSwing);
    const baseArmRZ = wPose ? wPose.armZ : -0.08;
    const baseTorsoY = wPose ? wPose.torsoY : 0;
    if (wPose) rig.torso.rotation.x += wPose.torsoX;

    rig.armR.root.rotation.x = THREE.MathUtils.lerp(baseArmRX, 1.45 - (state.drawing || 0) * 0.55, drawW);
    rig.armR.root.rotation.z = THREE.MathUtils.lerp(baseArmRZ, -0.35, drawW);
    rig.armR.root.position.z = wPose ? (wPose.armTranslateZ || 0) : 0;
    rig.armR.joint.rotation.x = rig.swingActive ? -0.9 * Math.sin(rig.swingPhase * Math.PI) : (isMoving ? -curSin * 0.4 : 0.05 * curSin);

    const blkArmLX = THREE.MathUtils.lerp(0.15 - armSwing, 1.18, blkW);
    const blkArmLZ = THREE.MathUtils.lerp(0.08, 0.58, blkW);
    rig.armL.root.rotation.x = THREE.MathUtils.lerp(blkArmLX, 1.48, drawW);
    rig.armL.root.rotation.z = THREE.MathUtils.lerp(blkArmLZ, 0.18, drawW);
    rig.armL.joint.rotation.x = isMoving ? curSin * 0.4 : -0.05 * curSin;
    rig.torso.rotation.y = THREE.MathUtils.lerp(baseTorsoY, 0.38, drawW);

    // Пакет H: Bow draw / Crossbow reload / Throw анимации
    if (state.crossbowLoaded !== undefined) rig.crossbowLoaded = state.crossbowLoaded;
    rig.throwPhase = state.throwPhase || 0;
    const wRig = rig.weaponMount.children[0]?.userData;
    if (wRig?.string && wRig?.loadedArrow && (rig.currentWeapon === 'bow' || rig.currentWeapon === 'fire_arrow')) {
      if (state.drawing > 0) {
        const draw = state.drawing;
        wRig.string.position.z = -0.05 - draw * 0.15;
        wRig.loadedArrow.visible = true;
        wRig.loadedArrow.position.z = -draw * 0.15;
        rig.armL.root.rotation.x = -1.3;
        rig.armR.root.rotation.x = -0.4 - draw * 0.6;
        rig.armR.root.position.z = -0.1 - draw * 0.12;
      } else {
        wRig.string.position.z = 0.02;
        wRig.loadedArrow.visible = false;
      }
    } else if (wRig?.loadedBolt && rig.currentWeapon === 'crossbow') {
      wRig.loadedBolt.visible = !!rig.crossbowLoaded;
      if (!rig.crossbowLoaded) {
        rig.armR.root.rotation.x = -0.8 + Math.sin(nowSec * 8) * 0.2;
      }
    }
    if (rig.throwPhase > 0) {
      const tp = rig.throwPhase;
      if (rig.currentWeapon === 'sling') {
        rig.armR.root.rotation.x = -1.8 + Math.sin(tp * Math.PI * 5) * 0.8;
        rig.armR.root.rotation.z = Math.cos(tp * Math.PI * 5) * 0.6;
      } else {
        rig.armR.root.rotation.x = -1.4 + tp * Math.PI * 1.4;
      }
    }
  }

  // Под-пакет C.2: Вариации покоя (выбор варианта только при пересечении порога weights.move < 0.1)
  // TODO(gemini): уточнить поле idleVariant на сервере, если потребуется синхронизация покоя между клиентами
  const inIdle = rig.weights.move < 0.1 && rig.weights.run < 0.1;
  if (inIdle && !rig._wasIdle) {
    if (rig.isZombie) {
      const r = Math.random();
      rig._idleVariant = r < 0.4 ? 0 : r < 0.7 ? 1 : 2;
    } else {
      rig._idleVariant = Math.random() < 0.5 ? 0 : 1;
    }
  }
  rig._wasIdle = inIdle;

  if (rig.isZombie) {
    const canZombieIdle = inIdle && !state.stunned && wu === 0 && !rig.swingActive && !state.lodSimple && state.idleAllowed !== false;
    if (canZombieIdle) {
      if (rig._idleVariant === 0) {
        rig.torso.rotation.z = Math.sin(nowSec * 0.7) * 0.05;
        rig.head.rotation.y += Math.sin(nowSec * 0.5) * 0.3;
        rig.armR.upper.rotation.x = 0;
      } else if (rig._idleVariant === 1) {
        rig.armR.upper.rotation.x = -0.4 + Math.sin(nowSec * 3.0) * 0.1;
        rig.head.rotation.x += 0.15;
      } else {
        rig.head.rotation.x -= 0.1;
        rig.torso.position.y += Math.sin(nowSec * 6.0) * 0.01;
        rig.armR.upper.rotation.x = 0;
      }
    } else if (rig.armR?.upper) {
      rig.armR.upper.rotation.x = 0;
    }
  } else {
    const canPlayerIdle = !state.isSelf && inIdle && !isDowned && !state.rolling && !rig.swingActive
      && !state.blocking && !(state.drawing > 0) && rig.currentCategory === 'melee'
      && (state.weaponMode === 'melee' || state.weaponMode === undefined);
    if (canPlayerIdle) {
      if (rig._idleVariant === 0) {
        rig.armR.upper.rotation.y = Math.sin(nowSec * 0.4) * 0.2;
        rig.head.rotation.y = Math.sin(nowSec * 0.4) * 0.3;
      } else {
        rig.armL.joint.rotation.x = -0.3 + Math.sin(nowSec * 1.2) * 0.1;
        rig.armR.upper.rotation.y = 0;
      }
    } else if (rig.armR?.upper) {
      rig.armR.upper.rotation.y = 0;
    }
  }

  // Пакет A.1: Динамический quad-след клинка (обновляется только при активном замахе и в пределах LOD)
  if (rig.swingTrail && rig.weaponMount) {
    const trail = rig.swingTrail;
    const ts = trail.userData.trailState;
    if (state.lodNoTrail) {
      trail.visible = false;
    } else if (rig.swingActive && !state.blocking && !isDowned) {
      // WHY: Обновляем только цепочку предков weaponMount, а не всех детей зомби (в 5–10 раз дешевле и актуально для localToWorld)
      rig.weaponMount.updateWorldMatrix(true, false);
      const tipLen = rig.currentWeapon === 'spear' ? 2.05
        : rig.currentWeapon === 'axe' ? 1.25
        : rig.currentWeapon === 'mace' ? 0.95
        : rig.type === 'executioner' ? 1.15
        : 1.05;
      _tmpV1.set(0, 0.08, 0);
      _tmpV2.set(0, tipLen, 0);
      rig.weaponMount.localToWorld(_tmpV1);
      rig.weaponMount.localToWorld(_tmpV2);

      if (rig.swingTrailSamples) {
        const slot = rig.swingTrailSamples[rig.swingTrailHead];
        slot.a.copy(_tmpV1);
        slot.b.copy(_tmpV2);
        rig.swingTrailHead = (rig.swingTrailHead + 1) & 1;
      }

      if (!ts.initialized) {
        ts.baseA.copy(_tmpV1);
        ts.baseB.copy(_tmpV2);
        ts.tipA.copy(_tmpV1);
        ts.tipB.copy(_tmpV2);
        ts.initialized = true;
      } else {
        ts.baseA.copy(ts.tipA);
        ts.baseB.copy(ts.tipB);
        ts.tipA.copy(_tmpV1);
        ts.tipB.copy(_tmpV2);
      }

      // WHY: Переводим мировые точки ленты в локальную систему mesh, т.к. trail — child персонажа (не уплывает и не утекает)
      const posAttr = trail.geometry.attributes.position;
      _tmpV3.copy(ts.baseA); mesh.worldToLocal(_tmpV3); posAttr.setXYZ(0, _tmpV3.x, _tmpV3.y, _tmpV3.z);
      _tmpV3.copy(ts.baseB); mesh.worldToLocal(_tmpV3); posAttr.setXYZ(1, _tmpV3.x, _tmpV3.y, _tmpV3.z);
      _tmpV3.copy(ts.tipA);  mesh.worldToLocal(_tmpV3); posAttr.setXYZ(2, _tmpV3.x, _tmpV3.y, _tmpV3.z);
      _tmpV3.copy(ts.tipB);  mesh.worldToLocal(_tmpV3); posAttr.setXYZ(3, _tmpV3.x, _tmpV3.y, _tmpV3.z);
      posAttr.needsUpdate = true;

      trail.visible = true;
      trail.material.opacity = 0.85;
      ts.active = true;
      ts.t += dt;
    } else if (ts.active) {
      const fadeRate = (state.blocking || isDowned || !rig.swingActive) ? (state.blocking ? 25 : 12) : 12;
      trail.material.opacity *= Math.exp(-dt * fadeRate);
      if (trail.material.opacity < 0.02) {
        trail.material.opacity = 0;
        trail.visible = false;
        ts.active = false;
        ts.initialized = false;
      }
    }
  }
}

// WHY: Per-frame raycast foot IK прижимает ступни к реальной поверхности (пол, мост, ступенька, склон)
export function applyFootIK(mesh, rig, raycaster, colliderMeshes, dt) {
  if (!rig || !rig.legL?.joint || !rig.legR?.joint || !rig.legL?.lower || !rig.legR?.lower) return;
  if (rig.death || rig.rolling) return;
  if (!raycaster || !colliderMeshes || colliderMeshes.length === 0) return;

  let minDelta = Infinity;
  for (let i = 0; i < 2; i++) {
    const leg = i === 0 ? rig.legL : rig.legR;
    const lowerLen = leg.lower.userData?.length || 0.36;
    leg.joint.updateWorldMatrix(true, false);
    leg.joint.getWorldPosition(_ikFootPos);
    _ikFootPos.y -= lowerLen;

    // WHY: Старт луча на 0.55 м выше стопы гарантирует попадание в пол даже если стопа слегка ушла ниже y=0
    _ikRayOrigin.set(_ikFootPos.x, _ikFootPos.y + 0.55, _ikFootPos.z);
    raycaster.set(_ikRayOrigin, _ikDown);
    const hits = raycaster.intersectObjects(colliderMeshes, false);
    let groundY;
    if (hits.length > 0) {
      groundY = hits[0].point.y;
      rig._lastGroundY = groundY;
    } else {
      // WHY: Без коллайдера под ногой не «прилипаем» к прошлому полу, а следуем за телом в воздухе
      const baseRootY = rig.baseRootY ?? (rig.isZombie ? -0.37 * (rig.scale || 1) : -0.41);
      groundY = mesh.position.y - baseRootY;
    }

    // delta > 0 означает, что стопа выше пола (нужно выпрямить); delta < 0 — стопа ниже пола (согнуть колено)
    const deltaY = _ikFootPos.y - groundY;
    const bend = Math.max(-0.5, Math.min(0.7, -deltaY * 2.2));
    leg.joint.rotation.x += (bend - leg.joint.rotation.x) * Math.min(1, dt * 18);
    if (deltaY < minDelta) minDelta = deltaY;
  }

  // WHY: Компенсация таза (±0.15 м) не даёт персонажу парить на ровной земле или «прыгать» на ступеньках
  if (rig.torso && minDelta !== Infinity) {
    const pelvisCorrection = -Math.max(-0.15, Math.min(0.15, minDelta * 0.3));
    rig.torso.position.y = rig.baseTorsoY + pelvisCorrection;
  }
}

export function createProjectileMesh(kind, mats = SHARED_MATS) {
  if (kind === 'tank_rock') {
    return new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.4, 0),
      new THREE.MeshStandardMaterial({ color: 0x6b6760, roughness: 0.92 })
    );
  }
  if (kind === 'acid_flask') {
    return new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 8, 6),
      new THREE.MeshStandardMaterial({ color: 0x44ee44, emissive: 0x22aa22, emissiveIntensity: 0.85, roughness: 0.2 })
    );
  }
  if (kind === 'arrow' || kind === 'bow' || kind === 'fire_arrow' || kind === 'bone_arrow') {
    const g = new THREE.Group();
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.014, 0.014, 0.92, 5),
      kind === 'bone_arrow' ? SHARED_MATS.bone : SHARED_MATS.wood
    );
    shaft.rotation.x = Math.PI / 2;
    const tip = new THREE.Mesh(
      new THREE.ConeGeometry(0.036, 0.15, 4),
      kind === 'fire_arrow' ? (mats?.fire || SHARED_MATS.fletchFire) : kind === 'bone_arrow' ? new THREE.MeshBasicMaterial({ color: 0xaaff66 }) : SHARED_MATS.steel
    );
    tip.rotation.x = Math.PI / 2;
    tip.position.z = 0.48;
    const fMat = kind === 'fire_arrow' ? SHARED_MATS.fletchFire : SHARED_MATS.fletch;
    for (let i = 0; i < 3; i++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.008, 0.16), fMat);
      fin.position.z = -0.36;
      fin.rotation.z = (i / 3) * Math.PI * 2;
      g.add(fin);
    }
    g.add(shaft, tip);
    return g;
  }
  if (kind === 'bolt' || kind === 'crossbow') {
    const g = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.42, 4), SHARED_MATS.wood);
    shaft.rotation.x = Math.PI / 2;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.1, 4), SHARED_MATS.steel);
    tip.rotation.x = Math.PI / 2;
    tip.position.z = 0.24;
    g.add(shaft, tip);
    return g;
  }
  if (kind === 'throwing_axe') {
    return createThrowingAxeMesh(mats);
  }
  if (kind === 'stone' || kind === 'sling' || kind === 'sling_stone') {
    return new THREE.Mesh(new THREE.IcosahedronGeometry(0.055, 0), SHARED_MATS.darkSteel);
  }
  return new THREE.Mesh(
    new THREE.SphereGeometry(kind === 'oil_pot' ? 0.2 : 0.14, 7, 7),
    kind === 'torch' ? (mats?.fire || SHARED_MATS.fletchFire) : kind === 'oil_pot' ? SHARED_MATS.wood : SHARED_MATS.darkSteel
  );
}

export function createFirstPersonRig() {
  const rig = new THREE.Group();

  const rightHand = new THREE.Group();
  rightHand.position.set(0.44, -0.46, -0.52);
  const sleeveR = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.44, 6), SHARED_MATS.darkSteel);
  sleeveR.rotation.x = Math.PI / 2;
  sleeveR.position.set(0, -0.05, 0.18);
  const weaponHolder = new THREE.Group();
  weaponHolder.position.set(0, 0.02, -0.08);
  weaponHolder.scale.setScalar(1.0);
  weaponHolder.rotation.set(-0.48, 0.18, 0.18);
  weaponHolder.add(createWeaponMesh('melee', 'sword'));
  rightHand.add(sleeveR, weaponHolder);

  // WHY: Компактный средневековый щит с железной окантовкой, перекрестием и умбоном (не перекрывает левую часть обзора)
  const leftHand = new THREE.Group();
  leftHand.position.set(-0.44, -0.46, -0.58);
  leftHand.rotation.set(0.08, 0.34, -0.06);
  const shShape = new THREE.Shape();
  shShape.moveTo(-0.16, 0.22);
  shShape.lineTo(0.16, 0.22);
  shShape.lineTo(0.14, -0.06);
  shShape.quadraticCurveTo(0, -0.25, -0.14, -0.06);
  shShape.closePath();
  const shGeo = new THREE.ExtrudeGeometry(shShape, { depth: 0.036, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.008, bevelSegments: 1 });
  shGeo.center();
  const shield = new THREE.Mesh(shGeo, SHARED_MATS.wood);
  const rimGeo = new THREE.ExtrudeGeometry(shShape, { depth: 0.028, bevelEnabled: false });
  rimGeo.center();
  const shieldRim = new THREE.Mesh(rimGeo, SHARED_MATS.darkSteel);
  shieldRim.scale.set(1.07, 1.05, 0.9);
  shieldRim.position.z = 0.006;
  const strapH = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.032, 0.052), SHARED_MATS.darkSteel);
  strapH.position.y = 0.04;
  const strapV = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.42, 0.052), SHARED_MATS.darkSteel);
  const shieldBoss = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), SHARED_MATS.steel);
  shieldBoss.scale.set(1, 1, 0.6);
  shieldBoss.position.set(0, 0.04, 0.028);
  leftHand.add(shieldRim, shield, strapH, strapV, shieldBoss);

  const bowGroup = new THREE.Group();
  bowGroup.position.set(-0.26, -0.25, -0.56);
  const bowLimb = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.019, 6, 18, Math.PI * 1.04), SHARED_MATS.wood);
  bowLimb.rotation.set(0, Math.PI / 2, -Math.PI / 2);

  const strGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0.33, 0.02),
    new THREE.Vector3(0.04, 0.0, 0.08),
    new THREE.Vector3(0, -0.33, 0.02)
  ]);
  const bowString = new THREE.Line(strGeo, new THREE.LineBasicMaterial({ color: 0x9c8d78 }));

  const nockedArrow = new THREE.Group();
  const aShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.72, 5), SHARED_MATS.wood);
  aShaft.rotation.x = Math.PI / 2;
  const aTip = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.09, 4), SHARED_MATS.steel);
  aTip.rotation.x = -Math.PI / 2;
  aTip.position.z = -0.38;
  nockedArrow.add(aShaft, aTip);
  nockedArrow.position.set(0.05, 0.02, 0.08);
  bowGroup.add(bowLimb, bowString, nockedArrow);
  bowGroup.visible = false;

  const rangedHolder = new THREE.Group();
  rangedHolder.position.set(0.22, -0.26, -0.52);
  rangedHolder.rotation.set(-Math.PI * 0.45, 0, 0);
  rangedHolder.visible = false;

  const swingTrail = createSwingTrail(0xffe0a0);
  rig.add(rightHand, leftHand, bowGroup, rangedHolder, swingTrail);
  rig.userData = {
    rightHand, leftHand, weaponHolder, weaponMountR: weaponHolder, weaponMountL: leftHand,
    bowGroup, bowString, nockedArrow, rangedHolder, swingTrail,
    currentWeapon: 'sword', currentRanged: 'bow',
    swingPhase: 0, swingActive: false, recoil: 0, swayT: 0, blockW: 0, blockRecoil: 0
  };
  return rig;
}

export function updateFirstPersonRig(fpRig, opts, dt) {
  const u = fpRig.userData;
  if (opts.melee && u.currentWeapon !== opts.melee) {
    u.currentWeapon = opts.melee;
    u.weaponHolder.clear();
    u.weaponHolder.add(createWeaponMesh('melee', opts.melee) || createWeaponModel(opts.melee));
    if (u.swingTrail) {
      u.swingTrail.material.color.setHex(opts.melee === 'axe' || opts.melee === 'mace' ? 0xff8844 : 0xffe0a0);
    }
  }
  const rangedKind = opts.ranged || 'bow';
  if (u.currentRanged !== rangedKind) {
    u.currentRanged = rangedKind;
    u.rangedHolder.clear();
    if (rangedKind !== 'bow' && rangedKind !== 'fire_arrow') {
      const rm = createWeaponMesh('ranged', rangedKind);
      if (rm) u.rangedHolder.add(rm);
    }
  }

  const isRanged = opts.weaponMode === 'ranged' || opts.bowDrawing;
  const isBowType = rangedKind === 'bow' || rangedKind === 'fire_arrow';
  u.bowGroup.visible = isRanged && isBowType;
  u.rangedHolder.visible = isRanged && !isBowType;
  u.rightHand.visible = !isRanged;
  u.leftHand.visible = !isRanged && !!opts.hasShield;

  if (u.swingActive) {
    const speed = opts.melee === 'axe' || opts.melee === 'mace' ? 2.1 : 2.9;
    u.swingPhase += dt * speed;
    if (u.swingPhase >= 1) { u.swingPhase = 0; u.swingActive = false; }
  }
  u.recoil = Math.max(0, u.recoil - dt * 5.5);
  u.blockRecoil = Math.max(0, (u.blockRecoil || 0) - dt * 5.5);
  u.blockW += ((opts.blocking ? 1 : 0) - u.blockW) * (1 - Math.exp(-14 * dt));

  u.swayT += dt * (opts.moving ? 9.5 : 1.8);
  const swayX = Math.cos(u.swayT) * (opts.moving ? 0.022 : 0.004);
  const swayY = Math.abs(Math.sin(u.swayT)) * (opts.moving ? 0.025 : 0.005);

  if (isRanged && isBowType) {
    const draw = opts.bowDrawing ? opts.bowCharge : 0;
    const tremor = (opts.overhold || 0) * 0.012;
    const tx = tremor > 0 ? Math.sin(performance.now() * 0.048) * tremor : 0;
    const ty = tremor > 0 ? Math.cos(performance.now() * 0.037) * tremor : 0;
    u.bowGroup.position.set(
      -0.26 + draw * 0.07 + swayX * 0.4 + tx,
      -0.25 + draw * 0.05 - swayY * 0.4 + ty,
      -0.56 - draw * 0.04 + (opts.recoilZ || u.recoil * 0.1)
    );
    u.bowGroup.rotation.z = -0.18 - draw * 0.1;
    const pullZ = 0.06 + draw * 0.28;
    u.nockedArrow.position.z = pullZ;
    u.nockedArrow.visible = opts.ammo > 0;
    if (u.bowString) {
      const sp = u.bowString.geometry.attributes.position;
      sp.setXYZ(1, 0.04, 0.02, pullZ + 0.22);
      sp.needsUpdate = true;
    }
    if (u.swingTrail) u.swingTrail.visible = false;
  } else if (isRanged) {
    // Пакет H: уникальная FP-анимация для crossbow (перезарядка), sling (вращение) и throwing_axe (замах)
    const cbMesh = u.rangedHolder.children[0];
    if (rangedKind === 'crossbow') {
      const loaded = opts.crossbowLoaded !== false;
      if (cbMesh?.userData?.loadedBolt) cbMesh.userData.loadedBolt.visible = loaded;
      const reloadDip = loaded ? 0 : Math.sin((opts.crossbowReloadPct || 0) * Math.PI) * 0.24;
      u.rangedHolder.position.set(0.22 + swayX * 0.5, -0.26 - reloadDip - swayY * 0.5, -0.52 + (opts.recoilZ || 0));
      u.rangedHolder.rotation.set(-Math.PI * 0.45 - reloadDip * 1.4, 0, 0);
    } else if (rangedKind === 'sling') {
      const tp = opts.throwPhase || 0;
      u.rangedHolder.position.set(0.26 + swayX * 0.5, -0.22 - swayY * 0.5, -0.48);
      u.rangedHolder.rotation.set(-0.3, 0, tp > 0 ? tp * Math.PI * 6 : Math.sin(u.swayT) * 0.2);
    } else {
      const tp = opts.throwPhase || 0;
      u.rangedHolder.position.set(0.32 + swayX * 0.5, -0.28 + Math.sin(tp * Math.PI) * 0.16 - swayY * 0.5, -0.48 - tp * 0.18);
      u.rangedHolder.rotation.set(-0.5 + tp * 1.8, 0.15, 0.1);
    }
    if (u.swingTrail) u.swingTrail.visible = false;
  } else {
    const sw = evalSwingCurve(u.swingPhase);
    if (u.currentWeapon === 'axe') {
      // Рубящий вертикальный удар сверху вниз
      u.rightHand.position.set(0.42 + swayX, -0.42 + Math.sin(u.swingPhase * Math.PI) * 0.22 - swayY, -0.52 - sw.pitch * 0.14 + (opts.recoilZ || 0));
      u.rightHand.rotation.set(-sw.pitch * 1.15 - (opts.recoilRotX || 0), 0.1, 0.08);
    } else if (u.currentWeapon === 'spear') {
      // Колющий выпад вперёд
      const thrust = Math.sin(u.swingPhase * Math.PI);
      u.rightHand.position.set(0.38 + swayX, -0.44 - swayY, -0.52 - thrust * 0.34 + (opts.recoilZ || 0));
      u.rightHand.rotation.set(-0.15 - (opts.recoilRotX || 0), 0.05, 0.04);
    } else {
      u.rightHand.position.set(
        0.44 - sw.pitch * 0.16 + swayX,
        -0.46 + sw.pitch * 0.06 - swayY,
        -0.52 - sw.pitch * 0.1 + (opts.recoilZ || 0)
      );
      u.rightHand.rotation.set(-sw.pitch * 0.65 - (opts.recoilRotX || 0), sw.yaw * 0.45, sw.yaw * 0.35);
    }
    if (u.swingTrail) {
      const ts = u.swingTrail.userData.trailState;
      if (u.swingActive && !opts.blocking) {
        // WHY: Храним точки FP-шлейфа в локальной системе fpRig, чтобы движение камеры не растягивало треугольник на пол-экрана
        u.weaponHolder.updateWorldMatrix(true, false);
        const tipLen = u.currentWeapon === 'spear' ? 1.55 : u.currentWeapon === 'axe' ? 0.65 : 0.85;
        _tmpV1.set(0, 0.14, 0);
        _tmpV2.set(0, tipLen, 0);
        u.weaponHolder.localToWorld(_tmpV1); fpRig.worldToLocal(_tmpV1);
        u.weaponHolder.localToWorld(_tmpV2); fpRig.worldToLocal(_tmpV2);
        if (!ts.initialized) {
          ts.baseA.copy(_tmpV1); ts.baseB.copy(_tmpV2); ts.tipA.copy(_tmpV1); ts.tipB.copy(_tmpV2); ts.initialized = true;
        } else {
          ts.baseA.copy(ts.tipA); ts.baseB.copy(ts.tipB); ts.tipA.copy(_tmpV1); ts.tipB.copy(_tmpV2);
        }
        const pa = u.swingTrail.geometry.attributes.position;
        pa.setXYZ(0, ts.baseA.x, ts.baseA.y, ts.baseA.z);
        pa.setXYZ(1, ts.baseB.x, ts.baseB.y, ts.baseB.z);
        pa.setXYZ(2, ts.tipA.x,  ts.tipA.y,  ts.tipA.z);
        pa.setXYZ(3, ts.tipB.x,  ts.tipB.y,  ts.tipB.z);
        pa.needsUpdate = true;
        u.swingTrail.visible = true;
        u.swingTrail.material.opacity = 0.42;
        ts.active = true;
      } else if (ts.active) {
        u.swingTrail.material.opacity *= Math.exp(-dt * 18);
        if (u.swingTrail.material.opacity < 0.02) {
          u.swingTrail.material.opacity = 0;
          u.swingTrail.visible = false;
          ts.active = false;
          ts.initialized = false;
        }
      }
    }
    u.rightHand.rotation.set(-sw.pitch * 0.72 + (opts.recoilRotX || 0), -sw.yaw * 0.65, -sw.yaw * 0.45);

    // WHY: Чёткий подъём щита к центру экрана при блоке + физическая отдача (blockRecoil) при отражении удара
    const br = u.blockRecoil || 0;
    u.leftHand.position.set(
      -0.44 + u.blockW * 0.28 + swayX * 0.35 - br * 0.04,
      -0.46 + u.blockW * 0.28 - swayY * 0.35 - br * 0.03,
      -0.58 + u.blockW * 0.12 + br * 0.11 + u.recoil * 0.04
    );
    u.leftHand.rotation.set(
      0.08 + u.blockW * 0.06 - br * 0.22,
      0.34 + u.blockW * 0.32,
      -0.06 - u.blockW * 0.1 + br * 0.14
    );
  }
}

export class ZombieCorpseManager {
  constructor(scene, particles) {
    this.scene = scene;
    this.particles = particles;
    this.corpses = [];
  }

  spawnFromMesh(mesh, impulseX = 0, impulseZ = 0, preservePose = false) {
    const rig = mesh.userData.rig;
    if (rig?.hpBar) rig.hpBar.visible = false;
    if (rig?.swingTrail) rig.swingTrail.visible = false;
    // WHY: Удаляем декали крови у босса перед передачей в трупы, чтобы освободить BufferGeometry
    if (rig?.bloodDecals?.length) clearBloodDecals(mesh);
    // WHY: При смертельном ударе труп уходит из zombieMeshes раньше 60 мс — сбрасываем hit-flash немедленно
    if (rig?.flashState?.active && rig.flashMeshes) {
      rig.flashState.active = false;
      for (let i = 0; i < rig.flashMeshes.length; i++) {
        const m = rig.flashMeshes[i];
        const orig = rig.flashState._originals?.get(m);
        if (orig) m.material = orig;
      }
    }
    this.corpses.push({
      mesh,
      preservePose,
      vx: preservePose ? impulseX * 0.25 : impulseX + (Math.random() - 0.5) * 2.4,
      vy: preservePose ? 0 : 2.2 + Math.random() * 1.4,
      vz: preservePose ? impulseZ * 0.25 : impulseZ + (Math.random() - 0.5) * 2.4,
      rotSpeedX: preservePose ? 0 : (Math.random() > 0.5 ? 1 : -1) * 4.5,
      rotSpeedZ: preservePose ? 0 : (Math.random() - 0.5) * 3.0,
      age: 0,
      dissolveAt: 2.0
    });
  }

  update(dt) {
    for (let i = this.corpses.length - 1; i >= 0; i--) {
      const c = this.corpses[i];
      c.age += dt;
      if (c.preservePose) {
        c.mesh.position.x += c.vx * dt;
        c.mesh.position.z += c.vz * dt;
        c.vx *= 0.85;
        c.vz *= 0.85;
      } else {
        c.vy -= 18 * dt;
        c.mesh.position.x += c.vx * dt;
        c.mesh.position.y += c.vy * dt;
        c.mesh.position.z += c.vz * dt;

        if (c.mesh.position.y <= 0.35) {
          c.mesh.position.y = 0.35;
          c.vx *= 0.82;
          c.vz *= 0.82;
          c.vy = 0;
          c.mesh.rotation.x += (Math.PI / 2 - c.mesh.rotation.x) * Math.min(1, dt * 8);
        } else {
          c.mesh.rotation.x += c.rotSpeedX * dt;
          c.mesh.rotation.z += c.rotSpeedZ * dt;
        }
      }

      if (c.age >= c.dissolveAt) {
        const t = (c.age - c.dissolveAt) / 0.65;
        const s = Math.max(0.01, 1 - t);
        c.mesh.scale.setScalar(s);
        if (Math.random() < 0.45) {
          this.particles.emit(c.mesh.position.x, 0.4, c.mesh.position.z, 2, 0x3b2a26, 2.2, -1.5, 0.6);
        }
        if (t >= 1) {
          this.scene.remove(c.mesh);
          this.corpses.splice(i, 1);
        }
      }
    }
  }
}

export function createDoorMesh(d, mats) {
  const pivot = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(d.sx, d.sy, d.sz), mats.wood.clone());
  // WHY: В L4D-карте двери бывают как вдоль X, так и вдоль Z — ставим петлю строго по длинной оси двери
  if (d.sz > d.sx) {
    mesh.position.z = d.sz / 2;
    pivot.position.set(d.x, d.y, d.z - d.sz / 2);
  } else {
    mesh.position.x = d.sx / 2;
    pivot.position.set(d.x - d.sx / 2, d.y, d.z);
  }
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // WHY: Железные петлевые полосы и кольца-ручки с обеих сторон делают дверь сразу заметной в коридоре
  const isZDoor = d.sz > d.sx;
  const span = isZDoor ? d.sz : d.sx;
  const thick = isZDoor ? d.sx : d.sz;
  const strapGeo = isZDoor
    ? new THREE.BoxGeometry(thick + 0.04, 0.09, span * 0.92)
    : new THREE.BoxGeometry(span * 0.92, 0.09, thick + 0.04);
  for (const sy of [-d.sy * 0.28, d.sy * 0.28]) {
    const strap = new THREE.Mesh(strapGeo, SHARED_MATS.darkSteel);
    strap.position.set(mesh.position.x, sy, mesh.position.z);
    pivot.add(strap);
  }
  const ringGeo = new THREE.TorusGeometry(0.08, 0.018, 6, 12);
  for (const side of [-1, 1]) {
    const ring = new THREE.Mesh(ringGeo, SHARED_MATS.steel);
    if (isZDoor) {
      ring.rotation.y = Math.PI / 2;
      ring.position.set(side * (thick * 0.5 + 0.03), -0.08, d.sz * 0.78);
    } else {
      ring.position.set(d.sx * 0.78, -0.08, side * (thick * 0.5 + 0.03));
    }
    pivot.add(ring);
  }
  pivot.add(mesh);
  pivot.userData.mesh = mesh;
  return pivot;
}

export function createShipMesh(ez, mats) {
  const ship = new THREE.Group();
  const hull = new THREE.Mesh(new THREE.BoxGeometry(9, 2.4, 16), mats.wood);
  hull.position.set(ez.x, 1.0, ez.z + 7);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 12, 8), mats.wood);
  mast.position.set(ez.x, 7.0, ez.z + 7);
  const sail = new THREE.Mesh(new THREE.PlaneGeometry(6.5, 6.5), new THREE.MeshStandardMaterial({ color: 0xd8cdb8, side: THREE.DoubleSide }));
  sail.position.set(ez.x, 8.2, ez.z + 6.6);
  ship.add(hull, mast, sail);
  return ship;
}

export class BloodDecalPool {
  constructor(scene, maxCount = CONFIG.GRAPHICS.BLOOD_DECAL_POOL) {
    this.maxCount = maxCount;
    this.index = 0;
    this.dummy = new THREE.Object3D();
    this.color = new THREE.Color();
    this.records = [];

    const bc = document.createElement('canvas');
    bc.width = bc.height = 128;
    const bctx = bc.getContext('2d');
    const rg = bctx.createRadialGradient(64, 64, 6, 64, 64, 42);
    rg.addColorStop(0, 'rgba(255,255,255,0.95)');
    rg.addColorStop(0.6, 'rgba(210,210,210,0.75)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    bctx.fillStyle = rg;
    bctx.beginPath(); bctx.arc(64, 64, 42, 0, Math.PI * 2); bctx.fill();
    bctx.fillStyle = 'rgba(230,230,230,0.85)';
    for (let k = 0; k < 18; k++) {
      const a = (k / 18) * Math.PI * 2 + (k % 3) * 0.2;
      const dist = 20 + (k * 7) % 34;
      const r = 3 + (k * 5) % 11;
      bctx.beginPath(); bctx.arc(64 + Math.cos(a) * dist, 64 + Math.sin(a) * dist, r, 0, Math.PI * 2); bctx.fill();
    }
    const bloodTex = new THREE.CanvasTexture(bc);
    const geo = new THREE.PlaneGeometry(1.15, 1.15);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ map: bloodTex, color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false });
    this.mesh = new THREE.InstancedMesh(geo, mat, maxCount);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    for (let i = 0; i < maxCount; i++) {
      this.records.push({ active: false, x: 0, z: 0, rot: 0, baseScale: 1, age: 0, customColor: null });
      this.dummy.position.set(0, -50, 0);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, this.color.setHex(0x6e0808));
    }
    scene.add(this.mesh);
  }

  spawn(x, z, color = null) {
    const rec = this.records[this.index];
    rec.active = true;
    rec.x = x + (Math.random() - 0.5) * 0.5;
    rec.z = z + (Math.random() - 0.5) * 0.5;
    rec.rot = Math.random() * Math.PI * 2;
    rec.baseScale = 0.55 + Math.random() * 0.95;
    rec.age = 0;
    rec.customColor = color;
    this._applyRecord(this.index, rec);
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.index = (this.index + 1) % this.maxCount;
  }

  _applyRecord(i, rec) {
    const spread = Math.min(1.25, 0.75 + rec.age * 0.35);
    const dry = Math.min(1, rec.age / 18.0);
    this.dummy.position.set(rec.x, 0.035, rec.z);
    this.dummy.rotation.y = rec.rot;
    this.dummy.scale.set(rec.baseScale * spread, 1, rec.baseScale * spread);
    this.dummy.updateMatrix();
    this.mesh.setMatrixAt(i, this.dummy.matrix);
    if (rec.customColor !== null && rec.customColor !== undefined) {
      this.color.setHex(rec.customColor);
    } else {
      this.color.setRGB(0.28 - dry * 0.14, 0.015, 0.015);
    }
    this.mesh.setColorAt(i, this.color);
  }

  update(dt) {
    let dirty = false;
    for (let i = 0; i < this.maxCount; i++) {
      const rec = this.records[i];
      if (!rec.active || rec.age > 19) continue;
      rec.age += dt;
      this._applyRecord(i, rec);
      dirty = true;
    }
    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
  }
}

// WHY: B2.1: упрощённый меш застрявшей стрелы/болта (origin = кончик, клонированные материалы для безопасного fade-out)
export function createStuckArrow(kind, mats = SHARED_MATS) {
  const group = new THREE.Group();
  const woodMat = (mats?.wood || SHARED_MATS.wood).clone();
  woodMat.transparent = true;
  const metalMat = (mats?.metal || SHARED_MATS.steel).clone();
  metalMat.transparent = true;

  if (kind === 'bolt') {
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.30, 5), metalMat);
    shaft.rotation.x = Math.PI / 2;
    shaft.position.z = -0.15;
    group.add(shaft);

    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.04, 4), metalMat.clone());
    tip.rotation.x = -Math.PI / 2;
    tip.position.z = -0.32;
    group.add(tip);
  } else {
    const shaftMat = kind === 'bone_arrow' ? SHARED_MATS.bone.clone() : woodMat;
    shaftMat.transparent = true;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.55, 4), shaftMat);
    shaft.rotation.x = Math.PI / 2;
    shaft.position.z = -0.275;
    group.add(shaft);

    const tipMat = kind === 'fire_arrow'
      ? new THREE.MeshBasicMaterial({ color: 0xff8822, transparent: true, opacity: 0.9 })
      : metalMat;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.05, 4), tipMat);
    tip.rotation.x = -Math.PI / 2;
    tip.position.z = -0.58;
    group.add(tip);

    const fletchBase = kind === 'fire_arrow' ? SHARED_MATS.fletchFire : SHARED_MATS.fletch;
    for (let i = 0; i < 3; i++) {
      const fMat = fletchBase.clone();
      fMat.transparent = true;
      const fletch = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.05, 0.08), fMat);
      const angle = (i / 3) * Math.PI * 2;
      fletch.position.set(Math.cos(angle) * 0.018, Math.sin(angle) * 0.018, -0.01);
      fletch.rotation.z = angle;
      group.add(fletch);
    }
  }

  group.userData.arrowKind = kind;
  return group;
}
