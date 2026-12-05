import { CONFIG } from '../shared/config.js';
import { createRNG } from '../shared/rng.js';

export class AIDirector {
  constructor(seed) {
    this.rng = createRNG(`${seed}_director`);
    this.state = 'BUILDUP';
    this.intensity = 15;
    this.noise = 0;
    this.timeSinceDamage = 0;
    this.hordeTimer = this.rng.range(CONFIG.DIRECTOR.HORDE_MIN_INTERVAL, CONFIG.DIRECTOR.HORDE_MAX_INTERVAL);
    this.relaxTimer = 0;
    this.ambientTimer = 2.5;
    this.bossSpawnedSegments = new Set();
  }

  addNoise(amount) {
    this.noise = Math.min(120, this.noise + amount);
  }

  onTeamDamaged(dmg) {
    this.timeSinceDamage = 0;
    this.intensity = Math.min(100, this.intensity + dmg * 0.45);
  }

  pickZombieType(segmentIndex) {
    const entries = Object.entries(CONFIG.ZOMBIES).filter(([key]) => {
      if (key === 'executioner') return false;
      if (segmentIndex === 0 && key === 'monk') return false;
      return true;
    });
    const total = entries.reduce((sum, [, cfg]) => sum + cfg.weight, 0);
    let r = this.rng.range(0, total);
    for (const [key, cfg] of entries) {
      r -= cfg.weight;
      if (r <= 0) return key;
    }
    return 'peasant';
  }

  update(dt, room) {
    this.timeSinceDamage += dt;
    this.noise = Math.max(0, this.noise - CONFIG.DIRECTOR.NOISE_DECAY_PER_SEC * dt);

    const alivePlayers = [...room.players.values()].filter((p) => p.state !== 'dead');
    if (alivePlayers.length === 0) return;

    const avgHp = alivePlayers.reduce((s, p) => s + p.hp / p.maxHp, 0) / alivePlayers.length;
    const leadZ = Math.max(...alivePlayers.map((p) => p.z));
    const currentSeg = room.getSegmentAtZ(leadZ);

    if (this.timeSinceDamage > 12 && avgHp > 0.65) {
      this.intensity = Math.max(0, this.intensity - dt * 2.8);
    } else if (avgHp < 0.35) {
      this.intensity = Math.min(100, this.intensity + dt * 4.0);
    } else {
      this.intensity = Math.max(10, this.intensity - dt * 1.2);
    }

    if (currentSeg >= 2 && !this.bossSpawnedSegments.has(currentSeg)) {
      this.bossSpawnedSegments.add(currentSeg);
      const sp = this._findSpawnPoint(room, leadZ, currentSeg);
      if (sp) {
        room.spawnZombie('executioner', sp.x, sp.y, sp.z);
        room.broadcastEvent({ kind: 'horde', title: 'ПАЛАЧ ВЫШЕЛ НА ОХОТУ!', boss: true });
      }
    }

    if (this.state === 'RELAX') {
      this.relaxTimer -= dt;
      if (this.relaxTimer <= 0 && this.intensity < 45) {
        this.state = 'BUILDUP';
      }
      return;
    }

    this.hordeTimer -= dt;
    if (room.evacActive && this.hordeTimer > 14) this.hordeTimer = 14;

    if (this.hordeTimer <= 0 || this.noise >= CONFIG.DIRECTOR.NOISE_HORDE_THRESHOLD) {
      this.state = 'PEAK';
      this.noise = 0;
      const count = Math.round(
        CONFIG.DIRECTOR.HORDE_SIZE_BASE * (0.75 + alivePlayers.length * 0.25) * (avgHp > 0.5 ? 1.15 : 0.85)
      );
      this._spawnWave(room, leadZ, currentSeg, count);
      room.broadcastEvent({ kind: 'horde', title: 'ОРДА ПРИБЛИЖАЕТСЯ!', boss: false });
      this.hordeTimer = this.rng.range(CONFIG.DIRECTOR.HORDE_MIN_INTERVAL, CONFIG.DIRECTOR.HORDE_MAX_INTERVAL);
      this.state = 'RELAX';
      this.relaxTimer = room.evacActive ? 8 : 18;
      return;
    }

    this.ambientTimer -= dt;
    if (this.ambientTimer <= 0 && room.zombies.size < CONFIG.DIRECTOR.AMBIENT_CAP) {
      this.ambientTimer = this.rng.range(4.5, 8.0);
      this._spawnWave(room, leadZ, currentSeg, this.rng.int(2, 4));
    }
  }

  _spawnWave(room, leadZ, segmentIndex, count) {
    const budget = Math.min(count, CONFIG.DIRECTOR.MAX_ACTIVE_ZOMBIES - room.zombies.size);
    for (let i = 0; i < budget; i++) {
      const sp = this._findSpawnPoint(room, leadZ, segmentIndex);
      if (!sp) continue;
      const type = this.pickZombieType(segmentIndex);
      room.spawnZombie(type, sp.x + this.rng.range(-1.8, 1.8), sp.y, sp.z + this.rng.range(-1.8, 1.8));
    }
  }

  _findSpawnPoint(room, leadZ, segmentIndex) {
    const candidates = room.map.zombieSpawners.filter((s) => {
      const dz = Math.abs(s.z - leadZ);
      return dz >= CONFIG.DIRECTOR.SPAWN_MIN_DIST && dz <= CONFIG.DIRECTOR.SPAWN_MAX_DIST + 12;
    });
    if (candidates.length > 0) return this.rng.pick(candidates);
    const z = Math.min(room.map.totalLength - 18, leadZ + 24);
    const x = this.rng.range(-5, 5);
    return { x, y: 1.1, z, segment: segmentIndex };
  }
}
