import { CONFIG } from '/shared/config.js';

// WHY: В WebAudio OscillatorNode/BufferSourceNode одноразовые по спецификации (после stop их нельзя переиспользовать),
// поэтому мы пулируем переиспользуемые 3D-цепочки (PannerNode + DryGain + WetGain), а сами источники чистим в onended.
const MAX_ACTIVE_3D = 24;
const VOICE_POOL_SIZE = 30;

export class AudioSystem {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.compressor = null;
    this.sfxDryBus = null;
    this.sfxWetBus = null;
    this.ambienceBus = null;
    this.ambiencePanner = null;
    this.musicBus = null;

    this.reverbA = null;
    this.reverbB = null;
    this.revGainA = null;
    this.revGainB = null;
    this.activeRevSlot = 'A';
    this.irCache = {};
    this.currentZone = 'village';

    this.noiseBuffer = null;
    this.distCurve = null;
    this.voicePool = [];
    this.activeVoices = 0;

    this.volume = Number(localStorage.getItem('m4d_volume') ?? CONFIG.AUDIO.MASTER_GAIN);
    this.musicIntensity = 0.1;
    this.ambienceDuck = 0;
    this._drumTimer = null;
    this._ambTimers = new Set();
    this.ambienceZones = null;
    this.currentAmbienceZone = 'village';
    this._tremorCooldown = 0;
    this._lastSoundAt = new Map();
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, Number(v)));
    localStorage.setItem('m4d_volume', String(this.volume));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
    }
  }

  dispose() {
    clearInterval(this._drumTimer);
    for (const t of this._ambTimers) clearTimeout(t);
    this._ambTimers.clear();
    if (this.ambienceZones) {
      for (const group of Object.values(this.ambienceZones)) {
        for (const t of group.rareTimers) clearTimeout(t);
        group.rareTimers.length = 0;
        for (const layer of group.layers) {
          try { layer.src.stop(); } catch {}
          try { layer.lfo.stop(); } catch {}
        }
      }
    }
    this.ctx?.close();
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this._initGraph();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  _initGraph() {
    const cCfg = CONFIG.AUDIO.COMPRESSOR;
    this.noiseBuffer = this._createNoiseBuffer();
    this.distCurve = this._makeDistortionCurve(36);

    // Master -> DynamicsCompressorNode -> destination (защита от клиппинга во время орды)
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.volume;

    this.compressor = this.ctx.createDynamicsCompressor();
    this.compressor.threshold.value = cCfg.threshold;
    this.compressor.ratio.value = cCfg.ratio;
    this.compressor.attack.value = cCfg.attack;
    this.compressor.release.value = cCfg.release;

    this.masterGain.connect(this.compressor);
    this.compressor.connect(this.ctx.destination);

    // Шины подсистем: SFX (dry/wet), Ambience (stereo), Music
    this.sfxDryBus = this.ctx.createGain();
    this.sfxDryBus.gain.value = 0.78;
    this.sfxDryBus.connect(this.masterGain);

    this.sfxWetBus = this.ctx.createGain();
    this.sfxWetBus.gain.value = 0.34;

    // WHY: Два ConvolverNode позволяют делать плавный 300 мс кроссфейд между зонами без щелчков и пересоздания нод
    for (const [zone, p] of Object.entries(CONFIG.AUDIO.REVERB_ZONES)) {
      this.irCache[zone] = this._makeIR(p.dur, p.decay, p.tone);
    }
    this.reverbA = this.ctx.createConvolver();
    this.reverbB = this.ctx.createConvolver();
    this.reverbA.buffer = this.irCache.village;
    this.reverbB.buffer = this.irCache.village;

    this.revGainA = this.ctx.createGain();
    this.revGainB = this.ctx.createGain();
    this.revGainA.gain.value = 1.0;
    this.revGainB.gain.value = 0.0;

    this.sfxWetBus.connect(this.reverbA);
    this.sfxWetBus.connect(this.reverbB);
    this.reverbA.connect(this.revGainA);
    this.reverbB.connect(this.revGainB);
    this.revGainA.connect(this.masterGain);
    this.revGainB.connect(this.masterGain);

    // Пул из 30 переиспользуемых 3D-голосов (Panner + Dry/Wet send)
    for (let i = 0; i < VOICE_POOL_SIZE; i++) {
      const panner = this.ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      const dry = this.ctx.createGain();
      const wet = this.ctx.createGain();
      panner.connect(dry);
      panner.connect(wet);
      dry.connect(this.sfxDryBus);
      wet.connect(this.sfxWetBus);
      this.voicePool.push({ panner, dry, wet, busy: false, until: 0 });
    }

    // Ambience шина через StereoPannerNode (дешевле HRTF для фона)
    this.ambienceBus = this.ctx.createGain();
    this.ambienceBus.gain.value = 1.0;
    this.ambiencePanner = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
    if (this.ambiencePanner) {
      this.ambienceBus.connect(this.ambiencePanner);
      this.ambiencePanner.connect(this.masterGain);
    } else {
      this.ambienceBus.connect(this.masterGain);
    }

    // Music шина
    this.musicBus = this.ctx.createGain();
    this.musicBus.gain.value = 0.02;
    this.musicBus.connect(this.masterGain);

    this._buildAmbienceZones();
    this._startMusic();
  }

  _createNoiseBuffer() {
    const len = this.ctx.sampleRate * 2.0;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  _makeDistortionCurve(amount) {
    const n = 256;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
    }
    return curve;
  }

  // WHY: Ручной one-pole lowpass в генерации IR задаёт «материал» реверба (глухой лес vs звонкий каменный замок)
  _makeIR(duration, decay, tone = 1.0) {
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * duration);
    const buf = this.ctx.createBuffer(2, len, sr);
    const a = Math.max(0.05, Math.min(0.95, tone * 0.45));
    for (let ch = 0; ch < 2; ch++) {
      const out = buf.getChannelData(ch);
      let prev = 0;
      for (let i = 0; i < len; i++) {
        const env = Math.pow(1 - i / len, decay);
        const raw = (Math.random() * 2 - 1) * env;
        prev = prev + a * (raw - prev);
        out[i] = prev;
      }
    }
    return buf;
  }

  setZone(zoneName) {
    const mapIdx = { 0: 'village', 1: 'forest', 2: 'castle', 3: 'port' };
    const raw = typeof zoneName === 'number' ? (mapIdx[zoneName] || 'village') : (zoneName || 'village');
    if (!this.ctx) return;

    // 1. Reverb (сохраняем существующую 2-слотовую кроссфейд-логику, маппим новые биомы на ближайший IR)
    const revMap = { castle_port: 'castle', bridge: 'forest' };
    const revName = this.irCache[raw] ? raw : (revMap[raw] || 'village');
    if (this.irCache[revName] && this.currentZone !== revName) {
      this.currentZone = revName;
      const now = this.ctx.currentTime;
      const ramp = (param, target) => {
        param.cancelScheduledValues(now);
        param.setValueAtTime(param.value, now);
        param.linearRampToValueAtTime(target, now + 0.3);
      };
      if (this.activeRevSlot === 'A') {
        this.reverbB.buffer = this.irCache[revName];
        ramp(this.revGainA.gain, 0.0);
        ramp(this.revGainB.gain, 1.0);
        this.activeRevSlot = 'B';
      } else {
        this.reverbA.buffer = this.irCache[revName];
        ramp(this.revGainB.gain, 0.0);
        ramp(this.revGainA.gain, 1.0);
        this.activeRevSlot = 'A';
      }
    }

    // 2. Ambient (A2.1: кроссфейд 2.5 с между 4 палитрами с поддержкой алиасов)
    this.setAmbienceZone(raw);
  }

  setAmbienceZone(zoneName) {
    const name = CONFIG.AUDIO.AMBIENCE_ZONE_ALIASES?.[zoneName] || zoneName;
    if (!this.ctx || !this.ambienceZones?.[name]) return;
    if (this.currentAmbienceZone === name) return;
    const now = this.ctx.currentTime;
    // WHY: Линейный ramp 2.5 с даёт плавный переход между биомами без «залипания» setTargetAtTime
    for (const [zName, zGroup] of Object.entries(this.ambienceZones)) {
      const targetGain = zName === name ? 1.0 : 0.0;
      zGroup.gainNode.gain.cancelScheduledValues(now);
      zGroup.gainNode.gain.setValueAtTime(zGroup.gainNode.gain.value, now);
      zGroup.gainNode.gain.linearRampToValueAtTime(targetGain, now + 2.5);
      zGroup.target = targetGain;
    }
    this.currentAmbienceZone = name;
  }

  setAmbienceDuck(amount) {
    this.ambienceDuck = Math.max(0, Math.min(1, amount));
    if (!this.ambienceBus || !this.ctx) return;
    const target = 1 - this.ambienceDuck * 0.7;
    this.ambienceBus.gain.setTargetAtTime(target, this.ctx.currentTime, 0.08);
  }

  duck(strength = 0.5, duration = 0.6) {
    this.setAmbienceDuck(strength);
    setTimeout(() => this.setAmbienceDuck(0), duration * 1000);
  }

  setMusicIntensity(val) {
    this.musicIntensity = Math.max(0, Math.min(1, val));
    if (!this.musicBus || !this.ctx) return;
    const target = 0.02 + this.musicIntensity * 0.14;
    this.musicBus.gain.setTargetAtTime(target, this.ctx.currentTime, 0.25);
  }

  setCombatIntensity(isHorde) {
    this.setMusicIntensity(isHorde ? 0.85 : 0.15);
  }

  fadeMusic(inOut, seconds = 2.0) {
    if (!this.musicBus || !this.ctx) return;
    const target = inOut === 'in' ? (0.02 + this.musicIntensity * 0.14) : 0.001;
    this.musicBus.gain.setTargetAtTime(target, this.ctx.currentTime, seconds * 0.35);
  }

  _buildAmbienceZones() {
    // WHY: 4 ambient-группы живут постоянно (gain=0 у неактивных), чтобы избежать частых create/disconnect в WebAudio
    this.ambienceZones = {};
    for (const [zone, cfg] of Object.entries(CONFIG.AUDIO.AMBIENCE_ZONES)) {
      const zoneGain = this.ctx.createGain();
      zoneGain.gain.value = 0;
      zoneGain.connect(this.ambienceBus);
      const group = { gainNode: zoneGain, target: 0, layers: [], rareTimers: [], cfg };
      this.ambienceZones[zone] = group;
      this._buildAmbienceLayers(zone, group);
      this._scheduleRareEvents(zone, group);
    }
    this.ambienceZones.village.gainNode.gain.value = 1;
    this.ambienceZones.village.target = 1;
    this.currentAmbienceZone = 'village';
  }

  _buildAmbienceLayers(zone, group) {
    const cfg = group.cfg;
    const buildLayer = (layerCfg) => {
      if (!layerCfg) return;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      const filter = this.ctx.createBiquadFilter();
      filter.type = layerCfg.type || 'bandpass';
      filter.frequency.value = layerCfg.freq;
      filter.Q.value = layerCfg.q;
      const g = this.ctx.createGain();
      g.gain.value = layerCfg.gain;
      const lfo = this.ctx.createOscillator();
      lfo.frequency.value = layerCfg.lfoHz;
      const lfoG = this.ctx.createGain();
      lfoG.gain.value = layerCfg.gain * 0.35;
      lfo.connect(lfoG);
      lfoG.connect(g.gain);
      src.connect(filter);
      filter.connect(g);
      g.connect(group.gainNode);
      src.start();
      lfo.start();
      group.layers.push({ src, filter, lfo, lfoG, g });
    };
    buildLayer(cfg.wind);
    buildLayer(cfg.sea);
  }

  _scheduleRareEvents(zone, group) {
    for (const evt of group.cfg.rare) {
      const schedule = () => {
        const ms = (evt.minS + Math.random() * (evt.maxS - evt.minS)) * 1000;
        const t = setTimeout(() => {
          // WHY: Играем редкие события только в активной зоне и не внутри приглушённой safe room (A5)
          if (this.currentAmbienceZone === zone && this.ctx?.state === 'running' && this.ambienceDuck <= 0.5) {
            this._spawnRareEvent(zone, evt.kind);
          }
          schedule();
        }, ms);
        group.rareTimers.push(t);
      };
      schedule();
    }
  }

  _spawnRareEvent(zone, kind) {
    const group = this.ambienceZones?.[zone];
    if (!group) return;
    const now = this.ctx.currentTime;
    const out = group.gainNode;
    switch (kind) {
      case 'dog':          this._spawnDog(out, now); break;
      case 'owl':          this._spawnOwl(out, now); break;
      case 'wolves':       this._spawnWolves(out, now); break;
      case 'creak':        this._spawnCreak(out, now); break;
      case 'branch_crack': this._spawnBranchCrack(out, now); break;
      case 'water_splash': this._spawnWaterSplash(out, now); break;
      case 'chain_creak':  this._spawnChainCreak(out, now); break;
      case 'echo_distant': this._spawnEchoDistant(out, now); break;
      case 'drip':         this._spawnDrip(out, now); break;
      case 'bell':         this._spawnBell(out, now); break;
      case 'seagull':      this._spawnSeagull(out, now); break;
    }
  }

  _spawnDog(out, now) {
    const count = 2 + (Math.random() > 0.5 ? 1 : 0);
    for (let i = 0; i < count; i++) {
      const t0 = now + i * 0.25;
      const osc = this.ctx.createOscillator();
      const lp = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(380, t0);
      osc.frequency.exponentialRampToValueAtTime(320, t0 + 0.1);
      lp.type = 'lowpass'; lp.frequency.value = 800;
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.025, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.11);
      osc.connect(lp); lp.connect(g); g.connect(out);
      osc.onended = () => { osc.disconnect(); lp.disconnect(); g.disconnect(); };
      osc.start(t0); osc.stop(t0 + 0.12);
    }
  }

  _spawnOwl(out, now) {
    for (let i = 0; i < 2; i++) {
      const t0 = now + i * 0.34;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(420, t0);
      osc.frequency.linearRampToValueAtTime(380, t0 + 0.22);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.022, t0 + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.23);
      osc.connect(g); g.connect(out);
      osc.onended = () => { osc.disconnect(); g.disconnect(); };
      osc.start(t0); osc.stop(t0 + 0.25);
    }
  }

  _spawnWolves(out, now) {
    const osc = this.ctx.createOscillator();
    const vib = this.ctx.createOscillator();
    const vibG = this.ctx.createGain();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    const f = 300 + Math.random() * 60;
    osc.frequency.setValueAtTime(f, now);
    osc.frequency.linearRampToValueAtTime(f * 0.83, now + 2.2);
    vib.frequency.value = 4.0;
    vibG.gain.value = 14;
    vib.connect(vibG); vibG.connect(osc.frequency);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.022, now + 0.4);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 2.2);
    osc.connect(g); g.connect(out);
    osc.onended = () => { osc.disconnect(); vib.disconnect(); vibG.disconnect(); g.disconnect(); };
    osc.start(now); vib.start(now);
    osc.stop(now + 2.25); vib.stop(now + 2.25);
  }

  _spawnCreak(out, now) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = 800; f.Q.value = 4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.03, now);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.12);
    src.connect(f); f.connect(g); g.connect(out);
    src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
    src.start(now); src.stop(now + 0.14);
  }

  _spawnBranchCrack(out, now) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = 600; f.Q.value = 2.5;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.03, now);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.06);
    src.connect(f); f.connect(g); g.connect(out);
    src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
    src.start(now); src.stop(now + 0.08);
  }

  _spawnWaterSplash(out, now) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = 1.6;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.028, now);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.15);
    src.connect(f); f.connect(g); g.connect(out);
    src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
    src.start(now); src.stop(now + 0.17);
  }

  _spawnChainCreak(out, now) {
    const o1 = this.ctx.createOscillator();
    const o2 = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o1.type = 'triangle';
    o1.frequency.setValueAtTime(800, now);
    o1.frequency.exponentialRampToValueAtTime(400, now + 0.25);
    o2.type = 'sine';
    o2.frequency.setValueAtTime(1200, now);
    o2.frequency.exponentialRampToValueAtTime(600, now + 0.2);
    g.gain.setValueAtTime(0.02, now);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.26);
    o1.connect(g); o2.connect(g); g.connect(out);
    o1.onended = () => { o1.disconnect(); o2.disconnect(); g.disconnect(); };
    o1.start(now); o2.start(now); o1.stop(now + 0.27); o2.stop(now + 0.22);
  }

  _spawnEchoDistant(out, now) {
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(80, now);
    osc.frequency.exponentialRampToValueAtTime(40, now + 0.1);
    g.gain.setValueAtTime(0.032, now);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.12);
    osc.connect(g); g.connect(out);
    if (this.sfxWetBus) g.connect(this.sfxWetBus);
    osc.onended = () => { osc.disconnect(); g.disconnect(); };
    osc.start(now); osc.stop(now + 0.14);
  }

  _spawnDrip(out, now) {
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(800, now);
    osc.frequency.exponentialRampToValueAtTime(200, now + 0.08);
    g.gain.setValueAtTime(0.018, now);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.09);
    osc.connect(g); g.connect(out);
    osc.onended = () => { osc.disconnect(); g.disconnect(); };
    osc.start(now); osc.stop(now + 0.1);
  }

  _spawnBell(out, now) {
    const vib = this.ctx.createOscillator();
    const vibG = this.ctx.createGain();
    vib.frequency.value = 2.0;
    vibG.gain.value = 3.0;
    vib.connect(vibG);
    for (const freq of [220, 330]) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      vibG.connect(osc.frequency);
      g.gain.setValueAtTime(0.05, now);
      g.gain.exponentialRampToValueAtTime(0.0005, now + 2.0);
      osc.connect(g); g.connect(out);
      osc.onended = () => { osc.disconnect(); g.disconnect(); };
      osc.start(now); osc.stop(now + 2.05);
    }
    vib.onended = () => { vib.disconnect(); vibG.disconnect(); };
    vib.start(now); vib.stop(now + 2.05);
  }

  _spawnSeagull(out, now) {
    for (let i = 0; i < 3; i++) {
      const t0 = now + i * 0.18;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(900, t0);
      osc.frequency.linearRampToValueAtTime(1100, t0 + 0.08);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.018, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.09);
      osc.connect(g); g.connect(out);
      osc.onended = () => { osc.disconnect(); g.disconnect(); };
      osc.start(t0); osc.stop(t0 + 0.1);
    }
  }

  _startMusic() {
    const mCfg = CONFIG.AUDIO.MUSIC;
    // Drone (55 Гц + 82.5 Гц, lowpass 200 Гц + tremolo LFO 0.3 Гц)
    const d1 = this.ctx.createOscillator();
    const d2 = this.ctx.createOscillator();
    d1.type = 'sine'; d2.type = 'sine';
    d1.frequency.value = mCfg.droneBase;
    d2.frequency.value = mCfg.droneFifth;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 200;
    const dGain = this.ctx.createGain();
    dGain.gain.value = 0.55;
    const trem = this.ctx.createOscillator();
    trem.frequency.value = 0.3;
    const tremG = this.ctx.createGain();
    tremG.gain.value = 0.18;
    trem.connect(tremG); tremG.connect(dGain.gain);
    d1.connect(lp); d2.connect(lp); lp.connect(dGain); dGain.connect(this.musicBus);
    d1.start(); d2.start(); trem.start();

    // Перкуссия и тревожный колокол по интенсивности боя
    let step = 0;
    this._drumTimer = setInterval(() => {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const intense = this.musicIntensity;

      const hitMain = (intense > 0.75) || (intense > 0.4 && step % 2 === 0);
      if (hitMain) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const f = this.ctx.createBiquadFilter();
        f.type = 'lowpass'; f.frequency.value = 120;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.65, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
        src.connect(f); f.connect(g); g.connect(this.musicBus);
        src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
        src.start(now); src.stop(now + 0.12);
      }
      if (intense > 0.75 && step % 2 === 1) {
        const src2 = this.ctx.createBufferSource();
        src2.buffer = this.noiseBuffer;
        const f2 = this.ctx.createBiquadFilter();
        f2.type = 'highpass'; f2.frequency.value = 400;
        const g2 = this.ctx.createGain();
        g2.gain.setValueAtTime(0.28, now);
        g2.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
        src2.connect(f2); f2.connect(g2); g2.connect(this.musicBus);
        src2.onended = () => { src2.disconnect(); f2.disconnect(); g2.disconnect(); };
        src2.start(now); src2.stop(now + 0.05);
      }
      if (intense > 0.9 && step % 8 === 0) {
        for (const freq of [240, 320]) {
          const b = this.ctx.createOscillator();
          const bg = this.ctx.createGain();
          b.type = 'sine'; b.frequency.value = freq;
          bg.gain.setValueAtTime(0.18, now);
          bg.gain.exponentialRampToValueAtTime(0.001, now + 2.0);
          b.connect(bg); bg.connect(this.musicBus);
          b.onended = () => { b.disconnect(); bg.disconnect(); };
          b.start(now); b.stop(now + 2.05);
        }
      }
      step++;
    }, 400);
  }

  _allowSound(key, minGapMs = 75) {
    const now = performance.now();
    const prev = this._lastSoundAt.get(key) || 0;
    if (now - prev < minGapMs) return false;
    this._lastSoundAt.set(key, now);
    return true;
  }

  // WHY: Освобождаем слоты по аудио-часам ctx.currentTime вместо setTimeout, который троттлится в фоновых вкладках до 1 Гц
  _reclaimVoices() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (let i = 0; i < this.voicePool.length; i++) {
      const slot = this.voicePool[i];
      if (slot.busy && now >= slot.until) {
        slot.busy = false;
        this.activeVoices = Math.max(0, this.activeVoices - 1);
      }
    }
  }

  _acquireVoice(x, y, z, { refDist = 4, maxDist = 52, dry = 0.7, wet = 0.3 } = {}) {
    if (!this.ctx || this.ctx.state !== 'running') return null;
    this._reclaimVoices();
    if (this.activeVoices >= MAX_ACTIVE_3D) return null;
    const v = this.voicePool.find((slot) => !slot.busy);
    if (!v) return null;
    v.busy = true;
    v.until = this.ctx.currentTime + 2.0;
    this.activeVoices++;
    v.panner.refDistance = refDist;
    v.panner.maxDistance = maxDist;
    v.panner.setPosition(x, y, z);
    v.dry.gain.value = dry;
    v.wet.gain.value = wet;
    return v;
  }

  _releaseVoice(v, delaySec) {
    if (!this.ctx || !v) return;
    v.until = this.ctx.currentTime + delaySec + 0.03;
  }

  updateListener(pos, forward) {
    if (!this.ctx) return;
    const l = this.ctx.listener;
    if (l.positionX) {
      l.positionX.value = pos.x; l.positionY.value = pos.y; l.positionZ.value = pos.z;
      l.forwardX.value = forward.x; l.forwardY.value = forward.y; l.forwardZ.value = forward.z;
    }
    if (this.ambiencePanner) {
      this.ambiencePanner.pan.value = Math.max(-0.4, Math.min(0.4, forward.x * 0.35));
    }
  }

  // Шаги по поверхности (100% dry, без реверба)
  playFootstep(x, y, z, surface = 'dirt') {
    const v = this._acquireVoice(x, y, z, { refDist: 2, maxDist: 16, dry: 1.0, wet: 0.0 });
    if (!v) return;
    const cfg = CONFIG.AUDIO.FOOTSTEP_SURFACES[surface] || CONFIG.AUDIO.FOOTSTEP_SURFACES.dirt;
    const now = this.ctx.currentTime;
    const pitch = 0.9 + Math.random() * 0.2;
    const vol = (0.7 + Math.random() * 0.3) * 0.16;
    const dur = cfg.len / 1000;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = cfg.freq * pitch;
    f.Q.value = surface === 'stone' ? 3.0 : 1.5;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(f); f.connect(g); g.connect(v.panner);
    src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
    src.start(now); src.stop(now + dur + 0.01);

    if (cfg.res) {
      const osc = this.ctx.createOscillator();
      const og = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = cfg.res * pitch;
      og.gain.setValueAtTime(vol * 0.45, now);
      og.gain.exponentialRampToValueAtTime(0.001, now + dur * 0.8);
      osc.connect(og); og.connect(v.panner);
      osc.onended = () => { osc.disconnect(); og.disconnect(); };
      osc.start(now); osc.stop(now + dur);
    }
    this._releaseVoice(v, dur + 0.02);
  }

  // WHY: Общие хелперы тона и шумового всплеска убирают дублирование в слоистом синтезе ударов по материалу
  _playTone(now, v, type, freqStart, freqEnd, dur, gain) {
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqStart), now);
    if (freqEnd && freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + dur);
    }
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g); g.connect(v.panner);
    osc.onended = () => { osc.disconnect(); g.disconnect(); };
    osc.start(now); osc.stop(now + dur + 0.01);
  }

  _playNoiseBurst(now, v, freqLow, freqHigh, dur, gain, type = 'bandpass') {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    if (type === 'bandpass') {
      f.frequency.value = freqLow + Math.random() * (freqHigh - freqLow);
      f.Q.value = 3;
    } else {
      f.frequency.value = freqHigh;
    }
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(f); f.connect(g); g.connect(v.panner);
    src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
    src.start(now); src.stop(now + dur + 0.01);
  }

  // Слоистый удар по материалу: flesh / bone / metal / wood / stone
  playMeleeHit({ material = 'flesh', weight = 0.5, x = 0, y = 1, z = 0 } = {}) {
    if (!this._allowSound('hit', 70)) return;
    const wet = material === 'stone' ? 0.55 : material === 'metal' ? 0.45 : 0.3;
    const v = this._acquireVoice(x, y, z, { refDist: 4, maxDist: 50, dry: 0.7, wet });
    if (!v) return;
    const now = this.ctx.currentTime;
    const mCfg = CONFIG.AUDIO.MELEE_HIT;
    let maxDur = 0.08;

    if (material === 'metal') {
      const mGain = 0.35 * (1 + weight * 0.3);
      this._playTone(now, v, 'triangle', 680, 260, 0.15, mGain);
      const ringF = (mCfg.ringByMaterial.metal || 2400) + Math.random() * 800;
      this._playTone(now, v, 'sine', ringF, ringF * 0.96, 0.25, 0.22 * (1 + weight * 0.2));
      maxDur = 0.27;
    } else if (material === 'wood') {
      this._playTone(now, v, 'sine', 180, 80, 0.06, 0.32 * (1 + weight * 0.15));
      this._playNoiseBurst(now, v, 600, 900, 0.08, 0.28 * (1 + weight * 0.15), 'bandpass');
      this._playNoiseBurst(now, v, 2200, 2800, 0.015, 0.24, 'bandpass');
      maxDur = 0.1;
    } else if (material === 'stone') {
      this._playTone(now, v, 'triangle', 90, 40, 0.1, 0.34 * (1 + weight * 0.2));
      this._playNoiseBurst(now, v, 80, 400, 0.06, 0.26, 'lowpass');
      this._playTone(now, v, 'sine', 320, 290, 0.2, 0.16);
      maxDur = 0.22;
    } else if (material === 'bone') {
      this._playTone(now, v, 'triangle', 120, 60, 0.08, 0.34 * (1 + weight * 0.15));
      this._playNoiseBurst(now, v, 1800, 2400, 0.03, 0.3, 'bandpass');
      this._playTone(now, v, 'square', 3200, 3200, 0.015, 0.16);
      maxDur = 0.1;
    } else {
      // flesh (сохранено поведение thud + squelch + опциональный ring)
      const fGain = 0.38 * (1 + weight * 0.15);
      const f0 = mCfg.thudFreq[0] + (1 - weight) * (mCfg.thudFreq[1] - mCfg.thudFreq[0]);
      this._playTone(now, v, weight > 0.65 ? 'triangle' : 'sine', f0, 38, 0.07, 0.32 + weight * 0.22);
      this._playNoiseBurst(now, v, mCfg.squelchFreq[0], mCfg.squelchFreq[1], 0.045, fGain, 'bandpass');
      const ringFreq = mCfg.ringByMaterial.flesh || 0;
      if (ringFreq > 0) {
        const len = 0.09 + weight * 0.16;
        this._playTone(now, v, 'sine', ringFreq, ringFreq, len, 0.15);
        maxDur = len + 0.02;
      }
    }
    this._releaseVoice(v, maxDur);
  }

  playArrowHit(material = 'flesh', x = 0, y = 1, z = 0) {
    this.playMeleeHit({ material, weight: 0.35, x, y, z });
    const v = this._acquireVoice(x, y, z, { refDist: 4, maxDist: 45, dry: 0.7, wet: 0.3 });
    if (!v) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(2000, now);
    f.frequency.exponentialRampToValueAtTime(800, now + 0.06);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    src.connect(f); f.connect(g); g.connect(v.panner);
    src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
    src.start(now); src.stop(now + 0.07);
    this._releaseVoice(v, 0.08);
  }

  playParry(x, y, z) {
    const v = this._acquireVoice(x, y, z, { refDist: 5, maxDist: 55, dry: 0.5, wet: 0.5 });
    if (!v) return;
    const now = this.ctx.currentTime;
    for (const freq of [1800, 2400]) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine'; osc.frequency.value = freq;
      g.gain.setValueAtTime(0.24, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      osc.connect(g); g.connect(v.panner);
      osc.onended = () => { osc.disconnect(); g.disconnect(); };
      osc.start(now); osc.stop(now + 0.42);
    }
    this._releaseVoice(v, 0.45);
  }

  // WHY: Отдельный высокий аккорд для идеального парирования (< 0.35 с) с повышенным ревербом (wet 0.6)
  playParryPerfect(x, y, z) {
    const v = this._acquireVoice(x, y, z, { refDist: 5, maxDist: 60, dry: 0.55, wet: 0.6 });
    if (!v) return;
    const t0 = this.ctx.currentTime;
    this._playTone(t0, v, 'sine', 2400, 4800, 0.2, 0.28);
    this._playTone(t0, v, 'triangle', 1200, 2400, 0.18, 0.2);
    this._releaseVoice(v, 0.24);
  }

  playZombieDeath(type, x, y, z) {
    const v = this._acquireVoice(x, y, z, { refDist: 4, maxDist: 48, dry: 0.7, wet: 0.3 });
    if (!v) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    const base = type === 'executioner' ? 68 : 90;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 0.5, now + 0.6);
    const shaper = this.ctx.createWaveShaper();
    shaper.curve = this.distCurve;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.26, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
    osc.connect(shaper); shaper.connect(g); g.connect(v.panner);
    osc.onended = () => { osc.disconnect(); shaper.disconnect(); g.disconnect(); };
    osc.start(now); osc.stop(now + 0.65);
    this._releaseVoice(v, 0.68);
  }

  playBowDraw(x, y, z, charge = 0) {
    const v = this._acquireVoice(x, y, z, { refDist: 2.5, maxDist: 18, dry: 0.9, wet: 0.1 });
    if (!v) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = 1200; f.Q.value = 5.5;
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 8;
    const lfoG = this.ctx.createGain();
    lfoG.gain.value = 180;
    lfo.connect(lfoG); lfoG.connect(f.frequency);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    src.connect(f); f.connect(g); g.connect(v.panner);
    src.onended = () => { src.disconnect(); f.disconnect(); lfo.disconnect(); lfoG.disconnect(); g.disconnect(); };
    src.start(now); lfo.start(now);
    src.stop(now + 0.44); lfo.stop(now + 0.44);

    if (charge > 0.8) {
      const br = this.ctx.createBufferSource();
      br.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 400;
      const bg = this.ctx.createGain();
      bg.gain.setValueAtTime(0.1, now);
      bg.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      br.connect(lp); lp.connect(bg); bg.connect(v.panner);
      br.onended = () => { br.disconnect(); lp.disconnect(); bg.disconnect(); };
      br.start(now); br.stop(now + 0.36);
    }
    this._releaseVoice(v, 0.46);
  }

  playOverholdTremor(x, y, z) {
    const nowMs = performance.now();
    if (nowMs - this._tremorCooldown < 380) return;
    this._tremorCooldown = nowMs;
    const v = this._acquireVoice(x, y, z, { refDist: 2, maxDist: 10, dry: 1.0, wet: 0.0 });
    if (!v) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = 650; f.Q.value = 4;
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 6;
    const lfoG = this.ctx.createGain();
    lfoG.gain.value = 0.08;
    const g = this.ctx.createGain();
    g.gain.value = 0.1;
    lfo.connect(lfoG); lfoG.connect(g.gain);
    src.connect(f); f.connect(g); g.connect(v.panner);
    src.onended = () => { src.disconnect(); f.disconnect(); lfo.disconnect(); lfoG.disconnect(); g.disconnect(); };
    src.start(now); lfo.start(now);
    src.stop(now + 0.32); lfo.stop(now + 0.32);
    this._releaseVoice(v, 0.35);
  }

  play3D(kind, x, y, z, opts = {}) {
    if (kind === 'bow_draw') { this.playBowDraw(x, y, z, opts.charge || 0); return; }
    if (kind === 'step') { this.playFootstep(x, y, z, opts.surface || 'dirt'); return; }
    if (kind === 'parry_perfect') { this.playParryPerfect(x, y, z); return; }
    if (kind !== 'horn' && !this._allowSound(kind, 80)) return;
    const v = this._acquireVoice(x, y, z, {
      refDist: kind === 'horn' ? 14 : 4,
      maxDist: kind === 'horn' ? 120 : 52,
      dry: 0.7, wet: 0.3
    });
    if (!v) return;
    const now = this.ctx.currentTime;
    const jitter = 0.92 + Math.random() * 0.16;

    if (kind === 'melee' || kind === 'block') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = kind === 'block' ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime((kind === 'block' ? 680 : 210) * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(kind === 'block' ? 260 : 65, now + 0.15);
      g.gain.setValueAtTime(0.28, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(g); g.connect(v.panner);
      osc.onended = () => { osc.disconnect(); g.disconnect(); };
      osc.start(now); osc.stop(now + 0.17);
      this._releaseVoice(v, 0.2);
    } else if (kind === 'crossbow' || kind === 'bow' || kind === 'throw') {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const f = this.ctx.createBiquadFilter();
      f.type = 'bandpass'; f.frequency.value = (kind === 'crossbow' ? 1450 : 920) * jitter;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.32, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      src.connect(f); f.connect(g); g.connect(v.panner);
      src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
      src.start(now); src.stop(now + 0.2);
      this._releaseVoice(v, 0.22);
    } else if (kind === 'zombie_attack' || kind === 'monk') {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime((kind === 'monk' ? 195 : 105) * jitter, now);
      osc.frequency.linearRampToValueAtTime(54, now + 0.36);
      const form = this.ctx.createBiquadFilter();
      form.type = 'bandpass'; form.frequency.value = kind === 'monk' ? 880 : 420; form.Q.value = 3.5;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.2, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
      osc.connect(form); form.connect(g); g.connect(v.panner);
      osc.onended = () => { osc.disconnect(); form.disconnect(); g.disconnect(); };
      osc.start(now); osc.stop(now + 0.42);
      this._releaseVoice(v, 0.45);
    } else if (kind === 'break' || kind === 'oil' || kind === 'fire') {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = kind === 'fire' ? 620 : 950;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.26, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      src.connect(f); f.connect(g); g.connect(v.panner);
      src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
      src.start(now); src.stop(now + 0.46);
      this._releaseVoice(v, 0.48);
    } else if (kind === 'monk_chant') {
      // WHY: Узнаваемый далёкий аудио-телеграф монаха (глухой колокол + мрачная квинта)
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc1.type = 'triangle'; osc2.type = 'sine';
      osc1.frequency.setValueAtTime(165 * jitter, now);
      osc2.frequency.setValueAtTime(247.5 * jitter, now);
      g.gain.setValueAtTime(0.01, now);
      g.gain.linearRampToValueAtTime(0.24, now + 0.12);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.15);
      osc1.connect(g); osc2.connect(g); g.connect(v.panner);
      osc1.onended = () => { osc1.disconnect(); osc2.disconnect(); g.disconnect(); };
      osc1.start(now); osc2.start(now); osc1.stop(now + 1.2); osc2.stop(now + 1.2);
      this._releaseVoice(v, 1.25);
    } else if (kind === 'boss_step') {
      // WHY: Тяжёлый саб-бас шаг Палача читается сквозь стены комнат
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(78 * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(32, now + 0.28);
      g.gain.setValueAtTime(0.42, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
      osc.connect(g); g.connect(v.panner);
      osc.onended = () => { osc.disconnect(); g.disconnect(); };
      osc.start(now); osc.stop(now + 0.34);
      this._releaseVoice(v, 0.36);
    } else if (kind === 'alchemist_throw') {
      // WHY: Разбитая склянка + шипение кислоты Чумного алхимика
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const f = this.ctx.createBiquadFilter();
      f.type = 'highpass'; f.frequency.value = 1800 * jitter;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.32, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
      src.connect(f); f.connect(g); g.connect(v.panner);
      src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
      src.start(now); src.stop(now + 0.55);
      this._releaseVoice(v, 0.58);
    } else if (kind === 'tank_roar') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(80 * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(45, now + 1.5);
      g.gain.setValueAtTime(0.01, now);
      g.gain.linearRampToValueAtTime(0.35, now + 0.15);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.5);
      osc.connect(g); g.connect(v.panner);
      osc.onended = () => { osc.disconnect(); g.disconnect(); };
      osc.start(now); osc.stop(now + 1.55);
      this._releaseVoice(v, 1.6);
    } else if (kind === 'tank_hit' || kind === 'tank_throw') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime((kind === 'tank_hit' ? 120 : 95) * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(40, now + 0.3);
      g.gain.setValueAtTime(0.4, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
      osc.connect(g); g.connect(v.panner);
      osc.onended = () => { osc.disconnect(); g.disconnect(); };
      osc.start(now); osc.stop(now + 0.34);
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 320;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.28, now); ng.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      src.connect(f); f.connect(ng); ng.connect(v.panner);
      src.onended = () => { src.disconnect(); f.disconnect(); ng.disconnect(); };
      src.start(now); src.stop(now + 0.24);
      this._releaseVoice(v, 0.38);
    } else if (kind === 'witch_cry') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(800 * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(400, now + 0.6);
      g.gain.setValueAtTime(0.01, now);
      g.gain.linearRampToValueAtTime(0.3, now + 0.06);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
      osc.connect(g); g.connect(v.panner);
      osc.onended = () => { osc.disconnect(); g.disconnect(); };
      osc.start(now); osc.stop(now + 0.65);
      this._releaseVoice(v, 0.68);
    } else if (kind === 'smoker_cough' || kind === 'smoker_pull') {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 320;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.3, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
      src.connect(f); f.connect(g); g.connect(v.panner);
      src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
      src.start(now); src.stop(now + 0.5);
      const osc = this.ctx.createOscillator();
      const og = this.ctx.createGain();
      osc.type = 'sine'; osc.frequency.setValueAtTime(200 * jitter, now); osc.frequency.linearRampToValueAtTime(140, now + 0.45);
      og.gain.setValueAtTime(0.18, now); og.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
      osc.connect(og); og.connect(v.panner);
      osc.onended = () => { osc.disconnect(); og.disconnect(); };
      osc.start(now); osc.stop(now + 0.48);
      this._releaseVoice(v, 0.52);
    } else if (kind === 'smoker_release') {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const f = this.ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 1500;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.26, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      src.connect(f); f.connect(g); g.connect(v.panner);
      src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
      src.start(now); src.stop(now + 0.22);
      this._releaseVoice(v, 0.25);
    } else if (kind === 'horn') {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(116.5, now);
      osc.frequency.linearRampToValueAtTime(123.5, now + 1.5);
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = 520;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.01, now);
      g.gain.linearRampToValueAtTime(0.4, now + 0.25);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.9);
      osc.connect(f); f.connect(g); g.connect(v.panner);
      osc.onended = () => { osc.disconnect(); f.disconnect(); g.disconnect(); };
      osc.start(now); osc.stop(now + 1.95);
      this._releaseVoice(v, 2.0);
    } else {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(kind === 'heal' ? 480 : 180, now);
      osc.frequency.exponentialRampToValueAtTime(kind === 'heal' ? 720 : 80, now + 0.14);
      g.gain.setValueAtTime(0.2, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(g); g.connect(v.panner);
      osc.onended = () => { osc.disconnect(); g.disconnect(); };
      osc.start(now); osc.stop(now + 0.17);
      this._releaseVoice(v, 0.2);
    }
  }
}