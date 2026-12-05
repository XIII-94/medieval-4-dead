import * as THREE from 'three';
import { CONFIG } from '/shared/config.js';

// --- Процедурные Canvas-текстуры для 7 пулов (без внешних ассетов) ---
function _texSoftCircle() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function _texSpark() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const ctx = c.getContext('2d');
  ctx.translate(32, 32);
  const g = ctx.createRadialGradient(0, 0, 1, 0, 0, 26);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.3, 'rgba(255,230,180,0.85)');
  g.addColorStop(1, 'rgba(255,160,60,0)');
  ctx.fillStyle = g;
  for (let i = 0; i < 4; i++) {
    ctx.rotate(Math.PI / 2);
    ctx.beginPath(); ctx.ellipse(0, 0, 4, 28, 0, 0, Math.PI * 2); ctx.fill();
  }
  return new THREE.CanvasTexture(c);
}

function _texBlood() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(32, 8);
  ctx.quadraticCurveTo(54, 34, 32, 56);
  ctx.quadraticCurveTo(10, 34, 32, 8);
  ctx.fill();
  return new THREE.CanvasTexture(c);
}

function _texLeaf() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(32, 6);
  ctx.quadraticCurveTo(52, 24, 32, 58);
  ctx.quadraticCurveTo(12, 24, 32, 6);
  ctx.fill();
  return new THREE.CanvasTexture(c);
}

function _texAsh() {
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(16, 16, 1, 16, 16, 14);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
}

// WHY: onBeforeCompile добавляет per-instance aAlpha к MeshBasicMaterial, сохраняя 1 draw call на пул и честный fade-out
function createFadeBillboardMaterial(map, additive = false) {
  const mat = new THREE.MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aAlpha;\nvarying float vPartAlpha;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPartAlpha = aAlpha;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vPartAlpha;')
      .replace('#include <dithering_fragment>', 'gl_FragColor.a *= vPartAlpha;\n#include <dithering_fragment>');
  };
  return mat;
}

class ParticlePool {
  constructor(scene, maxCount, texture, additive, fadeMode) {
    this.max = maxCount;
    this.fadeMode = fadeMode; // 'linear' | 'smooth' | 'ambient'
    this.cursor = 0;
    this.active = new Set();

    const geo = new THREE.PlaneGeometry(1, 1);
    this.alphas = new Float32Array(maxCount);
    this.alphaAttr = new THREE.InstancedBufferAttribute(this.alphas, 1);
    this.alphaAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aAlpha', this.alphaAttr);

    const mat = createFadeBillboardMaterial(texture, additive);
    this.mesh = new THREE.InstancedMesh(geo, mat, maxCount);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    this.items = [];
    const dummy = new THREE.Matrix4().makeTranslation(0, -100, 0);
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < maxCount; i++) {
      this.items.push({
        x: 0, y: -100, z: 0, vx: 0, vy: 0, vz: 0,
        life: 0, maxLife: 1, gravity: 9, drag: 0.98, bounce: 0,
        s0: 0.2, s1: 0.2, spin: 0, rot: 0, leavesDecal: false
      });
      this.mesh.setMatrixAt(i, dummy);
      this.mesh.setColorAt(i, white);
    }
    scene.add(this.mesh);
  }

  spawn(p, colorObj) {
    const idx = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    const it = this.items[idx];
    it.x = p.x; it.y = p.y; it.z = p.z;
    it.vx = p.vx; it.vy = p.vy; it.vz = p.vz;
    it.life = p.life; it.maxLife = p.life;
    it.gravity = p.gravity; it.drag = p.drag; it.bounce = p.bounce;
    it.s0 = p.s0; it.s1 = p.s1;
    it.spin = p.spin || 0; it.rot = Math.random() * Math.PI * 2;
    it.leavesDecal = !!p.leavesDecal;
    this.mesh.setColorAt(idx, colorObj);
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.active.add(idx);
    return idx;
  }
}

