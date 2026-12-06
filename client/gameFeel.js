import { CONFIG } from '/shared/config.js';

// WHY: Быстрый 1D Perlin-подобный градиентный шум без аллокаций — даёт органичную тряску камеры вместо «механического» синуса
function hash1D(i) {
  let n = (i * 374761393) ^ (i >> 13);
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >> 16)) & 0x7fffffff) / 0x3fffffff - 1.0;
}

function noise1D(x) {
  const xi = Math.floor(x);
  const xf = x - xi;
  const u = xf * xf * (3 - 2 * xf);
  return hash1D(xi) * (1 - u) + hash1D(xi + 1) * u;
}

export class GameFeelManager {
  constructor() {
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
    this.timeScale = 1.0;
    this.clock = 0;

    // Hit-stop состояние
    this._hsPhase = 'idle'; // idle | hold | recover
    this._hsTimer = 0;
    this._hsHoldDur = 0;
    this._hsTargetScale = 1.0;
    this._lastHitStopAt = -1000;
    this._parryFreezeT = 0;
    this._parryFreezeScale = 0.15;

    // Фиксированный пул из 6 слотов camera shake (нулевые аллокации в кадре)
    this._shakes = Array.from({ length: 6 }, () => ({
      active: false, intensity: 0, freq: 18, decay: 0.2, age: 0, seed: 0, dirX: 0, dirY: 0
    }));
    this._shakeCursor = 0;
    this.shakeOffset = { x: 0, y: 0, z: 0 };

    // FOV punch offset (суммируется с базовым FOV и зумом лука)
    this.fovOffset = 0;

    // Spring-система визуальной отдачи оружия (1st-person)
    this.recoilZ = 0;
    this.recoilVelZ = 0;
    this.recoilRotX = 0;
    this.recoilVelRotX = 0;
    this.springK = 180;
    this.springC = 18;
  }

  trigger(eventKind, opts = {}) {
    const cfg = CONFIG.FEEL;

    // 1. Camera Shake
    const shPreset = cfg.shake[eventKind];
    if (shPreset && !this.reducedMotion) {
      const slot = this._shakes[this._shakeCursor];
      this._shakeCursor = (this._shakeCursor + 1) % this._shakes.length;
      slot.active = true;
      slot.intensity = shPreset.intensity * (opts.scale || 1);
      slot.freq = shPreset.freq;
      slot.decay = shPreset.decay;
      slot.age = 0;
      slot.seed = Math.random() * 100;
      slot.dirX = opts.dirX || 0;
      slot.dirY = opts.dirY || 0;
    }

    // 2. Hit-Stop (только если не reducedMotion)
    if (!this.reducedMotion) {
      const hs = cfg.hitStop;
      let holdMs = 0;
      let scale = hs.lightScale;
      const isMelee = eventKind === 'melee_light' || eventKind === 'melee_heavy' || eventKind === 'melee_dagger';
      if (eventKind === 'melee_light') holdMs = hs.light;
      else if (eventKind === 'melee_heavy') holdMs = hs.heavy;
      else if (eventKind === 'melee_dagger') holdMs = hs.dagger;
      else if (eventKind === 'ranged_hit') { holdMs = hs.ranged; scale = hs.rangedScale; }
      else if (eventKind === 'door_hit') { holdMs = hs.door; scale = 0.35; }
      else if (eventKind === 'parry') { holdMs = hs.parry; scale = hs.parryScale; }
      else if (eventKind === 'parry_perfect') { holdMs = 120; scale = 0.15; }

      // WHY: Множители оружия и материала применяются только к ближнему бою, не затрагивая ranged/door/parry
      if (isMelee && holdMs > 0) {
        if (opts.weapon && hs.byWeapon?.[opts.weapon]) {
          holdMs *= hs.byWeapon[opts.weapon].holdMult;
          scale *= hs.byWeapon[opts.weapon].scaleMult;
        }
        if (opts.material && hs.byMaterial?.[opts.material]) {
          holdMs *= hs.byMaterial[opts.material].holdMult;
          scale *= hs.byMaterial[opts.material].scaleMult;
        }
      }

      if (holdMs > 0) {
        const nowMs = performance.now();
        // WHY: Затухание повторных hit-stop в окне 200 мс защищает от «слайд-шоу» при ударе по толпе
        if (nowMs - this._lastHitStopAt < hs.repeatWindowMs) {
          holdMs *= hs.repeatFactor;
        }
        this._lastHitStopAt = nowMs;
        this._hsPhase = 'hold';
        this._hsTimer = 0;
        this._hsHoldDur = holdMs / 1000;
        this._hsTargetScale = scale;
        this.timeScale = scale;
      }
    }

    // 3. FOV Punch
    const fp = cfg.fovPunch[eventKind];
    if (fp && !this.reducedMotion) {
      this.fovOffset = Math.max(-2.5, Math.min(3.5, this.fovOffset + fp));
    }

    // 4. Вибрация на мобильных
    if (eventKind === 'melee_light' || eventKind === 'melee_heavy') navigator.vibrate?.(15);
    else if (eventKind === 'player_hit') navigator.vibrate?.([25, 20, 35]);

    // 5. Пружинная отдача оружия
    if (opts.weapon) this.triggerRecoil(opts.weapon);
  }

