import { CONFIG } from '../shared/config.js';
import { MSG } from '../shared/protocol.js';
import { generateMap, generateArenaMap } from '../shared/mapGen.js';
import { calcMeleeDamage, calcRangedDamage, clamp, dist2D, dist3D } from '../shared/combat.js';
import { PhysicsWorld } from './physics.js';
import { AIDirector } from './director.js';

export class GameRoom {
  constructor(code, io) {
    this.code = code;
    this.io = io;
    this.seed = `${code}_${Math.floor(Math.random() * 99999)}`;
    this.phase = 'lobby';
    this.players = new Map();
    this.zombies = new Map();
    this.projectiles = new Map();
    this.fires = new Map();
    this.interactives = new Map();
    this.history = [];
    this.map = null;
    this.physics = null;
    this.director = null;
    this.checkpointSegment = 0;
    this.evacActive = false;
    this.evacTimer = CONFIG.MAP.EVAC_HOLD_SECONDS;
    this.nextEntityId = 1;
    this.simInterval = null;
    this.snapAccum = 0;
    this.serverTime = 0;
    this.hostId = null;
    this.difficulty = 'knight';
    this.gameMode = 'campaign';
    this.arenaWave = 1;
    this.arenaWaveCooldown = 0;
  }

  addPlayer(socket, name) {
    if (this.phase === 'playing') {
      const bot = [...this.players.values()].find((p) => p.isBot);
      if (bot) {
        this.players.delete(bot.id);
        const body = this.physics.bodies.get(bot.id);
        const col = this.physics.colliders.get(bot.id);
        if (body && col) {
          this.physics.bodies.delete(bot.id);
          this.physics.colliders.delete(bot.id);
          this.physics.bodies.set(socket.id, body);
          this.physics.colliders.set(socket.id, col);
          this.physics.colliderToEntity.set(col.handle, { type: 'player', id: socket.id });
        }
        bot.id = socket.id;
        bot.name = name || 'Герой';
        bot.isBot = false;
        this.players.set(socket.id, bot);
        socket.join(this.code);
        socket.emit(MSG.GAME_INIT, { map: this.map, selfId: socket.id, seed: this.seed });
        this.broadcastRoomState();
        return true;
      }
      return false;
    }

    if (this.players.size >= CONFIG.NET.MAX_PLAYERS) return false;
    if (!this.hostId) this.hostId = socket.id;

    const classes = Object.keys(CONFIG.CLASSES);
    const defaultCls = classes[this.players.size % classes.length];
    const player = this._createPlayerData(socket.id, name || `Игрок ${this.players.size + 1}`, defaultCls, false);
    this.players.set(socket.id, player);
    socket.join(this.code);
    this.broadcastRoomState();
    return true;
  }

  _createPlayerData(id, name, cls, isBot) {
    const c = CONFIG.CLASSES[cls] || CONFIG.CLASSES.swordsman;
    const maxHp = CONFIG.SURVIVAL.BASE_HP + c.maxHpBonus;
    const rangedCfg = CONFIG.RANGED_WEAPONS[c.startRanged];
    return {
      id, name, cls, isBot, ready: false,
      x: 0, y: 1.2, z: 4, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0,
      hp: maxHp, maxHp, stamina: CONFIG.PHYSICS.MAX_STAMINA,
      state: 'alive', reviveProg: 0,
      melee: c.startMelee, ranged: c.startRanged, ammo: rangedCfg.ammoMax,
      cons: { ...c.startConsumables }, hasShield: c.hasShield,
      blocking: false, blockStartTime: -10, riposteUntil: 0, rolling: false, rollTimer: 0, rollCd: 0,
      gold: 0, dmgBonus: 1.0, kills: 0, headshots: 0, revives: 0, bossDmg: 0,
      coyoteTimer: 0, jumpBufTimer: 0, attackCd: 0, reloadCd: 0,
      grabbedBy: null, ackSeq: 0,
      input: { moveX: 0, moveZ: 0, yaw: 0, pitch: 0, jump: false, sprint: false, roll: false, block: false, interact: false }
    };
  }

  removePlayer(socketId) {
    const p = this.players.get(socketId);
    if (!p) return;
    if (p.heldPropId) this._dropProp(p, null);

    if (this.phase === 'playing') {
      p.isBot = true;
      p.name = `[БОТ] ${p.name}`;
      p.input = { moveX: 0, moveZ: 0, yaw: p.yaw, pitch: 0, jump: false, sprint: false, roll: false, block: false, interact: false };
      this.io.to(this.code).emit(MSG.CHAT_BROADCAST, { sender: 'СИСТЕМА', text: `${p.name} заменил отключившегося игрока.` });
      const anyHumans = [...this.players.values()].some((pl) => !pl.isBot);
      if (!anyHumans) this.destroy();
    } else {
      this.players.delete(socketId);
      if (this.hostId === socketId) {
        const first = this.players.keys().next().value;
        this.hostId = first || null;
      }
      this.broadcastRoomState();
    }
  }

  setDifficulty(diff) {
    if (!CONFIG.DIFFICULTIES[diff] || this.phase !== 'lobby') return;
    this.difficulty = diff;
    this.broadcastRoomState();
  }

  setGameMode(mode) {
    if ((mode !== 'campaign' && mode !== 'arena') || this.phase !== 'lobby') return;
    this.gameMode = mode;
    this.broadcastRoomState();
  }

  selectClass(socketId, cls) {
    const p = this.players.get(socketId);
    if (!p || !CONFIG.CLASSES[cls] || this.phase !== 'lobby') return;
    const updated = this._createPlayerData(p.id, p.name, cls, p.isBot);
    updated.ready = p.ready;
    this.players.set(socketId, updated);
    this.broadcastRoomState();
  }

  toggleReady(socketId) {
    const p = this.players.get(socketId);
    if (!p || this.phase !== 'lobby') return;
    p.ready = !p.ready;
    this.broadcastRoomState();
  }

  startGame(fromCheckpoint = false) {
    if (!fromCheckpoint) {
      this.checkpointSegment = 0;
      this.map = this.gameMode === 'arena' ? generateArenaMap(this.seed) : generateMap(this.seed);
      this.arenaWave = 1;
      this.arenaWaveCooldown = 2.0;
      this._barricadeTriggered = false;
    }
    if (this.physics) this.physics.dispose();
    this.physics = new PhysicsWorld(this.map);
    this.director = new AIDirector(this.seed);
    this.zombies.clear();
    this.projectiles.clear();
    this.fires.clear();
    this.history = [];
    this.evacActive = false;
    this.evacTimer = CONFIG.MAP.EVAC_HOLD_SECONDS;
    this.phase = 'playing';

    this.interactives.clear();
    for (const inter of this.map.interactives) {
      this.interactives.set(inter.id, { ...inter });
    }

    const cpSeg = this.map.segments[this.checkpointSegment];
    const spawnBaseX = this.checkpointSegment === 0 ? (this.map.playerSpawns[0]?.x || 0) : (cpSeg?.spawnX ?? 0);
    const spawnBaseZ = this.checkpointSegment === 0 ? (this.map.playerSpawns[0]?.z || 4.0) : (cpSeg?.spawnZ ?? (cpSeg.startZ + 4.0));

    let idx = 0;
    for (const p of this.players.values()) {
      const c = CONFIG.CLASSES[p.cls];
      p.maxHp = CONFIG.SURVIVAL.BASE_HP + c.maxHpBonus;
      p.hp = p.maxHp;
      p.stamina = CONFIG.PHYSICS.MAX_STAMINA;
      p.state = 'alive';
      p.reviveProg = 0;
      p.grabbedBy = null;
      const sp = this.checkpointSegment === 0 ? this.map.playerSpawns[idx % this.map.playerSpawns.length] : null;
      p.x = sp ? sp.x : spawnBaseX + ((idx % 2) - 0.5) * 1.6;
      p.y = CONFIG.PHYSICS.PLAYER_HALF_HEIGHT + CONFIG.PHYSICS.PLAYER_RADIUS;
      p.z = sp ? sp.z : spawnBaseZ + (Math.floor(idx / 2) - 0.5) * 1.6;
      p.vel = { x: 0, y: 0, z: 0 };
      p.onGround = true;
      p.rangedDrawing = false;
      p.jumpAckSeq = 0;
      p.heldPropId = null;
      p.abilityCd = 0;
      p.roomId = this._roomAt(this.map, p.x, p.z) || 'start';
      p._lastRoom = p.roomId;
      p.segment = this.checkpointSegment;
      this.physics.createCharacterBody(
        p.id, 'player', p.x, p.y, p.z,
        CONFIG.PHYSICS.PLAYER_RADIUS, CONFIG.PHYSICS.PLAYER_HALF_HEIGHT
      );
      idx++;
    }

    // WHY: L1.6: спавним по 1-2 зомби-патруля в боковых тупиках (branch) для риска за лут
    for (const sp of this.map.zombieSpawners) {
      if (sp.patrol) {
        this.spawnZombie('peasant', sp.x - 0.6, sp.y, sp.z);
        this.spawnZombie('pitchfork', sp.x + 0.6, sp.y, sp.z);
      }
    }

    for (const [id, p] of this.players.entries()) {
      if (!p.isBot) {
        this.io.to(id).emit(MSG.GAME_INIT, { map: this.map, selfId: id, seed: this.seed });
      }
    }

    this.broadcastRoomState();
    this._startLoop();
  }

  _startLoop() {
    if (this.simInterval) clearInterval(this.simInterval);
    const dt = 1 / CONFIG.NET.SIM_HZ;
    this.simInterval = setInterval(() => {
      try {
        this._tick(dt);
      } catch (err) {
        if (!this._lastTickErr || Date.now() - this._lastTickErr > 2000) {
          this._lastTickErr = Date.now();
          console.error('[GameRoom._tick] ошибка тика:', err);
        }
      }
    }, 1000 / CONFIG.NET.SIM_HZ);
  }

  handleInput(socketId, data) {
    const p = this.players.get(socketId);
    if (!p || p.isBot || this.phase !== 'playing') return;
    p.input = {
      moveX: clamp(Number(data.moveX) || 0, -1, 1),
      moveZ: clamp(Number(data.moveZ) || 0, -1, 1),
      yaw: Number(data.yaw) || 0,
      pitch: clamp(Number(data.pitch) || 0, -1.2, 1.2),
      jump: !!data.jump,
      sprint: !!data.sprint,
      roll: !!data.roll,
      block: !!data.block,
      interact: !!data.interact,
      rangedDrawing: !!data.rangedDrawing
    };
    p.ackSeq = data.seq || p.ackSeq;
    if (p.input.jump) p.jumpBufTimer = CONFIG.PHYSICS.JUMP_BUFFER;
    // WHY: KeyE теперь edge-triggered через sample().interact — вызываем _performInteract(p) прямо при получении true
    if (p.input.interact && p.state === 'alive' && !p.grabbedBy) {
      this._performInteract(p);
    }
  }

  handleAction(socketId, action) {
    const p = this.players.get(socketId);
    if (!p || this.phase !== 'playing' || p.state === 'dead') return;
    if (p.grabbedBy) return;

    if (action.type === 'pickup' && p.state === 'alive') this._tryPickup(p, action.propId);
    else if (action.type === 'drop' && p.state === 'alive') this._dropProp(p, null);
    else if (action.type === 'throw' && p.state === 'alive' && p.heldPropId) {
      const dir = action.dir || [-Math.sin(p.yaw), 0, -Math.cos(p.yaw)];
      const speed = Math.min(18, Math.max(4, Number(action.throwSpeed) || 12));
      const vel = {
        x: dir[0] * speed + (p.vel?.x || 0) * 0.5,
        y: dir[1] * speed + 2.0,
        z: dir[2] * speed + (p.vel?.z || 0) * 0.5
      };
      this._dropProp(p, vel);
    } else if (action.type === 'melee' && p.state === 'alive') this._performMelee(p, action.dir, !!action.heavy);
    else if (action.type === 'ranged') this._performRanged(p, action.origin, action.dir, action.clientTime, action.charge, action.spreadMult);
    else if (action.type === 'throw' && p.state === 'alive') this._performThrow(p, action.slot, action.origin, action.dir);
    else if (action.type === 'exit_safe_room' && p.state === 'alive') this._exitSafeRoom(p);
    else if (action.type === 'ability' && p.state === 'alive') this._useClassAbility(p, action.origin, action.dir);
    else if (action.type === 'medkit' && p.state === 'alive') this._useMedkit(p);
    else if (action.type === 'interact' && p.state === 'alive') this._performInteract(p);
    else if (action.type === 'ping') this.broadcastEvent({ kind: 'ping', sender: p.name, x: action.x, y: action.y, z: action.z, label: action.label || 'Метка' });
    else if (action.type === 'upgrade' && p.state === 'alive') this._buyUpgrade(p, action.upgradeId);
  }

  _performMelee(p, dirArr, isHeavy = false) {
    if (p.attackCd > 0) return;
    const w = CONFIG.MELEE_WEAPONS[p.melee] || CONFIG.MELEE_WEAPONS.sword;
    const c = CONFIG.CLASSES[p.cls];
    const stamCost = isHeavy ? Math.round(w.stamina * 1.65) : w.stamina;
    if (p.stamina < stamCost) return;

    p.stamina -= stamCost;
    p.attackCd = isHeavy ? w.cooldown * 1.35 : w.cooldown;
    const riposte = this.serverTime < p.riposteUntil;
    if (riposte) p.riposteUntil = 0;
    this.director.addNoise(w.noise);
    this.broadcastEvent({ kind: 'sound', sound: 'melee', x: p.x, y: p.y, z: p.z, weapon: p.melee });

    const fwdX = dirArr ? dirArr[0] : -Math.sin(p.yaw);
    const fwdZ = dirArr ? dirArr[2] : -Math.cos(p.yaw);
    const range = w.range * c.meleeRangeMult;

    for (const z of this.zombies.values()) {
      const dx = z.x - p.x;
      const dz = z.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > range + z.radius) continue;
      const dot = (dx * fwdX + dz * fwdZ) / (d || 1);
      if (dot < Math.cos(w.arc)) continue;
      const armorEff = Math.max(0, CONFIG.ZOMBIES[z.type].armor - (isHeavy ? 0.3 : 0));
      const baseDmg = calcMeleeDamage(p.melee, p.cls, armorEff, riposte);
      const dmg = Math.round(baseDmg * (p.dmgBonus || 1) * (isHeavy ? 1.65 : 1.0) * (riposte ? 1.8 : 1.0));
      const kb = w.knockback * (isHeavy ? 1.8 : 1.0);
      if (z.type !== 'executioner') { z.stunned = Math.max(z.stunned, isHeavy ? 0.65 : 0.32); z.windup = 0; }
      this._damageZombie(z, dmg, p.id, { x: (dx / (d || 1)) * kb, z: (dz / (d || 1)) * kb }, riposte);
    }