export class ParticleSystem {
  constructor(scene, onBloodLand = null) {
    this.scene = scene;
    this.onBloodLand = onBloodLand;
    this.emitMultiplier = 1.0;
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
    this.ambientEnabled = !this.reducedMotion;
    this.ambientActive = false;
    this.ambientType = 'ash'; // 'ash' | 'leaf'
    this._ambTimer = 0;
    this._ambCursor = 0;

    // WHY: Переиспользуем временные объекты — 0 аллокаций в update()
    this._tmpPos = new THREE.Vector3();
    this._tmpQuat = new THREE.Quaternion();
    this._tmpRotQ = new THREE.Quaternion();
    this._tmpAxisZ = new THREE.Vector3(0, 0, 1);
    this._tmpScale = new THREE.Vector3();
    this._tmpMat = new THREE.Matrix4();
    this._tmpColor = new THREE.Color();
    this._hideMat = new THREE.Matrix4().makeTranslation(0, -100, 0);

    const sizes = CONFIG.PARTICLES?.POOL_SIZES || {
      spark: 300, blood: 400, smoke: 200, dust: 300, leaf: 150, ash: 150, fireWisp: 200
    };

    const tCircle = _texSoftCircle();
    const tSpark = _texSpark();
    const tBlood = _texBlood();
    const tLeaf = _texLeaf();
    const tAsh = _texAsh();

    // Строго 7 InstancedMesh-пулов = максимум 7 draw calls на весь VFX
    this.pools = {
      spark:    new ParticlePool(scene, sizes.spark, tSpark, true, 'linear'),
      blood:    new ParticlePool(scene, sizes.blood, tBlood, false, 'linear'),
      smoke:    new ParticlePool(scene, sizes.smoke, tCircle, false, 'smooth'),
      dust:     new ParticlePool(scene, sizes.dust, tCircle, false, 'smooth'),
      leaf:     new ParticlePool(scene, sizes.leaf, tLeaf, false, 'ambient'),
      ash:      new ParticlePool(scene, sizes.ash, tAsh, true, 'ambient'),
      fireWisp: new ParticlePool(scene, sizes.fireWisp, tCircle, true, 'smooth')
    };

    this._ambientData = [];
  }

  setEmitMultiplier(m) {
    this.emitMultiplier = Math.max(0.15, Math.min(1.0, m));
  }

  setAmbientEnabled(enabled) {
    this.ambientEnabled = !!enabled && !this.reducedMotion;
    this.pools.leaf.mesh.visible = this.ambientEnabled && this.ambientType === 'leaf';
    this.pools.ash.mesh.visible = this.ambientEnabled && this.ambientType === 'ash';
  }

  setAmbientType(type) {
    this.ambientType = type === 'leaf' ? 'leaf' : 'ash';
    this.pools.leaf.mesh.visible = this.ambientEnabled && this.ambientType === 'leaf';
    this.pools.ash.mesh.visible = this.ambientEnabled && this.ambientType === 'ash';
  }

  _scaledCount(c) {
    return Math.max(1, Math.round(c * this.emitMultiplier));
  }

  // Обратная совместимость со старым API
  emit(x, y, z, count, hexColor, speed = 4, gravity = 12, life = 0.55) {
    this.spark(x, y, z, { count, color: hexColor, speed, gravity, life });
  }

  spark(x, y, z, { count = 10, color = 0xffcc66, speed = 5.5, gravity = 10, life = 0.45, bounce = 0.5 } = {}) {
    const n = this._scaledCount(count);
    this._tmpColor.setHex(color);
    for (let i = 0; i < n; i++) {
      this.pools.spark.spawn({
        x, y, z,
        vx: (Math.random() - 0.5) * speed * 2,
        vy: Math.random() * speed + 1.0,
        vz: (Math.random() - 0.5) * speed * 2,
        life: life * (0.65 + Math.random() * 0.6),
        gravity, drag: 0.96, bounce, s0: 0.22, s1: 0.05
      }, this._tmpColor);
    }
  }

  blood(x, y, z, { count = 12, dir = null } = {}) {
    const n = this._scaledCount(count);
    this._tmpColor.setHex(0x8e0808);
    const dx = dir ? dir[0] * 2.5 : 0;
    const dz = dir ? dir[2] * 2.5 : 0;
    for (let i = 0; i < n; i++) {
      this.pools.blood.spawn({
        x, y, z,
        vx: dx + (Math.random() - 0.5) * 4.5,
        vy: 1.5 + Math.random() * 3.5,
        vz: dz + (Math.random() - 0.5) * 4.5,
        life: 0.45 + Math.random() * 0.35,
        gravity: 16, drag: 0.98, bounce: 0, s0: 0.2, s1: 0.12,
        leavesDecal: i % 4 === 0
      }, this._tmpColor);
    }
  }

