import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { CONFIG } from '/shared/config.js';
import { AudioSystem } from './audio.js';
import { createMaterialLibrary } from './textures.js';
import {
  createPlayerMesh,
  updatePlayerWeapon,
  createZombieMesh,
  animateCharacter,
  createDoorMesh,
  createShipMesh,
  BloodDecalPool
} from './models.js';
import { ParticleSystem } from './particles.js';
import { NetClient } from './net.js';
import { InputManager } from './input.js';

const VignetteChromaticShader = {
  uniforms: { tDiffuse: { value: null }, damage: { value: 0.0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float damage;
    varying vec2 vUv;
    void main() {
      vec2 off = (vUv - 0.5) * (0.008 * damage);
      float r = texture2D(tDiffuse, vUv + off).r;
      float g = texture2D(tDiffuse, vUv).g;
      float b = texture2D(tDiffuse, vUv - off).b;
      vec3 col = vec3(r, g, b);
      float d = distance(vUv, vec2(0.5));
      col *= smoothstep(0.92, 0.25, d);
      col.r += damage * 0.35 * smoothstep(0.3, 0.8, d);
      gl_FragColor = vec4(col, 1.0);
    }
  `
};

class GameClient {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.audio = new AudioSystem();
    this.map = null;
    this.playing = false;
    this.damageFlash = 0;
    this.lowQuality = false;
    this.fpsFrames = 0;
    this.fpsTime = performance.now();
    this.currentFps = 60;

    this.playerMeshes = new Map();
    this.zombieMeshes = new Map();
    this.doorMeshes = new Map();
    this.propMeshes = new Map();
    this.projMeshes = new Map();
    this.fireMeshes = new Map();
    this.torchLights = [];
    this.wallMeshes = [];
    this.drawbridgeMesh = null;
    this.safeGateMeshes = new Map();

    this._initEngine();
    this._initNetworkAndUI();
  }

  async _initEngine() {
    try {
      const gl = this.canvas.getContext('webgl2');
      if (!gl) throw new Error('WebGL2 недоступен в вашем браузере.');
      try {
        await RAPIER.init();
      } catch {
        console.warn('Rapier WASM на клиенте недоступен — используется встроенный raycast камеры.');
      }

      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, CONFIG.GRAPHICS.MAX_DPR));
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.05;

      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color(0x0b0e14);
      this.scene.fog = new THREE.FogExp2(0x0d1016, 0.022);

      this.camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.2, 140);
      this.mats = createMaterialLibrary();
      this.bloodPool = new BloodDecalPool(this.scene);
      this.particles = new ParticleSystem(this.scene);
      this.raycaster = new THREE.Raycaster();

      const hemi = new THREE.HemisphereLight(0x4c6282, 0x1a1510, 0.45);
      this.scene.add(hemi);
      this.moonLight = new THREE.DirectionalLight(0x7c9bc4, 0.9);
      this.moonLight.castShadow = true;
      this.moonLight.shadow.mapSize.set(1024, 1024);
      this.moonLight.shadow.camera.near = 2;
      this.moonLight.shadow.camera.far = 90;
      const d = 28;
      this.moonLight.shadow.camera.left = -d;
      this.moonLight.shadow.camera.right = d;
      this.moonLight.shadow.camera.top = d;
      this.moonLight.shadow.camera.bottom = -d;
      this.scene.add(this.moonLight, this.moonLight.target);

      for (let i = 0; i < CONFIG.GRAPHICS.MAX_ACTIVE_TORCH_LIGHTS; i++) {
        const l = new THREE.PointLight(0xff8c38, 12, 16, 1.8);
        l.position.set(0, -100, 0);
        this.scene.add(l);
        this.torchLights.push(l);
      }

      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.42, 0.5, 0.72);
      this.composer.addPass(this.bloomPass);
      this.postPass = new ShaderPass(VignetteChromaticShader);
      this.composer.addPass(this.postPass);

      window.addEventListener('resize', () => {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.composer.setSize(window.innerWidth, window.innerHeight);
      });

      this.input = new InputManager(this.canvas, (type, slot) => this._onLocalAction(type, slot));
      this.lastFrame = performance.now();
      requestAnimationFrame((t) => this._loop(t));
    } catch (err) {
      document.getElementById('fallback-reason').textContent = err.message;
      document.getElementById('fallback-screen').classList.remove('hidden');
    }
  }

  _initNetworkAndUI() {
    const urlRoom = new URLSearchParams(window.location.search).get('room');
    if (urlRoom) document.getElementById('room-code-input').value = urlRoom.toUpperCase();

    this.net = new NetClient({
      onRoomState: (state) => this._renderLobby(state),
      onGameInit: ({ map }) => this._buildWorld(map),
      onSnapshot: (snap) => this._onSnapshot(snap),
      onEvent: (ev) => this._onServerEvent(ev),
      onChat: (msg) => this._appendChat(msg.sender, msg.text),
      onError: (e) => { document.getElementById('lobby-error').textContent = e.message; }
    });

    document.getElementById('btn-create').onclick = () => {
      this.audio.unlock();
      this.net.createRoom(document.getElementById('player-name').value || 'Рыцарь');
    };
    document.getElementById('btn-join').onclick = () => {
      this.audio.unlock();
      this.net.joinRoom(
        document.getElementById('room-code-input').value,
        document.getElementById('player-name').value || 'Странник'
      );
    };
    document.getElementById('btn-invite').onclick = () => {
      const code = document.getElementById('room-code-display').textContent;
      const url = `${location.origin}/?room=${code}`;
      navigator.clipboard?.writeText(url);
      this._showBanner(`Ссылка скопирована: ?room=${code}`);
    };
    document.querySelectorAll('.cls-btn').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('.cls-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.net.selectClass(btn.dataset.cls);
      };
    });
    document.getElementById('btn-ready').onclick = () => this.net.toggleReady();
    document.getElementById('btn-start').onclick = () => this.net.startGame();
    document.getElementById('btn-restart').onclick = () => this.net.restart();

    const chatInput = document.getElementById('chat-input');
    chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && chatInput.value.trim()) {
        this.net.sendChat(chatInput.value.trim());
        chatInput.value = '';
        chatInput.blur();
      }
    });
  }

  _renderLobby(state) {
    document.getElementById('join-section').classList.add('hidden');
    document.getElementById('room-section').classList.remove('hidden');
    document.getElementById('room-code-display').textContent = state.code;

    const list = document.getElementById('lobby-players');
    list.innerHTML = '';
    for (const p of state.players) {
      const li = document.createElement('li');
      const clsName = CONFIG.CLASSES[p.cls]?.name || p.cls;
      li.innerHTML = `<span>${p.name} (${clsName})</span><span>${p.ready ? 'Готов' : 'Ожидание'}</span>`;
      list.appendChild(li);
    }

    const startBtn = document.getElementById('btn-start');
    startBtn.classList.toggle('hidden', state.hostId !== this.net.socket.id);

    if (state.phase === 'playing') {
      document.getElementById('lobby-screen').classList.add('hidden');
      document.getElementById('end-screen').classList.add('hidden');
      document.getElementById('hud').classList.remove('hidden');
    }
  }

  _buildWorld(map) {
    this.map = map;
    this.playing = true;

    for (const m of [...this.wallMeshes, ...this.doorMeshes.values(), ...this.propMeshes.values(), ...this.playerMeshes.values(), ...this.zombieMeshes.values()]) {
      this.scene.remove(m);
    }
    this.wallMeshes = [];
    this.doorMeshes.clear();
    this.propMeshes.clear();
    this.playerMeshes.clear();
    this.zombieMeshes.clear();

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, map.totalLength + 40), this.mats.dirt);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, map.totalLength / 2);
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.wallMeshes.push(floor);

    for (const w of map.walls) {
      const mat = w.mat === 'tree' ? this.mats.tree : w.mat === 'wood' ? this.mats.wood : this.mats.stone;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w.sx, w.sy, w.sz), mat);
      mesh.position.set(w.x, w.y, w.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      this.wallMeshes.push(mesh);

      if (w.mat === 'tree') {
        const crown = new THREE.Mesh(new THREE.ConeGeometry(2.4, 4.5, 6), this.mats.foliage);
        crown.position.set(w.x, w.sy + 1.2, w.z);
        this.scene.add(crown);
        this.wallMeshes.push(crown);
      }
    }

    for (const d of map.doors) {
      const doorObj = createDoorMesh(d, this.mats);
      this.scene.add(doorObj);
      this.doorMeshes.set(d.id, doorObj);
    }

    for (const p of map.props) {
      const geo = p.kind === 'barrel'
        ? new THREE.CylinderGeometry(p.sx / 2, p.sx / 2, p.sy, 10)
        : new THREE.BoxGeometry(p.sx, p.sy, p.sz);
      const mesh = new THREE.Mesh(geo, this.mats.wood);
      mesh.position.set(p.x, p.y, p.z);
      mesh.castShadow = true;
      this.scene.add(mesh);
      this.propMeshes.set(p.id, mesh);
    }

    for (const t of map.torches) {
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.1, 6), this.mats.wood);
      stick.position.set(t.x, t.y - 0.5, t.z);
      const flame = new THREE.Mesh(new THREE.OctahedronGeometry(0.2), this.mats.fire);
      flame.position.set(t.x, t.y + 0.12, t.z);
      this.scene.add(stick, flame);
      this.wallMeshes.push(stick, flame);
    }

    for (const c of map.weaponCaches) {
      const crate = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.8, 0.9), this.mats.metal);
      crate.position.set(c.x, 0.4, c.z);
      this.scene.add(crate);
      this.wallMeshes.push(crate);
    }

    for (const inter of map.interactives) {
      if (inter.kind === 'drawbridge') {
        const bridge = new THREE.Mesh(new THREE.BoxGeometry(inter.sx, inter.sy, inter.sz), this.mats.wood);
        bridge.position.set(inter.x, 3.8, inter.z);
        bridge.rotation.x = Math.PI / 2.2;
        this.scene.add(bridge);
        this.drawbridgeMesh = { mesh: bridge, base: inter };

        const lever = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.4, 0.4), this.mats.fire);
        lever.position.set(inter.leverX, 0.7, inter.leverZ);
        this.scene.add(lever);
        this.wallMeshes.push(lever);
      } else if (inter.kind === 'safe_room_gate') {
        const gate = new THREE.Mesh(new THREE.BoxGeometry(inter.sx, inter.sy, inter.sz), this.mats.metal);
        gate.position.set(inter.x, inter.y, inter.exitZ);
        this.scene.add(gate);
        this.safeGateMeshes.set(inter.id, gate);
      } else if (inter.kind === 'evac_horn') {
        const horn = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.4, 8), this.mats.metal);
        horn.position.set(inter.x, 1.1, inter.z);
        this.scene.add(horn);
        this.wallMeshes.push(horn);
      }
    }

    if (map.evacZone) {
      const ship = createShipMesh(map.evacZone, this.mats);
      this.scene.add(ship);
      this.wallMeshes.push(ship);
    }
  }

  _onLocalAction(type, slot) {
    if (!this.playing) return;
    this.audio.unlock();

    // Мгновенный отклик анимации взмаха/броска на локальном персонаже
    if (type === 'melee' || type === 'throw') {
      const myMesh = this.playerMeshes.get(this.net.selfId);
      if (myMesh?.userData.rig) myMesh.userData.rig.swingT = 1.0;
    }

    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    this.net.sendAction({
      type, slot,
      origin: [this.net.localPos.x, this.net.localPos.y + 0.6, this.net.localPos.z],
      dir: [dir.x, dir.y, dir.z]
    });
  }

  _onSnapshot(snap) {
    const me = snap.players.find((p) => p.id === this.net.selfId);
    if (me) {
      document.getElementById('hp-fill').style.width = `${Math.max(0, (me.hp / me.maxHp) * 100)}%`;
      document.getElementById('hp-text').textContent = me.state === 'downed' ? `РАНЕН (${me.hp})` : `${me.hp}/${me.maxHp}`;
      document.getElementById('stam-fill').style.width = `${me.stam}%`;
      document.getElementById('slot-melee').textContent = CONFIG.MELEE_WEAPONS[me.melee]?.name || me.melee;
      document.getElementById('slot-ranged').textContent = `${CONFIG.RANGED_WEAPONS[me.ranged]?.name || me.ranged} (${me.ammo})`;
      document.getElementById('slot-1').textContent = `Факел (${me.cons.torch || 0})`;
      document.getElementById('slot-2').textContent = `Масло (${me.cons.oil_pot || 0})`;
      document.getElementById('slot-3').textContent = `Камень (${me.cons.stone || 0})`;
      document.getElementById('slot-4').textContent = `Аптечка (${me.cons.medkit || 0})`;
    }

    const obj = document.getElementById('objective-box');
    if (snap.evacActive) {
      obj.textContent = `ОБОРОНА ПОРТА! Корабль отплывает через: ${snap.evacTimer} с`;
    } else {
      const segNames = ['Деревня', 'Лес', 'Мост', 'Замок и порт'];
      obj.textContent = `Сегмент ${snap.checkpoint + 1}/4: ${segNames[snap.checkpoint] || 'Порт'} · ИИ: ${snap.directorState}`;
    }

    const teamEl = document.getElementById('team-panel');
    teamEl.innerHTML = '';
    for (const p of snap.players) {
      const card = document.createElement('div');
      card.className = `ally-card ${p.state === 'downed' ? 'downed' : ''}`;
      const status = p.state === 'downed' ? ' [ПОДНЯТЬ!]' : p.state === 'dead' ? ' [ПАЛ]' : '';
      card.innerHTML = `<div>${p.name}${status}</div><div class="ally-bar"><div style="width:${(p.hp / p.maxHp) * 100}%"></div></div>`;
      teamEl.appendChild(card);
    }

    document.getElementById('ping-display').textContent = `${this.net.pingMs} мс`;
    this._drawMinimap(snap, me);
  }

  _onServerEvent(ev) {
    if (ev.kind === 'hit') {
      this.particles.emit(ev.x, ev.y, ev.z, 10, 0x9e0b0b, 4.5, 14, 0.5);
      this.bloodPool.spawn(ev.x, ev.z);
      const targetMesh = ev.isPlayer ? this.playerMeshes.get(ev.targetId) : this.zombieMeshes.get(ev.targetId);
      if (targetMesh?.userData.rig) targetMesh.userData.rig.hurtT = 1.0;
      if (ev.isPlayer && ev.targetId === this.net.selfId) this.damageFlash = 1.0;
    } else if (ev.kind === 'shot') {
      this.audio.play3D(ev.weapon === 'crossbow' ? 'crossbow' : 'bow', ev.x, ev.y, ev.z);
    } else if (ev.kind === 'break') {
      this.audio.play3D('break', ev.x, ev.y, ev.z);
      this.particles.emit(ev.x, ev.y, ev.z, 18, 0x7a5432, 6, 16, 0.8);
    } else if (ev.kind === 'sound') {
      this.audio.play3D(ev.sound, ev.x, ev.y, ev.z);
      if (ev.sound === 'zombie_attack') {
        for (const zm of this.zombieMeshes.values()) {
          if (Math.hypot(zm.position.x - ev.x, zm.position.z - ev.z) < 2.5 && zm.userData.rig) {
            zm.userData.rig.swingT = 1.0;
          }
        }
      }
    } else if (ev.kind === 'horde') {
      this._showBanner(ev.title);
      this.audio.play3D('horn', this.net.localPos.x, 2, this.net.localPos.z);
    } else if (ev.kind === 'checkpoint') {
      this._showBanner('ЧЕКПОИНТ! Безопасная комната');
    } else if (ev.kind === 'evac') {
      this.audio.play3D('horn', ev.x, ev.y, ev.z);
      this._showBanner('ЭВАКУАЦИЯ! ДЕРЖИТЕСЬ 35 СЕКУНД!');
    } else if (ev.kind === 'victory' || ev.kind === 'defeat') {
      document.getElementById('end-title').textContent = ev.kind === 'victory' ? 'ЭВАКУАЦИЯ УСПЕШНА!' : 'КОМАНДА ПАЛА';
      document.getElementById('end-desc').textContent = ev.kind === 'victory'
        ? 'Корабль отчалил от проклятых берегов.'
        : 'Возрождение на последнем чекпоинте через 4 секунды...';
      document.getElementById('end-screen').classList.remove('hidden');
    }
  }

  _showBanner(text) {
    const el = document.getElementById('banner-alert');
    el.textContent = text;
    el.classList.remove('hidden');
    clearTimeout(this._bannerT);
    this._bannerT = setTimeout(() => el.classList.add('hidden'), 3500);
  }

  _appendChat(sender, text) {
    const log = document.getElementById('chat-log');
    const div = document.createElement('div');
    div.innerHTML = `<strong>${sender}:</strong> ${text}`;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }

  _drawMinimap(snap, me) {
    if (!me || !this.map) return;
    const canvas = document.getElementById('minimap');
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, 150, 150);
    const scale = 1.9;
    const cx = 75, cy = 75;

    ctx.fillStyle = '#d93b3b';
    for (const z of snap.zombies) {
      const dx = (z.x - me.x) * scale;
      const dz = (z.z - me.z) * scale;
      if (Math.abs(dx) < 72 && Math.abs(dz) < 72) ctx.fillRect(cx + dx - 2, cy - dz - 2, 4, 4);
    }
    for (const p of snap.players) {
      const dx = (p.x - me.x) * scale;
      const dz = (p.z - me.z) * scale;
      ctx.fillStyle = p.id === me.id ? '#ffffff' : p.state === 'downed' ? '#ff9900' : '#4cc26b';
      ctx.beginPath();
      ctx.arc(cx + dx, cy - dz, p.id === me.id ? 4 : 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    if (this.map.evacZone) {
      const dx = Math.max(-68, Math.min(68, (this.map.evacZone.x - me.x) * scale));
      const dz = Math.max(-68, Math.min(68, (this.map.evacZone.z - me.z) * scale));
      ctx.fillStyle = '#ffcf4d';
      ctx.fillRect(cx + dx - 4, cy - dz - 4, 8, 8);
    }
  }

  _syncSceneFromInterp(interp, dt) {
    const { prev, next, alpha } = interp;
    const lerp = (a, b) => a + (b - a) * alpha;

    const activeP = new Set();
    for (const pNext of next.players) {
      activeP.add(pNext.id);
      let mesh = this.playerMeshes.get(pNext.id);
      if (!mesh) {
        mesh = createPlayerMesh(pNext.cls);
        this.scene.add(mesh);
        this.playerMeshes.set(pNext.id, mesh);
      }
      updatePlayerWeapon(mesh, pNext.melee);

      const isSelf = pNext.id === this.net.selfId;
      if (isSelf) {
        mesh.position.set(this.net.localPos.x, this.net.localPos.y, this.net.localPos.z);
        mesh.rotation.y = this.input.yaw;
      } else {
        const pPrev = prev.players.find((p) => p.id === pNext.id) || pNext;
        mesh.position.set(lerp(pPrev.x, pNext.x), lerp(pPrev.y, pNext.y), lerp(pPrev.z, pNext.z));
        mesh.rotation.y = pNext.yaw;
      }
      mesh.visible = pNext.state !== 'dead';
      animateCharacter(
        mesh,
        { lifeState: pNext.state, blocking: pNext.blocking, rolling: pNext.rolling },
        dt,
        this.camera.position,
        isSelf ? () => this.audio.play3D('step', mesh.position.x, mesh.position.y, mesh.position.z) : null
      );
    }
    for (const [id, m] of this.playerMeshes.entries()) {
      if (!activeP.has(id)) { this.scene.remove(m); this.playerMeshes.delete(id); }
    }

    const activeZ = new Set();
    for (const zNext of next.zombies) {
      activeZ.add(zNext.id);
      let mesh = this.zombieMeshes.get(zNext.id);
      if (!mesh) {
        mesh = createZombieMesh(zNext.type);
        this.scene.add(mesh);
        this.zombieMeshes.set(zNext.id, mesh);
      }
      const zPrev = prev.zombies.find((z) => z.id === zNext.id) || zNext;
      mesh.position.set(lerp(zPrev.x, zNext.x), lerp(zPrev.y, zNext.y), lerp(zPrev.z, zNext.z));
      mesh.rotation.y = zNext.yaw;
      animateCharacter(
        mesh,
        { hp: zNext.hp, maxHp: zNext.maxHp, stunned: zNext.stunned },
        dt,
        this.camera.position
      );
      if (zNext.burning && Math.random() < 0.25) {
        this.particles.emit(mesh.position.x, mesh.position.y + 0.6, mesh.position.z, 1, 0xff6600, 1.5, -2, 0.4);
      }
    }
    for (const [id, m] of this.zombieMeshes.entries()) {
      if (!activeZ.has(id)) { this.scene.remove(m); this.zombieMeshes.delete(id); }
    }

    for (const d of next.doors) {
      const dm = this.doorMeshes.get(d.id);
      if (!dm) continue;
      dm.visible = d.alive;
      dm.rotation.y = d.angle;
      const mat = dm.userData.mesh.material;
      if (d.stage === 1) mat.color.setHex(0x886248);
      else if (d.stage === 2) mat.color.setHex(0x523421);
    }

    for (const pr of next.props) {
      const pm = this.propMeshes.get(pr.id);
      if (!pm) continue;
      pm.visible = pr.alive;
      if (pr.alive) {
        pm.position.set(pr.x, pr.y, pr.z);
        pm.quaternion.set(pr.qx, pr.qy, pr.qz, pr.qw);
      }
    }

    const activePr = new Set();
    for (const pr of next.projectiles) {
      activePr.add(pr.id);
      let m = this.projMeshes.get(pr.id);
      if (!m) {
        m = new THREE.Mesh(
          new THREE.SphereGeometry(0.14, 6, 6),
          pr.kind === 'fire_arrow' || pr.kind === 'torch' ? this.mats.fire : this.mats.metal
        );
        this.scene.add(m);
        this.projMeshes.set(pr.id, m);
      }
      m.position.set(pr.x, pr.y, pr.z);
    }
    for (const [id, m] of this.projMeshes.entries()) {
      if (!activePr.has(id)) { this.scene.remove(m); this.projMeshes.delete(id); }
    }

    const activeF = new Set();
    for (const f of next.fires) {
      activeF.add(f.id);
      let m = this.fireMeshes.get(f.id);
      if (!m) {
        m = new THREE.Mesh(new THREE.CircleGeometry(f.r, 14), f.burning ? this.mats.fire : this.mats.oil);
        m.rotation.x = -Math.PI / 2;
        this.scene.add(m);
        this.fireMeshes.set(f.id, m);
      }
      m.position.set(f.x, f.y, f.z);
      m.material = f.burning ? this.mats.fire : this.mats.oil;
      if (f.burning && Math.random() < 0.4) {
        this.particles.emit(f.x + (Math.random() - 0.5) * f.r, 0.2, f.z + (Math.random() - 0.5) * f.r, 1, 0xff7722, 1.6, -3, 0.5);
      }
    }
    for (const [id, m] of this.fireMeshes.entries()) {
      if (!activeF.has(id)) { this.scene.remove(m); this.fireMeshes.delete(id); }
    }

    for (const inter of next.interactives) {
      if (inter.kind === 'drawbridge' && this.drawbridgeMesh) {
        const p = inter.progress;
        this.drawbridgeMesh.mesh.rotation.x = (1 - p) * (Math.PI / 2.2);
        this.drawbridgeMesh.mesh.position.y = 0.25 + (1 - p) * 3.55;
      } else if (inter.kind === 'safe_room_gate') {
        const gm = this.safeGateMeshes.get(inter.id);
        if (gm && inter.state === 'exit_open') gm.position.y = 6.2;
      }
    }
  }

  _updateCameraAndLights(dt) {
    const target = new THREE.Vector3(this.net.localPos.x, this.net.localPos.y + 1.35, this.net.localPos.z);
    const idealDist = 4.6;
    const camDir = new THREE.Vector3(
      Math.sin(this.input.yaw) * Math.cos(this.input.pitch),
      -Math.sin(this.input.pitch),
      Math.cos(this.input.yaw) * Math.cos(this.input.pitch)
    ).normalize();

    let dist = idealDist;
    this.raycaster.set(target, camDir);
    this.raycaster.far = idealDist;
    const hits = this.raycaster.intersectObjects(this.wallMeshes, false);
    if (hits.length > 0) dist = Math.max(1.1, hits[0].distance - 0.35);

    const desiredPos = target.clone().addScaledVector(camDir, dist);
    this.camera.position.lerp(desiredPos, Math.min(1, dt * 16));
    this.camera.lookAt(target);

    this.moonLight.position.set(target.x + 18, 34, target.z - 16);
    this.moonLight.target.position.copy(target);

    if (this.map) {
      const sorted = [...this.map.torches]
        .map((t) => ({ t, d: Math.hypot(t.x - target.x, t.z - target.z) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, this.torchLights.length);

      const flicker = 11 + Math.sin(performance.now() * 0.015) * 1.5;
      sorted.forEach((item, idx) => {
        const l = this.torchLights[idx];
        l.position.set(item.t.x, item.t.y + 0.3, item.t.z);
        l.intensity = flicker;
      });
    }

    const fwd = new THREE.Vector3();
    this.camera.getWorldDirection(fwd);
    this.audio.updateListener(this.camera.position, fwd);
  }

  _loop(now) {
    requestAnimationFrame((t) => this._loop(t));
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;

    this.fpsFrames++;
    if (now - this.fpsTime >= 1000) {
      this.currentFps = this.fpsFrames;
      this.fpsFrames = 0;
      this.fpsTime = now;
      document.getElementById('fps-display').textContent = `${this.currentFps} FPS`;
      if (this.playing && this.currentFps < CONFIG.GRAPHICS.AUTO_DOWNGRADE_FPS && !this.lowQuality) {
        this.lowQuality = true;
        this.renderer.setPixelRatio(1);
        this.renderer.shadowMap.enabled = false;
        this.bloomPass.enabled = false;
      }
    }

    if (this.playing) {
      const sample = this.input.sample();
      this.net.sendInput(sample, dt);
      const interp = this.net.getInterpolatedState();
      if (interp) this._syncSceneFromInterp(interp, dt);
      this._updateCameraAndLights(dt);
    }

    this.particles.update(dt);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 2.2);
    this.postPass.uniforms.damage.value = this.damageFlash;
    this.composer.render();
  }
}

new GameClient();