  triggerParryFreeze(duration = 0.12, scale = 0.15) {
    this._parryFreezeT = duration;
    this._parryFreezeScale = scale;
  }

  triggerRecoil(weaponType) {
    const r = CONFIG.FEEL.recoil[weaponType] || CONFIG.FEEL.recoil.sword;
    this.springK = r.k;
    this.springC = r.c;
    this.recoilZ = Math.min(0.24, this.recoilZ + r.z);
    this.recoilRotX = Math.min(0.55, this.recoilRotX + r.rotX);
  }

  // WHY: Строго O(1) на кадр, без создания новых объектов/векторов
  update(dt, cameraMode = 'first') {
    this.clock += dt;

    // 1. Обновление Hit-Stop (hold -> easeOutQuad recovery к 1.0 за 120 мс)
    if (this._hsPhase === 'hold') {
      this._hsTimer += dt;
      if (this._hsTimer >= this._hsHoldDur) {
        this._hsPhase = 'recover';
        this._hsTimer = 0;
      }
    } else if (this._hsPhase === 'recover') {
      this._hsTimer += dt;
      const recDur = CONFIG.FEEL.hitStop.recoverMs / 1000;
      const t = Math.min(1, this._hsTimer / recDur);
      const ease = 1 - (1 - t) * (1 - t);
      this.timeScale = this._hsTargetScale + (1.0 - this._hsTargetScale) * ease;
      if (t >= 1) {
        this.timeScale = 1.0;
        this._hsPhase = 'idle';
      }
    } else {
      this.timeScale = 1.0;
    }

    // D-1: Parry freeze работает поверх hit-stop через min(), не перезаписывая плавное восстановление
    if (this._parryFreezeT > 0) {
      // WHY: dt здесь — rawDt (реальное время), чтобы parry freeze не замедлял сам себя
      this._parryFreezeT -= dt;
      this.timeScale = Math.min(this.timeScale, this._parryFreezeScale);
      if (this._parryFreezeT <= 0) {
        this._parryFreezeT = 0;
      }
    }

    // 2. Обновление Camera Shake (Perlin 1D + суммирование + лимит амплитуды 0.06)
    let sx = 0, sy = 0, sz = 0;
    const camMult = cameraMode === 'third' ? CONFIG.FEEL.shake.thirdPersonMult : 1.0;
    for (let i = 0; i < this._shakes.length; i++) {
      const s = this._shakes[i];
      if (!s.active) continue;
      s.age += dt;
      const env = Math.exp(-s.age / Math.max(0.02, s.decay * 0.45));
      if (env < 0.01 || s.age > s.decay * 2.2) {
        s.active = false;
        continue;
      }
      const amp = s.intensity * env * camMult;
      const t = this.clock * s.freq + s.seed;
      sx += noise1D(t) * amp + s.dirX * amp * 0.5;
      sy += noise1D(t + 31.7) * amp + s.dirY * amp * 0.5;
      sz += noise1D(t + 67.3) * amp * 0.4;
    }
    const maxA = CONFIG.FEEL.shake.maxAmplitude;
    const mag = Math.hypot(sx, sy, sz);
    if (mag > maxA) {
      const k = maxA / mag;
      sx *= k; sy *= k; sz *= k;
    }
    this.shakeOffset.x = sx;
    this.shakeOffset.y = sy;
    this.shakeOffset.z = sz;

    // 3. Возврат FOV punch
    const fovDecay = Math.exp(-dt / (CONFIG.FEEL.fovPunch.recoverMs / 1000));
    this.fovOffset *= fovDecay;
    if (Math.abs(this.fovOffset) < 0.01) this.fovOffset = 0;

    // 4. Пружина отдачи оружия (Hooke + damping -> естественный overshoot)
    const az = -this.springK * this.recoilZ - this.springC * this.recoilVelZ;
    this.recoilVelZ += az * dt;
    this.recoilZ += this.recoilVelZ * dt;

    const ar = -this.springK * this.recoilRotX - this.springC * this.recoilVelRotX;
    this.recoilVelRotX += ar * dt;
    this.recoilRotX += this.recoilVelRotX * dt;
  }
}