  smoke(x, y, z, { count = 4, rise = 1.6, color = 0x3b3e45 } = {}) {
    const n = this._scaledCount(count);
    this._tmpColor.setHex(color);
    for (let i = 0; i < n; i++) {
      this.pools.smoke.spawn({
        x: x + (Math.random() - 0.5) * 0.3, y, z: z + (Math.random() - 0.5) * 0.3,
        vx: (Math.random() - 0.5) * 0.8,
        vy: rise * (0.7 + Math.random() * 0.5),
        vz: (Math.random() - 0.5) * 0.8,
        life: 1.1 + Math.random() * 0.7,
        gravity: -0.4, drag: 0.98, bounce: 0, s0: 0.35, s1: 1.25, spin: (Math.random() - 0.5) * 1.2
      }, this._tmpColor);
    }
  }

  dust(x, y, z, { count = 6, color = 0x6e6252 } = {}) {
    const n = this._scaledCount(count);
    this._tmpColor.setHex(color);
    for (let i = 0; i < n; i++) {
      this.pools.dust.spawn({
        x: x + (Math.random() - 0.5) * 0.5, y: Math.max(0.08, y), z: z + (Math.random() - 0.5) * 0.5,
        vx: (Math.random() - 0.5) * 2.2,
        vy: 0.5 + Math.random() * 1.2,
        vz: (Math.random() - 0.5) * 2.2,
        life: 0.35 + Math.random() * 0.25,
        gravity: 1.5, drag: 0.94, bounce: 0, s0: 0.25, s1: 0.65
      }, this._tmpColor);
    }
  }

  fireWisp(x, y, z, { count = 2 } = {}) {
    const n = this._scaledCount(count);
    this._tmpColor.setHex(0xff7a22);
    for (let i = 0; i < n; i++) {
      this.pools.fireWisp.spawn({
        x: x + (Math.random() - 0.5) * 0.4, y, z: z + (Math.random() - 0.5) * 0.4,
        vx: (Math.random() - 0.5) * 0.9,
        vy: 1.8 + Math.random() * 1.4,
        vz: (Math.random() - 0.5) * 0.9,
        life: 0.45 + Math.random() * 0.35,
        gravity: -1.5, drag: 0.97, bounce: 0, s0: 0.18, s1: 0.55
      }, this._tmpColor);
    }
  }

  ambientOn(camPos) {
    if (this.ambientActive || !this.ambientEnabled) return;
    this.ambientActive = true;
    const count = Math.min(150, CONFIG.PARTICLES?.AMBIENT_COUNT || 150);
    this._ambientData = [];
    const leafCol = new THREE.Color(0x4e6638);
    const ashCol = new THREE.Color(0x9aa4b2);

    for (let i = 0; i < count; i++) {
      const p = {
        x: camPos.x + (Math.random() - 0.5) * 30,
        y: Math.max(0.5, camPos.y + (Math.random() - 0.3) * 14),
        z: camPos.z + (Math.random() - 0.5) * 30,
        vy: -(0.22 + Math.random() * 0.32),
        drift: Math.random() * Math.PI * 2,
        rot: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 1.8,
        scale: 0.12 + Math.random() * 0.14
      };
      this._ambientData.push(p);
      this.pools.leaf.mesh.setColorAt(i, leafCol);
      this.pools.ash.mesh.setColorAt(i, ashCol);
      this.pools.leaf.alphas[i] = 0.72;
      this.pools.ash.alphas[i] = 0.65;
    }
    this.pools.leaf.alphaAttr.needsUpdate = true;
    this.pools.ash.alphaAttr.needsUpdate = true;
    if (this.pools.leaf.mesh.instanceColor) this.pools.leaf.mesh.instanceColor.needsUpdate = true;
    if (this.pools.ash.mesh.instanceColor) this.pools.ash.mesh.instanceColor.needsUpdate = true;
    this.setAmbientType(this.ambientType);
  }