    for (const d of this.physics.doors.values()) {
      if (!d.alive) continue;
      if (dist2D(p.x, p.z, d.baseX, d.baseZ) <= range + 1.4) {
        const res = this.physics.damageDoor(d.id, w.damage * 0.85);
        if (res) this.broadcastEvent({ kind: 'break', target: 'door', ...res });
      }
    }
    for (const pr of this.physics.props.values()) {
      // WHY: Лут-пропы (medkit, gold) не имеют Rapier RigidBody (pr.body === null)
      if (!pr.alive || !pr.body) continue;
      const pos = pr.body.translation();
      if (dist2D(p.x, p.z, pos.x, pos.z) <= range + 1.0) {
        const propDmg = (pr.kind === 'barricade' && heavy) ? Math.round(w.damage * 1.8) : w.damage;
        const res = this.physics.damageProp(pr.id, propDmg, { x: fwdX * 14, y: 3, z: fwdZ * 14 });
        if (res) {
          this.broadcastEvent({ kind: 'break', target: 'prop', ...res });
          if (pr.kind === 'barricade') this._onBarricadeDamaged(pr, res, p.id);
          if (res.broken) {
            this.physics.impulsePropsInRadius(res.x, res.z, 3.0, 40, pr.id);
            this.broadcastEvent({ kind: 'prop_break', id: pr.id, propKind: res.kind, x: res.x, y: res.y, z: res.z });
            if (res.kind === 'powder_barrel') this._detonateBarrel(res.x, res.y, res.z, p.id);
          }
        }
      }
    }
  }

  _performRanged(p, originArr, dirArr, clientTime, chargeRaw = 1, spreadMultRaw = 1) {
    if (p.attackCd > 0 || p.ammo <= 0) return;
    const w = CONFIG.RANGED_WEAPONS[p.ranged] || CONFIG.RANGED_WEAPONS.bow;
    const c = CONFIG.CLASSES[p.cls];
    const charge = w.bowDraw ? clamp(Number(chargeRaw) || 0.25, 0.2, 1.0) : 1.0;
    const spreadMult = w.bowDraw ? clamp(Number(spreadMultRaw) || 1.0, 0.8, 12.0) : 1.0;

    p.ammo -= 1;
    p.attackCd = w.cooldown * c.rangedReloadMult;
    this.director.addNoise(w.noise);

    const origin = { x: p.x, y: p.y + 0.68, z: p.z };
    const len = Math.hypot(dirArr[0], dirArr[1], dirArr[2]) || 1;
    const spread = w.spread * spreadMult;
    const dir = {
      x: dirArr[0] / len + (Math.random() - 0.5) * spread,
      y: dirArr[1] / len + (Math.random() - 0.5) * spread,
      z: dirArr[2] / len + (Math.random() - 0.5) * spread
    };
    const speedScale = w.bowDraw ? (0.42 + 0.58 * charge) : 1.0;
    const dmgScale = w.bowDraw ? (0.45 + 0.65 * charge) : 1.0;

    this.broadcastEvent({ kind: 'shot', weapon: p.ranged, x: origin.x, y: origin.y, z: origin.z, dx: dir.x, dy: dir.y, dz: dir.z });

    if (w.hitscan) {
      const rewindMs = clamp(this.serverTime * 1000 - (clientTime || this.serverTime * 1000), 0, CONFIG.NET.LAG_COMP_MAX_MS);
      const targetTime = this.serverTime - rewindMs / 1000;
      const snapshot = this._getHistoryAt(targetTime);
      const shooterRb = this.physics.bodies.get(p.id);
      const rayStart = { x: origin.x + dir.x * 0.6, y: origin.y + dir.y * 0.6, z: origin.z + dir.z * 0.6 };
      const wallHit = this.physics.raycastStatic(rayStart, dir, 65, shooterRb);
      const hitIsSolid = wallHit && (wallHit.meta.type === 'wall' || wallHit.meta.type === 'door' || wallHit.meta.type === 'prop');
      const maxDist = hitIsSolid ? wallHit.toi : 65;

      let bestZ = null;
      let bestDist = maxDist;
      let headshot = false;

      for (const z of this.zombies.values()) {
        const hist = snapshot?.get(z.id) || { x: z.x, y: z.y, z: z.z };
        const hit = this._raySphere(rayStart, dir, { x: hist.x, y: hist.y + 0.35, z: hist.z }, z.radius + 0.45);
        if (hit && hit < bestDist) {
          bestDist = hit;
          bestZ = z;
          headshot = (rayStart.y + dir.y * hit) > hist.y + 0.45;
        }
      }

      const stuckKind = p.ranged === 'crossbow' ? 'bolt' : p.ranged === 'fire_arrow' ? 'fire_arrow' : 'arrow';
      if (bestZ) {
        const dmg = calcRangedDamage(p.ranged, p.cls, CONFIG.ZOMBIES[bestZ.type].armor, headshot);
        this._damageZombie(bestZ, dmg, p.id, { x: dir.x * 4, z: dir.z * 4 }, headshot);
        const hx = rayStart.x + dir.x * bestDist, hy = rayStart.y + dir.y * bestDist, hz = rayStart.z + dir.z * bestDist;
        this.broadcastEvent({
          kind: 'arrow_stuck', projKind: stuckKind, x: hx, y: hy, z: hz,
          nx: -dir.x, ny: -dir.y, nz: -dir.z,
          targetType: 'zombie', targetId: bestZ.id, bone: headshot ? 'head' : 'torso',
          ttl: stuckKind === 'fire_arrow' ? 6000 : 10000
        });
      } else if (wallHit && wallHit.meta.type === 'prop') {
        const broken = this._damageProp(wallHit.meta.id, w.damage, wallHit.x, wallHit.y, wallHit.z, {
          playerId: p.id,
          impulse: { x: dir.x * 10, y: 2, z: dir.z * 10 }
        });
        if (!broken) {
          const n = wallHit.normal || { x: -dir.x, y: -dir.y, z: -dir.z };
          this.broadcastEvent({
            kind: 'arrow_stuck', projKind: stuckKind, x: wallHit.x, y: wallHit.y, z: wallHit.z,
            nx: n.x, ny: n.y, nz: n.z, targetType: 'prop', targetId: wallHit.meta.id, bone: null, ttl: 10000
          });
        }
      } else if (wallHit && (wallHit.meta.type === 'wall' || wallHit.meta.type === 'door')) {
        const n = wallHit.normal || { x: -dir.x, y: -dir.y, z: -dir.z };
        this.broadcastEvent({
          kind: 'arrow_stuck', projKind: stuckKind, x: wallHit.x, y: wallHit.y, z: wallHit.z,
          nx: n.x, ny: n.y, nz: n.z, targetType: 'wall', targetId: null, bone: null, ttl: 10000
        });
      }
    } else {
      const id = `proj_${this.nextEntityId++}`;
      this.projectiles.set(id, {
        id, kind: p.ranged, ownerId: p.id, ownerCls: p.cls, fromZombie: false,
        x: origin.x, y: origin.y, z: origin.z,
        vx: dir.x * w.speed * speedScale, vy: dir.y * w.speed * speedScale, vz: dir.z * w.speed * speedScale,
        gravity: w.gravity, damage: Math.round(w.damage * dmgScale), dmgScale, fire: !!w.fire, stun: w.stun || 0, ttl: 4.5
      });
    }
  }

  _performThrow(p, slot, originArr, dirArr) {
    const mapSlot = { 1: 'torch', 2: 'oil_pot', 3: 'stone' };
    const kind = mapSlot[slot] || slot;
    if (!CONFIG.THROWABLES[kind] || !p.cons[kind] || p.cons[kind] <= 0) return;

    p.cons[kind] -= 1;
    const cfg = CONFIG.THROWABLES[kind];
    this.director.addNoise(cfg.noise || 10);
    const len = Math.hypot(dirArr[0], dirArr[1], dirArr[2]) || 1;
    const id = `proj_${this.nextEntityId++}`;
    this.projectiles.set(id, {
      id, kind, ownerId: p.id, ownerCls: p.cls, fromZombie: false, isThrowable: true,
      x: p.x + (dirArr[0] / len) * 0.85, y: p.y + 0.55, z: p.z + (dirArr[2] / len) * 0.85,
      vx: (dirArr[0] / len) * cfg.speed,
      vy: (dirArr[1] / len) * cfg.speed + 3.2,
      vz: (dirArr[2] / len) * cfg.speed,
      gravity: cfg.gravity, damage: cfg.damage || 0, radius: cfg.radius || 2.0,
      fire: !!cfg.fire, oil: !!cfg.oil, stun: cfg.stun || 0, ttl: 5.0
    });
    this.broadcastEvent({ kind: 'sound', sound: 'throw', x: p.x, y: p.y, z: p.z });
  }

  _useMedkit(p) {
    if (!p.cons.medkit || p.cons.medkit <= 0 || p.hp >= p.maxHp) return;
    p.cons.medkit -= 1;
    p.hp = Math.min(p.maxHp, p.hp + CONFIG.SURVIVAL.MEDKIT_HEAL);
    this.broadcastEvent({ kind: 'sound', sound: 'heal', x: p.x, y: p.y, z: p.z });
  }

  // WHY: Уникальная активная способность каждого класса (клавиша R) с серверным КД и визуальным событием
  _useClassAbility(p, originArr, dirArr) {
    const ab = CONFIG.CLASSES[p.cls]?.ability;
    if (!ab || (p.abilityCd || 0) > 0) return;
    p.abilityCd = ab.cooldown;
    const fx = dirArr ? dirArr[0] : -Math.sin(p.yaw);
    const fy = dirArr ? dirArr[1] : 0;
    const fz = dirArr ? dirArr[2] : -Math.cos(p.yaw);
    const fl = Math.hypot(fx, fy, fz) || 1;
    const dx = fx / fl, dy = fy / fl, dz = fz / fl;

    if (p.cls === 'swordsman') {
      // Боевой клич: отбрасывание + стан в радиусе 4.8 м + 40 стамины
      p.stamina = Math.min(CONFIG.PHYSICS.MAX_STAMINA, p.stamina + 40);
      for (const z of [...this.zombies.values()]) {
        const d = dist2D(p.x, p.z, z.x, z.z);
        if (d <= 4.8) {
          z.stunned = Math.max(z.stunned, 2.2);
          const nx = (z.x - p.x) / (d || 1), nz = (z.z - p.z) / (d || 1);
          this._damageZombie(z, 22, p.id, { x: nx * 12, z: nz * 12 }, false);
        }
      }
    } else if (p.cls === 'spearman') {
      // Прорыв строя: рывок вперёд и пробитие всех врагов на линии 5.5 м
      p.vel.x += dx * 12;
      p.vel.z += dz * 12;
      for (const z of [...this.zombies.values()]) {
        const tx = z.x - p.x, tz = z.z - p.z;
        const proj = tx * dx + tz * dz;
        if (proj > 0.3 && proj < 5.5) {
          const perp = Math.abs(tx * (-dz) + tz * dx);
          if (perp < 1.35) this._damageZombie(z, 75, p.id, { x: dx * 8, z: dz * 8 }, false);
        }
      }
    } else if (p.cls === 'archer') {
      // Веерный залп: 3 стрелы под углами -0.14, 0, +0.14
      const ox = originArr ? originArr[0] : p.x, oy = originArr ? originArr[1] : (p.y + 0.6), oz = originArr ? originArr[2] : p.z;
      const w = CONFIG.RANGED_WEAPONS[p.ranged] || CONFIG.RANGED_WEAPONS.bow;
      for (const ang of [-0.14, 0, 0.14]) {
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const rx = dx * ca - dz * sa, rz = dx * sa + dz * ca;
        const id = `proj_${this.nextEntityId++}`;
        this.projectiles.set(id, {
          id, kind: p.ranged === 'fire_arrow' ? 'fire_arrow' : 'bow', ownerId: p.id, ownerCls: p.cls, fromZombie: false,
          x: ox, y: oy, z: oz, vx: rx * 44, vy: dy * 44 + 1.2, vz: rz * 44,
          gravity: w.gravity || 11.5, damage: Math.round((w.damage || 56) * 0.85), dmgScale: 1.0, fire: p.ranged === 'fire_arrow', stun: 0, ttl: 4.0
        });
      }
    } else if (p.cls === 'crossbowman') {
      // Бронебойный болт: прошивает до 3 врагов по лучу без учёта брони
      const ox = originArr ? originArr[0] : p.x, oy = originArr ? originArr[1] : (p.y + 0.6), oz = originArr ? originArr[2] : p.z;
      const hits = [];
      for (const z of this.zombies.values()) {
        const t = this._raySphere({ x: ox, y: oy, z: oz }, { x: dx, y: dy, z: dz }, { x: z.x, y: z.y + 0.35, z: z.z }, z.radius + 0.55);
        if (t && t < 45) hits.push({ z, t });
      }
      hits.sort((a, b) => a.t - b.t);
      for (const h of hits.slice(0, 3)) {
        this._damageZombie(h.z, 115, p.id, { x: dx * 9, z: dz * 9 }, true);
      }
    }
    this.broadcastEvent({ kind: 'ability', cls: p.cls, name: ab.name, x: p.x, y: p.y + 0.8, z: p.z });
  }

  _performInteract(p) {
    for (const d of this.physics.doors.values()) {
      if (d.alive && dist2D(p.x, p.z, d.baseX, d.baseZ) < 3.0) {
        this.physics.toggleDoor(d.id);
        this.broadcastEvent({ kind: 'sound', sound: 'door', x: d.baseX, y: d.baseY, z: d.baseZ });
        return;
      }
    }

    // WHY: L3.4: подбор аптечки (+50 HP) и золота (+30) в safe room и боковых тупиках
    for (const pr of this.physics.props.values()) {
      if (!pr.alive || (pr.kind !== 'medkit' && pr.kind !== 'gold')) continue;
      if (dist2D(p.x, p.z, pr.x, pr.z) < 2.4) {
        pr.alive = false;
        if (pr.kind === 'medkit') {
          p.hp = Math.min(p.maxHp, p.hp + 50);
          this.broadcastEvent({ kind: 'sound', sound: 'heal', x: pr.x, y: pr.y, z: pr.z });
        } else {
          p.gold = (p.gold || 0) + 30;
          this.broadcastEvent({ kind: 'pickup', playerId: p.id, gold: 30, x: pr.x, y: pr.y, z: pr.z });
        }
        return;
      }
    }

    // WHY: L3.3: нажатие [E] внутри safe room открывает выход, когда вся живая команда в комнате
    const curRoom = this.map.rooms?.find((r) => r.id === p.roomId);
    if (curRoom && curRoom.type === 'safe') {
      const hasLockedDoor = [...this.physics.doors.values()].some((d) => d._safeRoomDoor && d.roomId === curRoom.id && d.locked);
      if (hasLockedDoor) {
        this._exitSafeRoom(p);
        return;
      }
    }

    for (const cache of this.map.weaponCaches) {
      if (dist2D(p.x, p.z, cache.x, cache.z) < 2.8) {
        p.melee = cache.melee;
        p.ranged = cache.ranged;
        p.ammo = CONFIG.RANGED_WEAPONS[cache.ranged].ammoMax;
        p.cons.torch = Math.min(3, (p.cons.torch || 0) + 1);
        this.broadcastEvent({ kind: 'pickup', playerId: p.id, melee: p.melee, ranged: p.ranged, x: cache.x, y: cache.y, z: cache.z });
        return;
      }
    }

    for (const inter of this.interactives.values()) {
      if (inter.kind === 'drawbridge' && inter.state === 'raised') {
        if (dist2D(p.x, p.z, inter.leverX, inter.leverZ) < 3.2) {
          inter.state = 'lowering';
          this.director.addNoise(95);
          this.broadcastEvent({ kind: 'sound', sound: 'horn', x: inter.x, y: 1, z: inter.z });
          this.io.to(this.code).emit(MSG.CHAT_BROADCAST, { sender: 'СИСТЕМА', text: 'Подъёмный мост опускается! Держите оборону!' });
          return;
        }
      } else if (inter.kind === 'safe_room_gate' && inter.state === 'open') {
        if (dist2D(p.x, p.z, inter.x, inter.z) < 4.5 || dist2D(p.x, p.z, inter.x, inter.exitZ) < 4.5) {
          inter.state = 'exit_open';
          this.physics.openSafeRoomExit(inter.id, inter);
          this._activateCheckpoint(inter.segment + 1);
          return;
        }
      } else if (inter.kind === 'evac_horn' && inter.state === 'idle') {
        if (dist2D(p.x, p.z, inter.x, inter.z) < 4.0) {
          inter.state = 'active';
          this.evacActive = true;
          this.director.addNoise(110);
          this.broadcastEvent({ kind: 'evac', active: true, x: inter.x, y: inter.y, z: inter.z });
          this.io.to(this.code).emit(MSG.CHAT_BROADCAST, { sender: 'СИСТЕМА', text: 'Горн прозвучал! Корабль отплывает через 35 секунд!' });
          return;
        }
      }
    }
  }

  _activateCheckpoint(nextSegment) {
    this.checkpointSegment = Math.max(this.checkpointSegment, nextSegment);
    const seg = this.map.segments[this.checkpointSegment];
    for (const p of this.players.values()) {
      if (p.state === 'dead') {
        p.state = 'alive';
        p.hp = Math.round(p.maxHp * 0.6);
        const body = this.physics.bodies.get(p.id);
        if (body) body.setTranslation({ x: seg.spawnX ?? 0, y: 1.4, z: seg.spawnZ ?? (seg.startZ + 2) }, true);
      } else {
        p.hp = Math.max(p.hp, Math.round(p.maxHp * CONFIG.SURVIVAL.CHECKPOINT_HEAL_RATIO));
        if (p.state === 'downed') p.state = 'alive';
      }
      p.ammo = CONFIG.RANGED_WEAPONS[p.ranged].ammoMax;
      p.cons.medkit = Math.min(2, (p.cons.medkit || 0) + 1);
    }
    // WHY: Убираем зомби, застрявших за воротами прошлого сегмента, чтобы они не забивали лимит AMBIENT_CAP и не оставляли лес пустым
    if (seg) {
      for (const [zid, z] of [...this.zombies.entries()]) {
        const zRoom = this.map.rooms?.find((r) => r.id === z._currentRoom);
        if (zRoom ? (zRoom.segment < this.checkpointSegment - 1) : (z.z < seg.startZ - 6)) {
          this.physics.removeBody(zid);
          this.zombies.delete(zid);
        }
      }
      this.director.state = 'BUILDUP';
      this.director.relaxTimer = 0;
      this.director.ambientTimer = 1.5;
      // WHY: БАГ 1: спавним 5 зомби строго ЗА выходной дверью safe room (в nextRoom), а не в центре safe
      const safeRoom = this.map.rooms?.find((r) => r.type === 'safe' && r.checkpointIndex === this.checkpointSegment);
      if (safeRoom && safeRoom.doors.length > 0) {
        const resolveBeyond = (door) => {
          const r1 = this.map.rooms.find((r) => r.id === door.toRoomId);
          if (!r1) return null;
          if (r1.type !== 'corridor') return r1;
          const other = r1.doors.find((d) => d.toRoomId !== safeRoom.id);
          return other ? this.map.rooms.find((r) => r.id === other.toRoomId) : r1;
        };
        const exitDoor = safeRoom.doors.find((d) => {
          const pt = this.map.portals?.find((p) => p.id === d.portalId);
          return pt && pt.from === safeRoom.id;
        }) || safeRoom.doors[safeRoom.doors.length - 1];
        const nextRoom = exitDoor ? resolveBeyond(exitDoor) : null;
        if (exitDoor && nextRoom && nextRoom.type !== 'safe') {
          const dirX = nextRoom.centerX - safeRoom.centerX;
          const dirZ = nextRoom.centerZ - safeRoom.centerZ;
          const len = Math.hypot(dirX, dirZ) || 1;
          const nx = dirX / len, nz = dirZ / len;
          const budget = Math.min(5, CONFIG.DIRECTOR.MAX_ACTIVE_ZOMBIES - this.zombies.size);
          for (let i = 0; i < budget; i++) {
            const offset = 2.5 + Math.random() * 1.5;
            const side = (Math.random() - 0.5) * 2.4;
            const sx = nextRoom.type === 'corridor' ? nextRoom.centerX : exitDoor.x + nx * offset + (-nz) * side;
            const sz = nextRoom.type === 'corridor' ? nextRoom.centerZ : exitDoor.z + nz * offset + nx * side;
            const zType = this.director.pickZombieType(this.checkpointSegment);
            this.spawnZombie(zType, sx, 1.1, sz);
          }
        }
      } else {
        this.director._spawnWave(this, seg.startZ + 8, this.checkpointSegment, 5);
      }
    }
    this.broadcastEvent({ kind: 'checkpoint', segment: this.checkpointSegment });
    this.io.to(this.code).emit(MSG.CHAT_BROADCAST, { sender: 'СИСТЕМА', text: 'Чекпоинт достигнут! Боезапас и здоровье пополнены.' });
  }

  // WHY: L2.1: определение комнаты по мировым координатам (сначала bounds, затем клетки коридоров)
  _roomAt(map, x, z) {
    if (!map?.rooms) return null;
    // WHY: БАГ 3: сначала проверяем обычные комнаты по bounds, затем коридоры по точным клеткам (для L-образных коридоров)
    for (const room of map.rooms) {
      if (room.type === 'corridor') continue;
      if (x >= room.bounds.x1 && x <= room.bounds.x2 && z >= room.bounds.z1 && z <= room.bounds.z2) {
        return room.id;
      }
    }
    if (map.grid) {
      const c = Math.floor((x - map.grid.originX) / map.grid.cellSize);
      const r = Math.floor((z - map.grid.originZ) / map.grid.cellSize);
      for (const room of map.rooms) {
        if (room.type === 'corridor' && room.cells?.some((cell) => cell.c === c && cell.r === r)) return room.id;
      }
    }
    for (const room of map.rooms) {
      if (room.type === 'corridor' && x >= room.bounds.x1 && x <= room.bounds.x2 && z >= room.bounds.z1 && z <= room.bounds.z2) {
        return room.id;
      }
    }
    // Фолбэк: ближайшая комната в радиусе 3 м (порог двери)
    let bestId = null, bestD = 3.2;
    for (const room of map.rooms) {
      const cx = Math.max(room.bounds.x1, Math.min(room.bounds.x2, x));
      const cz = Math.max(room.bounds.z1, Math.min(room.bounds.z2, z));
      const d = Math.hypot(x - cx, z - cz);
      if (d < bestD) { bestD = d; bestId = room.id; }
    }
    return bestId;
  }

  // WHY: L2.2/L2.4: BFS по портал-графу комнат с исключением safe rooms (зомби не заходят в убежища)
  _findPath(map, fromRoomId, toRoomId, allowSafe = false) {
    if (!map?.rooms || !fromRoomId || !toRoomId) return null;
    const targetRoom = map.rooms.find((r) => r.id === toRoomId);
    if (!targetRoom || (!allowSafe && targetRoom.type === 'safe')) return null;
    if (fromRoomId === toRoomId) return [fromRoomId];

    const queue = [[fromRoomId]];
    const visited = new Set([fromRoomId]);
    while (queue.length > 0) {
      const path = queue.shift();
      const last = path[path.length - 1];
      const room = map.rooms.find((r) => r.id === last);
      if (!room) continue;
      for (const door of room.doors) {
        if (visited.has(door.toRoomId)) continue;
        const nextRoom = map.rooms.find((r) => r.id === door.toRoomId);
        if (!nextRoom || (!allowSafe && nextRoom.type === 'safe')) continue;
        visited.add(door.toRoomId);
        const newPath = [...path, door.toRoomId];
        if (door.toRoomId === toRoomId) return newPath;
        queue.push(newPath);
      }
    }
    return null;
  }

  // WHY: L3.3: выход из safe room — открываем дверь и спавним мини-волну 3-5 зомби за порогом
  _exitSafeRoom(player) {
    const room = this.map.rooms?.find((r) => r.id === player.roomId);
    if (!room || room.type !== 'safe') return;
    const alivePlayers = [...this.players.values()].filter((pl) => pl.state === 'alive' && !pl.isBot);
    const allInside = alivePlayers.every((pl) => pl.roomId === room.id);
    if (!allInside) {
      this.io.to(this.code).emit(MSG.CHAT_BROADCAST, { sender: 'СИСТЕМА', text: 'Дождитесь остальных игроков в безопасной комнате!' });
      return;
    }

    let exitDoor = null;
    for (const d of this.physics.doors.values()) {
      if (d._safeRoomDoor && d.roomId === room.id) {
        this.physics.setDoorLocked(d.id, false, true);
        if (d.isSafeExit) exitDoor = d;
      }
    }
    this.broadcastEvent({ kind: 'safe_room_exit', roomId: room.id });
    this.io.to(this.code).emit(MSG.CHAT_BROADCAST, { sender: 'СИСТЕМА', text: 'Дверь убежища открыта! Вперёд!' });

    // Спавним мини-волну 3-5 зомби в следующей комнате за выходной дверью
    const exitPortal = room.doors.find((dr) => {
      const nr = this.map.rooms.find((r) => r.id === dr.toRoomId);
      return nr && (nr.segment >= room.segment) && nr.type !== 'safe';
    }) || room.doors[room.doors.length - 1];
    if (exitPortal) {
      const nextRoom = this.map.rooms.find((r) => r.id === exitPortal.toRoomId);
      const sx = nextRoom ? nextRoom.centerX : (exitDoor ? exitDoor.baseX : room.centerX);
      const sz = nextRoom ? nextRoom.centerZ : (exitDoor ? exitDoor.baseZ : room.centerZ);
      const count = Math.min(4, CONFIG.DIRECTOR.MAX_ACTIVE_ZOMBIES - this.zombies.size);
      for (let i = 0; i < count; i++) {
        const zType = this.director.pickZombieType(room.segment ?? 0);
        this.spawnZombie(zType, sx + (Math.random() - 0.5) * 3, 1.1, sz + (Math.random() - 0.5) * 3);
      }
    }
  }

  getSegmentAtPos(x, z) {
    const rId = this._roomAt(this.map, x, z);
    const rm = rId ? this.map.rooms?.find((r) => r.id === rId) : null;
    if (rm && typeof rm.segment === 'number') return rm.segment;
    return this.getSegmentAtZ(z);
  }

  _buyUpgrade(p, upgradeId) {
    const up = CONFIG.UPGRADES[upgradeId];
    if (!up) return;
    if (!p.upgradeLevels) p.upgradeLevels = { blade: 0, quiver: 0, vitality: 0 };
    const lvl = p.upgradeLevels[upgradeId] || 0;
    // WHY: Лимиты уровней и рост цены сохраняют баланс кузницы
    const maxLvl = upgradeId === 'fire_arrows' ? 1 : upgradeId === 'heavy_shield' ? 2 : (upgradeId === 'quiver' || upgradeId === 'grenadier') ? 99 : 3;
    if (lvl >= maxLvl) return;
    const cost = Math.round(up.cost * (1 + lvl * 0.5));
    if (p.gold < cost) return;
    p.gold -= cost;
    p.upgradeLevels[upgradeId] = lvl + 1;
    if (upgradeId === 'blade') p.dmgBonus = +(p.dmgBonus + 0.25).toFixed(2);
    else if (upgradeId === 'quiver') p.ammo = Math.round(CONFIG.RANGED_WEAPONS[p.ranged].ammoMax * 1.5);
    else if (upgradeId === 'vitality') { p.maxHp += 30; p.hp = Math.min(p.maxHp, p.hp + 45); }
    else if (upgradeId === 'fire_arrows') { p.ranged = 'fire_arrow'; p.ammo = CONFIG.RANGED_WEAPONS.fire_arrow.ammoMax; }
    else if (upgradeId === 'grenadier') { p.cons.oil_pot = (p.cons.oil_pot || 0) + 2; p.cons.torch = (p.cons.torch || 0) + 2; }
    else if (upgradeId === 'heavy_shield') { p.blockBonus = Math.min(0.25, (p.blockBonus || 0) + 0.12); }
    this.broadcastEvent({ kind: 'sound', sound: 'heal', x: p.x, y: p.y, z: p.z });
    this.io.to(this.code).emit(MSG.CHAT_BROADCAST, { sender: 'КУЗНИЦА', text: `${p.name}: ${up.name} (ур. ${lvl + 1})` });
  }

  // WHY: S.1: единый серверный метод повреждения props (лук, арбалет, ближний бой) с prop_hit / prop_break
  _damageProp(propId, damage, hitX, hitY, hitZ, opts = {}) {
    const pr = this.physics.props.get(propId);
    if (!pr || !pr.alive) return false;
    const cfg = CONFIG.DESTRUCTIBLES[pr.kind];
    if (!cfg || !cfg.hp) return false;

    const res = this.physics.damageProp(propId, damage, opts.impulse || null);
    if (!res) return false;
    if (!res.broken) {
      this.broadcastEvent({
        kind: 'prop_hit', id: propId, propKind: pr.kind,
        x: hitX, y: hitY, z: hitZ, dmg: Math.round(damage)
      });
      return false;
    }

    // Если кто-то держал этот prop — освобождаем руки
    for (const pl of this.players.values()) {
      if (pl.heldPropId === propId) pl.heldPropId = null;
    }

    if (pr.kind === 'brazier') {
      this.broadcastEvent({ kind: 'brazier_drop', id: pr.id, x: res.x, y: res.y, z: res.z });
      for (const zmb of [...this.zombies.values()]) {
        const bd = dist2D(res.x, res.z, zmb.x, zmb.z);
        if (bd <= 3.8) {
          if (bd > 0.5) {
            const los = this.physics.raycastStatic({ x: res.x, y: 1.0, z: res.z }, { x: (zmb.x - res.x) / bd, y: 0, z: (zmb.z - res.z) / bd }, bd - 0.3);
            if (los && los.meta.type === 'wall') continue;
          }
          zmb.burning = Math.max(zmb.burning, 5.0);
          this._damageZombie(zmb, 95, opts.playerId || null, null, false);
        }
      }
      const fid = `fire_${this.nextEntityId++}`;
      this.fires.set(fid, { id: fid, x: res.x, y: 0.08, z: res.z, r: 4.0, burning: true, ttl: 9.0 });
      return true;
    }
    const isPowder = pr.kind === 'powder_barrel';
    this.physics.impulsePropsInRadius(res.x, res.z, isPowder ? 4.0 : 2.5, isPowder ? 200 : 60, pr.id);
    this.broadcastEvent({ kind: 'prop_break', id: pr.id, propKind: pr.kind, x: res.x, y: res.y + 0.3, z: res.z });
    if (pr.kind === 'barricade') this._onBarricadeDamaged(pr, res, opts.playerId || null);
    if (isPowder) this._detonateBarrel(res.x, res.y, res.z, opts.playerId || null);
    return true;
  }

  // WHY: T.1: подъём лёгких props (<= 30 кг) в радиусе 2 м с переводом в KinematicPositionBased
  _tryPickup(player, propId) {
    if (player.heldPropId || player.state !== 'alive') return;
    if (player.rangedDrawing || player.blocking || player.rolling) return;
    const pr = this.physics.props.get(propId);
    if (!pr || !pr.alive || !pr.body) return;
    // WHY: Опционально B: лут-пропы берутся только через interact, не через метание (Пакет T)
    if (pr.kind === 'medkit' || pr.kind === 'gold' || pr.kind === 'gold_pile' || pr.kind === 'weapon_cache') return;
    const cfg = CONFIG.DESTRUCTIBLES[pr.kind];
    if (!cfg || !cfg.mass || cfg.mass > 30) return;

    const pos = pr.body.translation();
    if (Math.hypot(pos.x - player.x, pos.z - player.z) > 2.2) return;

    this.physics.setPropKinematic(pr, true, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
    pr._stuckT = 0;
    pr._thrownAt = 0;
    player.heldPropId = pr.id;
    this.broadcastEvent({ kind: 'prop_pickup', playerId: player.id, propId: pr.id });
  }

  _dropProp(player, throwVelocity = null) {
    if (!player.heldPropId) return;
    const pr = this.physics.props.get(player.heldPropId);
    player.heldPropId = null;
    if (!pr || !pr.alive || !pr.body) return;

    const angvel = throwVelocity
      ? { x: (Math.random() - 0.5) * 4, y: (Math.random() - 0.5) * 4, z: (Math.random() - 0.5) * 4 }
      : { x: 0, y: 0, z: 0 };
    const linvel = throwVelocity || { x: 0, y: -0.5, z: 0 };
    this.physics.setPropKinematic(pr, false, linvel, angvel);
    if (throwVelocity) {
      pr._thrownAt = this.serverTime;
      pr._thrownBy = player.id;
    }
    this.broadcastEvent({ kind: 'prop_drop', playerId: player.id, propId: pr.id, thrown: !!throwVelocity });
  }

  // WHY: T.4: брошенные props (> 3 м/с, окно 3 с) наносят урон и отбрасывают зомби по 1 разу за бросок
  _updateThrownProps() {
    for (const pr of this.physics.props.values()) {
      if (!pr.alive || !pr.body || !pr._thrownAt) continue;
      if (this.serverTime - pr._thrownAt > 3.0) {
        pr._thrownAt = 0;
        continue;
      }
      const vel = pr.body.linvel();
      const speed = Math.hypot(vel.x, vel.y, vel.z);
      if (speed < 3.0) continue;

      const tr = pr.body.translation();
      let hitAny = false;
      for (const z of [...this.zombies.values()]) {
        const dx = z.x - tr.x, dz = z.z - tr.z;
        const dist2 = dx * dx + dz * dz;
        if (dist2 < 1.1 && !z._hitByProp?.has(pr.id)) {
          const d = Math.sqrt(dist2) || 1;
          const dmg = Math.round(20 + speed * 8);
          const force = speed * 2.5;
          if (!z._hitByProp) z._hitByProp = new Set();
          z._hitByProp.add(pr.id);
          this._damageZombie(z, dmg, pr._thrownBy, { x: (dx / d) * force, z: (dz / d) * force }, false);
          hitAny = true;
        }
      }
      if (hitAny && speed > 5) {
        pr.body.setLinvel({ x: vel.x * 0.7, y: vel.y * 0.9, z: vel.z * 0.7 }, true);
      }
    }
  }

  _detonateBarrel(x, y, z, attackerId) {
    const cfg = CONFIG.DESTRUCTIBLES.powder_barrel;
    this.director.addNoise(90);
    this.broadcastEvent({ kind: 'explosion', x, y, z, radius: cfg.radius });
    for (const zmb of [...this.zombies.values()]) {
      const d = dist2D(x, z, zmb.x, zmb.z);
      if (d <= cfg.radius) {
        if (d > 0.5) {
          const los = this.physics.raycastStatic({ x, y: 1.0, z }, { x: (zmb.x - x) / d, y: 0, z: (zmb.z - z) / d }, d - 0.3);
          if (los && los.meta.type === 'wall') continue;
        }
        const falloff = 1 - (d / cfg.radius) * 0.55;
        const dx = (zmb.x - x) / (d || 1), dz = (zmb.z - z) / (d || 1);
        zmb.burning = Math.max(zmb.burning, 4.0);
        this._damageZombie(zmb, Math.round(cfg.damage * falloff), attackerId, { x: dx * 12, z: dz * 12 }, false);
      }
    }
    // WHY: Взрыв пороховой бочки разносит деревянную Crescendo-баррикаду и соседние разрушаемые пропы
    for (const pr of this.physics.props.values()) {
      if (!pr.alive || !pr.body) continue;
      const pPos = pr.body.translation();
      const d = dist2D(x, z, pPos.x, pPos.z);
      if (d <= cfg.radius + 1.0) {
        const dmg = pr.kind === 'barricade' ? 460 : Math.round(cfg.damage * (1 - (d / (cfg.radius + 1.0)) * 0.5));
        const res = this.physics.damageProp(pr.id, dmg, { x: 0, y: 4, z: 0 });
        if (res) {
          if (pr.kind === 'barricade') this._onBarricadeDamaged(pr, res, attackerId);
          if (res.broken) {
            this.broadcastEvent({ kind: 'prop_break', id: pr.id, propKind: res.kind, x: res.x, y: res.y, z: res.z });
          }
        }
      }
    }
    const fid = `fire_${this.nextEntityId++}`;
    this.fires.set(fid, { id: fid, x, y: 0.08, z, r: 3.4, burning: true, ttl: 6.5 });
  }

  // WHY: Crescendo Event у моста — первый удар/взрыв по баррикаде запускает короткую орду, разрушение открывает путь
  _onBarricadeDamaged(pr, res, attackerId) {
    if (!this._barricadeTriggered) {
      this._barricadeTriggered = true;
      this.broadcastEvent({ kind: 'banner', text: '⚠️ БАРРИКАДА У МОСТА! Взорвите бочкой или рубите — идёт орда!' });
      this.broadcastEvent({ kind: 'sound', sound: 'horn', x: res.x, y: res.y, z: res.z });
      // WHY: Спавним Crescendo-орду строго на проходимых клетках forest_clearing и bridge_span (без стен и реки)
      const g = this.map.grid;
      const isWalkable = (wx, wz) => {
        if (!g || !g.tiles) return true;
        const c = Math.floor((wx - g.originX) / g.cellSize);
        const r = Math.floor((wz - g.originZ) / g.cellSize);
        return c >= 0 && c < g.cols && r >= 0 && r < g.rows && g.tiles[r * g.cols + c] !== 0;
      };
      const candidateRooms = (this.map.rooms || []).filter((rm) => rm.id === 'forest_clearing' || rm.id === 'bridge_span');
      const types = ['peasant', 'peasant', 'pitchfork', 'pitchfork', 'knight', 'archer', 'peasant'];
      for (let i = 0; i < types.length; i++) {
        let sx = res.x, sz = res.z;
        let placed = false;
        for (let attempt = 0; attempt < 16; attempt++) {
          const rm = candidateRooms.length ? candidateRooms[(i + attempt) % candidateRooms.length] : null;
          const tx = rm
            ? rm.bounds.x1 + 1.2 + Math.random() * Math.max(1, rm.bounds.w - 2.4)
            : res.x + (Math.random() - 0.5) * 10;
          const tz = rm
            ? rm.bounds.z1 + 1.2 + Math.random() * Math.max(1, rm.bounds.h - 2.4)
            : res.z + (Math.random() - 0.5) * 10;
          if (isWalkable(tx, tz) && dist2D(tx, tz, res.x, res.z) >= 3.0) {
            sx = tx; sz = tz; placed = true; break;
          }
        }
        if (placed) this.spawnZombie(types[i], sx, 1.0, sz);
      }
    }
    if (res.broken) {
      this.broadcastEvent({ kind: 'banner', text: '💥 Баррикада прорвана! Путь к мосту открыт!' });
      this.broadcastEvent({ kind: 'sound', sound: 'break', x: res.x, y: res.y, z: res.z });
    }
  }

  spawnZombie(type, x, y, z) {
    const cfg = CONFIG.ZOMBIES[type] || CONFIG.ZOMBIES.peasant;
    const id = `z_${this.nextEntityId++}`;
    this.physics.createCharacterBody(id, 'zombie', x, y, z, cfg.radius, cfg.height * 0.36);
    this.zombies.set(id, {
      id, type, x, y, z, yaw: 0, hp: Math.round(cfg.hp * (CONFIG.DIFFICULTIES[this.difficulty]?.hpMult || 1)), maxHp: Math.round(cfg.hp * (CONFIG.DIFFICULTIES[this.difficulty]?.hpMult || 1)), radius: cfg.radius,
      state: 'chase', attackCd: 0, specialCd: 2.0, windup: 0, steerDir: (Math.random() > 0.5 ? 1 : -1),
      burning: 0, stunned: 0, grabbingPlayerId: null, targetId: null,
      _currentRoom: this._roomAt(this.map, x, z) || 'start', _path: null, _pathT: 0
    });
  }

  _damageZombie(z, dmg, attackerId, knockback = null, headshot = false) {
    // WHY: Сбиваемый шлем рыцаря при хедшоте или тяжёлом ударе (>= 45) снижает его броню и даёт тактильный отклик
    if (z.type === 'knight' && !z.helmetLost && (headshot || dmg >= 45)) {
      z.helmetLost = true;
      this.broadcastEvent({ kind: 'helmet_pop', targetId: z.id, x: z.x, y: z.y + 1.5, z: z.z });
    }
    if (z.type === 'knight' && z.helmetLost) dmg = Math.round(dmg * 1.25);
    z.hp -= dmg;
    const att = attackerId ? this.players.get(attackerId) : null;
    if (att) {
      if (z.type === 'executioner') att.bossDmg += dmg;
      if (headshot) att.headshots += 1;
    }
    const mat = (z.type === 'knight' || z.type === 'executioner') ? 'metal' : 'flesh';
    const weight = z.type === 'executioner' ? 0.95 : z.type === 'knight' ? 0.7 : 0.45;
    this.broadcastEvent({ kind: 'hit', targetId: z.id, x: z.x, y: z.y + 0.6, z: z.z, dmg, headshot, material: mat, weight });

    if (z.grabbingPlayerId && dmg >= 15) {
      const gp = this.players.get(z.grabbingPlayerId);
      if (gp) gp.grabbedBy = null;
      z.grabbingPlayerId = null;
    }

    // WHY: БЛОК 5.1: попадание игрока по пассивной Ведьме пробуждает её; в ярости она иммунна к knockback
    if (z.type === 'monk' && (z._witchState === undefined || z._witchState === 'passive') && attackerId) {
      this._witchEnrage(z, attackerId);
    }

    if (knockback && !(z.type === 'monk' && z._witchState === 'enraged')) {
      const rb = this.physics.bodies.get(z.id);
      if (rb) rb.applyImpulse({ x: knockback.x, y: 1.5, z: knockback.z }, true);
    }

    if (z.hp <= 0) {
      if (z.grabbingPlayerId) {
        const gp = this.players.get(z.grabbingPlayerId);
        if (gp) gp.grabbedBy = null;
      }
      if (z.type === 'executioner') {
        this.broadcastEvent({ kind: 'tank_death', x: z.x, y: z.y, z: z.z });
        for (const pl of this.players.values()) pl.gold = (pl.gold || 0) + 50;
      } else if (z.type === 'monk') {
        this.broadcastEvent({ kind: 'witch_death', x: z.x, y: z.y, z: z.z, fading: false });
      }
      if (att) { att.kills += 1; att.gold += (CONFIG.ZOMBIES[z.type]?.score || 10); }
      this.physics.removeBody(z.id);
      this.zombies.delete(z.id);
    }
  }

  _damagePlayer(p, dmg, knockback = null) {
    if (p.state === 'dead' || p.rolling) return;
    const diffDmg = CONFIG.DIFFICULTIES[this.difficulty]?.dmgMult || 1.0;
    const clsArmor = CONFIG.CLASSES[p.cls]?.damageReduction || 0;
    let finalDmg = Math.max(1, Math.round(dmg * diffDmg * (1 - clsArmor)));
    if (p.blocking && p.hasShield && p.stamina > 8) {
      // Идеальное парирование (окно 220 мс с момента поднятия щита)
      // WHY: Окно идеального парирования 0.35 с синхронизировано с client InputManager.blockAge
      if (this.serverTime - p.blockStartTime <= 0.35) {
        p.riposteUntil = this.serverTime + 1.4;
        for (const z of this.zombies.values()) {
          if (dist2D(p.x, p.z, z.x, z.z) < 3.4) z.stunned = Math.max(z.stunned, 2.2);
        }
        this.broadcastEvent({ kind: 'perfect_block', playerId: p.id, x: p.x, y: p.y + 0.6, z: p.z });
        return;
      }
      finalDmg = Math.round(finalDmg * (1 - CONFIG.PHYSICS.BLOCK_DAMAGE_REDUCTION));
      p.stamina = Math.max(0, p.stamina - 12);
      this.broadcastEvent({ kind: 'sound', sound: 'block', x: p.x, y: p.y, z: p.z });
    }
    // В соло-режиме (1 игрок) снижаем входящий урон на 30% для честного баланса
    if (this.players.size === 1) finalDmg = Math.max(1, Math.round(finalDmg * 0.7));
    p.hp -= finalDmg;
    this.director.onTeamDamaged(finalDmg);
    this.broadcastEvent({ kind: 'hit', targetId: p.id, x: p.x, y: p.y + 0.6, z: p.z, dmg: finalDmg, isPlayer: true, blocked: !!(p.blocking && p.hasShield) });

    if (knockback && p.vel) {
      p.vel.x += knockback.x * 0.35;
      p.vel.y = Math.max(p.vel.y, 2.5);
      p.vel.z += knockback.z * 0.35;
      p.onGround = false;
    }

    if (p.hp <= 0) {
      if (p.heldPropId) this._dropProp(p, null);
      if (p.state === 'alive') {
        if (this.players.size === 1 && p.cons.medkit > 0) {
          p.cons.medkit -= 1;
          p.hp = Math.round(p.maxHp * 0.55);
          this.broadcastEvent({ kind: 'sound', sound: 'heal', x: p.x, y: p.y, z: p.z });
          this.io.to(this.code).emit(MSG.CHAT_BROADCAST, { sender: 'СИСТЕМА', text: `${p.name}: Второе дыхание! Использована аптечка.` });
          return;
        }
        p.state = 'downed';
        p.hp = CONFIG.SURVIVAL.DOWNED_HP;
        p.reviveProg = 0;
        if (this.players.size > 1) {
          this.io.to(this.code).emit(MSG.CHAT_BROADCAST, { sender: 'СИСТЕМА', text: `${p.name} ранен! Поднимите союзника (E)!` });
        }
      } else if (p.state === 'downed') {
        p.state = 'dead';
        p.hp = 0;
        this.io.to(this.code).emit(MSG.CHAT_BROADCAST, { sender: 'СИСТЕМА', text: `${p.name} пал в бою. Ожидает спасения на следующем чекпоинте.` });
      }
    }
  }

  _tick(dt) {
    if (this.phase !== 'playing') return;
    this.serverTime += dt;

    for (const p of this.players.values()) {
      if (p.isBot) this._updateBotAI(p, dt);
      this._updatePlayer(p, dt);
    }
    for (const z of this.zombies.values()) this._updateZombie(z, dt);
    this._updateProjectiles(dt);
    this._updateThrownProps();
    this._updateFires(dt);
    this._updateInteractives(dt);

    this.physics.step(dt);

    for (const p of this.players.values()) {
      const rb = this.physics.bodies.get(p.id);
      if (!rb) continue;
      const pos = rb.translation();
      p.x = pos.x; p.y = pos.y; p.z = pos.z;
    }

    const zSnap = new Map();
    for (const z of this.zombies.values()) {
      const rb = this.physics.bodies.get(z.id);
      if (!rb) continue;
      const pos = rb.translation();
      z.x = pos.x; z.y = pos.y; z.z = pos.z;
      zSnap.set(z.id, { x: z.x, y: z.y, z: z.z });
    }
    this.history.push({ t: this.serverTime, zombies: zSnap });
    const minHistTime = this.serverTime - CONFIG.NET.HISTORY_BUFFER_MS / 1000;
    while (this.history.length > 0 && this.history[0].t < minHistTime) this.history.shift();

    for (const p of this.players.values()) {
      if (p.abilityCd > 0) p.abilityCd = Math.max(0, p.abilityCd - dt);
    }
    if (this.gameMode === 'arena') {
      this._updateArenaWaves(dt);
    } else {
      this.director.update(dt, this);
    }

    const anyActive = [...this.players.values()].some((p) => p.state === 'alive');
    if (!anyActive) {
      this.phase = 'defeat';
      this.broadcastEvent({ kind: 'defeat', checkpoint: this.checkpointSegment, stats: this._getStats() });
      this.broadcastRoomState();
      setTimeout(() => {
        if (this.phase === 'defeat') this.startGame(true);
      }, 4500);
      return;
    }

    if (this.evacActive) {
      this.evacTimer = Math.max(0, this.evacTimer - dt);
      if (this.evacTimer <= 0 && this.map.evacZone) {
        const ez = this.map.evacZone;
        const inZone = [...this.players.values()].some(
          (p) => p.state === 'alive' && dist2D(p.x, p.z, ez.x, ez.z) <= ez.radius
        );
        if (inZone) {
          this.phase = 'victory';
          this.broadcastEvent({ kind: 'victory', stats: this._getStats() });
          this.broadcastRoomState();
          return;
        }
      }
    }

    this.snapAccum += dt;
    if (this.snapAccum >= 1 / CONFIG.NET.SNAPSHOT_HZ) {
      this.snapAccum = 0;
      this._broadcastSnapshot();
    }
  }

  _updatePlayer(p, dt) {
    const rb = this.physics.bodies.get(p.id);
    if (!rb) return;
    const c = CONFIG.CLASSES[p.cls];

    p.attackCd = Math.max(0, p.attackCd - dt);
    p.rollCd = Math.max(0, p.rollCd - dt);
    p.jumpBufTimer = Math.max(0, p.jumpBufTimer - dt);

    if (!p.vel) p.vel = { x: 0, y: 0, z: 0 };
    if (p.onGround === undefined) p.onGround = true;

    if (p.state === 'dead') {
      p.vel.x = 0; p.vel.y = 0; p.vel.z = 0;
      return;
    }

    if (p.state === 'downed') {
      p.hp -= CONFIG.SURVIVAL.DOWNED_BLEED_PER_SEC * dt;
      if (p.hp <= 0) { p.state = 'dead'; p.hp = 0; }
      p.vel.x = 0; p.vel.z = 0;
      return;
    }

    if (p.input.interact) {
      for (const ally of this.players.values()) {
        if (ally.id !== p.id && ally.state === 'downed' && dist2D(p.x, p.z, ally.x, ally.z) <= CONFIG.SURVIVAL.REVIVE_RANGE) {
          ally.reviveProg += dt / CONFIG.SURVIVAL.REVIVE_TIME;
          if (ally.reviveProg >= 1) {
            ally.state = 'alive';
            ally.hp = CONFIG.SURVIVAL.REVIVE_HP;
            p.revives += 1; p.gold += 25;
            ally.reviveProg = 0;
            this.broadcastEvent({ kind: 'sound', sound: 'heal', x: ally.x, y: ally.y, z: ally.z });
          }
          break;
        }
      }
    }

    if (p.grabbedBy) {
      const monk = this.zombies.get(p.grabbedBy);
      if (!monk) {
        p.grabbedBy = null;
      } else {
        const dx = monk.x - p.x;
        const dz = monk.z - p.z;
        const d = Math.hypot(dx, dz) || 1;
        p.vel.x = (dx / d) * CONFIG.ZOMBIES.monk.dragSpeed;
        p.vel.z = (dz / d) * CONFIG.ZOMBIES.monk.dragSpeed;
        const gRes = this._resolveCollisions(p, { x: p.x, y: p.y, z: p.z }, { x: p.x + p.vel.x * dt, y: p.y, z: p.z + p.vel.z * dt }, p.vel);
        p.x = gRes.x; p.y = gRes.y; p.z = gRes.z; p.onGround = gRes.onGround;
        return;
      }
    }

    p.yaw = p.input.yaw;
    p.pitch = p.input.pitch;
    p.rangedDrawing = !!p.input.rangedDrawing;
    const nextBlock = p.input.block && p.hasShield && p.stamina > 5 && !p.rolling;
    if (nextBlock && !p.blocking) p.blockStartTime = this.serverTime;
    p.blocking = nextBlock;

    if (p.blocking) {
      p.stamina = Math.max(0, p.stamina - CONFIG.PHYSICS.BLOCK_STAMINA_DRAIN * dt);
    } else if (!p.rolling) {
      p.stamina = Math.min(CONFIG.PHYSICS.MAX_STAMINA, p.stamina + CONFIG.PHYSICS.STAMINA_REGEN * c.staminaRegenMult * dt);
    }

    if (p.input.roll && p.rollCd <= 0 && !p.rolling && p.stamina >= CONFIG.PHYSICS.ROLL_STAMINA) {
      p.rolling = true;
      p.rollTimer = CONFIG.PHYSICS.ROLL_DURATION;
      p.rollCd = CONFIG.PHYSICS.ROLL_COOLDOWN;
      p.stamina -= CONFIG.PHYSICS.ROLL_STAMINA;
      // WHY: Лёгкое расталкивание ближайших зомби при перекате позволяет вырваться из зажатия в углу
      for (const z of this.zombies.values()) {
        const dx = z.x - p.x, dz = z.z - p.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.05 && d < 1.9) {
          const zrb = this.physics.bodies.get(z.id);
          if (zrb) zrb.applyImpulse({ x: (dx / d) * 6.5, y: 0.6, z: (dz / d) * 6.5 }, true);
        }
      }
      this.broadcastEvent({ kind: 'sound', sound: 'step', x: p.x, y: p.y, z: p.z });
    }

    if (p.rolling) {
      p.rollTimer -= dt;
      if (p.rollTimer <= 0) p.rolling = false;
      const sin = Math.sin(p.yaw);
      const cos = Math.cos(p.yaw);
      let rx = p.input.moveX * cos - p.input.moveZ * sin;
      let rz = -p.input.moveX * sin - p.input.moveZ * cos;
      const rMag = Math.hypot(rx, rz);
      if (rMag > 0.001) { rx /= rMag; rz /= rMag; } else { rx = -sin; rz = -cos; }
      p.vel.x = rx * CONFIG.PHYSICS.ROLL_SPEED;
      p.vel.z = rz * CONFIG.PHYSICS.ROLL_SPEED;
      const rRes = this._resolveCollisions(
        p,
        { x: p.x, y: p.y, z: p.z },
        { x: p.x + p.vel.x * dt, y: p.y + p.vel.y * dt, z: p.z + p.vel.z * dt },
        p.vel
      );
      p.x = rRes.x; p.y = rRes.y; p.z = rRes.z; p.onGround = rRes.onGround;
      return;
    }

    this._updatePlayerMovement(p, dt, p.input);
  }

  _applyFriction(vel, dt, onGround) {
    if (!onGround) return;
    const P = CONFIG.PHYSICS;
    const stopSpeed = P.sv_stopspeed * P.unitToMeter;
    const speed = Math.hypot(vel.x, vel.z);
    if (speed < 0.01) {
      vel.x = 0;
      vel.z = 0;
      return;
    }
    // WHY: Точная формула CGameMovement::Friction — при скорости ниже sv_stopspeed торможение идёт с постоянным control
    const control = speed < stopSpeed ? stopSpeed : speed;
    const drop = control * P.sv_friction * dt;
    let newSpeed = speed - drop;
    if (newSpeed < 0) newSpeed = 0;
    const mult = newSpeed / speed;
    vel.x *= mult;
    vel.z *= mult;
  }

  _accelerate(vel, wishDir, wishSpeed, accel, dt) {
    // WHY: Точная проекция CGameMovement::Accelerate — ограничивает только составляющую скорости вдоль wishDir
    const currentSpeed = vel.x * wishDir.x + vel.z * wishDir.z;
    const addSpeed = wishSpeed - currentSpeed;
    if (addSpeed <= 0) return;
    let accelSpeed = accel * dt * wishSpeed;
    if (accelSpeed > addSpeed) accelSpeed = addSpeed;
    vel.x += accelSpeed * wishDir.x;
    vel.z += accelSpeed * wishDir.z;
  }

  _resolveCollisions(p, curPos, newPos, vel) {
    return this.physics.resolveCharacterMove(p.id, curPos, newPos, vel);
  }

  _updatePlayerMovement(p, dt, input) {
    const P = CONFIG.PHYSICS;
    const scale = P.unitToMeter;
    const maxSpeed = P.sv_maxspeed * scale;
    const jumpVel = P.sv_jumpvelocity * scale;
    const gravity = P.sv_gravity * scale;

    // 1. Мировое желаемое направление (нормализованное по yaw)
    const sin = Math.sin(p.yaw);
    const cos = Math.cos(p.yaw);
    let wx = input.moveX * cos - input.moveZ * sin;
    let wz = -input.moveX * sin - input.moveZ * cos;
    const wLen = Math.hypot(wx, wz);
    let wishSpeed = 0;
    if (wLen > 0.001) {
      wx /= wLen;
      wz /= wLen;
      wishSpeed = maxSpeed;
      if (input.sprint && p.stamina > 10 && !p.blocking && !p.rangedDrawing) {
        wishSpeed *= P.PLAYER_SPRINT_MULT;
        p.stamina = Math.max(0, p.stamina - 14 * dt);
      }
      if (p.blocking) wishSpeed *= 0.55;
      if (p.rangedDrawing) wishSpeed *= 0.6;
    }

    // 2. Трение (только на земле)
    const onGround = !!p.onGround;
    this._applyFriction(p.vel, dt, onGround);

    // 3. Ускорение (земля / воздух с Source airWish = 30 u/s и клампом до maxSpeed)
    if (onGround) {
      this._accelerate(p.vel, { x: wx, z: wz }, wishSpeed, P.sv_accelerate, dt);
    } else {
      // WHY: В воздухе wishSpeed клампится до 30 u/s (Source), давая смену направления без bhop-разгона
      const airWish = Math.min(wishSpeed, 30 * scale);
      this._accelerate(p.vel, { x: wx, z: wz }, airWish, P.sv_airaccelerate, dt);
      const horiz = Math.hypot(p.vel.x, p.vel.z);
      if (horiz > maxSpeed) {
        const k = maxSpeed / horiz;
        p.vel.x *= k;
        p.vel.z *= k;
      }
    }

    // 4. Прыжок (строго с земли, двойной прыжок в воздухе невозможен)
    if ((input.jump || p.jumpBufTimer > 0) && onGround) {
      p.vel.y = jumpVel;
      p.onGround = false;
      p.jumpBufTimer = 0;
      p.jumpAckSeq = p.ackSeq;
    }

    // 5. Source-гравитация (sv_gravity = 800 u/s²)
    if (!p.onGround) {
      p.vel.y -= gravity * dt;
      const maxV = P.sv_maxvelocity * scale;
      if (p.vel.y < -maxV) p.vel.y = -maxV;
    }

    // 6. Интеграция + коллизии капсулы с step-up 0.25 м
    const newPos = {
      x: p.x + p.vel.x * dt,
      y: p.y + p.vel.y * dt,
      z: p.z + p.vel.z * dt
    };
    const resolved = this._resolveCollisions(p, { x: p.x, y: p.y, z: p.z }, newPos, p.vel);
    p.x = resolved.x;
    p.y = resolved.y;
    p.z = resolved.z;
    p.onGround = resolved.onGround;
    if (p.onGround && p.vel.y < 0) p.vel.y = 0;
    // B.4: идущий игрок (> 1 м/с) толкает ближайшие динамические бочки и ящики
    this.physics.pushNearbyProps(p.x, p.z, p.vel.x, p.vel.z);

    // WHY: L3.1: отслеживаем текущую комнату игрока и автоматически закрываем дверь при входе в safe room
    const pRoomId = this._roomAt(this.map, p.x, p.z);
    if (pRoomId) {
      p.roomId = pRoomId;
      const room = this.map.rooms?.find((r) => r.id === pRoomId);
      if (room) {
        p.segment = room.segment ?? p.segment;
        if (room.type === 'safe' && p._lastRoom !== room.id) {
          p._lastRoom = room.id;
          if (!room._entered) {
            room._entered = true;
            // WHY: Запираем сразу только выходную дверь, чтобы отставшие союзники успели зайти внутрь убежища
            for (const d of this.physics.doors.values()) {
              if (d._safeRoomDoor && d.roomId === room.id && d.isSafeExit) {
                this.physics.setDoorLocked(d.id, true, false);
              }
            }
            this.broadcastEvent({ kind: 'safe_room_enter', roomId: room.id });
            if (typeof room.checkpointIndex === 'number') {
              this._activateCheckpoint(room.checkpointIndex);
            }
          }
          // Когда все живые игроки собрались в safe room — закрываем и входную дверь за их спиной
          if (!room._entrySealed) {
            const humans = [...this.players.values()].filter((pl) => pl.state === 'alive' && !pl.isBot);
            if (humans.length > 0 && humans.every((pl) => pl.roomId === room.id)) {
              room._entrySealed = true;
              for (const d of this.physics.doors.values()) {
                if (d._safeRoomDoor && d.roomId === room.id && !d.isSafeExit) {
                  this.physics.setDoorLocked(d.id, true, false);
                }
              }
            }
          }
        } else if (p._lastRoom !== room.id) {
          p._lastRoom = room.id;
        }
      }
    }

    // WHY: T.2: держим prop в 1.2 м перед взглядом игрока (-sin/-cos), не протыкая стены
    if (p.heldPropId) {
      const pr = this.physics.props.get(p.heldPropId);
      if (!pr || !pr.alive || !pr.body) {
        p.heldPropId = null;
      } else {
        const tx = p.x - Math.sin(p.yaw) * 1.2;
        const tz = p.z - Math.cos(p.yaw) * 1.2;
        const ty = p.y + 0.25;
        if (!this.physics.isPropPathBlocked(pr, tx, ty, tz)) {
          pr.body.setNextKinematicTranslation({ x: tx, y: ty, z: tz });
          pr._stuckT = 0;
        } else {
          pr._stuckT = (pr._stuckT || 0) + dt;
          if (pr._stuckT > 2.0) this._dropProp(p, null);
        }
      }
    }
  }

  _updateBotAI(bot) {
    if (bot.state !== 'alive') return;
    // WHY: Умные боты 2.0 — лечатся при HP < 42%, выходят из кислотных луж и отстреливают особых врагов
    if (bot.hp < bot.maxHp * 0.42 && (bot.cons?.medkit || 0) > 0) {
      this._useMedkit(bot);
    }
    for (const f of this.fires.values()) {
      if (f.acid && dist2D(bot.x, bot.z, f.x, f.z) < f.r + 0.6) {
        const ax = bot.x - f.x, az = bot.z - f.z;
        bot.input.yaw = Math.atan2(-ax, -az);
        bot.input.moveZ = 1;
        bot.input.moveX = 0;
        bot.input.sprint = true;
        return;
      }
    }
    const downed = [...this.players.values()].find((a) => a.id !== bot.id && a.state === 'downed');
    const leader = downed || [...this.players.values()].find((a) => !a.isBot && a.state === 'alive');

    let nearestZ = null;
    let minD = 12;
    for (const z of this.zombies.values()) {
      const d = dist2D(bot.x, bot.z, z.x, z.z);
      if (d < minD) { minD = d; nearestZ = z; }
    }

    bot.input.interact = false;
    bot.input.sprint = false;
    bot.input.moveX = 0;
    bot.input.moveZ = 0;

    if (downed && dist2D(bot.x, bot.z, downed.x, downed.z) <= CONFIG.SURVIVAL.REVIVE_RANGE) {
      bot.input.interact = true;
      return;
    }

    if (nearestZ && minD < 3.0) {
      bot.input.yaw = Math.atan2(-(nearestZ.x - bot.x), -(nearestZ.z - bot.z));
      this._performMelee(bot, [(nearestZ.x - bot.x) / minD, 0, (nearestZ.z - bot.z) / minD]);
      return;
    }
    if (nearestZ && minD > 5.0 && minD < 15.0 && bot.ammo > 0 && bot.attackCd <= 0 &&
        (nearestZ.type === 'archer' || nearestZ.type === 'alchemist' || nearestZ.type === 'monk')) {
      const dx = nearestZ.x - bot.x, dz = nearestZ.z - bot.z;
      bot.input.yaw = Math.atan2(-dx, -dz);
      this._performRanged(bot, [bot.x, bot.y + 0.6, bot.z], [dx / minD, 0.04, dz / minD], Date.now(), 0.9, 1.0);
      return;
    }

    const target = downed || (nearestZ && minD < 8 ? nearestZ : leader);
    if (target) {
      // WHY: Боты-союзники используют тот же BFS портал-граф (с allowSafe=true), чтобы не застревать в комнатах и коридорах
      let gx = target.x, gz = target.z;
      if (this.map.rooms) {
        const bRoom = this._roomAt(this.map, bot.x, bot.z);
        const tRoom = this._roomAt(this.map, target.x, target.z);
        if (bRoom && tRoom && bRoom !== tRoom) {
          if (!bot._path || this.serverTime - (bot._pathT || 0) > 0.5) {
            bot._path = this._findPath(this.map, bRoom, tRoom, true);
            bot._pathT = this.serverTime;
          }
          if (bot._path && bot._path.length >= 2) {
            const curR = this.map.rooms.find((r) => r.id === bRoom);
            const portal = curR?.doors.find((dr) => dr.toRoomId === bot._path[1]);
            if (portal) {
              gx = portal.x; gz = portal.z;
              if (Math.hypot(gx - bot.x, gz - bot.z) < 1.5) bot._path.shift();
            }
          }
        }
      }
      const dx = gx - bot.x;
      const dz = gz - bot.z;
      const d = Math.hypot(dx, dz);
      if (d > (downed ? 1.5 : 2.6)) {
        bot.input.yaw = Math.atan2(-dx, -dz);
        bot.input.moveZ = 1;
      }
    }
  }

  _updateZombie(z, dt) {
    const rb = this.physics.bodies.get(z.id);
    if (!rb) return;
    const cfg = CONFIG.ZOMBIES[z.type];

    z.attackCd = Math.max(0, z.attackCd - dt);
    z.specialCd = Math.max(0, z.specialCd - dt);

    if (z.burning > 0) {
      z.burning -= dt;
      // WHY: Тикаем урон от огня раз в 0.5 с целым числом (8), убирая 60 Гц спам дробей 0.26666666666666666
      z.fireTickAccum = (z.fireTickAccum || 0) + dt;
      if (z.fireTickAccum >= 0.5) {
        z.fireTickAccum -= 0.5;
        this._damageZombie(z, Math.round(CONFIG.SURVIVAL.FIRE_DPS * 0.5), null);
        if (z.hp <= 0) return;
      }
    } else {
      z.fireTickAccum = 0;
    }
    if (z.stunned > 0) {
      z.stunned -= dt;
      rb.setLinvel({ x: 0, y: rb.linvel().y, z: 0 }, true);
      return;
    }

    let target = null;
    let bestD = Infinity;
    for (const p of this.players.values()) {
      if (p.state === 'dead') continue;
      const d = dist2D(z.x, z.z, p.x, p.z);
      if (d < bestD) { bestD = d; target = p; }
    }
    if (!target) return;
    z.targetId = target.id;

    // WHY: SP-1/SP-2: изолированные state-machine для Tank (executioner) и Witch (monk)
    if (z.type === 'executioner') { this._updateZombieExecutioner(z, dt, target, rb); return; }
    if (z.type === 'monk') { this._updateZombieMonk(z, dt, target, rb); return; }

    const dx = target.x - z.x;
    const dz = target.z - z.z;
    const dist = Math.hypot(dx, dz) || 1;
    const nx = dx / dist;
    const nz = dz / dist;
    z.yaw = Math.atan2(-nx, -nz);

    if (z.type === 'knight' || z.type === 'executioner') {
      for (const door of this.physics.doors.values()) {
        if (door.alive && !door.open && dist2D(z.x, z.z, door.baseX, door.baseZ) < 2.6 && z.attackCd <= 0) {
          z.attackCd = cfg.attackCooldown;
          const res = this.physics.damageDoor(door.id, cfg.doorDmg);
          if (res) this.broadcastEvent({ kind: 'break', target: 'door', ...res });
          return;
        }
      }
    }

    // WHY: Узнаваемые аудио-телеграфы особых заражённых (колокол монаха, тяжёлые шаги Палача)
    z._cueCd = Math.max(0, (z._cueCd || 0) - dt);
    if (z.type === 'monk' && dist < 24 && z._cueCd <= 0) {
      z._cueCd = 6.5;
      this.broadcastEvent({ kind: 'sound', sound: 'monk_chant', x: z.x, y: z.y, z: z.z });
    } else if (z.type === 'executioner' && dist < 26 && z._cueCd <= 0) {
      z._cueCd = 2.4;
      this.broadcastEvent({ kind: 'sound', sound: 'boss_step', x: z.x, y: z.y, z: z.z });
    }

    if (z.type === 'alchemist') {
      if (dist <= cfg.attackRange && z.attackCd <= 0) {
        const los = this.physics.raycastStatic({ x: z.x, y: z.y + 0.9, z: z.z }, { x: nx, y: 0, z: nz }, dist - 0.6, rb);
        if (!los || los.meta.type === 'player') {
          z.attackCd = cfg.attackCooldown;
          const id = `proj_${this.nextEntityId++}`;
          const speed = Math.min(18, Math.max(10, dist * 1.15));
          this.projectiles.set(id, {
            id, kind: 'acid_flask', ownerId: z.id, fromZombie: true, isThrowable: true, acid: true,
            x: z.x, y: z.y + 1.1, z: z.z, vx: nx * speed, vy: 5.5, vz: nz * speed,
            gravity: 12.0, damage: cfg.damage, ttl: 3.0
          });
          this.broadcastEvent({ kind: 'sound', sound: 'throw', x: z.x, y: z.y, z: z.z });
        }
      }
      const moveSign = dist > cfg.preferredDist ? 1 : dist < 7 ? -0.6 : 0;
      rb.setLinvel({ x: nx * cfg.speed * moveSign, y: rb.linvel().y, z: nz * cfg.speed * moveSign }, true);
      return;
    }

    if (z.type === 'archer') {
      if (dist <= cfg.attackRange && z.attackCd <= 0) {
        const los = this.physics.raycastStatic({ x: z.x, y: z.y + 0.9, z: z.z }, { x: nx, y: 0, z: nz }, dist - 0.6, rb);
        if (!los || los.meta.type === 'player') {
          z.attackCd = cfg.attackCooldown;
          const id = `proj_${this.nextEntityId++}`;
          this.projectiles.set(id, {
            id, kind: 'bone_arrow', ownerId: z.id, fromZombie: true,
            x: z.x, y: z.y + 0.8, z: z.z, vx: nx * 22, vy: 2.0, vz: nz * 22,
            gravity: 9.8, damage: cfg.damage, ttl: 3.5
          });
          this.broadcastEvent({ kind: 'sound', sound: 'bow', x: z.x, y: z.y, z: z.z });
        }
      }
      const moveSign = dist > cfg.preferredDist ? 1 : dist < 9 ? -0.6 : 0;
      rb.setLinvel({ x: nx * cfg.speed * moveSign, y: rb.linvel().y, z: nz * cfg.speed * moveSign }, true);
      return;
    }

    if (z.type === 'monk') {
      if (z.grabbingPlayerId) {
        const gp = this.players.get(z.grabbingPlayerId);
        if (!gp || gp.state === 'dead') {
          z.grabbingPlayerId = null;
        } else {
          rb.setLinvel({ x: 0, y: rb.linvel().y, z: 0 }, true);
          if (dist2D(z.x, z.z, gp.x, gp.z) < 2.3 && z.attackCd <= 0) {
            z.attackCd = cfg.attackCooldown;
            this._damagePlayer(gp, cfg.damage);
          }
          return;
        }
      } else if (dist <= cfg.grabRange && dist > 3.5 && z.specialCd <= 0 && !target.grabbedBy) {
        z.specialCd = cfg.grabCooldown;
        z.grabbingPlayerId = target.id;
        target.grabbedBy = z.id;
        this.broadcastEvent({ kind: 'sound', sound: 'monk', x: z.x, y: z.y, z: z.z });
        return;
      }
    }

    let speed = cfg.speed;
    if (z.type === 'pitchfork' && dist < 8.5 && dist > 2.5 && z.specialCd <= 0) {
      speed = cfg.lungeSpeed;
      z.specialCd = cfg.lungeCooldown;
    }

    // Замах перед ударом (0.36 с): игрок успевает увернуться перекатом, отойти или парировать щитом
    if (z.windup > 0) {
      rb.setLinvel({ x: 0, y: rb.linvel().y, z: 0 }, true);
      z.windup -= dt;
      if (z.windup <= 0) {
        z.attackCd = cfg.attackCooldown;
        if (dist <= cfg.attackRange + 0.55) {
          const kb = cfg.knockback ? { x: nx * cfg.knockback, z: nz * cfg.knockback } : null;
          this._damagePlayer(target, cfg.damage, kb);
        }
      }
      return;
    }

    if (dist <= cfg.attackRange) {
      rb.setLinvel({ x: 0, y: rb.linvel().y, z: 0 }, true);
      if (z.attackCd <= 0) {
        const wallCheck = this.physics.raycastStatic({ x: z.x, y: z.y + 0.5, z: z.z }, { x: nx, y: 0, z: nz }, dist - 0.3, rb);
        if (!wallCheck || wallCheck.meta.type === 'player') {
          z.windup = 0.36;
          this.broadcastEvent({ kind: 'sound', sound: 'zombie_attack', x: z.x, y: z.y, z: z.z, zombieType: z.type });
        }
      }
    } else {
      // Разделение толпы (boids separation) + обход препятствий, чтобы зомби не слипались и не упирались в стены
      let sepX = 0, sepZ = 0;
      for (const other of this.zombies.values()) {
        if (other.id === z.id) continue;
        const odx = z.x - other.x, odz = z.z - other.z;
        const od = Math.hypot(odx, odz);
        const minSep = z.radius + other.radius + 0.45;
        if (od > 0.01 && od < minSep) {
          const push = (minSep - od) / minSep;
          sepX += (odx / od) * push * 2.2;
          sepZ += (odz / od) * push * 2.2;
        }
      }

      // WHY: L2.3/L2.4: навигация по портал-графу комнат (BFS, кеш 0.5 с) и запрет входа в safe rooms
      let goalX = target.x, goalZ = target.z;
      if (this.map.rooms) {
        const zRoomId = this._roomAt(this.map, z.x, z.z) || z._currentRoom;
        const tRoomId = this._roomAt(this.map, target.x, target.z);
        if (zRoomId) z._currentRoom = zRoomId;
        const tRoom = tRoomId ? this.map.rooms.find((r) => r.id === tRoomId) : null;

        if (tRoom && tRoom.type === 'safe') {
          // Игрок в безопасной комнате — зомби топчется снаружи и не заходит
          rb.setLinvel({ x: rb.linvel().x * 0.85, y: rb.linvel().y, z: rb.linvel().z * 0.85 }, true);
          return;
        }

        if (zRoomId && tRoomId && zRoomId !== tRoomId) {
          if (!z._path || this.serverTime - (z._pathT || 0) > 0.5) {
            z._path = this._findPath(this.map, zRoomId, tRoomId);
            z._pathT = this.serverTime;
          }
          if (z._path && z._path.length >= 2) {
            const nextRoomId = z._path[1];
            const curR = this.map.rooms.find((r) => r.id === zRoomId);
            const portal = curR?.doors.find((d) => d.toRoomId === nextRoomId);
            if (portal) {
              goalX = portal.x;
              goalZ = portal.z;
              if (Math.hypot(goalX - z.x, goalZ - z.z) < 1.5) {
                z._currentRoom = nextRoomId;
                z._path.shift();
              }
            } else {
              z._path = null;
            }
          }
        }
      }

      const gdx = goalX - z.x, gdz = goalZ - z.z;
      const gDist = Math.hypot(gdx, gdz) || 1;
      const gnx = gdx / gDist, gnz = gdz / gDist;

      let moveX = gnx + sepX;
      let moveZ = gnz + sepZ;
      const ahead = this.physics.raycastStatic({ x: z.x, y: z.y + 0.4, z: z.z }, { x: gnx, y: 0, z: gnz }, z.radius + 1.15, rb);
      if (ahead && ahead.meta.type === 'wall') {
        moveX += -gnz * z.steerDir * 1.8;
        moveZ += gnx * z.steerDir * 1.8;
      }
      const mLen = Math.hypot(moveX, moveZ) || 1;
      z.yaw = Math.atan2(-(moveX / mLen), -(moveZ / mLen));
      rb.setLinvel({ x: (moveX / mLen) * speed, y: rb.linvel().y, z: (moveZ / mLen) * speed }, true);

      // WHY: L2.5: страховка от застревания в стене — мягко выталкиваем зомби к центру текущей комнаты
      if (this.map.grid && z._currentRoom) {
        const gc = Math.floor((z.x - this.map.grid.originX) / this.map.grid.cellSize);
        const gr = Math.floor((z.z - this.map.grid.originZ) / this.map.grid.cellSize);
        const inG = gc >= 0 && gc < this.map.grid.cols && gr >= 0 && gr < this.map.grid.rows;
        if (!inG || this.map.grid.tiles[gr * this.map.grid.cols + gc] === 0) {
          const curRoom = this.map.rooms.find((r) => r.id === z._currentRoom);
          if (curRoom) {
            const pdx = curRoom.centerX - z.x, pdz = curRoom.centerZ - z.z;
            const pd = Math.hypot(pdx, pdz) || 1;
            rb.setTranslation({ x: z.x + (pdx / pd) * 0.12, y: z.y, z: z.z + (pdz / pd) * 0.12 }, true);
          }
        }
      }
    }
  }

  // WHY: SP-1: Tank (executioner) — 900 HP, мощный knockback-удар, метание камня каждые 6 с, ярость < 30% HP
  _updateZombieExecutioner(z, dt, target, rb) {
    const cfg = CONFIG.ZOMBIES.executioner;
    const dx = target.x - z.x, dz = target.z - z.z;
    const dist = Math.hypot(dx, dz) || 1;
    const nx = dx / dist, nz = dz / dist;
    z.yaw = Math.atan2(-nx, -nz);

    const enraged = z.hp < z.maxHp * cfg.rageHpThreshold;
    const speed = cfg.speed * (enraged ? cfg.rageSpeedMult : 1);
    const dmg = Math.round(cfg.damage * (enraged ? cfg.rageDamageMult : 1));

    if (enraged && !z._enragedBcast) {
      z._enragedBcast = true;
      this.broadcastEvent({ kind: 'tank_enrage', x: z.x, y: z.y, z: z.z });
    }

    z._cueCd = Math.max(0, (z._cueCd || 0) - dt);
    if (dist < 26 && z._cueCd <= 0) {
      z._cueCd = 2.4;
      this.broadcastEvent({ kind: 'sound', sound: 'boss_step', x: z.x, y: z.y, z: z.z });
    }

    if (dist <= cfg.meleeRange) {
      rb.setLinvel({ x: 0, y: rb.linvel().y, z: 0 }, true);
      if (this.serverTime - (z._lastAttack || 0) > cfg.attackCooldown) {
        z._lastAttack = this.serverTime;
        this._damagePlayer(target, dmg, { x: nx * 8, z: nz * 8 });
        target.vel.x += nx * 8;
        target.vel.z += nz * 8;
        this.broadcastEvent({ kind: 'tank_hit', x: z.x, y: z.y, z: z.z, targetId: target.id });
      }
    } else {
      rb.setLinvel({ x: nx * speed, y: rb.linvel().y, z: nz * speed }, true);
    }

    const canThrow = this.serverTime - (z._lastThrow || 0) > cfg.throwInterval;
    const inThrowRange = dist > cfg.meleeRange + 1.0 && dist < cfg.throwRange;
    if (canThrow && inThrowRange) {
      if (!z._throwWindup) {
        z._throwWindup = this.serverTime;
      } else if (this.serverTime - z._throwWindup > 0.4) {
        z._throwWindup = 0;
        z._lastThrow = this.serverTime;
        this._spawnTankRock(z.x, z.y + 1.5, z.z, nx * cfg.throwSpeed, 4.0, nz * cfg.throwSpeed, cfg.throwDamage, z.id);
        this.broadcastEvent({ kind: 'tank_throw', x: z.x, y: z.y + 1.5, z: z.z });
      }
    } else {
      z._throwWindup = 0;
    }
  }

  _spawnTankRock(x, y, z, vx, vy, vz, damage, ownerId) {
    const id = `proj_${this.nextEntityId++}`;
    this.projectiles.set(id, {
      id, kind: 'tank_rock', ownerId, fromZombie: true, isThrowable: true, isTankRock: true,
      x, y, z, vx, vy, vz, gravity: 11.5, damage, radius: 2.2, ttl: 4.0
    });
  }

  _witchEnrage(z, playerId) {
    z._witchState = 'enraged';
    z._witchTarget = playerId;
    z._witchEnragedAt = this.serverTime;
    this.broadcastEvent({ kind: 'witch_enrage', x: z.x, y: z.y, z: z.z });
  }

  // WHY: SP-2: Witch (monk) — пассивна до приближения (< 6 м) или прямого попадания, затем berserk без отбрасывания
  _updateZombieMonk(z, dt, target, rb) {
    const cfg = CONFIG.ZOMBIES.monk;
    if (z._witchState === undefined) z._witchState = 'passive';

    if (z._witchState === 'passive') {
      rb.setLinvel({ x: 0, y: rb.linvel().y, z: 0 }, true);
      for (const p of this.players.values()) {
        if (p.state !== 'alive') continue;
        if (dist2D(p.x, p.z, z.x, z.z) < cfg.triggerRadius) {
          this._witchEnrage(z, p.id);
          break;
        }
      }
      return;
    }

    if (z._witchState === 'enraged') {
      const pt = this.players.get(z._witchTarget);
      if (!pt || pt.state !== 'alive') {
        z._witchState = 'fading';
        z._witchFadeAt = this.serverTime;
        return;
      }
      const dx = pt.x - z.x, dz = pt.z - z.z;
      const dist = Math.hypot(dx, dz) || 1;
      const nx = dx / dist, nz = dz / dist;
      z.yaw = Math.atan2(-nx, -nz);
      if (dist > cfg.meleeRange) {
        rb.setLinvel({ x: nx * cfg.berserkSpeed, y: rb.linvel().y, z: nz * cfg.berserkSpeed }, true);
      } else {
        rb.setLinvel({ x: 0, y: rb.linvel().y, z: 0 }, true);
        if (this.serverTime - (z._lastAttack || 0) > cfg.attackCooldown) {
          z._lastAttack = this.serverTime;
          this._damagePlayer(pt, cfg.berserkDamage);
        }
      }
      return;
    }

    if (z._witchState === 'fading') {
      rb.setLinvel({ x: 0, y: rb.linvel().y, z: 0 }, true);
      if (this.serverTime - z._witchFadeAt > cfg.triggeredFadeS) {
        // WHY: БЛОК 3: уведомляем клиент о fading-исчезновении Ведьмы перед удалением
        this.broadcastEvent({ kind: 'witch_death', x: z.x, y: z.y, z: z.z, fading: true });
        this.physics.removeBody(z.id);
        this.zombies.delete(z.id);
      }
    }
  }

  _updateProjectiles(dt) {
    for (const [id, pr] of this.projectiles.entries()) {
      pr.ttl -= dt;
      pr.vy -= pr.gravity * dt;
      const nx = pr.x + pr.vx * dt;
      const ny = pr.y + pr.vy * dt;
      const nz = pr.z + pr.vz * dt;

      let hit = ny <= 0.15;

      // Проверка столкновения снаряда со стенами/домами/закрытыми дверями
      if (!hit) {
        const segDx = nx - pr.x, segDy = ny - pr.y, segDz = nz - pr.z;
        const segLen = Math.hypot(segDx, segDy, segDz);
        if (segLen > 0.01) {
          const wallHit = this.physics.raycastStatic(
            { x: pr.x, y: pr.y, z: pr.z },
            { x: segDx / segLen, y: segDy / segLen, z: segDz / segLen },
            segLen
          );
          const isArrowProj = pr.kind === 'bow' || pr.kind === 'arrow' || pr.kind === 'fire_arrow' || pr.kind === 'bone_arrow' || pr.kind === 'bolt' || pr.kind === 'crossbow';
          const stuckKind = pr.kind === 'bow' ? 'arrow' : pr.kind === 'crossbow' ? 'bolt' : pr.kind;
          if (wallHit && (wallHit.meta.type === 'wall' || wallHit.meta.type === 'door')) {
            if (isArrowProj) {
              const n = wallHit.normal || { x: -segDx / segLen, y: -segDy / segLen, z: -segDz / segLen };
              this.broadcastEvent({
                kind: 'arrow_stuck', projKind: stuckKind, x: wallHit.x, y: wallHit.y, z: wallHit.z,
                nx: n.x, ny: n.y, nz: n.z, targetType: 'wall', targetId: null, bone: null,
                ttl: stuckKind === 'fire_arrow' ? 6000 : 10000
              });
            }
            // WHY: БЛОК 2: фиксируем точку удара на лицевой стороне стены, чтобы AoE камня Tank не пробивал укрытия
            pr._hitPos = { x: wallHit.x - (segDx / segLen) * 0.15, y: wallHit.y, z: wallHit.z - (segDz / segLen) * 0.15 };
            hit = true;
          } else if (!pr.fromZombie || pr.isTankRock) {
            const propHit = this.physics.raycastProps({ x: pr.x, y: pr.y, z: pr.z }, { x: nx, y: ny, z: nz });
            if (propHit) {
              const wp = CONFIG.RANGED_WEAPONS[pr.kind];
              const pDmg = (wp ? wp.damage : pr.damage || 25) * (pr.dmgScale || 1.0);
              const broken = this._damageProp(propHit.propId, pDmg, propHit.x, propHit.y, propHit.z, {
                playerId: pr.ownerId,
                impulse: { x: segDx / segLen * 8, y: 1.5, z: segDz / segLen * 8 }
              });
              if (isArrowProj && !broken) {
                this.broadcastEvent({
                  kind: 'arrow_stuck', projKind: stuckKind, x: propHit.x, y: propHit.y, z: propHit.z,
                  nx: -segDx / segLen, ny: -segDy / segLen, nz: -segDz / segLen,
                  targetType: 'prop', targetId: propHit.propId, bone: null,
                  ttl: stuckKind === 'fire_arrow' ? 6000 : 10000
                });
              }
              hit = true;
            }
          }
        }
      }

      if (!hit) {
        if (pr.fromZombie) {
          for (const p of this.players.values()) {
            if (p.state !== 'dead' && dist3D(nx, ny, nz, p.x, p.y + 0.4, p.z) < 0.75) {
              this._damagePlayer(p, pr.damage);
              hit = true;
              break;
            }
          }
        } else {
          for (const z of this.zombies.values()) {
            if (dist3D(nx, ny, nz, z.x, z.y + 0.4, z.z) < z.radius + 0.45) {
              const isHead = ny > z.y + 0.55;
              const dmg = pr.isThrowable
                ? pr.damage
                : Math.round(calcRangedDamage(pr.kind, pr.ownerCls, CONFIG.ZOMBIES[z.type].armor, isHead) * (pr.dmgScale || 1));
              this._damageZombie(z, dmg, pr.ownerId, null, isHead);
              if (pr.fire) z.burning = CONFIG.SURVIVAL.FIRE_DURATION;
              if (pr.stun) z.stunned = Math.max(z.stunned, pr.stun);
              const isArrowProj = pr.kind === 'bow' || pr.kind === 'arrow' || pr.kind === 'fire_arrow' || pr.kind === 'bone_arrow' || pr.kind === 'bolt';
              if (isArrowProj && z.hp > 0) {
                const vLen = Math.hypot(pr.vx, pr.vy, pr.vz) || 1;
                const stuckKind = pr.kind === 'bow' ? 'arrow' : pr.kind;
                this.broadcastEvent({
                  kind: 'arrow_stuck', projKind: stuckKind, x: nx, y: ny, z: nz,
                  nx: -pr.vx / vLen, ny: -pr.vy / vLen, nz: -pr.vz / vLen,
                  targetType: 'zombie', targetId: z.id, bone: isHead ? 'head' : 'torso',
                  ttl: stuckKind === 'fire_arrow' ? 6000 : 10000
                });
              }
              hit = true;
              break;
            }
          }
        }
      }

      if (pr._hitPos) { pr.x = pr._hitPos.x; pr.y = pr._hitPos.y; pr.z = pr._hitPos.z; } else { pr.x = nx; pr.y = ny; pr.z = nz; }

      if (hit || pr.ttl <= 0) {
        if (pr.isThrowable || pr.fire) this._resolveAreaImpact(pr);
        this.projectiles.delete(id);
      }
    }
  }

  _resolveAreaImpact(pr) {
    if (pr.isTankRock) {
      for (const pl of this.players.values()) {
        const d = dist2D(pr.x, pr.z, pl.x, pl.z);
        if (pl.state === 'alive' && d <= (pr.radius || 2.2)) {
          if (d > 0.35) {
            const los = this.physics.raycastStatic({ x: pr.x, y: Math.max(0.6, pr.y), z: pr.z }, { x: (pl.x - pr.x) / d, y: 0, z: (pl.z - pr.z) / d }, d - 0.25);
            if (los && los.meta.type === 'wall') continue;
          }
          this._damagePlayer(pl, pr.damage);
        }
      }
      this.broadcastEvent({ kind: 'tank_hit', x: pr.x, y: pr.y, z: pr.z });
      return;
    }
    if (pr.acid) {
      const fid = `fire_${this.nextEntityId++}`;
      this.fires.set(fid, { id: fid, x: pr.x, y: 0.08, z: pr.z, r: 3.0, burning: false, acid: true, ttl: 7.5, tickAccum: 0 });
      this.broadcastEvent({ kind: 'sound', sound: 'alchemist_throw', x: pr.x, y: pr.y, z: pr.z });
      return;
    }
    if (pr.oil) {
      const fid = `fire_${this.nextEntityId++}`;
      this.fires.set(fid, { id: fid, x: pr.x, y: 0.08, z: pr.z, r: CONFIG.SURVIVAL.OIL_RADIUS, burning: false, ttl: 25.0 });
      this.broadcastEvent({ kind: 'sound', sound: 'oil', x: pr.x, y: pr.y, z: pr.z });
      return;
    }

    if (pr.fire) {
      let ignitedOil = false;
      for (const f of this.fires.values()) {
        if (dist2D(pr.x, pr.z, f.x, f.z) <= f.r + 2.0) {
          f.burning = true;
          f.ttl = CONFIG.SURVIVAL.OIL_BURN_DURATION;
          ignitedOil = true;
        }
      }
      if (!ignitedOil) {
        const fid = `fire_${this.nextEntityId++}`;
        this.fires.set(fid, { id: fid, x: pr.x, y: 0.08, z: pr.z, r: 2.2, burning: true, ttl: 5.5 });
      }
      this.broadcastEvent({ kind: 'sound', sound: 'fire', x: pr.x, y: pr.y, z: pr.z });
    }

    if (pr.stun && pr.radius) {
      for (const z of this.zombies.values()) {
        if (dist2D(pr.x, pr.z, z.x, z.z) <= pr.radius + z.radius) {
          z.stunned = Math.max(z.stunned, pr.stun);
          this._damageZombie(z, pr.damage, pr.ownerId);
        }
      }
    }
  }

  _updateFires(dt) {
    for (const [id, f] of this.fires.entries()) {
      f.ttl -= dt;
      if (f.acid) {
        f.tickAccum = (f.tickAccum || 0) + dt;
        if (f.tickAccum >= 0.6) {
          f.tickAccum -= 0.6;
          for (const pl of this.players.values()) {
            if (pl.state === 'alive' && dist2D(f.x, f.z, pl.x, pl.z) <= f.r) {
              this._damagePlayer(pl, 8);
            }
          }
        }
      } else if (f.burning) {
        for (const z of this.zombies.values()) {
          if (dist2D(f.x, f.z, z.x, z.z) <= f.r) {
            z.burning = Math.max(z.burning, 2.0);
          }
        }
      }
      if (f.ttl <= 0) this.fires.delete(id);
    }
  }

  _updateInteractives(dt) {
    for (const inter of this.interactives.values()) {
      if (inter.kind === 'drawbridge' && inter.state === 'lowering') {
        inter.progress = Math.min(1, inter.progress + dt * 0.14);
        if (inter.progress >= 1) {
          inter.state = 'lowered';
          this.physics.lowerDrawbridge();
          this.io.to(this.code).emit(MSG.CHAT_BROADCAST, { sender: 'СИСТЕМА', text: 'Мост опущен! Вперёд к замку!' });
        }
      }
    }
  }

  _getHistoryAt(targetTime) {
    if (this.history.length === 0) return null;
    let closest = this.history[this.history.length - 1];
    for (let i = this.history.length - 1; i >= 0; i--) {
      if (this.history[i].t <= targetTime) { closest = this.history[i]; break; }
    }
    return closest.zombies;
  }

  _raySphere(o, d, c, r) {
    const ox = o.x - c.x, oy = o.y - c.y, oz = o.z - c.z;
    const b = ox * d.x + oy * d.y + oz * d.z;
    const cc = ox * ox + oy * oy + oz * oz - r * r;
    const disc = b * b - cc;
    if (disc < 0) return null;
    const t = -b - Math.sqrt(disc);
    return t >= 0 ? t : null;
  }

  _updateArenaWaves(dt) {
    if (this.zombies.size > 0) return;
    this.arenaWaveCooldown -= dt;
    if (this.arenaWaveCooldown > 0) return;
    const wave = this.arenaWave;
    const count = Math.min(CONFIG.DIRECTOR.MAX_ACTIVE_ZOMBIES, 5 + wave * 3);
    const spawners = this.map.zombieSpawners || [{ x: 0, y: 1.1, z: 5 }];
    for (let i = 0; i < count; i++) {
      const sp = spawners[i % spawners.length];
      const zType = this.director.pickZombieType(Math.min(3, Math.floor(wave / 2)));
      this.spawnZombie(zType, sp.x + (Math.random() - 0.5) * 3, sp.y, sp.z + (Math.random() - 0.5) * 3);
    }
    if (wave % 5 === 0) {
      const sp = spawners[0];
      this.spawnZombie('executioner', sp.x, sp.y, sp.z);
      this.broadcastEvent({ kind: 'horde', title: `ВОЛНА ${wave} · ПАЛАЧ НА АРЕНЕ!`, boss: true });
    } else {
      this.broadcastEvent({ kind: 'horde', title: `ВОЛНА ${wave} НАЧАЛАСЬ!`, boss: false });
    }
    if (wave > 1) {
      for (const p of this.players.values()) {
        if (p.state === 'dead') { p.state = 'alive'; p.hp = Math.round(p.maxHp * 0.7); }
        p.gold = (p.gold || 0) + 45;
        p.ammo = CONFIG.RANGED_WEAPONS[p.ranged].ammoMax;
        p.cons.medkit = Math.min(2, (p.cons.medkit || 0) + 1);
      }
    }
    this.arenaWave += 1;
    this.arenaWaveCooldown = 5.0;
  }

  getSegmentAtZ(z) {
    for (const seg of this.map.segments) {
      if (z <= seg.safeEndZ) return seg.index;
    }
    return this.map.segments.length - 1;
  }

  _broadcastSnapshot() {
    const snap = {
      t: this.serverTime,
      phase: this.phase,
      checkpoint: this.checkpointSegment,
      evacActive: this.evacActive,
      evacTimer: Math.ceil(this.evacTimer),
      directorState: this.director.state,
      gameMode: this.gameMode,
      arenaWave: Math.max(1, this.arenaWave - 1),
      players: [...this.players.values()].map((p) => ({
        id: p.id, name: p.name, cls: p.cls, isBot: p.isBot,
        x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2), yaw: +p.yaw.toFixed(2),
        hp: Math.ceil(p.hp), maxHp: p.maxHp, stam: Math.round(p.stamina),
        state: p.state, reviveProg: +p.reviveProg.toFixed(2),
        melee: p.melee, ranged: p.ranged, ammo: p.ammo, cons: p.cons,
        ackSeq: p.ackSeq, blocking: p.blocking, rolling: p.rolling, grabbedBy: p.grabbedBy, gold: p.gold, heldPropId: p.heldPropId || null, roomId: p.roomId || null, roomBiome: (this.map.rooms?.find((rm) => rm.id === p.roomId)?.biome || 'village'),
        vx: Math.round((p.vel?.x || 0) * 100) / 100,
        vy: Math.round((p.vel?.y || 0) * 100) / 100,
        vz: Math.round((p.vel?.z || 0) * 100) / 100,
        onGround: p.onGround !== false,
        jumpAck: p.jumpAckSeq || 0,
        abilityCd: Math.ceil(p.abilityCd || 0)
      })),
      zombies: [...this.zombies.values()].map((z) => ({
        id: z.id, type: z.type, x: +z.x.toFixed(2), y: +z.y.toFixed(2), z: +z.z.toFixed(2),
        yaw: +z.yaw.toFixed(2), hp: Math.ceil(z.hp), maxHp: z.maxHp,
        burning: z.burning > 0, stunned: z.stunned > 0, grabbing: z.grabbingPlayerId || null, witchState: z._witchState || null,
        // WHY: Math.round(x*100)/100 — чистая арифметика без аллокации строк на 20 Гц
        attackWindup: z.windup > 0 ? Math.round(Math.min(1, 1 - z.windup / 0.36) * 100) / 100 : 0
      })),
      doors: [...this.physics.doors.values()].map((d) => ({
        id: d.id, hp: Math.ceil(d.hp), maxHp: d.maxHp, stage: d.stage,
        angle: +d.angle.toFixed(2), alive: d.alive, locked: !!d.locked
      })),
      props: [...this.physics.props.values()].map((pr) => {
        if (!pr.alive) return { id: pr.id, alive: false };
        if (!pr.body) {
          return { id: pr.id, kind: pr.kind, alive: true, x: pr.x, y: pr.y, z: pr.z, qx: 0, qy: 0, qz: 0, qw: 1 };
        }
        const pos = pr.body.translation();
        const rot = pr.body.rotation();
        const out = {
          id: pr.id, kind: pr.kind, alive: true,
          x: +pos.x.toFixed(2), y: +pos.y.toFixed(2), z: +pos.z.toFixed(2),
          qx: +rot.x.toFixed(2), qy: +rot.y.toFixed(2), qz: +rot.z.toFixed(2), qw: +rot.w.toFixed(2)
        };
        if (pr.kind === 'barricade') { out.hp = Math.ceil(pr.hp); out.maxHp = pr.maxHp || 280; }
        return out;
      }),
      projectiles: [...this.projectiles.values()].map((pr) => ({
        id: pr.id, kind: pr.kind,
        x: +pr.x.toFixed(2), y: +pr.y.toFixed(2), z: +pr.z.toFixed(2),
        vx: +pr.vx.toFixed(1), vy: +pr.vy.toFixed(1), vz: +pr.vz.toFixed(1)
      })),
      fires: [...this.fires.values()].map((f) => ({
        id: f.id, x: +f.x.toFixed(2), y: f.y, z: +f.z.toFixed(2), r: f.r, burning: f.burning, acid: !!f.acid
      })),
      interactives: [...this.interactives.values()].map((i) => ({
        id: i.id, kind: i.kind, state: i.state, progress: +i.progress.toFixed(2)
      }))
    };
    this.io.to(this.code).emit(MSG.SNAPSHOT, snap);
  }

  _getStats() {
    return [...this.players.values()].map((p) => ({ name: p.name, cls: p.cls, kills: p.kills, headshots: p.headshots, revives: p.revives, bossDmg: p.bossDmg }));
  }

  broadcastRoomState() {
    this.io.to(this.code).emit(MSG.ROOM_STATE, {
      code: this.code, phase: this.phase, hostId: this.hostId, difficulty: this.difficulty, gameMode: this.gameMode,
      players: [...this.players.values()].map((p) => ({
        id: p.id, name: p.name, cls: p.cls, ready: p.ready, isBot: p.isBot
      }))
    });
  }

  broadcastEvent(ev) {
    this.io.to(this.code).emit(MSG.EVENT, ev);
  }

  destroy() {
    if (this.simInterval) clearInterval(this.simInterval);
    if (this.physics) this.physics.dispose();
  }
}
