export class InputManager {
  constructor(canvas, onAction, onBowEvent = null) {
    this.canvas = canvas;
    this.onAction = onAction;
    this.onBowEvent = onBowEvent;
    this.keys = new Set();
    this.yaw = Math.PI;
    this.pitch = -0.18;
    this.pointerLocked = false;
    this.blockHeld = false;
    this.blockStartTime = 0;
    this.rollQueued = false;
    this.jumpQueued = false;
    this.interactQueued = false;
    this.heldPropId = null;
    this.nearbyPropId = null;
    this.pickupQueued = null;
    this.dropQueued = false;
    this.throwQueued = false;
    this.weaponMode = 'melee'; // 'melee' | 'ranged' (переключение на Q)
    this.bowHeld = false;
    this.meleeHoldStart = 0;
    this.sensitivity = Math.max(0.3, Math.min(3.0, parseFloat(localStorage.getItem('m4d_sensitivity')) || 1.0));
    this.joyVec = { x: 0, y: 0 };
    // WHY: На ноутбуках Windows с сенсорным экраном maxTouchPoints > 0, поэтому проверяем coarse pointer
    this.isTouch = Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);

    this._bindDesktop();
    if (this.isTouch) this._bindMobile();
  }

  get meleeHoldProgress() {
    return this.meleeHoldStart > 0
      ? Math.min(1, (performance.now() - this.meleeHoldStart) / 320)
      : 0;
  }

  get blockAge() {
    return this.blockStartTime > 0
      ? (performance.now() - this.blockStartTime) / 1000
      : 0;
  }

  setSensitivity(v) {
    this.sensitivity = Math.max(0.3, Math.min(3.0, Number(v) || 1.0));
    localStorage.setItem('m4d_sensitivity', String(this.sensitivity));
  }

  setWeaponMode(mode) {
    this.weaponMode = mode;
    document.getElementById('slot-box-melee')?.classList.toggle('active', mode === 'melee');
    document.getElementById('slot-box-ranged')?.classList.toggle('active', mode === 'ranged');
    if (this.bowHeld) {
      this.bowHeld = false;
    this.meleeHoldStart = 0;
      this.onBowEvent?.('cancel');
    }
  }

  _startBowDraw() {
    if (this.bowHeld) return;
    this.bowHeld = true;
    this.onBowEvent?.('start');
  }

  _releaseBowDraw() {
    if (!this.bowHeld) return;
    this.bowHeld = false;
    this.meleeHoldStart = 0;
    this.onBowEvent?.('release');
  }

  _cancelBowDraw() {
    if (!this.bowHeld) return;
    this.bowHeld = false;
    this.meleeHoldStart = 0;
    this.onBowEvent?.('cancel');
  }

  _bindDesktop() {
    this.canvas.addEventListener('click', () => {
      document.activeElement?.blur?.();
      if (document.pointerLockElement !== this.canvas) {
        try { this.canvas.requestPointerLock?.(); } catch {}
      }
    });
    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      if (!this.pointerLocked) this._cancelBowDraw();
    });
    document.addEventListener('mousemove', (e) => {
      if (!this.pointerLocked) return;
      this.yaw -= e.movementX * 0.0024 * this.sensitivity;
      this.pitch = Math.max(-0.95, Math.min(0.65, this.pitch - e.movementY * 0.0022 * this.sensitivity));
    });
    window.addEventListener('keydown', (e) => {
      if (document.activeElement?.tagName === 'INPUT') return;
      if (e.repeat && e.code === 'KeyF') return;
      this.keys.add(e.code);
      if (e.code === 'Space') this.jumpQueued = true;
      if (e.code === 'ControlLeft' || e.code === 'KeyC') this.rollQueued = true;
      if (e.code === 'KeyQ') this.setWeaponMode(this.weaponMode === 'melee' ? 'ranged' : 'melee');
      if (e.code === 'KeyV') this.onAction('toggle_cam');
      if (e.code === 'KeyF') this._startBowDraw();
      if (e.code === 'KeyE') {
        // WHY: T.3: строгий приоритет E: pickup > drop > обычный interact
        if (!this.heldPropId && this.nearbyPropId) {
          this.pickupQueued = this.nearbyPropId;
          this.onAction('pickup', this.nearbyPropId);
        } else if (this.heldPropId) {
          this.dropQueued = true;
          this.onAction('drop');
        } else {
          this.interactQueued = true;
        }
      }
      if (e.code === 'KeyG') this.onAction('ping');
      if (e.code === 'KeyZ') this.onAction('quick_ping', 'За мной!');
      if (e.code === 'KeyX') this.onAction('quick_ping', 'Нужна помощь!');
      if (e.code === 'KeyT') this.onAction('quick_ping', 'Опасность / Босс!');
      if (e.code === 'KeyB') this.onAction('toggle_forge');
      if (e.code === 'KeyR') this.onAction('ability');
      if (e.code === 'Digit1') this.onAction('throw', 1);
      if (e.code === 'Digit2') this.onAction('throw', 2);
      if (e.code === 'Digit3') this.onAction('throw', 3);
      if (e.code === 'Digit4') this.onAction('medkit');
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'KeyF') this._releaseBowDraw();
    });
    window.addEventListener('mousedown', (e) => {
      if (!this.pointerLocked) return;
      if (e.button === 0) {
        if (this.heldPropId) {
          this.throwQueued = true;
          this.onAction('throw_prop');
          return;
        }
        if (this.weaponMode === 'ranged') this._startBowDraw();
        else this.meleeHoldStart = performance.now();
      }
      if (e.button === 1) { e.preventDefault(); this.onAction('ping'); }
      if (e.button === 2) {
        if (this.bowHeld) {
          this._cancelBowDraw(); // ПКМ отменяет натяжение лука как в Mount & Blade
        } else {
          this.blockHeld = true;
          this.blockStartTime = performance.now();
        }
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) {
        if (this.weaponMode === 'ranged') this._releaseBowDraw();
        else if (this.meleeHoldStart > 0) {
          const held = performance.now() - this.meleeHoldStart;
          this.meleeHoldStart = 0;
          this.onAction('melee', held > 320 ? 'heavy' : 'light');
        }
      }
      if (e.button === 2) { this.blockHeld = false; this.blockStartTime = 0; }
    });
    window.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  _bindMobile() {
    document.getElementById('mobile-controls').classList.remove('hidden');
    const zone = document.getElementById('joy-zone');
    const knob = document.getElementById('joy-knob');
    let touchId = null;
    let lookTouchId = null;
    let lastLookX = 0, lastLookY = 0;

    zone.addEventListener('touchstart', (e) => {
      touchId = e.changedTouches[0].identifier;
    });
    zone.addEventListener('touchmove', (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier !== touchId) continue;
        const rect = zone.getBoundingClientRect();
        const dx = (t.clientX - (rect.left + rect.width / 2)) / 42;
        const dy = (t.clientY - (rect.top + rect.height / 2)) / 42;
        const mag = Math.min(1, Math.hypot(dx, dy));
        const ang = Math.atan2(dy, dx);
        this.joyVec.x = Math.cos(ang) * mag;
        this.joyVec.y = -Math.sin(ang) * mag;
        knob.style.transform = `translate(${this.joyVec.x * 34}px, ${-this.joyVec.y * 34}px)`;
      }
    });
    zone.addEventListener('touchend', () => {
      touchId = null;
      this.joyVec.x = 0;
      this.joyVec.y = 0;
      knob.style.transform = 'translate(0, 0)';
    });

    this.canvas.addEventListener('touchstart', (e) => {
      const t = e.changedTouches[0];
      lookTouchId = t.identifier;
      lastLookX = t.clientX;
      lastLookY = t.clientY;
    });
    this.canvas.addEventListener('touchmove', (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier !== lookTouchId) continue;
        this.yaw -= (t.clientX - lastLookX) * 0.006;
        this.pitch = Math.max(-0.8, Math.min(0.5, this.pitch - (t.clientY - lastLookY) * 0.005));
        lastLookX = t.clientX;
        lastLookY = t.clientY;
      }
    });

    document.getElementById('m-melee').addEventListener('touchstart', () => this.onAction('melee'));
    document.getElementById('m-ranged').addEventListener('touchstart', () => this._startBowDraw());
    document.getElementById('m-ranged').addEventListener('touchend', () => this._releaseBowDraw());
    document.getElementById('m-roll').addEventListener('touchstart', () => { this.rollQueued = true; });
    document.getElementById('m-interact').addEventListener('touchstart', () => {
      // WHY: Опционально A: тот же приоритет, что у десктопной E: pickup > drop > interact
      if (!this.heldPropId && this.nearbyPropId) {
        this.pickupQueued = this.nearbyPropId;
        this.onAction('pickup', this.nearbyPropId);
      } else if (this.heldPropId) {
        this.dropQueued = true;
        this.onAction('drop');
      } else {
        this.interactQueued = true;
        this.onAction('interact');
      }
    });
  }

  sample() {
    let mx = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
    let mz = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    if (this.isTouch && (Math.abs(this.joyVec.x) > 0.05 || Math.abs(this.joyVec.y) > 0.05)) {
      mx = this.joyVec.x;
      mz = this.joyVec.y;
    }
    const out = {
      moveX: mx, moveZ: mz, yaw: this.yaw, pitch: this.pitch,
      jump: this.jumpQueued, sprint: this.keys.has('ShiftLeft') && !this.bowHeld,
      roll: this.rollQueued, block: this.blockHeld, interact: this.interactQueued,
      holdingProp: !!this.heldPropId, nearbyPropId: this.nearbyPropId || null
    };
    this.jumpQueued = false;
    this.rollQueued = false;
    this.interactQueued = false;
    this.pickupQueued = null;
    this.dropQueued = false;
    this.throwQueued = false;
    return out;
  }
}
