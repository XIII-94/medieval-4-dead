import { CONFIG } from '/shared/config.js';

const MODE_TO_LEVEL = {
  ultra: 0,
  high: 2,
  medium: 4,
  low: 6
};

export class QualityManager {
  constructor(renderer, composer, passes, options = {}) {
    this.renderer = renderer;
    this.composer = composer;
    this.passes = passes; // { ssaoPass, bloomPass, postPass, moonLight, particles }
    this.onLevelChange = options.onLevelChange || null;

    this.ladder = CONFIG.GRAPHICS.QUALITY_LADDER;
    this.hyst = CONFIG.GRAPHICS.HYSTERESIS;
    this.mode = (localStorage.getItem('m4d_quality') || CONFIG.GRAPHICS.QUALITY_MODE_DEFAULT).toLowerCase();
    if (!['auto', 'ultra', 'high', 'medium', 'low'].includes(this.mode)) this.mode = 'auto';

    this.level = this.mode === 'auto' ? 0 : MODE_TO_LEVEL[this.mode];
    this.currentDpr = Math.min(window.devicePixelRatio || 1, this.ladder[this.level].dpr);
    this.targetDpr = this.currentDpr;
    this.dofEnabled = true;

    this.lowFpsTimer = 0;
    this.highFpsTimer = 0;
    this.debugEnabled = new URLSearchParams(window.location.search).has('debug');
    this.debugTimer = 0;

    this.indicatorEl = document.getElementById('quality-indicator');
    this.debugEl = document.getElementById('debug-overlay');
    if (this.debugEl) this.debugEl.classList.toggle('hidden', !this.debugEnabled);

    this.setLevel(this.level, false);
  }

  setMode(mode) {
    if (!['auto', 'ultra', 'high', 'medium', 'low'].includes(mode)) return;
    this.mode = mode;
    localStorage.setItem('m4d_quality', mode);
    this.lowFpsTimer = 0;
    this.highFpsTimer = 0;
    if (mode !== 'auto') {
      this.setLevel(MODE_TO_LEVEL[mode], false);
    } else {
      this._updateIndicator(false);
    }
  }

  // WHY: Включаем/выключаем pass.enabled вместо пересборки composer — Three.js не перекомпилирует шейдеры и не вызывает фриз
  setLevel(index, pulse = true) {
    const clamped = Math.max(0, Math.min(this.ladder.length - 1, index));
    const degraded = clamped > this.level;
    this.level = clamped;
    const step = this.ladder[clamped];

    const { ssaoPass, bloomPass, postPass, moonLight, particles } = this.passes;

    // 8 независимых ступеней: от самого дорогого (0) к самому лёгкому (7)
    const allowGodRays = clamped < 1;
    const allowSSAO = clamped < 2;
    const allowDOF = clamped < 3;
    const allowBloom = clamped < 4;
    const allowShadows = clamped < 5;
    const allowPost = clamped < 7;

    if (ssaoPass) ssaoPass.enabled = allowSSAO && allowPost;
    if (bloomPass) bloomPass.enabled = allowBloom && allowPost;
    if (postPass) {
      postPass.enabled = allowPost;
      if (postPass.uniforms?.uGodRays) postPass.uniforms.uGodRays.value = allowGodRays ? 0.24 : 0.0;
      if (postPass.uniforms?.uGrain) postPass.uniforms.uGrain.value = allowPost ? (clamped <= 2 ? 0.03 : 0.015) : 0.0;
    }
    this.dofEnabled = allowDOF && allowPost;

    this.renderer.shadowMap.enabled = allowShadows;
    if (moonLight) moonLight.castShadow = allowShadows;

    this.targetDpr = Math.min(window.devicePixelRatio || 1, step.dpr);
    if (particles?.setEmitMultiplier) particles.setEmitMultiplier(step.particleMult);
    if (particles?.setAmbientEnabled) particles.setAmbientEnabled(clamped < 5);

    this._updateIndicator(pulse && degraded);
    if (this.onLevelChange) this.onLevelChange(this.level, this.getCurrentLabel());
  }

  getCurrentLabel() {
    const tier = this.ladder[this.level]?.label || 'HIGH';
    return `${this.mode === 'auto' ? 'AUTO' : 'MANUAL'} · ${tier}`;
  }

  _updateIndicator(pulse) {
    if (!this.indicatorEl) return;
    this.indicatorEl.textContent = this.getCurrentLabel();
    if (pulse) {
      this.indicatorEl.classList.remove('pulse-warn');
      void this.indicatorEl.offsetWidth;
      this.indicatorEl.classList.add('pulse-warn');
    }
  }

  // WHY: O(1) на кадр, без аллокаций; плавный lerp DPR за 0.4 с устраняет рывок кадра при смене разрешения
  tick(fps, dt, isPlaying = true) {
    const dprDiff = this.targetDpr - this.currentDpr;
    if (Math.abs(dprDiff) > 0.01) {
      const rate = Math.min(1, dt / this.hyst.dprLerpSec);
      this.currentDpr += dprDiff * rate;
      if (Math.abs(this.renderer.getPixelRatio() - this.currentDpr) > 0.025) {
        this.renderer.setPixelRatio(this.currentDpr);
      }
    }

    if (this.mode === 'auto' && isPlaying) {
      if (fps < this.hyst.downFps) {
        this.lowFpsTimer += dt;
        this.highFpsTimer = 0;
        if (this.lowFpsTimer >= this.hyst.downSec && this.level < this.ladder.length - 1) {
          this.lowFpsTimer = 0;
          this.setLevel(this.level + 1, true);
        }
      } else if (fps > this.hyst.upFps) {
        this.highFpsTimer += dt;
        this.lowFpsTimer = 0;
        if (this.highFpsTimer >= this.hyst.upSec && this.level > 0) {
          this.highFpsTimer = 0;
          this.setLevel(this.level - 1, false);
        }
      } else {
        this.lowFpsTimer = Math.max(0, this.lowFpsTimer - dt * 0.5);
        this.highFpsTimer = Math.max(0, this.highFpsTimer - dt * 0.5);
      }
    }

    if (this.debugEnabled && this.debugEl) {
      this.debugTimer += dt;
      if (this.debugTimer >= 0.25) {
        this.debugTimer = 0;
        const info = this.renderer.info.render;
        this.debugEl.textContent =
          `DrawCalls: ${info.calls} | Tris: ${info.triangles} | DPR: ${this.currentDpr.toFixed(2)} | Step: ${this.level}/7 (${this.ladder[this.level].id})`;
      }
    }
  }
}
