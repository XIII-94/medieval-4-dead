import * as THREE from 'three';
import { CONFIG } from '/shared/config.js';

function createSoftParticleTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.75)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// WHY: THREE.Points с ShaderMaterial рисует сотни мягких билборд-частиц за 1 draw call с fade по жизни и масштабированием от дистанции
export class ParticleSystem {
  constructor(scene, max = CONFIG.GRAPHICS.PARTICLE_POOL) {
    this.max = max;
    this.cursor = 0;
    this.emitMultiplier = 1.0;
    this.particles = [];
    this.color = new THREE.Color();

    this.positions = new Float32Array(max * 3);
    this.colors = new Float32Array(max * 3);
    this.sizes = new Float32Array(max);
    this.alphas = new Float32Array(max);

    for (let i = 0; i < max; i++) {
      this.particles.push({
        active: false, x: 0, y: -50, z: 0, vx: 0, vy: 0, vz: 0,
        life: 0, maxLife: 1, gravity: 9, drag: 0.98, bounce: 0, turb: 0, baseSize: 18
      });
      this.positions[i * 3 + 1] = -50;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      uniforms: { uTex: { value: createSoftParticleTexture() } },
      vertexShader: `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * (28.0 / max(1.0, -mvPos.z)), 1.5, 48.0);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform sampler2D uTex;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec4 tex = texture2D(uTex, gl_PointCoord);
          if (tex.a * vAlpha < 0.02) discard;
          gl_FragColor = vec4(vColor, tex.a * vAlpha);
        }
      `
    });

    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  setEmitMultiplier(m) { this.emitMultiplier = Math.max(0.15, Math.min(1.0, m)); }

  emit(x, y, z, count, hexColor, speed = 4, gravity = 12, life = 0.55, opts = {}) {
    count = Math.max(1, Math.round(count * this.emitMultiplier));
    this.color.setHex(hexColor);
    const size = opts.size || 16;
    const drag = opts.drag ?? 0.97;
    const bounce = opts.bounce ?? 0;
    const turb = opts.turb ?? 0;

    for (let i = 0; i < count; i++) {
      const idx = this.cursor;
      const p = this.particles[idx];
      p.active = true;
      p.x = x; p.y = y; p.z = z;
      p.vx = (Math.random() - 0.5) * speed * 2;
      p.vy = Math.random() * speed + (gravity < 0 ? 0.5 : 1.0);
      p.vz = (Math.random() - 0.5) * speed * 2;
      p.life = life * (0.65 + Math.random() * 0.6);
      p.maxLife = p.life;
      p.gravity = gravity;
      p.drag = drag;
      p.bounce = bounce;
      p.turb = turb;
      p.baseSize = size * (0.75 + Math.random() * 0.5);

      this.colors[idx * 3] = this.color.r;
      this.colors[idx * 3 + 1] = this.color.g;
      this.colors[idx * 3 + 2] = this.color.b;
      this.cursor = (this.cursor + 1) % this.max;
    }
    this.points.geometry.attributes.aColor.needsUpdate = true;
  }

  update(dt) {
    let dirty = false;
    const tNow = performance.now() * 0.005;
    for (let i = 0; i < this.max; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      dirty = true;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.positions[i * 3 + 1] = -50;
        this.alphas[i] = 0;
        this.sizes[i] = 0;
        continue;
      }

      p.vy -= p.gravity * dt;
      if (p.turb > 0) {
        p.vx += Math.sin(tNow + i) * p.turb * dt;
        p.vz += Math.cos(tNow + i * 1.3) * p.turb * dt;
      }
      p.vx *= p.drag;
      p.vz *= p.drag;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      // Рикошет металлических искр от земли
      if (p.bounce > 0 && p.y <= 0.06 && p.vy < 0) {
        p.y = 0.06;
        p.vy = -p.vy * p.bounce;
        p.vx *= 0.7;
        p.vz *= 0.7;
      }

      const ratio = Math.max(0, p.life / p.maxLife);
      this.positions[i * 3] = p.x;
      this.positions[i * 3 + 1] = p.y;
      this.positions[i * 3 + 2] = p.z;
      this.alphas[i] = ratio;
      this.sizes[i] = p.baseSize * (p.gravity < 0 ? (1.4 - ratio * 0.5) : (0.4 + ratio * 0.6));
    }

    if (dirty) {
      this.points.geometry.attributes.position.needsUpdate = true;
      this.points.geometry.attributes.aAlpha.needsUpdate = true;
      this.points.geometry.attributes.aSize.needsUpdate = true;
    }
  }
}