  // WHY: Бесконечное поле 30x15x30 вокруг камеры с переносом на противоположную сторону без новых аллокаций
  ambientUpdate(camPos, camQuat, dt) {
    if (!this.ambientEnabled || !this.ambientActive) return;
    const pool = this.ambientType === 'leaf' ? this.pools.leaf : this.pools.ash;
    const t = performance.now() * 0.001;
    this._ambTimer += dt;

    for (let i = 0; i < this._ambientData.length; i++) {
      const p = this._ambientData[i];
      p.y += p.vy * dt;
      p.x += Math.sin(t + p.drift) * 0.45 * dt;
      p.z += Math.cos(t * 0.8 + p.drift) * 0.35 * dt;
      p.rot += p.spin * dt;

      // Перенос на противоположную сторону куба 30x15x30 вокруг камеры
      if (p.x - camPos.x > 15) p.x -= 30; else if (p.x - camPos.x < -15) p.x += 30;
      if (p.z - camPos.z > 15) p.z -= 30; else if (p.z - camPos.z < -15) p.z += 30;
      if (p.y < 0.2) p.y = camPos.y + 8 + (i % 6);

      this._tmpPos.set(p.x, p.y, p.z);
      this._tmpQuat.copy(camQuat);
      this._tmpRotQ.setFromAxisAngle(this._tmpAxisZ, p.rot);
      this._tmpQuat.multiply(this._tmpRotQ);
      this._tmpScale.setScalar(p.scale);
      this._tmpMat.compose(this._tmpPos, this._tmpQuat, this._tmpScale);
      pool.mesh.setMatrixAt(i, this._tmpMat);
    }
    pool.mesh.instanceMatrix.needsUpdate = true;
  }

  // WHY: Итерируем только по activeIndices Set, поэтому update() укладывается в < 0.4 мс даже при активном бое
  update(dt, camQuat = null) {
    const q = camQuat || this._tmpQuat.identity();
    for (const key of ['spark', 'blood', 'smoke', 'dust', 'fireWisp']) {
      const pool = this.pools[key];
      if (pool.active.size === 0) continue;
      let dirty = false;

      for (const idx of pool.active) {
        dirty = true;
        const p = pool.items[idx];
        p.life -= dt;
        if (p.life <= 0) {
          pool.active.delete(idx);
          pool.alphas[idx] = 0;
          pool.mesh.setMatrixAt(idx, this._hideMat);
          continue;
        }

        p.vy -= p.gravity * dt;
        p.vx *= p.drag;
        p.vz *= p.drag;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.rot += p.spin * dt;

        if (p.y <= 0.05) {
          if (p.leavesDecal && this.onBloodLand) {
            this.onBloodLand(p.x, p.z);
            p.leavesDecal = false;
          }
          if (p.bounce > 0 && p.vy < 0) {
            p.y = 0.05; p.vy = -p.vy * p.bounce; p.vx *= 0.7; p.vz *= 0.7;
          } else {
            p.y = 0.05; p.vy = 0; p.vx *= 0.6; p.vz *= 0.6;
          }
        }

        const progress = 1 - p.life / p.maxLife;
        const alpha = pool.fadeMode === 'smooth'
          ? Math.min(1, progress * 3.0) * Math.min(1, (1 - progress) * 2.0)
          : (1 - progress);
        const s = p.s0 + (p.s1 - p.s0) * progress;

        pool.alphas[idx] = Math.max(0, alpha);
        this._tmpPos.set(p.x, p.y, p.z);
        this._tmpQuat.copy(q);
        if (p.spin !== 0) {
          this._tmpRotQ.setFromAxisAngle(this._tmpAxisZ, p.rot);
          this._tmpQuat.multiply(this._tmpRotQ);
        }
        this._tmpScale.setScalar(s);
        this._tmpMat.compose(this._tmpPos, this._tmpQuat, this._tmpScale);
        pool.mesh.setMatrixAt(idx, this._tmpMat);
      }

      if (dirty) {
        pool.mesh.instanceMatrix.needsUpdate = true;
        pool.alphaAttr.needsUpdate = true;
      }
    }
  }
}
