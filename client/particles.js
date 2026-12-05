import * as THREE from 'three';
import { CONFIG } from '/shared/config.js';

export class ParticleSystem {
  constructor(scene, max = CONFIG.GRAPHICS.PARTICLE_POOL) {
    this.max = max;
    this.cursor = 0;
    this.particles = [];
    this.dummy = new THREE.Object3D();
    this.color = new THREE.Color();

    const geo = new THREE.BoxGeometry(0.11, 0.11, 0.11);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    for (let i = 0; i < max; i++) {
      this.particles.push({ active: false, x: 0, y: -50, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, gravity: 9 });
      this.dummy.position.set(0, -50, 0);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, this.color.setHex(0xffffff));
    }
    scene.add(this.mesh);
  }

  emit(x, y, z, count, hexColor, speed = 4, gravity = 12, life = 0.55) {
    this.color.setHex(hexColor);
    for (let i = 0; i < count; i++) {
      const p = this.particles[this.cursor];
      p.active = true;
      p.x = x; p.y = y; p.z = z;
      p.vx = (Math.random() - 0.5) * speed * 2;
      p.vy = Math.random() * speed + 1.2;
      p.vz = (Math.random() - 0.5) * speed * 2;
      p.life = life * (0.6 + Math.random() * 0.6);
      p.maxLife = p.life;
      p.gravity = gravity;
      this.mesh.setColorAt(this.cursor, this.color);
      this.cursor = (this.cursor + 1) % this.max;
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(dt) {
    let dirty = false;
    for (let i = 0; i < this.max; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      dirty = true;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.dummy.position.set(0, -50, 0);
        this.dummy.scale.set(0.01, 0.01, 0.01);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const s = Math.max(0.1, p.life / p.maxLife);
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.scale.set(s, s, s);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }
}
