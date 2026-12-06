import { CONFIG } from '../shared/config.js';
import { createRNG } from '../shared/rng.js';

// WHY: L4.1: базовая интенсивность спавна по типу комнаты (safe = 0, evac = 1.0)
const ROOM_INTENSITY = {
  safe: 0.0,
  normal: 0.5,
  branch: 0.3,
  corridor: 0.4,
  bridge: 0.65,
  evac: 1.0
};

// WHY: L4.3: ритм L4D — циклическая смена фаз по таймеру вместо монотонного потока
const DIRECTOR_PHASES = {
  IDLE:    { duration: 30, mult: 0.2, next: 'BUILDUP' },
  BUILDUP: { duration: 10, mult: 0.5, next: 'PEAK' },
  PEAK:    { duration: 15, mult: 1.5, next: 'RECOVER' },
  RECOVER: { duration: 20, mult: 0.1, next: 'IDLE' }
};

export class AIDirector {
  constructor(seed) {
    this.rng = createRNG(`${seed}_director`);
    this.state = 'IDLE';
    this.phaseTimer = 12; // первый цикл короче, чтобы игра быстро ожила
    this.intensity = 15;
    this.noise = 0;
    this.timeSinceDamage = 0;
    this.hordeTimer = this.rng.range(CONFIG.DIRECTOR.HORDE_MIN_INTERVAL, CONFIG.DIRECTOR.HORDE_MAX_INTERVAL);
    this.relaxTimer = 0;
    this.ambientTimer = 2.5;
    this.bossSpawnedSegments = new Set();
    this._specialTimers = {};
    this._specialFirstSpawn = {};
    this._specialFirstSpawnInit = false;
    this._specialTickAccum = 0;
  }

  addNoise(amount) {
    this.noise = Math.min(120, this.noise + amount);
  }

  onTeamDamaged(dmg) {
    this.timeSinceDamage = 0;
    this.intensity = Math.min(100, this.intensity + dmg * 0.45);
  }

