export const CONFIG = {
  NET: {
    SIM_HZ: 60,
    SNAPSHOT_HZ: 20,
    INTERP_DELAY_MS: 100,
    LAG_COMP_MAX_MS: 200,
    HISTORY_BUFFER_MS: 300,
    MAX_PLAYERS: 4
  },
  PHYSICS: {
    GRAVITY: -22.0,
    PLAYER_RADIUS: 0.42,
    PLAYER_HALF_HEIGHT: 0.65,
    PLAYER_SPEED: 6.4,
    PLAYER_SPRINT_MULT: 1.35,
    PLAYER_CROUCH_MULT: 0.55,
    JUMP_SPEED: 8.2,
    COYOTE_TIME: 0.14,
    JUMP_BUFFER: 0.14,
    ROLL_SPEED: 12.5,
    ROLL_DURATION: 0.38,
    ROLL_COOLDOWN: 0.72,
    ROLL_STAMINA: 16,
    ROLL_IFRAMES: 0.38,
    MAX_STAMINA: 100,
    STAMINA_REGEN: 20,
    BLOCK_STAMINA_DRAIN: 18,
    BLOCK_DAMAGE_REDUCTION: 0.75,
    // WHY: Точные константы Source SDK (HL2/CS) в юнитах/с + масштаб 1 u ≈ 1/60 м
    sv_maxspeed: 320,
    sv_accelerate: 10,
    sv_friction: 4.8,
    sv_stopspeed: 80,
    sv_airaccelerate: 10,
    sv_gravity: 800,
    sv_jumpvelocity: 268,
    sv_maxvelocity: 3500,
    unitToMeter: 1 / 60,
    stepHeight: 0.3
  },
  MAP: {
    SEGMENT_LENGTH: 110,
    CORRIDOR_HALF_WIDTH: 14,
    SAFE_ROOM_LENGTH: 14,
    SEGMENTS: ['village', 'forest', 'bridge', 'castle_port'],
    EVAC_HOLD_SECONDS: 35
  },
  SURVIVAL: {
    BASE_HP: 100,
    DOWNED_HP: 100,
    DOWNED_BLEED_PER_SEC: 3.4,
    REVIVE_TIME: 3.0,
    REVIVE_RANGE: 2.8,
    REVIVE_HP: 40,
    CHECKPOINT_HEAL_RATIO: 0.65,
    MEDKIT_HEAL: 65,
    FIRE_DPS: 16,
    FIRE_DURATION: 5.0,
    OIL_RADIUS: 3.6,
    OIL_BURN_DURATION: 10.0,
    STUN_DURATION: 2.5
  },
  DIRECTOR: {
    TICK_SEC: 1.0,
    HORDE_MIN_INTERVAL: 60,
    HORDE_MAX_INTERVAL: 110,
    NOISE_HORDE_THRESHOLD: 100,
    NOISE_DECAY_PER_SEC: 4.5,
    MAX_ACTIVE_ZOMBIES: 34,
    HORDE_SIZE_BASE: 10,
    AMBIENT_CAP: 12,
    SPAWN_MIN_DIST: 18,
    SPAWN_MAX_DIST: 38
  },
  CLASSES: {
    swordsman: {
      name: 'Мечник',
      maxHpBonus: 30,
      damageReduction: 0.28,
      meleeDmgMult: 1.2,
      meleeRangeMult: 1.0,
      rangedReloadMult: 1.0,
      armorPenBonus: 0.0,
      staminaRegenMult: 1.0,
      startMelee: 'sword',
      startRanged: 'throwing_axe',
      startConsumables: { torch: 2, oil_pot: 1, stone: 2, medkit: 1 },
      hasShield: true,
      ability: { name: 'Боевой клич', cooldown: 20 },
      color: 0x3b6ea5
    },
    spearman: {
      name: 'Копейщик',
      maxHpBonus: 15,
      damageReduction: 0.16,
      meleeDmgMult: 1.1,
      meleeRangeMult: 1.2,
      rangedReloadMult: 1.0,
      armorPenBonus: 0.1,
      staminaRegenMult: 1.2,
      startMelee: 'spear',
      startRanged: 'sling',
      startConsumables: { torch: 1, oil_pot: 1, stone: 3, medkit: 1 },
      hasShield: true,
      ability: { name: 'Прорыв строя', cooldown: 18 },
      color: 0x3f8f5c
    },
    archer: {
      name: 'Лучник',
      maxHpBonus: 0,
      meleeDmgMult: 0.95,
      meleeRangeMult: 1.0,
      rangedReloadMult: 0.8,
      armorPenBonus: 0.05,
      staminaRegenMult: 1.1,
      startMelee: 'axe',
      startRanged: 'bow',
      startConsumables: { torch: 2, oil_pot: 2, stone: 1, medkit: 1 },
      hasShield: false,
      ability: { name: 'Веерный залп', cooldown: 16 },
      color: 0x9c7b38
    },
    crossbowman: {
      name: 'Арбалетчик',
      maxHpBonus: 10,
      meleeDmgMult: 1.0,
      meleeRangeMult: 1.0,
      rangedReloadMult: 0.9,
      armorPenBonus: 0.25,
      staminaRegenMult: 1.0,
      startMelee: 'mace',
      startRanged: 'crossbow',
      startConsumables: { torch: 1, oil_pot: 1, stone: 2, medkit: 2 },
      hasShield: false,
      ability: { name: 'Бронебойный болт', cooldown: 20 },
      color: 0x8f3f4a
    }
  },
  MELEE_WEAPONS: {
    sword: { name: 'Меч', damage: 38, cooldown: 0.38, range: 2.85, arc: 1.45, stamina: 12, armorPen: 0.15, knockback: 3.0, noise: 6 },
    axe: { name: 'Топор', damage: 46, cooldown: 0.62, range: 2.4, arc: 1.25, stamina: 18, armorPen: 0.25, knockback: 4.5, noise: 9 },
    mace: { name: 'Булава', damage: 42, cooldown: 0.58, range: 2.3, arc: 1.15, stamina: 16, armorPen: 0.55, knockback: 6.0, noise: 10 },
    spear: { name: 'Копьё', damage: 32, cooldown: 0.46, range: 3.6, arc: 0.65, stamina: 13, armorPen: 0.35, knockback: 4.0, noise: 6 }
  },
  RANGED_WEAPONS: {
    bow: { name: 'Лук', damage: 56, cooldown: 0.45, reloadTime: 0.9, magSize: 1, ammoMax: 36, spread: 0.012, maxSpread: 0.14, speed: 46, gravity: 11.5, hitscan: false, armorPen: 0.22, noise: 8, fire: false, bowDraw: true, drawTime: 0.95, overholdTime: 2.2 },
    crossbow: { name: 'Арбалет', damage: 72, cooldown: 1.15, reloadTime: 1.4, magSize: 1, ammoMax: 24, spread: 0.006, speed: 90, gravity: 0, hitscan: true, armorPen: 0.45, noise: 22, fire: false },
    sling: { name: 'Праща', damage: 28, cooldown: 0.48, reloadTime: 0.8, magSize: 1, ammoMax: 45, spread: 0.03, speed: 30, gravity: 13.5, hitscan: false, armorPen: 0.1, noise: 7, fire: false, stun: 0.6 },
    throwing_axe: { name: 'Метат. топорик', damage: 52, cooldown: 0.58, reloadTime: 1.0, magSize: 1, ammoMax: 16, spread: 0.02, speed: 26, gravity: 15.0, hitscan: false, armorPen: 0.3, noise: 9, fire: false },
    fire_arrow: { name: 'Огненная стрела', damage: 48, cooldown: 0.55, reloadTime: 1.0, magSize: 1, ammoMax: 16, spread: 0.016, maxSpread: 0.15, speed: 40, gravity: 12.0, hitscan: false, armorPen: 0.2, noise: 14, fire: true, bowDraw: true, drawTime: 1.05, overholdTime: 2.0 }
  },
  THROWABLES: {
    torch: { name: 'Факел', speed: 18, gravity: 15, radius: 2.6, damage: 22, fire: true, noise: 14 },
    oil_pot: { name: 'Горшок с маслом', speed: 17, gravity: 16, radius: 3.6, damage: 10, oil: true, noise: 20 },
    stone: { name: 'Камень', speed: 24, gravity: 14, radius: 1.8, damage: 18, stun: 2.5, noise: 12 },
    medkit: { name: 'Аптечка', heal: 65 }
  },
  ZOMBIES: {
    peasant: {
      name: 'Крестьянин', hp: 60, speed: 3.6, damage: 11, attackRange: 1.7, attackCooldown: 1.1,
      armor: 0.0, radius: 0.42, height: 1.7, doorDmg: 8, score: 10, color: 0x6c7a59, weight: 45
    },
    pitchfork: {
      name: 'Крестьянин с вилами', hp: 75, speed: 4.5, lungeSpeed: 10.5, lungeCooldown: 4.5,
      damage: 16, attackRange: 2.3, attackCooldown: 1.0, armor: 0.05, radius: 0.42, height: 1.75,
      doorDmg: 12, score: 18, color: 0x8b6b43, weight: 22
    },
    knight: {
      name: 'Рыцарь', hp: 220, speed: 3.1, chargeSpeed: 8.5, damage: 24, attackRange: 2.0,
      attackCooldown: 1.35, armor: 0.55, radius: 0.52, height: 1.95, doorDmg: 55, score: 45,
      color: 0x5c6470, weight: 12
    },
    archer: {
      name: 'Лучник-скелет', hp: 70, speed: 3.3, damage: 14, attackRange: 22.0, preferredDist: 16.0,
      attackCooldown: 2.4, armor: 0.1, radius: 0.4, height: 1.75, doorDmg: 6, score: 25,
      color: 0xcbc6b5, weight: 12
    },
    monk: {
      name: 'Ведьма', hp: 500, speed: 0, damage: 0, meleeRange: 1.6, attackRange: 1.6,
      attackCooldown: 0.5, armor: 0.05, radius: 0.44, height: 1.8, doorDmg: 18, score: 80,
      color: 0x5c2c38, weight: 0, hitMaterial: 'flesh', scale: 1.0, isSpecial: true,
      passiveSpeed: 0, berserkSpeed: 6.5, berserkDamage: 35, triggerRadius: 6.0, triggeredFadeS: 8.0
    },
    smoker: {
      name: 'Дым', hp: 400, speed: 3.5, damage: 8, meleeRange: 1.4, attackRange: 1.4,
      attackCooldown: 1.4, armor: 0.05, radius: 0.44, height: 1.8, doorDmg: 8, score: 75,
      color: 0x3a3a3a, weight: 0, hitMaterial: 'flesh', scale: 1.0, isSpecial: true,
      tongueRange: 20.0, tongueDuration: 6.0, tongueDPS: 5, tonguePullSpeed: 8.0
    },
    alchemist: {
      name: 'Чумной алхимик', hp: 85, speed: 3.4, damage: 12, acidDps: 14, attackRange: 16.0, preferredDist: 11.0,
      attackCooldown: 4.5, armor: 0.05, radius: 0.42, height: 1.78, doorDmg: 6, score: 38,
      color: 0x3f8f45, weight: 8
    },
    executioner: {
      name: 'Палач', hp: 900, speed: 2.8, damage: 55, meleeRange: 2.4, attackRange: 2.4, attackCooldown: 1.8,
      armor: 0.35, radius: 0.78, height: 2.55, doorDmg: 120, knockback: 8.0, score: 150,
      color: 0x3b1f1f, weight: 0, hitMaterial: 'metal', scale: 1.4, isSpecial: true,
      rageHpThreshold: 0.3, rageSpeedMult: 1.5, rageDamageMult: 1.3,
      throwInterval: 6.0, throwDamage: 60, throwSpeed: 16, throwRange: 18
    }
  },
  SPECIAL_ZOMBIES: {
    executioner: {
      maxActive: 1, spawnCooldownS: 180, firstSpawnAfterS: 90,
      hudName: 'TANK', hudColor: '#ff3322', sound: 'tank_roar', minimapColor: '#ff0000'
    },
    monk: {
      maxActive: 1, spawnCooldownS: 120, firstSpawnAfterS: 60,
      hudName: 'ВЕДЬМА', hudColor: '#cc33ff', sound: 'witch_cry', minimapColor: '#cc33ff'
    },
    smoker: {
      maxActive: 2, spawnCooldownS: 90, firstSpawnAfterS: 45,
      hudName: 'ДЫМ', hudColor: '#8844ff', sound: 'smoker_cough', minimapColor: '#8844ff'
    }
  },
  DESTRUCTIBLES: {
    door: { hp: 120, stages: [120, 75, 30] },
    barrel: { hp: 35, mass: 25, explosive: false },
    powder_barrel: { hp: 25, mass: 20, explosive: true, radius: 6.5, damage: 165 },
    crate: { hp: 45, mass: 35 },
    fence: { hp: 55, mass: 0 },
    medkit: { hp: 0, mass: 0 },
    weapon_cache: { hp: 0, mass: 0 },
    gold: { hp: 0, mass: 0 },
    brazier: { hp: 15, mass: 0 }
  },
  GRAPHICS: {
    MAX_DPR: 2,
    MAX_ACTIVE_TORCH_LIGHTS: 6,
    AUTO_DOWNGRADE_FPS: 38,
    BLOOD_DECAL_POOL: 180,
    PARTICLE_POOL: 420,
    PRESETS: {
      LOW:    { dpr: 1.0,  shadows: false, shadowSize: 512,  ssao: false, bloom: false, dof: false, grain: 0.0,   godRays: 0.0 },
      MEDIUM: { dpr: 1.25, shadows: true,  shadowSize: 1024, ssao: false, bloom: true,  dof: false, grain: 0.02,  godRays: 0.12 },
      HIGH:   { dpr: 1.5,  shadows: true,  shadowSize: 1024, ssao: true,  bloom: true,  dof: true,  grain: 0.03,  godRays: 0.2 },
      ULTRA:  { dpr: 2.0,  shadows: true,  shadowSize: 2048, ssao: true,  bloom: true,  dof: true,  grain: 0.035, godRays: 0.28 }
    },
    QUALITY_MODE_DEFAULT: 'auto',
    HYSTERESIS: { downFps: 48, downSec: 2.0, upFps: 58, upSec: 5.0, dprLerpSec: 0.4 },
    QUALITY_LADDER: [
      { id: 'godRays',   label: 'ULTRA',  dpr: 2.0,  particleMult: 1.0 },
      { id: 'ssao',      label: 'ULTRA',  dpr: 2.0,  particleMult: 1.0 },
      { id: 'dof',       label: 'HIGH',   dpr: 1.75, particleMult: 1.0 },
      { id: 'bloom',     label: 'HIGH',   dpr: 1.5,  particleMult: 1.0 },
      { id: 'shadows',   label: 'MEDIUM', dpr: 1.5,  particleMult: 0.75 },
      { id: 'dpr',       label: 'MEDIUM', dpr: 1.25, particleMult: 0.5 },
      { id: 'particles', label: 'LOW',    dpr: 1.0,  particleMult: 0.25 },
      { id: 'post',      label: 'LOW',    dpr: 1.0,  particleMult: 0.25 }
    ]
  },
  FEEL: {
    hitStop: {
      light: 60, heavy: 90, dagger: 40, ranged: 40, door: 30, parry: 50,
      lightScale: 0.12, rangedScale: 0.55, parryScale: 0.05,
      recoverMs: 120, repeatWindowMs: 200, repeatFactor: 0.6,
      byWeapon: {
        sword:  { holdMult: 1.0,  scaleMult: 1.0 },
        axe:    { holdMult: 1.35, scaleMult: 0.85 },
        mace:   { holdMult: 1.25, scaleMult: 0.9 },
        spear:  { holdMult: 0.85, scaleMult: 1.1 },
        dagger: { holdMult: 0.6,  scaleMult: 1.2 }
      },
      byMaterial: {
        flesh: { holdMult: 1.0,  scaleMult: 1.0 },
        bone:  { holdMult: 1.2,  scaleMult: 0.9 },
        metal: { holdMult: 0.7,  scaleMult: 1.15 },
        wood:  { holdMult: 0.9,  scaleMult: 1.0 },
        stone: { holdMult: 0.55, scaleMult: 1.2 }
      }
    },
    shake: {
      melee_light:       { intensity: 0.015, freq: 22, decay: 0.15 },
      melee_heavy:       { intensity: 0.04,  freq: 14, decay: 0.35 },
      ranged_shot:       { intensity: 0.008, freq: 30, decay: 0.08 },
      player_hit:        { intensity: 0.05,  freq: 10, decay: 0.5 },
      zombie_death_near: { intensity: 0.02,  freq: 16, decay: 0.2 },
      maxAmplitude: 0.06,
      thirdPersonMult: 0.5
    },
    recoil: {
      sword: { z: 0.11, rotX: 0.26, k: 180, c: 18 },
      axe:   { z: 0.16, rotX: 0.38, k: 150, c: 16 },
      mace:  { z: 0.15, rotX: 0.35, k: 155, c: 16 },
      spear: { z: 0.12, rotX: 0.20, k: 200, c: 20 },
      bow:   { z: 0.14, rotX: 0.18, k: 170, c: 18 }
    },
    fovPunch: { melee_light: 0.7, melee_heavy: 1.2, ranged_shot: -0.8, player_hit: 2.0, recoverMs: 100 }
  },
  AUDIO: {
    MASTER_GAIN: 0.85,
    COMPRESSOR: { threshold: -18, ratio: 3, attack: 0.003, release: 0.25 },
    REVERB_ZONES: {
      village: { dur: 1.4, decay: 2.8, tone: 1.0 },
      forest:  { dur: 1.8, decay: 2.4, tone: 0.7 },
      castle:  { dur: 2.6, decay: 3.2, tone: 1.2 },
      port:    { dur: 2.2, decay: 2.6, tone: 1.1 }
    },
    AMBIENCE_ZONES: {
      village: {
        wind: { gain: 0.018, freq: 380, q: 0.7, lfoHz: 0.08 },
        rare: [
          { kind: 'dog',   minS: 40, maxS: 90 },
          { kind: 'owl',   minS: 30, maxS: 60 },
          { kind: 'creak', minS: 15, maxS: 40 }
        ]
      },
      forest: {
        wind: { gain: 0.022, freq: 900, q: 0.6, lfoHz: 0.12, type: 'highpass' },
        rare: [
          { kind: 'wolves',       minS: 25, maxS: 60 },
          { kind: 'branch_crack', minS: 20, maxS: 50 },
          { kind: 'owl',          minS: 35, maxS: 70 }
        ]
      },
      bridge: {
        wind: { gain: 0.016, freq: 600, q: 0.5, lfoHz: 0.10, type: 'lowpass' },
        rare: [
          { kind: 'water_splash', minS: 10, maxS: 25 },
          { kind: 'chain_creak',  minS: 20, maxS: 40 },
          { kind: 'echo_distant', minS: 40, maxS: 80 }
        ]
      },
      castle_port: {
        wind: { gain: 0.014, freq: 320, q: 0.8, lfoHz: 0.06 },
        sea:  { gain: 0.012, freq: 400, q: 0.4, lfoHz: 0.05, type: 'lowpass' },
        rare: [
          { kind: 'drip',    minS: 8,  maxS: 20 },
          { kind: 'bell',    minS: 60, maxS: 120 },
          { kind: 'seagull', minS: 30, maxS: 60 }
        ]
      }
    },
    AMBIENCE_ZONE_ALIASES: {
      port: 'castle_port',
      castle: 'castle_port'
    },
    MUSIC: { droneBase: 55, droneFifth: 82.5, drumInterval: 0.8 },
    FOOTSTEP_SURFACES: {
      dirt:  { freq: 400, len: 80 },
      grass: { freq: 600, len: 100 },
      wood:  { freq: 250, res: 900, len: 60 },
      stone: { freq: 1200, len: 50 }
    },
    MELEE_HIT: { thudFreq: [80, 120], squelchFreq: [400, 1200], ringByMaterial: { metal: 2400, wood: 800, flesh: 0 } }
  },
  PARTICLES: {
    POOL_SIZES: { spark: 300, blood: 400, smoke: 200, dust: 300, leaf: 150, ash: 150, fireWisp: 200 },
    AMBIENT_COUNT: 200,
    EMIT_MULTIPLIERS: { low: 0.25, medium: 0.5, high: 1.0 }
  },
  DIFFICULTIES: {
    recruit:   { name: 'Ополченец', hpMult: 0.75, dmgMult: 0.7,  hordeMult: 0.75 },
    knight:    { name: 'Рыцарь',    hpMult: 1.0,  dmgMult: 1.0,  hordeMult: 1.0 },
    nightmare: { name: 'Кошмар',    hpMult: 1.4,  dmgMult: 1.35, hordeMult: 1.35 }
  },
  UPGRADES: {
    blade:        { name: 'Заточка (+25% урон)', cost: 40 },
    quiver:       { name: 'Колчан (+50% стрел)', cost: 35 },
    vitality:     { name: 'Закалка (+30 HP)',    cost: 45 },
    fire_arrows:  { name: 'Огненные стрелы',     cost: 55 },
    grenadier:    { name: 'Набор гренадера (+2 масла/факела)', cost: 40 },
    heavy_shield: { name: 'Тяжёлый щит (+15% блок)', cost: 50 }
  }
};
