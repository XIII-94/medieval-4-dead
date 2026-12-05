export class AudioSystem {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.sfxBus = null;
    this.ambientBus = null;
    this.reverbNode = null;
    this.reverbSend = null;
    this.noiseBuffer = null;
    this.irShort = null;
    this.irLong = null;
    this.currentZone = 0;
    this.hordeIntensity = 0;
    this.volume = Number(localStorage.getItem('m4d_volume') ?? 0.75);
    this._musicTimer = null;
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, Number(v)));
    localStorage.setItem('m4d_volume', String(this.volume));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
    }
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.noiseBuffer = this._createNoiseBuffer();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;
      this.masterGain.connect(this.ctx.destination);

      this.sfxBus = this.ctx.createGain();
      this.sfxBus.connect(this.masterGain);

      this.ambientBus = this.ctx.createGain();
      this.ambientBus.gain.value = 0.28;
      this.ambientBus.connect(this.masterGain);

      // WHY: Процедурный ConvolverNode создаёт живой средневековый объём (деревня — короткий хвост, замок/порт — длинный)
      this.irShort = this._createImpulseResponse(0.65, 2.4);
      this.irLong = this._createImpulseResponse(2.0, 3.0);
      this.reverbNode = this.ctx.createConvolver();
      this.reverbNode.buffer = this.irShort;
      this.reverbSend = this.ctx.createGain();
      this.reverbSend.gain.value = 0.24;
      this.sfxBus.connect(this.reverbSend);
      this.reverbSend.connect(this.reverbNode);
      this.reverbNode.connect(this.masterGain);

      this._startAmbienceAndMusic();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  _createNoiseBuffer() {
    const len = this.ctx.sampleRate * 2.0;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  _createImpulseResponse(duration, decay) {
    const len = Math.floor(this.ctx.sampleRate * duration);
    const buf = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
      }
    }
    return buf;
  }

  setZone(segmentIndex) {
    if (!this.reverbNode || this.currentZone === segmentIndex) return;
    this.currentZone = segmentIndex;
    this.reverbNode.buffer = segmentIndex >= 2 ? this.irLong : this.irShort;
    this.reverbSend.gain.setTargetAtTime(segmentIndex >= 2 ? 0.34 : 0.2, this.ctx.currentTime, 0.4);
  }

  setCombatIntensity(isHorde) {
    this.hordeIntensity = isHorde ? 1 : 0;
  }

  duck(strength = 0.55, duration = 0.6) {
    if (!this.ambientBus || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.ambientBus.gain.cancelScheduledValues(now);
    this.ambientBus.gain.setTargetAtTime(0.28 * (1 - strength), now, 0.04);
    this.ambientBus.gain.setTargetAtTime(0.28, now + duration, 0.25);
  }

  _startAmbienceAndMusic() {
    // Ветер через bandpass noise + медленный LFO
    const wind = this.ctx.createBufferSource();
    wind.buffer = this.noiseBuffer;
    wind.loop = true;
    const windFilter = this.ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 340;
    windFilter.Q.value = 2.8;
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.12;
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.value = 140;
    lfo.connect(lfoGain);
    lfoGain.connect(windFilter.frequency);
    const windGain = this.ctx.createGain();
    windGain.gain.value = 0.25;
    wind.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(this.ambientBus);
    wind.start();
    lfo.start();

    // Мрачный средневековый drone (низкая квинта D2 + A2)
    const drone1 = this.ctx.createOscillator();
    const drone2 = this.ctx.createOscillator();
    drone1.type = 'sawtooth';
    drone2.type = 'triangle';
    drone1.frequency.value = 73.42;
    drone2.frequency.value = 110.0;
    const droneFilt = this.ctx.createBiquadFilter();
    droneFilt.type = 'lowpass';
    droneFilt.frequency.value = 180;
    const droneGain = this.ctx.createGain();
    droneGain.gain.value = 0.14;
    drone1.connect(droneFilt);
    drone2.connect(droneFilt);
    droneFilt.connect(droneGain);
    droneGain.connect(this.ambientBus);
    drone1.start();
    drone2.start();

    // Редкие колокола и боевой барабан во время орды
    let beat = 0;
    this._musicTimer = setInterval(() => {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      if (this.hordeIntensity > 0) {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(beat % 2 === 0 ? 92 : 68, now);
        osc.frequency.exponentialRampToValueAtTime(34, now + 0.22);
        g.gain.setValueAtTime(0.45, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
        osc.connect(g); g.connect(this.ambientBus);
        osc.start(now); osc.stop(now + 0.28);
      } else if (beat % 14 === 0) {
        const bell = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        bell.type = 'sine';
        bell.frequency.setValueAtTime(beat % 28 === 0 ? 293.66 : 261.63, now);
        g.gain.setValueAtTime(0.16, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 2.4);
        bell.connect(g); g.connect(this.ambientBus);
        bell.start(now); bell.stop(now + 2.5);
      }
      beat++;
    }, 520);
  }

  updateListener(pos, forward) {
    if (!this.ctx) return;
    const l = this.ctx.listener;
    if (l.positionX) {
      l.positionX.value = pos.x;
      l.positionY.value = pos.y;
      l.positionZ.value = pos.z;
      l.forwardX.value = forward.x;
      l.forwardY.value = forward.y;
      l.forwardZ.value = forward.z;
    }
  }

  play3D(kind, x, y, z, opts = {}) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    // WHY: Разные радиусы слышимости не дают шагам перекрывать удары и горн
    panner.refDistance = kind === 'horn' ? 14 : kind === 'step' ? 1.8 : 4.0;
    panner.maxDistance = kind === 'horn' ? 120 : kind === 'step' ? 14 : 52;
    panner.setPosition(x, y, z);
    panner.connect(this.sfxBus);

    const gain = this.ctx.createGain();
    gain.connect(panner);
    const pitchJitter = 0.92 + Math.random() * 0.16;

    if (kind === 'hit' || kind === 'melee' || kind === 'block') {
      const osc = this.ctx.createOscillator();
      osc.type = kind === 'block' ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime((kind === 'block' ? 680 : kind === 'hit' ? 150 : 220) * pitchJitter, now);
      osc.frequency.exponentialRampToValueAtTime(kind === 'block' ? 280 : 52, now + 0.15);
      gain.gain.setValueAtTime(0.32, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
      osc.connect(gain); osc.start(now); osc.stop(now + 0.18);

      // Короткий мясной «squelch» / металлический звон брони при попадании
      if (kind === 'hit' || opts.armored) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const f = this.ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.frequency.value = opts.armored ? 2200 : 720;
        const g2 = this.ctx.createGain();
        g2.gain.setValueAtTime(0.24, now);
        g2.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
        src.connect(f); f.connect(g2); g2.connect(panner);
        src.start(now); src.stop(now + 0.14);
      }
    } else if (kind === 'bow_draw') {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const f = this.ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.setValueAtTime(420, now);
      f.frequency.linearRampToValueAtTime(760, now + 0.45);
      f.Q.value = 6.0;
      gain.gain.setValueAtTime(0.01, now);
      gain.gain.linearRampToValueAtTime(0.2, now + 0.15);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
      src.connect(f); f.connect(gain);
      src.start(now); src.stop(now + 0.5);
    } else if (kind === 'crossbow' || kind === 'bow' || kind === 'throw') {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime((kind === 'crossbow' ? 1450 : 920) * pitchJitter, now);
      gain.gain.setValueAtTime(0.34, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      src.connect(filter); filter.connect(gain);
      src.start(now); src.stop(now + 0.2);
    } else if (kind === 'zombie_attack' || kind === 'monk') {
      // Формантный рык зомби
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime((kind === 'monk' ? 195 : 105) * pitchJitter, now);
      osc.frequency.linearRampToValueAtTime(54, now + 0.36);
      const formant = this.ctx.createBiquadFilter();
      formant.type = 'bandpass';
      formant.frequency.value = kind === 'monk' ? 880 : 420;
      formant.Q.value = 3.5;
      gain.gain.setValueAtTime(0.32, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      osc.connect(formant); formant.connect(gain);
      osc.start(now); osc.stop(now + 0.42);
    } else if (kind === 'break' || kind === 'oil' || kind === 'fire') {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(kind === 'fire' ? 620 : 950, now);
      gain.gain.setValueAtTime(0.42, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.44);
      src.connect(filter); filter.connect(gain);
      src.start(now); src.stop(now + 0.46);
    } else if (kind === 'horn') {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(116.5, now);
      osc.frequency.linearRampToValueAtTime(123.5, now + 1.5);
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 520;
      gain.gain.setValueAtTime(0.01, now);
      gain.gain.linearRampToValueAtTime(0.4, now + 0.25);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.9);
      osc.connect(f); f.connect(gain);
      osc.start(now); osc.stop(now + 1.95);
    } else {
      // Шаги с учётом поверхности зоны (дерево/грязь/камень)
      const baseF = kind === 'heal' ? 480 : this.currentZone === 2 ? 260 : this.currentZone === 1 ? 110 : 175;
      const osc = this.ctx.createOscillator();
      osc.type = kind === 'heal' ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(baseF * pitchJitter, now);
      osc.frequency.exponentialRampToValueAtTime(kind === 'heal' ? 720 : 48, now + 0.11);
      gain.gain.setValueAtTime(kind === 'step' ? 0.14 : 0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      osc.connect(gain); osc.start(now); osc.stop(now + 0.14);
    }
  }

  // WHY: 3-слойный синтез удара (Thud + Squelch + Material Ring) даёт «мясной» и металлический отклик без сэмплов
  playMeleeHit({ material = 'flesh', weight = 0.5, x = 0, y = 1, z = 0 } = {}) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.refDistance = 4;
    panner.maxDistance = 50;
    panner.setPosition(x, y, z);
    panner.connect(this.sfxBus);

    // Слой 1: Thud (низкий sine/triangle 80-120 Гц, 60 мс, exp-decay)
    const thud = this.ctx.createOscillator();
    const thudG = this.ctx.createGain();
    thud.type = weight > 0.65 ? 'triangle' : 'sine';
    const f0 = 80 + (1 - weight) * 40;
    thud.frequency.setValueAtTime(f0, now);
    thud.frequency.exponentialRampToValueAtTime(38, now + 0.065);
    thudG.gain.setValueAtTime(0.32 + weight * 0.24, now);
    thudG.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    thud.connect(thudG); thudG.connect(panner);
    thud.start(now); thud.stop(now + 0.08);

    // Слой 2: Impact / squelch (bandpass noise 400-1200 Гц, 40 мс)
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 400 + Math.random() * 800;
    bp.Q.value = 2.0;
    const nG = this.ctx.createGain();
    nG.gain.setValueAtTime(0.38, now);
    nG.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    noise.connect(bp); bp.connect(nG); nG.connect(panner);
    noise.start(now); noise.stop(now + 0.05);

    // Слой 3: Ring по материалу (metal 2400 Гц, wood 800 Гц, flesh — без звона)
    const ringFreq = material === 'metal' ? 2400 : material === 'wood' ? 800 : 0;
    if (ringFreq > 0) {
      const ring = this.ctx.createOscillator();
      const rG = this.ctx.createGain();
      ring.type = 'sine';
      ring.frequency.setValueAtTime(ringFreq * (0.95 + Math.random() * 0.1), now);
      const len = 0.09 + weight * 0.16;
      rG.gain.setValueAtTime(material === 'metal' ? 0.22 : 0.16, now);
      rG.gain.exponentialRampToValueAtTime(0.001, now + len);
      ring.connect(rG); rG.connect(panner);
      ring.start(now); ring.stop(now + len + 0.02);
    }
  }

  playArrowHit({ material = 'flesh', x = 0, y = 1, z = 0 } = {}) {
    this.playMeleeHit({ material, weight: 0.35, x, y, z });
  }

  playParry({ x = 0, y = 1, z = 0 } = {}) {
    this.playMeleeHit({ material: 'metal', weight: 0.9, x, y, z });
  }
}