  pickZombieType(segmentIndex) {
    const entries = Object.entries(CONFIG.ZOMBIES).filter(([key, zc]) => {
      // WHY: SP-0: спец-зомби (executioner/monk/smoker) спавнятся только через _updateSpecialSpawns
      if (zc.isSpecial || CONFIG.SPECIAL_ZOMBIES?.[key]) return false;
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

  // WHY: БАГ 2: проверяем не только угол взгляда (dot), но и прямую видимость (LOS raycast) — стена скрывает точку спавна
  _isInAnyPlayerSight(alivePlayers, sx, sz, room = null) {
    for (const pl of alivePlayers) {
      if (pl.state !== 'alive') continue;
      const dx = sx - pl.x;
      const dz = sz - pl.z;
      const d = Math.hypot(dx, dz);
      if (d > 25.0) continue;
      if (d < 4.0) return true;
      const fx = -Math.sin(pl.yaw);
      const fz = -Math.cos(pl.yaw);
      const dot = (dx * fx + dz * fz) / d;
      if (dot < 0.5) continue;
      if (room?.physics?.raycastStatic) {
        const pBody = room.physics.bodies.get(pl.id) || null;
        const wallHit = room.physics.raycastStatic(
          { x: pl.x, y: (pl.y || 1.1) + 0.5, z: pl.z },
          { x: dx / d, y: 0, z: dz / d },
          d - 0.5,
          pBody
        );
        if (wallHit && wallHit.t < d - 0.5) continue;
      }
      return true;
    }
    return false;
  }

  update(dt, room) {
    this.timeSinceDamage += dt;
    this.noise = Math.max(0, this.noise - CONFIG.DIRECTOR.NOISE_DECAY_PER_SEC * dt);

    const alivePlayers = [...room.players.values()].filter((p) => p.state !== 'dead');
    if (alivePlayers.length === 0) return;

    const avgHp = alivePlayers.reduce((s, p) => s + p.hp / p.maxHp, 0) / alivePlayers.length;
    const leadPlayer = alivePlayers.reduce((a, b) => ((b.segment || 0) >= (a.segment || 0) ? b : a), alivePlayers[0]);
    const currentSeg = room.getSegmentAtPos ? room.getSegmentAtPos(leadPlayer.x, leadPlayer.z) : room.getSegmentAtZ(leadPlayer.z);
    const pRoomId = room._roomAt ? room._roomAt(room.map, leadPlayer.x, leadPlayer.z) : null;
    const pRoom = pRoomId ? room.map.rooms?.find((r) => r.id === pRoomId) : null;

    if (this.timeSinceDamage > 12 && avgHp > 0.65) {
      this.intensity = Math.max(0, this.intensity - dt * 2.8);
    } else if (avgHp < 0.35) {
      this.intensity = Math.min(100, this.intensity + dt * 4.0);
    } else {
      this.intensity = Math.max(10, this.intensity - dt * 1.2);
    }

    // Если все живые игроки в safe room — директор молчит
    if (pRoom && pRoom.type === 'safe' && alivePlayers.every((p) => room._roomAt?.(room.map, p.x, p.z) === pRoom.id)) {
      return;
    }

    // SP-0.2: Контролируемый спавн спец-зомби (Tank / Witch / Smoker) раз в 0.5 с
    this._specialTickAccum += dt;
    if (this._specialTickAccum >= 0.5) {
      this._specialTickAccum = 0;
      this._updateSpecialSpawns(room, alivePlayers);
    }

    // Босс Палач появляется один раз на сегментах 2+
    if (currentSeg >= 2 && !this.bossSpawnedSegments.has(currentSeg)) {
      this.bossSpawnedSegments.add(currentSeg);
      const sp = this._findRoomSpawnPoint(room, leadPlayer, alivePlayers) || this._findSpawnPoint(room, leadPlayer.z, currentSeg);
      if (sp) {
        room.spawnZombie('executioner', sp.x, sp.y, sp.z);
        room.broadcastEvent({ kind: 'horde', title: 'ПАЛАЧ ВЫШЕЛ НА ОХОТУ!', boss: true });
      }
    }

    // L4.3: Таймерный цикл IDLE -> BUILDUP -> PEAK -> RECOVER -> IDLE
    const phaseCfg = DIRECTOR_PHASES[this.state] || DIRECTOR_PHASES.IDLE;
    this.phaseTimer -= dt;
    if (room.evacActive && this.state !== 'PEAK' && this.phaseTimer > 6) {
      this.phaseTimer = 6;
    }

    const noiseTrigger = this.noise >= CONFIG.DIRECTOR.NOISE_HORDE_THRESHOLD;
    if (this.phaseTimer <= 0 || noiseTrigger) {
      const nextState = noiseTrigger ? 'PEAK' : phaseCfg.next;
      this.state = nextState;
      this.phaseTimer = (DIRECTOR_PHASES[nextState]?.duration || 15) * (room.evacActive ? 0.6 : 1.0);
      if (nextState === 'PEAK') {
        this.noise = 0;
        const count = Math.round(
          Math.max(10, Math.min(15, CONFIG.DIRECTOR.HORDE_SIZE_BASE * (0.85 + alivePlayers.length * 0.2))) * (avgHp > 0.5 ? 1.1 : 0.85)
        );
        this._spawnRoomWave(room, leadPlayer, alivePlayers, currentSeg, count);
        room.broadcastEvent({ kind: 'horde', title: 'ОРДА ПРИБЛИЖАЕТСЯ!', boss: false });
      }
    }

    // L4.1: Спавн у дверей комнаты пропорционально интенсивности комнаты и фазы
    const roomIntensity = pRoom ? (ROOM_INTENSITY[pRoom.type] ?? 0.5) : 0.5;
    if (roomIntensity <= 0) return;

    this.ambientTimer -= dt;
    const effMult = phaseCfg.mult * roomIntensity;
    if (this.ambientTimer <= 0 && room.zombies.size < CONFIG.DIRECTOR.AMBIENT_CAP) {
      this.ambientTimer = Math.max(2.2, this.rng.range(4.0, 7.5) / Math.max(0.25, effMult));
      const n = this.state === 'PEAK' ? this.rng.int(3, 5) : this.rng.int(1, 3);
      this._spawnRoomWave(room, leadPlayer, alivePlayers, currentSeg, n);
    }
  }

  // WHY: SP-0.2: независимый менеджер спец-зомби с лимитами maxActive, firstSpawnAfterS и spawnCooldownS
  _updateSpecialSpawns(room, alivePlayers) {
    if (!CONFIG.SPECIAL_ZOMBIES || !alivePlayers || alivePlayers.length === 0) return;
    const now = room.serverTime;
    if (!this._specialFirstSpawnInit) {
      this._specialFirstSpawnInit = true;
      for (const type of Object.keys(CONFIG.SPECIAL_ZOMBIES)) {
        this._specialFirstSpawn[type] = now;
      }
    }
    const lead = alivePlayers[0];
    for (const [type, cfg] of Object.entries(CONFIG.SPECIAL_ZOMBIES)) {
      if (now - (this._specialFirstSpawn[type] || 0) < cfg.firstSpawnAfterS) continue;
      if (now - (this._specialTimers[type] || 0) < cfg.spawnCooldownS) continue;
      let active = 0;
      for (const z of room.zombies.values()) {
        if (z.type === type && z.hp > 0) active++;
      }
      if (active >= cfg.maxActive) continue;
      const pos = this._findRoomSpawnPoint(room, lead, alivePlayers);
      if (!pos) continue;
      room.spawnZombie(type, pos.x, 1.1, pos.z);
      this._specialTimers[type] = now;
      room.broadcastEvent({
        kind: 'special_spawn',
        ztype: type,
        hudName: cfg.hudName,
        hudColor: cfg.hudColor,
        sound: cfg.sound
      });
      console.log(`[Special] ${cfg.hudName} spawned at (${pos.x.toFixed(1)}, ${pos.z.toFixed(1)})`);
    }
  }

  _spawnRoomWave(room, leadPlayer, alivePlayers, segmentIndex, count) {
    const budget = Math.min(count, CONFIG.DIRECTOR.MAX_ACTIVE_ZOMBIES - room.zombies.size);
    for (let i = 0; i < budget; i++) {
      let sp = this._findRoomSpawnPoint(room, leadPlayer, alivePlayers);
      if (!sp) {
        // WHY: БАГ 2: крайний fallback на evac-комнату, чтобы директор никогда не замолкал навсегда
        const evacRoom = room.map.rooms?.find((r) => r.type === 'evac');
        sp = evacRoom
          ? { x: evacRoom.centerX + this.rng.range(-3, 3), y: 1.1, z: evacRoom.centerZ + this.rng.range(-3, 3) }
          : this._findSpawnPoint(room, leadPlayer.z, segmentIndex);
      }
      if (!sp) continue;
      const type = this.pickZombieType(segmentIndex);
      room.spawnZombie(type, sp.x + this.rng.range(-1.2, 1.2), sp.y, sp.z + this.rng.range(-1.2, 1.2));
    }
  }

  _findRoomSpawnPoint(room, player, alivePlayers) {
    if (!room.map.rooms || !room._roomAt) return null;
    const pRoomId = room._roomAt(room.map, player.x, player.z);
    const pRoom = room.map.rooms.find((r) => r.id === pRoomId);
    if (!pRoom || pRoom.type === 'safe') return null;

    // 1. Собираем соседние не-safe комнаты (проходя через коридоры при необходимости) вне прямой видимости
    const candidates = [];
    const fallbackNeighbors = [];
    for (const d of pRoom.doors) {
      let neighbor = room.map.rooms.find((r) => r.id === d.toRoomId);
      if (!neighbor || neighbor.type === 'safe') continue;
      if (neighbor.type === 'corridor') {
        const beyondDoor = neighbor.doors.find((bd) => bd.toRoomId !== pRoom.id);
        const beyondRoom = beyondDoor ? room.map.rooms.find((r) => r.id === beyondDoor.toRoomId) : null;
        if (beyondRoom && beyondRoom.type !== 'safe') neighbor = beyondRoom;
      }
      if (neighbor.type === 'safe') continue;
      fallbackNeighbors.push({ x: neighbor.centerX, y: 1.1, z: neighbor.centerZ, roomId: neighbor.id });
      const sx = d.x + (neighbor.centerX - d.x) * 0.45;
      const sz = d.z + (neighbor.centerZ - d.z) * 0.45;
      if (!this._isInAnyPlayerSight(alivePlayers, sx, sz, room)) {
        candidates.push({ x: sx, y: 1.1, z: sz, roomId: neighbor.id });
      }
      if (!this._isInAnyPlayerSight(alivePlayers, neighbor.centerX, neighbor.centerZ, room)) {
        candidates.push({ x: neighbor.centerX, y: 1.1, z: neighbor.centerZ, roomId: neighbor.id });
      }
    }
    if (candidates.length > 0) return this.rng.pick(candidates);
    // 2. WHY: БАГ 2: fallback при 4 игроках в 4 стороны — спавн в соседней комнате за дверью (L4D-канон)
    if (fallbackNeighbors.length > 0) return this.rng.pick(fallbackNeighbors);
    return null;
  }

  _spawnWave(room, leadZ, segmentIndex, count) {
    const alivePlayers = [...room.players.values()].filter((p) => p.state !== 'dead');
    const lead = alivePlayers[0];
    if (lead && room.map.rooms) {
      this._spawnRoomWave(room, lead, alivePlayers, segmentIndex, count);
      return;
    }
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
      return dz >= 8 && dz <= CONFIG.DIRECTOR.SPAWN_MAX_DIST + 12;
    });
    if (candidates.length > 0) return this.rng.pick(candidates);
    if (room.map.zombieSpawners.length > 0) return this.rng.pick(room.map.zombieSpawners);
    const z = Math.min(room.map.totalLength - 8, leadZ + 14);
    const x = this.rng.range(-5, 5);
    return { x, y: 1.1, z, segment: segmentIndex };
  }
}
