import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { CONFIG } from '/shared/config.js';
import { AudioSystem } from './audio.js';
import { createMaterialLibrary, createMossTexture, createCobwebTexture, createNightEnvMap } from './textures.js';
import { PBRTextureLoader, PBR_MANIFEST } from './texturesPBR.js';
import {
  createPlayerMesh,
  updatePlayerWeapon,
  triggerMeleeSwing,
  triggerFlinch,
  triggerDeath,
  applyBloodDecal,
  clearBloodDecals,
  createZombieMesh,
  animateCharacter,
  applyFootIK,
  createProjectileMesh,
  createStuckArrow,
  createFirstPersonRig,
  updateFirstPersonRig,
  ZombieCorpseManager,
  createDoorMesh,
  createShipMesh,
  BloodDecalPool,
  syncSharedMaterialsWithPBR,
  setSharedMaterialsNormalQuality
} from './models.js';
import { ParticleSystem } from './particles.js';
import { NetClient } from './net.js';
import { InputManager } from './input.js';
import { QualityManager } from './quality.js';
import { GameFeelManager } from './gameFeel.js';

// WHY: Пресеты качества с fallback, чтобы main.js работал сразу до обновления shared/config.js
const QUALITY_PRESETS = CONFIG.GRAPHICS.PRESETS || {
  LOW:    { dpr: 1.0, shadows: false, shadowSize: 512,  ssao: false, bloom: false, dof: false, grain: 0.0,  godRays: 0.0 },
  MEDIUM: { dpr: 1.25, shadows: true, shadowSize: 1024, ssao: false, bloom: true,  dof: false, grain: 0.02, godRays: 0.12 },
  HIGH:   { dpr: 1.5, shadows: true,  shadowSize: 1024, ssao: true,  bloom: true,  dof: true,  grain: 0.03, godRays: 0.2 },
  ULTRA:  { dpr: 2.0, shadows: true,  shadowSize: 2048, ssao: true,  bloom: true,  dof: true,  grain: 0.035, godRays: 0.28 }
};
const PRESET_ORDER = ['ULTRA', 'HIGH', 'MEDIUM', 'LOW'];
const ZOMBIE_MINIMAP_COLORS = {
  runner: '#ff8844',
  brute: '#aa2222',
  bomber: '#88ff44',
  spitter: '#44ffcc',
  peasant: '#d93b3b',
  pitchfork: '#ff8844',
  knight: '#aa2222',
  archer: '#44ffcc',
  monk: '#88ff44',
  executioner: '#ff00aa'
};

const LOD_DIST = {
  ULTRA:  { detail: 14, mid: 28, silhouette: 48 },
  HIGH:   { detail: 12, mid: 25, silhouette: 45 },
  MEDIUM: { detail: 8,  mid: 18, silhouette: 35 },
  LOW:    { detail: 5,  mid: 12, silhouette: 25 }
};

// WHY: Переиспользуемый вектор цели look-at для зомби исключает аллокации в _syncSceneFromInterp
const _tmpLookAt = new THREE.Vector3();
const _tmpHitPt = new THREE.Vector3();
const _tmpHitNorm = new THREE.Vector3();
const _tmpQPrev = new THREE.Quaternion();
const _tmpQNext = new THREE.Quaternion();

const SHADOW_BOUNDS = {
  ULTRA:  { d: 34, far: 110 },
  HIGH:   { d: 24, far: 90 },
  MEDIUM: { d: 16, far: 70 }
};

// WHY: Объединяем God-Rays bleed, легкий DoF прицеливания, film grain, виньетку и heartbeat-эффект урона в один ShaderPass ради экономии fillrate
const MedievalPostShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0.0 },
    uDamage: { value: 0.0 },
    uLowHp: { value: 0.0 },
    uDof: { value: 0.0 },
    uGrain: { value: 0.03 },
    uGodRays: { value: 0.2 },
    uMoonScreen: { value: new THREE.Vector2(0.5, 0.78) }
  },
  vertexShader: `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uDamage;
    uniform float uLowHp;
    uniform float uDof;
    uniform float uGrain;
    uniform float uGodRays;
    uniform vec2 uMoonScreen;
    varying vec2 vUv;

    float rand(vec2 co) {
      return fract(sin(dot(co.xy, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float dist = length(centered);

      // Лёгкий DoF по краям при натяжении лука + размытие при ранении
      float blurAmt = (uDof * 0.0022 + uDamage * 0.0025) * smoothstep(0.18, 0.72, dist);
      float ca = (0.002 + uDamage * 0.011) * dist;

      vec3 col;
      col.r = texture2D(tDiffuse, vUv + centered * ca).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv - centered * ca).b;

      if (blurAmt > 0.0001) {
        vec3 b = (
          texture2D(tDiffuse, vUv + vec2(blurAmt, 0.0)).rgb +
          texture2D(tDiffuse, vUv - vec2(blurAmt, 0.0)).rgb +
          texture2D(tDiffuse, vUv + vec2(0.0, blurAmt)).rgb +
          texture2D(tDiffuse, vUv - vec2(0.0, blurAmt)).rgb
        ) * 0.25;
        col = mix(col, b, 0.55);
      }

      // Экранная аппроксимация лунных God Rays (холодное свечение от положения луны)
      if (uGodRays > 0.001) {
        float moonDist = distance(vUv, uMoonScreen);
        float halo = exp(-moonDist * 4.2) * uGodRays;
        col += vec3(0.32, 0.48, 0.72) * halo;
      }

      // Виньетка + пульсация сердцебиения при уроне / низком HP
      float pulse = (sin(uTime * 6.5) * 0.5 + 0.5) * uLowHp;
      float vig = smoothstep(0.95, 0.24, dist);
      col *= mix(0.92, 1.0, vig);
      float bloodEdge = smoothstep(0.28, 0.82, dist) * clamp(uDamage * 0.65 + pulse * 0.42, 0.0, 0.85);
      col = mix(col, vec3(0.55, 0.03, 0.03), bloodEdge);

      // Тонкий film grain для кинематографичной тёмной картинки
      if (uGrain > 0.001) {
        col += (rand(vUv + fract(uTime)) - 0.5) * uGrain;
      }

      gl_FragColor = vec4(col, 1.0);
    }
  `
};

// WHY: Процедурный скайбокс с вертикальным градиентом «проклятой ночи», облачностью и диском луны
function createNightSkybox() {
  const geo = new THREE.SphereGeometry(125, 24, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uMoonDir: { value: new THREE.Vector3(0.32, 0.48, 0.82).normalize() }
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uMoonDir;
      varying vec3 vDir;

      void main() {
        float h = clamp(vDir.y, 0.0, 1.0);
        vec3 horizon = vec3(0.08, 0.11, 0.16);
        vec3 zenith  = vec3(0.015, 0.022, 0.045);
        vec3 col = mix(horizon, zenith, pow(h, 0.55));

        // Мягкие ночные облака
        float cloud = sin(vDir.x * 7.0 + uTime * 0.04) * cos(vDir.z * 6.0 - uTime * 0.03);
        col += vec3(0.03, 0.045, 0.07) * smoothstep(0.2, 0.9, cloud) * smoothstep(0.05, 0.45, h);

        // Луна + холодное гало
        float m = dot(normalize(vDir), uMoonDir);
        col += vec3(0.75, 0.86, 1.0) * smoothstep(0.9965, 0.9982, m);
        col += vec3(0.18, 0.28, 0.45) * pow(max(0.0, m), 28.0);

        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
  return new THREE.Mesh(geo, mat);
}

class GameClient {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.audio = new AudioSystem();
    this.map = null;
    this.playing = false;

    this.damageFlash = 0;
    this.lowHpFactor = 0;
    this.feel = new GameFeelManager();
    this.damageNumbersEnabled = localStorage.getItem('m4d_dmg_nums') === '1';
    this.brightness = Math.max(0.6, Math.min(2.0, Number(localStorage.getItem('m4d_brightness')) || 1.0));
    this.menuOrbitAngle = 0;

    this.qualityName = localStorage.getItem('m4d_quality') || 'HIGH';
    if (!QUALITY_PRESETS[this.qualityName]) this.qualityName = 'HIGH';
    this.fpsFrames = 0;
    this.fpsTime = performance.now();
    this.lowFpsStreak = 0;
    this.currentFps = 60;

    this.myRangedWeapon = 'bow';
    this.myMeleeWeapon = 'sword';
    this.myAmmo = 36;
    this.myState = 'alive';
    this.myBlocking = false;
    this.heldPropId = null;
    this.parryBuffUntil = 0;
    this._sendPerfectCounterPending = false;
    this.myHasShield = true;
    this.myClass = 'swordsman';
    this.cameraMode = 'first';
    this.headBobT = 0;

    this.bowDrawTime = 0;
    this.bowDrawing = false;
    this.bowCharge = 0;
    this.bowOverhold = 0;
    this.bowSpreadMult = 1.0;
    this._crossbowLoaded = true;
    this._crossbowReloadT = 0;
    this._throwPhase = 0;

    this.playerMeshes = new Map();
    this.zombieMeshes = new Map();
    this._dyingMeshes = new Map();
    this._splinters = [];
    this._stuckArrows = [];
    this._stuckArrowLimit = 40;
    this._waterMeshes = [];
    this._mistMeshes = [];
    this._specialIncomingT = 0;
    this._targetFogColor = new THREE.Color(0x161210);
    this._lastExplosion = { x: 0, z: 0, t: 0 };
    this.doorMeshes = new Map();
    this.propMeshes = new Map();
    this.projMeshes = new Map();
    this.fireMeshes = new Map();
    this.torchLights = [];
    this.torchFlames = [];
    this.lootBobMeshes = [];
    this._dmgDirT = 0;
    this._tmpMoonWorld = new THREE.Vector3();
    this._lastCrosshairHint = '';
    this._liveSnapProps = new Map();
    this._liveSnapDoors = new Map();
    this._liveSnapInter = new Map();
    this.colliderMeshes = []; // WHY: Отдельный массив стен/пола ускоряет raycast камеры в 3–5 раз
    this.decorMeshes = [];
    this.torchFlames = [];
    this.lootBobMeshes = [];
    this.drawbridgeMesh = null;
    this.safeGateMeshes = new Map();
    this.activePings = [];
    this._frustum = new THREE.Frustum();
    this._ikRaycaster = new THREE.Raycaster();
    this._ikRaycaster.far = 5.0;
    this._projScreen = new THREE.Matrix4();
    this._frustumT = 0;
    this.lastSnap = null;

    this._engineReady = false;
    this._enginePromise = this._initEngine();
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
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.9 * this.brightness;

      this.scene = new THREE.Scene();
      // WHY: Более прозрачный ночной туман — коридоры и враги хорошо видны на дистанции 25+ м
      this.scene.fog = new THREE.FogExp2(0x243347, 0.0075);

      this.skybox = createNightSkybox();
      this.scene.add(this.skybox);

      this.camera = new THREE.PerspectiveCamera(74, window.innerWidth / window.innerHeight, 0.08, 160);
      this.camera.rotation.order = 'YXZ';
      this.fpRig = createFirstPersonRig();
      // WHY: Скрываем оружие от 1-го лица на экране лобби, пока не начался матч
      this.fpRig.visible = false;
      this.camera.add(this.fpRig);
      this.scene.add(this.camera);

      const maxAniso = this.renderer.capabilities?.getMaxAnisotropy?.() || 8;
      this.mats = createMaterialLibrary(maxAniso);

      // WHY: Гибридный PBR — грузим 6 1K-наборов с Poly Haven CDN с прогресс-баром; при ошибке остаются процедурные
      this.pbrLoader = new PBRTextureLoader(this.renderer);
      const preloadEl = document.getElementById('texture-preload');
      const fillEl = document.getElementById('preload-fill');
      const statusEl = document.getElementById('preload-status');
      if (preloadEl) preloadEl.classList.remove('hidden');
      try {
        const res = await this.pbrLoader.loadAll((loaded, total, label) => {
          const pct = total > 0 ? Math.round((loaded / total) * 100) : 100;
          if (fillEl) fillEl.style.width = `${pct}%`;
          if (statusEl) statusEl.textContent = loaded < total ? `${label} (${loaded}/${total})` : 'Применение PBR-материалов...';
        });
        for (const key of Object.keys(PBR_MANIFEST)) {
          if (!this.mats[key]) continue;
          const opts = key === 'dirt' ? { repeat: [20, 20], normalScale: 0.75 } : { normalScale: 0.8 };
          this.pbrLoader.applyToMaterial(this.mats[key], key, opts);
        }
        // WHY: Крыши делят каменный набор со стенами, чтобы не выпадать из стиля при подгрузке CDN
        this.pbrLoader.applyToMaterial(this.mats.roof, 'stone', { normalScale: 0.8 });
        syncSharedMaterialsWithPBR(this.mats);
        console.info(`[PBR] CDN загружено: ${res.loaded}/${res.total}` + (res.failed.length ? ` (fallback: ${res.failed.join(', ')})` : ''));
      } catch (pbrErr) {
        console.warn('[PBR] Ошибка загрузки CDN — используются процедурные текстуры:', pbrErr);
        syncSharedMaterialsWithPBR(this.mats);
      } finally {
        if (preloadEl) preloadEl.classList.add('hidden');
      }
      // WHY: Ночная PMREM env-карта даёт реальные лунные и факельные блики на броне, оружии и воде
      try {
        this.scene.environment = createNightEnvMap(this.renderer);
      } catch (envErr) {
        console.warn('[PMREM] отключён на этом GPU:', envErr);
      }
      this.bloodPool = new BloodDecalPool(this.scene);
      this.particles = new ParticleSystem(this.scene, (bx, bz) => this.bloodPool.spawn(bx, bz));
      this.input = new InputManager(this.canvas, (type, slot) => this._onLocalAction(type, slot), (ev) => this._onBowEvent(ev));
      const sSync = document.getElementById('sens-slider');
      if (sSync) sSync.value = String(this.input.sensitivity);
      const bSync = document.getElementById('brightness-slider');
      const bpSync = document.getElementById('pause-brightness');
      const applyBrightness = (val) => {
        this.brightness = Math.max(0.6, Math.min(2.0, Number(val) || 1.0));
        localStorage.setItem('m4d_brightness', String(this.brightness));
        if (this.renderer) this.renderer.toneMappingExposure = 1.9 * this.brightness;
        if (bSync) bSync.value = String(this.brightness);
        if (bpSync) bpSync.value = String(this.brightness);
      };
      if (bSync) { bSync.value = String(this.brightness); bSync.oninput = (e) => applyBrightness(e.target.value); }
      if (bpSync) { bpSync.value = String(this.brightness); bpSync.oninput = (e) => applyBrightness(e.target.value); }
      this.corpses = new ZombieCorpseManager(this.scene, this.particles);
      this.raycaster = new THREE.Raycaster();

      // Прогнозируемая баллистическая дуга стрелы (до 8 м, стиль M&B)
      this._initTrajectoryLine();

      // Освещение: полусферический + основной лунный свет + холодный rim light сзади для силуэта
      // WHY: Ровный AmbientLight + усиленный HemisphereLight убирают «чёрные провалы» в закрытых комнатах с PBR
      const amb = new THREE.AmbientLight(0x9cb4d4, 1.35);
      const hemi = new THREE.HemisphereLight(0xc2dcf8, 0x8a7660, 2.4);
      this.scene.add(amb, hemi);

      this.moonLight = new THREE.DirectionalLight(0xc4dcff, 2.6);
      this.moonLight.castShadow = true;
      // WHY: shadow.bias + normalBias устраняют shadow acne на low-poly гранях без отрыва теней (peter-panning)
      this.moonLight.shadow.bias = -0.0004;
      this.moonLight.shadow.normalBias = 0.035;
      this.moonLight.shadow.camera.near = 2;
      this.moonLight.shadow.camera.far = 110;
      const d = 34;
      this.moonLight.shadow.camera.left = -d;
      this.moonLight.shadow.camera.right = d;
      this.moonLight.shadow.camera.top = d;
      this.moonLight.shadow.camera.bottom = -d;
      this.scene.add(this.moonLight, this.moonLight.target);

      this.rimLight = new THREE.DirectionalLight(0x88b4e6, 1.15);
      // Личный фонарь/факел на поясе игрока, чтобы вблизи всегда читались враги, двери и оружие
      // WHY: Пониженный decay=0.85 под физическую модель света Three.js r164 даёт широкий тёплый круг фонаря
      this.playerLantern = new THREE.PointLight(0xffd29e, 32, 34, 0.85);
      this.camera.add(this.playerLantern);
      // WHY: Визуал удерживаемой бочки в 1-м лице (внизу экрана, с лёгким покачиванием при ходьбе)
      this.heldPropPreview = new THREE.Group();
      this.heldPropPreview.position.set(0, -0.46, -0.82);
      this.heldPropPreview.visible = false;
      const hpWood = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.48, 10), this.mats.barrel);
      const hpPowder = new THREE.Mesh(
        new THREE.CylinderGeometry(0.24, 0.26, 0.48, 10),
        new THREE.MeshStandardMaterial({ color: 0xa81c1c, roughness: 0.55, metalness: 0.2 })
      );
      hpPowder.visible = false;
      this.heldPropPreview.add(hpWood, hpPowder);
      this.heldPropPreview.userData = { wood: hpWood, powder: hpPowder };
      this.camera.add(this.heldPropPreview);
      this.rimLight.position.set(-20, 18, 25);
      this.scene.add(this.rimLight, this.rimLight.target);

      for (let i = 0; i < CONFIG.GRAPHICS.MAX_ACTIVE_TORCH_LIGHTS; i++) {
        const l = new THREE.PointLight(0xff9b48, 38, 22, 0.9);
        l.position.set(0, -100, 0);
        this.scene.add(l);
        this.torchLights.push(l);
      }

      // Пост-обработка: RenderPass -> SSAOPass -> UnrealBloomPass -> MedievalPostShader
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));

      try {
        this.ssaoPass = new SSAOPass(this.scene, this.camera, window.innerWidth, window.innerHeight);
        this.ssaoPass.kernelRadius = 5;
        this.ssaoPass.minDistance = 0.004;
        this.ssaoPass.maxDistance = 0.1;
        this.composer.addPass(this.ssaoPass);
      } catch (e) {
        console.warn('SSAOPass отключён на этом GPU:', e);
        this.ssaoPass = null;
      }

      this.bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.46, 0.55, 0.7);
      this.composer.addPass(this.bloomPass);

      this.postPass = new ShaderPass(MedievalPostShader);
      this.composer.addPass(this.postPass);

      this.quality = new QualityManager(this.renderer, this.composer, {
        ssaoPass: this.ssaoPass,
        bloomPass: this.bloomPass,
        postPass: this.postPass,
        moonLight: this.moonLight,
        particles: this.particles
      }, {
        // WHY: Автоматически включаем/выключаем PBR normalMap при смене ступени качества (HIGH/ULTRA vs MEDIUM/LOW)
        onLevelChange: (lvl) => this._syncNormalQuality(lvl < 4)
      });
      this._buildMenuPreviewBackdrop();

      window.addEventListener('resize', () => {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.composer.setSize(window.innerWidth, window.innerHeight);
        if (this.ssaoPass) this.ssaoPass.setSize(window.innerWidth, window.innerHeight);
      });


      this._engineReady = true;
      this.lastFrame = performance.now();
      requestAnimationFrame((t) => this._loop(t));
    } catch (err) {
      console.error('[InitEngine]', err);
      document.getElementById('fallback-reason').textContent = err.message;
      document.getElementById('fallback-screen').classList.remove('hidden');
    }
  }

  applyQualityPreset(name) {
    const p = QUALITY_PRESETS[name] || QUALITY_PRESETS.HIGH;
    this.qualityName = name;
    localStorage.setItem('m4d_quality', name);

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, p.dpr));
    this.renderer.shadowMap.enabled = p.shadows;
    this.moonLight.castShadow = p.shadows;
    if (this.moonLight.shadow.mapSize.x !== p.shadowSize) {
      this.moonLight.shadow.mapSize.set(p.shadowSize, p.shadowSize);
      this.moonLight.shadow.map?.dispose();
      this.moonLight.shadow.map = null;
    }
    // WHY: Сужаем frustum теней на HIGH/MEDIUM, снижая филлрейт и повышая плотность текселей вблизи игрока
    const sb = SHADOW_BOUNDS[name];
    if (p.shadows && sb) {
      const sc = this.moonLight.shadow.camera;
      sc.left = -sb.d;
      sc.right = sb.d;
      sc.top = sb.d;
      sc.bottom = -sb.d;
      sc.far = sb.far;
      sc.updateProjectionMatrix();
    }
    if (this.ssaoPass) this.ssaoPass.enabled = p.ssao;
    this.bloomPass.enabled = p.bloom;
    this.postPass.uniforms.uGrain.value = p.grain;
    this.postPass.uniforms.uGodRays.value = p.godRays;
    this.dofEnabled = p.dof;

    // WHY: На LOW/MEDIUM отключаем normalMap у PBR-материалов ради FPS; на HIGH/ULTRA включаем полный рельеф
    if (this.mats) {
      const useNormals = name === 'HIGH' || name === 'ULTRA';
      for (const mat of Object.values(this.mats)) {
        if (!mat || !mat.isMeshStandardMaterial || !mat.userData?._pbrManaged) continue;
        const activeNormal = mat.userData._pbrNormalMap || mat.userData._procNormalMap || null;
        const nextNormal = useNormals ? activeNormal : null;
        if (mat.normalMap !== nextNormal) {
          mat.normalMap = nextNormal;
          mat.needsUpdate = true;
        }
        if (mat.normalScale) {
          const s = useNormals ? 0.8 : 0.0;
          mat.normalScale.set(s, s);
        }
      }
    }
  }

  _initTrajectoryLine() {
    const pts = Array.from({ length: 16 }, () => new THREE.Vector3());
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineDashedMaterial({ color: 0xffdf80, dashSize: 0.28, gapSize: 0.22, transparent: true, opacity: 0.7 });
    this.trajLine = new THREE.Line(geo, mat);
    this.trajLine.visible = false;
    this.scene.add(this.trajLine);
  }

  _buildMenuPreviewBackdrop() {
    // WHY: Пока игрок в лобби, фон не пустой чёрный экран, а живая ночная сцена деревни с огнями
    this.menuGroup = new THREE.Group();
    const gndGeo = new THREE.PlaneGeometry(60, 60, 8, 8);
    this._paintVertexDirt(gndGeo, { isFloor: true });
    const gnd = new THREE.Mesh(gndGeo, this.mats.dirt);
    gnd.rotation.x = -Math.PI / 2;
    this.menuGroup.add(gnd);
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const house = new THREE.Mesh(new THREE.BoxGeometry(5, 4.5, 6), this.mats.wood);
      house.position.set(Math.cos(ang) * 14, 2.25, Math.sin(ang) * 14);
      house.rotation.y = -ang;
      const tx = Math.cos(ang) * 9, tz = Math.sin(ang) * 9;
      const tStick = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 1.2, 6), this.mats.wood);
      tStick.position.set(tx, 0.9, tz);
      const tFlame = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.42, 6), this.mats.fire);
      tFlame.position.set(tx, 1.65, tz);
      this.menuGroup.add(house, tStick, tFlame);
    }
    this.torchLights[0].position.set(0, 2.5, 0);
    this.torchLights[0].intensity = 18;
    this.scene.add(this.menuGroup);
  }

  _initNetworkAndUI() {
    const urlRoom = new URLSearchParams(window.location.search).get('room');
    if (urlRoom) document.getElementById('room-code-input').value = urlRoom.toUpperCase();

    this.net = new NetClient({
      onRoomState: (state) => this._renderLobby(state),
      onGameInit: async ({ map }) => {
        try {
          await this._enginePromise;
          if (!this._engineReady) return;
          this._buildWorld(map);
        } catch (err) {
          console.error('[BuildWorld]', err);
          const le = document.getElementById('lobby-error');
          if (le) le.textContent = `Ошибка загрузки карты: ${err.message}`;
        }
      },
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
    const pauseEl = document.getElementById('pause-screen');
    const pVol = document.getElementById('pause-vol');
    const pSens = document.getElementById('pause-sens');
    if (pVol) pVol.oninput = () => this.audio?.setVolume(Number(pVol.value));
    if (pSens) pSens.oninput = () => this.input?.setSensitivity(pSens.value);
    const btnResume = document.getElementById('btn-resume');
    if (btnResume) {
      btnResume.onclick = () => {
        pauseEl?.classList.add('hidden');
        try { this.canvas.requestPointerLock?.(); } catch {}
      };
    }
    document.addEventListener('pointerlockchange', () => {
      if (!this.playing || !pauseEl) return;
      const locked = document.pointerLockElement === this.canvas;
      const forgeOpen = !document.getElementById('forge-panel')?.classList.contains('hidden');
      const endOpen = !document.getElementById('end-screen')?.classList.contains('hidden');
      if (locked) pauseEl.classList.add('hidden');
      else if (!forgeOpen && !endOpen && !this.input?.isTouch) {
        if (pSens && this.input) pSens.value = String(this.input.sensitivity);
        pauseEl.classList.remove('hidden');
      }
    });
    const mSel = document.getElementById('mode-select');
    if (mSel) mSel.onchange = () => this.net.setGameMode(mSel.value);
    const dSel = document.getElementById('difficulty-select');
    if (dSel) dSel.onchange = () => this.net.setDifficulty(dSel.value);
    document.querySelectorAll('#forge-panel [data-up]').forEach((btn) => {
      btn.onclick = () => this.net.sendAction({ type: 'upgrade', upgradeId: btn.dataset.up });
    });

    const qSel = document.getElementById('quality-select');
    if (qSel) {
      qSel.value = this.quality?.mode || 'auto';
      qSel.onchange = () => this.quality?.setMode(qSel.value);
    }
    const qInd = document.getElementById('quality-indicator');
    if (qInd) {
      qInd.onclick = () => {
        const modes = ['auto', 'ultra', 'high', 'medium', 'low'];
        const next = modes[(modes.indexOf(this.quality.mode) + 1) % modes.length];
        this.quality.setMode(next);
        if (qSel) qSel.value = next;
      };
    }
    const dmgToggle = document.getElementById('dmg-num-toggle');
    if (dmgToggle) {
      dmgToggle.checked = this.damageNumbersEnabled;
      dmgToggle.onchange = () => {
        this.damageNumbersEnabled = dmgToggle.checked;
        localStorage.setItem('m4d_dmg_nums', this.damageNumbersEnabled ? '1' : '0');
      };
    }
    const vSlider = document.getElementById('volume-slider');
    if (vSlider) {
      vSlider.value = String(this.audio.volume);
      vSlider.oninput = () => this.audio.setVolume(vSlider.value);
    }
    const sSlider = document.getElementById('sens-slider');
    if (sSlider) {
      if (this.input) sSlider.value = String(this.input.sensitivity);
      sSlider.oninput = () => this.input?.setSensitivity(sSlider.value);
    }
    const savedName = localStorage.getItem('m4d_name');
    if (savedName) document.getElementById('player-name').value = savedName;
    document.getElementById('player-name').addEventListener('change', (e) => localStorage.setItem('m4d_name', e.target.value));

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

    const myId = this.net.socket?.id;
    const isHost = Boolean(myId && state.hostId === myId);
    const dSel = document.getElementById('difficulty-select');
    if (dSel && state.difficulty) { dSel.value = state.difficulty; dSel.disabled = !isHost; }
    const mSel = document.getElementById('mode-select');
    if (mSel && state.gameMode) { mSel.value = state.gameMode; mSel.disabled = !isHost; }
    const startBtn = document.getElementById('btn-start');
    startBtn.classList.toggle('hidden', !isHost);

    if (state.phase === 'playing') {
      document.getElementById('lobby-screen').classList.add('hidden');
      document.getElementById('end-screen').classList.add('hidden');
      document.getElementById('hud').classList.remove('hidden');
      document.activeElement?.blur?.();
    }
  }

  _buildWorld(map) {
    this.map = map;
    this.playing = true;
    this.audio.setZone('village');
    this.audio.fadeMusic('in', 2.0);
    this.particles.setAmbientType('ash');
    this.particles.ambientOn(this.camera.position);
    if (this.menuGroup) { this.scene.remove(this.menuGroup); this.menuGroup = null; }

    for (const m of [...this.colliderMeshes, ...this.decorMeshes, ...this.doorMeshes.values(), ...this.propMeshes.values(), ...this.playerMeshes.values(), ...this.zombieMeshes.values()]) {
      this.scene.remove(m);
    }
    this.colliderMeshes = [];
    this.decorMeshes = [];
    this.doorMeshes.clear();
    this.propMeshes.clear();
    this.playerMeshes.clear();
    this.zombieMeshes.clear();
    for (const d of this._dyingMeshes.values()) this.scene.remove(d.mesh);
    this._dyingMeshes.clear();
    for (const sp of this._splinters) { this.scene.remove(sp.mesh); sp.mesh.geometry.dispose(); }
    this._splinters = [];
    for (const a of this._stuckArrows) this._removeStuckArrow(a);
    this._stuckArrows = [];
    this._waterMeshes = [];
    this._mistMeshes = [];

    this._buildWallsFromGrid(map);
    this._buildRoomFloors(map);
    this._buildRooms(map);
    this._buildRoomDecor(map);
    this._buildCeilings(map);
    this._buildBridge(map);
    this._buildEvac(map);

    const instancedColliders = this.colliderMeshes.filter((m) => m.isInstancedMesh);
    console.log('[IK] colliders:', this.colliderMeshes.length, '| floor isMesh:', Boolean(this.colliderMeshes[0]?.isMesh && !this.colliderMeshes[0]?.isInstancedMesh), '| InstancedMesh:', instancedColliders.length);
    this._applyGarnish(map);
  }

  // WHY: L1.3: рендер всех стен из 30x30 сетки через InstancedMesh (<= 3 draw calls на ~250-350 стен) с сохранением IK raycast
  _buildWallsFromGrid(map) {
    const g = map.grid;
    const fW = g ? g.cols * g.cellSize + 40 : 80;
    const fH = g ? g.rows * g.cellSize + 40 : map.totalLength + 40;
    const fCx = g ? g.originX + (g.cols * g.cellSize) * 0.5 : 0;
    const fCz = g ? g.originZ + (g.rows * g.cellSize) * 0.5 : map.totalLength / 2;

    const floorGeo = new THREE.PlaneGeometry(fW, fH, 16, 16);
    this._paintVertexDirt(floorGeo, { isFloor: true });
    const floor = new THREE.Mesh(floorGeo, this.mats.dirt);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(fCx, 0, fCz);
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.colliderMeshes.push(floor);

    const tmpMat = new THREE.Matrix4();
    if (g && g.tiles) {
      const CELL = g.cellSize;
      const WALL_H = map.wallHeight || 5.0;
      const stoneCells = [];
      const woodCells = [];
      const bridgeWallCells = [];
      const isNearFloor = (c, r) => {
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            const nc = c + dc, nr = r + dr;
            if (nc >= 0 && nc < g.cols && nr >= 0 && nr < g.rows && g.tiles[nr * g.cols + nc] !== 0) return true;
          }
        }
        return false;
      };
      for (let r = 0; r < g.rows; r++) {
        for (let c = 0; c < g.cols; c++) {
          if (g.tiles[r * g.cols + c] !== 0 || !isNearFloor(c, r)) continue;
          const cx = g.originX + (c + 0.5) * CELL;
          const cz = g.originZ + (r + 0.5) * CELL;
          const bi = map.bridgeInfo;
          if (bi && r >= bi.r1 - 1 && r <= bi.r2 + 1 && c >= bi.c1 - 1 && c <= bi.c2 + 1) bridgeWallCells.push({ cx, cz });
          else if (r >= 8 && r < 18) woodCells.push({ cx, cz });
          else stoneCells.push({ cx, cz });
        }
      }
      const emitInst = (cells, mat, h, paintStone) => {
        if (cells.length === 0) return;
        const geo = new THREE.BoxGeometry(CELL, h, CELL);
        if (paintStone) this._paintVertexDirt(geo, { sx: CELL, sy: h, sz: CELL });
        const inst = new THREE.InstancedMesh(geo, mat, cells.length);
        inst.castShadow = true;
        inst.receiveShadow = true;
        for (let i = 0; i < cells.length; i++) {
          tmpMat.makeTranslation(cells[i].cx, h * 0.5, cells[i].cz);
          inst.setMatrixAt(i, tmpMat);
        }
        inst.instanceMatrix.needsUpdate = true;
        inst.instanceMatrix.setUsage(THREE.StaticDrawUsage);
        this.scene.add(inst);
        this.colliderMeshes.push(inst);
      };
      emitInst(stoneCells, this.mats.stone, WALL_H, true);
      emitInst(woodCells, this.mats.wood, WALL_H, false);
      emitInst(bridgeWallCells, this.mats.stone, 1.4, true);
      return;
    }

    // Фолбэк для старого формата map.walls
    const wallGroups = new Map();
    for (const w of map.walls) {
      const key = `${w.mat}|${w.sx}|${w.sy}|${w.sz}`;
      if (!wallGroups.has(key)) wallGroups.set(key, []);
      wallGroups.get(key).push(w);
    }
    for (const group of wallGroups.values()) {
      const sample = group[0];
      const mat = sample.mat === 'wood' ? this.mats.wood : this.mats.stone;
      const geo = new THREE.BoxGeometry(sample.sx, sample.sy, sample.sz);
      if (sample.mat === 'stone') this._paintVertexDirt(geo, { sx: sample.sx, sy: sample.sy, sz: sample.sz });
      const inst = new THREE.InstancedMesh(geo, mat, group.length);
      inst.castShadow = true;
      inst.receiveShadow = true;
      for (let i = 0; i < group.length; i++) {
        tmpMat.makeTranslation(group[i].x, group[i].y, group[i].z);
        inst.setMatrixAt(i, tmpMat);
      }
      inst.instanceMatrix.needsUpdate = true;
      this.scene.add(inst);
      this.colliderMeshes.push(inst);
    }
  }

  // WHY: Покрытие пола по биомам (каменные плиты в замке/safe, доски на мосту) через 2 InstancedMesh
  _buildRoomFloors(map) {
    if (!map.rooms) return;
    const stoneRooms = map.rooms.filter((r) => r.type === 'safe' || r.biome === 'castle_port');
    const woodRooms = map.rooms.filter((r) => r.type === 'bridge' || r.biome === 'bridge');
    const emitFloor = (rooms, mat) => {
      if (rooms.length === 0) return;
      const geo = new THREE.BoxGeometry(1, 0.03, 1);
      const inst = new THREE.InstancedMesh(geo, mat, rooms.length);
      inst.receiveShadow = true;
      const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      for (let i = 0; i < rooms.length; i++) {
        const rm = rooms[i];
        p.set(rm.centerX, 0.015, rm.centerZ);
        s.set(rm.bounds.w, 1, rm.bounds.h);
        m.compose(p, q, s);
        inst.setMatrixAt(i, m);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.instanceMatrix.setUsage(THREE.StaticDrawUsage);
      this.scene.add(inst);
      this.decorMeshes.push(inst);
    };
    emitFloor(stoneRooms, this.mats.roof);
    emitFloor(woodRooms, this.mats.wood);
  }

  // WHY: Архитектурный декор комнат (балки под потолком, угловые колонны, знамёна) — +3 draw calls через InstancedMesh
  _buildRoomDecor(map) {
    if (!map.rooms) return;
    const WALL_H = map.wallHeight || 5.0;
    const beamMats = [];
    const pillarMats = [];
    const bannerMats = [];
    const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();

    for (const rm of map.rooms) {
      if (rm.type === 'corridor' || rm.type === 'bridge') continue;
      // Потолочные балки в крытых комнатах
      if (rm.type !== 'evac') {
        const count = Math.max(1, Math.floor(rm.bounds.h / 4));
        for (let i = 0; i < count; i++) {
          const bz = rm.bounds.z1 + ((i + 0.5) / count) * rm.bounds.h;
          p.set(rm.centerX, WALL_H - 0.14, bz);
          s.set(rm.bounds.w, 1, 1);
          m.compose(p, q, s);
          beamMats.push(m.clone());
        }
      }
      // Угловые каменные колонны в крупных комнатах
      if (rm.bounds.w >= 10 || rm.bounds.h >= 10) {
        const corners = [
          [rm.bounds.x1 + 0.4, rm.bounds.z1 + 0.4],
          [rm.bounds.x2 - 0.4, rm.bounds.z1 + 0.4],
          [rm.bounds.x1 + 0.4, rm.bounds.z2 - 0.4],
          [rm.bounds.x2 - 0.4, rm.bounds.z2 - 0.4]
        ];
        for (const [cx, cz] of corners) {
          p.set(cx, WALL_H * 0.5, cz);
          s.set(1, 1, 1);
          m.compose(p, q, s);
          pillarMats.push(m.clone());
        }
      }
      // Знамёна на стенах замка и убежищ
      if (rm.type === 'safe' || rm.biome === 'castle_port') {
        p.set(rm.centerX, WALL_H * 0.62, rm.bounds.z1 + 0.16);
        s.set(1, 1, 1);
        m.compose(p, q, s);
        bannerMats.push(m.clone());
      }
    }

    const emitInst = (list, geo, mat) => {
      if (list.length === 0) return;
      const inst = new THREE.InstancedMesh(geo, mat, list.length);
      inst.castShadow = true;
      inst.receiveShadow = true;
      for (let i = 0; i < list.length; i++) inst.setMatrixAt(i, list[i]);
      inst.instanceMatrix.needsUpdate = true;
      inst.instanceMatrix.setUsage(THREE.StaticDrawUsage);
      this.scene.add(inst);
      this.decorMeshes.push(inst);
    };
    // WHY: Косяки и притолоки (арки) на каждом портале убирают вид «вырезанных кубов» (+1 InstancedMesh)
    const archMats = [];
    if (map.portals) {
      for (const pt of map.portals) {
        const alongX = Math.abs(pt.dirX || 0) > 0;
        // Верхняя перемычка
        p.set(pt.x, 3.25, pt.z);
        s.set(alongX ? 0.45 : 2.35, 0.35, alongX ? 2.35 : 0.45);
        m.compose(p, q, s);
        archMats.push(m.clone());
        // Два боковых косяка
        for (const side of [-1, 1]) {
          p.set(pt.x + (alongX ? 0 : side * 1.05), 1.6, pt.z + (alongX ? side * 1.05 : 0));
          s.set(0.32, 3.2, 0.32);
          m.compose(p, q, s);
          archMats.push(m.clone());
        }
      }
    }

    // WHY: Биомный интерьер комнат (столы в деревне, валуны/пни в лесу, цепи в замке/порту) — всё через InstancedMesh
    const tableMats = [];
    const boulderMats = [];
    const chainMats = [];
    for (const rm of map.rooms) {
      if (rm.type === 'corridor' || rm.type === 'bridge' || rm.type === 'safe') continue;
      if (rm.biome === 'village') {
        p.set(rm.bounds.x1 + 1.2, 0.42, rm.centerZ);
        s.set(1.2, 0.84, 2.2);
        m.compose(p, q, s);
        tableMats.push(m.clone());
      } else if (rm.biome === 'forest') {
        for (const [ox, oz] of [[rm.bounds.x1 + 1.3, rm.bounds.z2 - 1.3], [rm.bounds.x2 - 1.3, rm.bounds.z1 + 1.3]]) {
          p.set(ox, 0.45, oz);
          s.set(1.1, 0.9, 1.1);
          m.compose(p, q, s);
          boulderMats.push(m.clone());
        }
      } else if (rm.biome === 'castle_port' && rm.type !== 'evac') {
        for (const ox of [rm.bounds.x1 + 1.8, rm.bounds.x2 - 1.8]) {
          p.set(ox, WALL_H - 1.1, rm.centerZ);
          s.set(0.08, 2.2, 0.08);
          m.compose(p, q, s);
          chainMats.push(m.clone());
        }
      }
    }

    emitInst(beamMats, new THREE.BoxGeometry(1, 0.24, 0.26), this.mats.wood);
    emitInst(pillarMats, new THREE.BoxGeometry(0.46, WALL_H, 0.46), this.mats.roof);
    emitInst(archMats, new THREE.BoxGeometry(1, 1, 1), this.mats.roof);
    emitInst(tableMats, new THREE.BoxGeometry(1, 1, 1), this.mats.wood);
    emitInst(boulderMats, new THREE.DodecahedronGeometry(0.65, 0), this.mats.roof);
    emitInst(chainMats, new THREE.CylinderGeometry(0.5, 0.5, 1, 5), this.mats.metal);
    emitInst(bannerMats, new THREE.BoxGeometry(0.75, 1.55, 0.08), this.mats.banner);
  }

  // WHY: L1/L3.4: двери, физические props, лут в safe rooms/branches (medkit, gold), факелы и наковальня кузницы
  _buildRooms(map) {
    for (const d of map.doors) {
      const doorObj = createDoorMesh(d, this.mats);
      this.scene.add(doorObj);
      this.doorMeshes.set(d.id, doorObj);
    }

    const powderMat = new THREE.MeshStandardMaterial({ color: 0xa81c1c, roughness: 0.55, metalness: 0.2 });
    const medkitMat = new THREE.MeshStandardMaterial({ color: 0x2ca850, emissive: 0x165a28, emissiveIntensity: 0.75, roughness: 0.4 });
    const medCrossMat = new THREE.MeshBasicMaterial({ color: 0xf0fff4 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xffd24d, emissive: 0x7a5000, emissiveIntensity: 0.75, metalness: 0.85, roughness: 0.22 });
    const flameOuterMat = new THREE.MeshBasicMaterial({ color: 0xff6e1a, transparent: true, opacity: 0.88 });
    const flameInnerMat = new THREE.MeshBasicMaterial({ color: 0xffe680 });

    for (const p of map.props) {
      let mesh;
      if (p.kind === 'brazier') {
        const g = new THREE.Group();
        const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.32, 0.38, 8), this.mats.metal);
        const coals = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.4, 0.14, 8), this.mats.fire);
        coals.position.y = 0.16;
        const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.35, 5), this.mats.metal);
        chain.position.y = 0.72;
        g.add(bowl, coals, chain);
        mesh = g;
      } else if (p.kind === 'medkit') {
        // WHY: Аптечка со светлым крестом сверху хорошо читается в тёмных комнатах
        const g = new THREE.Group();
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.34, 0.44), medkitMat);
        const c1 = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.02, 0.08), medCrossMat);
        const c2 = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.02, 0.24), medCrossMat);
        c1.position.y = c2.position.y = 0.175;
        g.add(box, c1, c2);
        mesh = g;
        this.lootBobMeshes.push({ mesh: g, baseY: p.y, phase: Math.random() * Math.PI * 2, spin: false });
      } else if (p.kind === 'barricade') {
        // WHY: Укреплённая деревянная баррикада с перекрестием брёвен, кольями сверху и железными болтами
        const g = new THREE.Group();
        const plankCount = 4;
        for (let bi = 0; bi < plankCount; bi++) {
          const pl = new THREE.Mesh(new THREE.BoxGeometry(p.sx * 0.42, 0.44, p.sz), this.mats.wood);
          pl.position.set(0, -p.sy * 0.36 + bi * 0.68, 0);
          pl.castShadow = true;
          pl.receiveShadow = true;
          g.add(pl);
        }
        const diagLen = Math.hypot(p.sy * 0.86, p.sz * 0.86);
        for (const sgn of [-1, 1]) {
          const brace = new THREE.Mesh(new THREE.BoxGeometry(p.sx * 0.56, 0.24, diagLen), this.mats.wood);
          brace.rotation.x = sgn * Math.atan2(p.sy * 0.86, p.sz * 0.86);
          g.add(brace);
        }
        for (let si = -2; si <= 2; si++) {
          const stake = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.72, 5), this.mats.wood);
          stake.position.set(0, p.sy * 0.52, si * (p.sz * 0.2));
          g.add(stake);
          const bolt = new THREE.Mesh(new THREE.BoxGeometry(p.sx * 0.65, 0.12, 0.12), this.mats.metal);
          bolt.position.set(0, 0, si * (p.sz * 0.2));
          g.add(bolt);
        }
        mesh = g;
      } else if (p.kind === 'gold') {
        const g = new THREE.Mesh(new THREE.DodecahedronGeometry(0.28, 0), goldMat);
        mesh = g;
        this.lootBobMeshes.push({ mesh: g, baseY: p.y + 0.08, phase: Math.random() * Math.PI * 2, spin: true });
      } else {
        const isBarrel = p.kind === 'barrel' || p.kind === 'powder_barrel';
        if (isBarrel) {
          mesh = new THREE.Mesh(
            new THREE.CylinderGeometry(p.sx * 0.45, p.sx * 0.48, p.sy, 10),
            p.kind === 'powder_barrel' ? powderMat : this.mats.barrel
          );
        } else {
          // WHY: Деревянный ящик с железными обручами-стяжками вместо однотонного куба
          const g = new THREE.Group();
          const box = new THREE.Mesh(new THREE.BoxGeometry(p.sx, p.sy, p.sz), this.mats.wood);
          box.castShadow = true;
          box.receiveShadow = true;
          const bandTop = new THREE.Mesh(new THREE.BoxGeometry(p.sx + 0.03, 0.07, p.sz + 0.03), this.mats.metal);
          bandTop.position.y = p.sy * 0.34;
          const bandBot = new THREE.Mesh(new THREE.BoxGeometry(p.sx + 0.03, 0.07, p.sz + 0.03), this.mats.metal);
          bandBot.position.y = -p.sy * 0.34;
          g.add(box, bandTop, bandBot);
          mesh = g;
        }
      }
      mesh.position.set(p.x, p.y, p.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      this.propMeshes.set(p.id, mesh);
    }

    // WHY: Детализированные средневековые факелы (кованый кронштейн + чаша + 2-слойное живое пламя) вместо ромбов
    for (const t of map.torches) {
      const tg = new THREE.Group();
      tg.position.set(t.x, t.y, t.z);
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.065, 0.95, 6), this.mats.wood);
      stick.position.y = -0.45;
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.06, 0.14, 7), this.mats.metal);
      cup.position.y = 0.02;
      const bracket = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.018, 5, 10), this.mats.metal);
      bracket.rotation.x = Math.PI / 2;
      bracket.position.y = -0.35;
      const flameOuter = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.34, 6), flameOuterMat);
      flameOuter.position.y = 0.22;
      const flameInner = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.2, 5), flameInnerMat);
      flameInner.position.y = 0.18;
      tg.add(stick, cup, bracket, flameOuter, flameInner);
      this.scene.add(tg);
      this.decorMeshes.push(tg);
      this.torchFlames.push({ outer: flameOuter, inner: flameInner, phase: Math.random() * Math.PI * 2 });
    }

    // WHY: Оружейный сундук с деревянным корпусом, железными стяжками и золотым замком
    for (const c of map.weaponCaches) {
      const cg = new THREE.Group();
      cg.position.set(c.x, 0.4, c.z);
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.76, 0.88), this.mats.wood);
      body.castShadow = true;
      body.receiveShadow = true;
      const strapL = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.8, 0.92), this.mats.metal);
      strapL.position.x = -0.46;
      const strapR = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.8, 0.92), this.mats.metal);
      strapR.position.x = 0.46;
      const lock = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.2, 0.06), goldMat);
      lock.position.set(0, 0.06, 0.45);
      cg.add(body, strapL, strapR, lock);
      this.scene.add(cg);
      this.decorMeshes.push(cg);
    }

    // Кузница (наковальня + угли) внутри каждой safe room
    if (map.rooms) {
      for (const rm of map.rooms) {
        if (rm.type !== 'safe') continue;
        const anvil = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.78, 0.55), this.mats.metal);
        anvil.position.set(rm.centerX, 0.39, rm.centerZ + 1.3);
        const coals = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.08, 0.32), this.mats.fire);
        coals.position.set(rm.centerX, 0.81, rm.centerZ + 1.3);
        this.scene.add(anvil, coals);
        this.decorMeshes.push(anvil, coals);
      }
    }
  }

  // WHY: L1.4: потолки над всеми закрытыми комнатами (1 InstancedMesh = 1 draw call), мост и evac оставляем под открытым небом
  _buildCeilings(map) {
    if (!map.rooms) return;
    const indoorRooms = map.rooms.filter((r) => r.type !== 'bridge' && r.type !== 'evac');
    if (indoorRooms.length === 0) return;
    const WALL_H = map.wallHeight || 5.0;
    const ceilGeo = new THREE.BoxGeometry(1, 0.24, 1);
    const ceilMat = new THREE.MeshStandardMaterial({
      map: this.mats.wood.map || null,
      color: 0x6b533b,
      roughness: 0.92,
      metalness: 0.04
    });
    const inst = new THREE.InstancedMesh(ceilGeo, ceilMat, indoorRooms.length);
    inst.receiveShadow = true;
    const tmpM = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    for (let i = 0; i < indoorRooms.length; i++) {
      const rm = indoorRooms[i];
      pos.set(rm.centerX, WALL_H + 0.12, rm.centerZ);
      scl.set(rm.bounds.w + 2.0, 1, rm.bounds.h + 2.0);
      tmpM.compose(pos, quat, scl);
      inst.setMatrixAt(i, tmpM);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    this.scene.add(inst);
    this.decorMeshes.push(inst);
  }

  // WHY: L1.5: прямой мост + drawbridge + река перпендикулярно оси моста
  _buildBridge(map) {
    for (const inter of map.interactives) {
      if (inter.kind !== 'drawbridge') continue;
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(inter.sx, inter.sy, inter.sz), this.mats.wood);
      const dbTiltSign = inter.leverX < inter.x ? 1 : -1;
      bridge.position.set(inter.x, 2.4, inter.z);
      if (map.bridgeInfo) bridge.rotation.z = dbTiltSign * (Math.PI / 2.2);
      else bridge.rotation.x = Math.PI / 2.2;
      this.scene.add(bridge);
      this.drawbridgeMesh = { mesh: bridge, base: inter };

      const lever = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 1.25, 6), this.mats.metal);
      lever.position.set(inter.leverX, 0.62, inter.leverZ);
      this.scene.add(lever);
      this.decorMeshes.push(lever);
    }

    const waterMat = new THREE.MeshStandardMaterial({ color: 0x0d2238, normalMap: this.mats.waterNormal, normalScale: new THREE.Vector2(0.75, 0.75), roughness: 0.14, metalness: 0.72 });
    if (map.bridgeInfo) {
      // Мост идёт вдоль X, значит река течёт перпендикулярно — вдоль Z
      const river = new THREE.Mesh(new THREE.PlaneGeometry(map.bridgeInfo.w, 90), waterMat);
      river.rotation.x = -Math.PI / 2;
      river.position.set(map.bridgeInfo.x, -0.35, map.bridgeInfo.z);
      this.scene.add(river);
      this.decorMeshes.push(river);
      this._waterMeshes.push(river);
      // Каменные опоры-быки под мостом + стелющаяся дымка над рекой
      for (const px of [map.bridgeInfo.x - 4.2, map.bridgeInfo.x + 4.2]) {
        const pier = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.2, map.bridgeInfo.h + 1.6), this.mats.roof);
        pier.position.set(px, -1.1, map.bridgeInfo.z);
        this.scene.add(pier);
        this.decorMeshes.push(pier);
      }
      const mistMat = new THREE.MeshBasicMaterial({ color: 0x7b96b0, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide });
      const mist = new THREE.Mesh(new THREE.PlaneGeometry(map.bridgeInfo.w + 4, 24), mistMat);
      mist.rotation.x = -Math.PI / 2;
      mist.position.set(map.bridgeInfo.x, 0.25, map.bridgeInfo.z);
      this.scene.add(mist);
      this.decorMeshes.push(mist);
      this._mistMeshes.push(mist);
    }
  }

  // WHY: L1: зона эвакуации, горн, море и корабль в конце графа
  _buildEvac(map) {
    for (const inter of map.interactives) {
      if (inter.kind !== 'evac_horn') continue;
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.4, 8), this.mats.metal);
      horn.position.set(inter.x, 1.1, inter.z);
      this.scene.add(horn);
      this.decorMeshes.push(horn);
    }
    if (map.evacZone) {
      const waterMat = new THREE.MeshStandardMaterial({ color: 0x0d2238, normalMap: this.mats.waterNormal, normalScale: new THREE.Vector2(0.75, 0.75), roughness: 0.14, metalness: 0.72 });
      const sea = new THREE.Mesh(new THREE.PlaneGeometry(90, 48), waterMat);
      sea.rotation.x = -Math.PI / 2;
      sea.position.set(map.evacZone.x, -0.15, map.evacZone.z + 20);
      const ship = createShipMesh(map.evacZone, this.mats);
      this.scene.add(sea, ship);
      this.decorMeshes.push(sea, ship);
      this._waterMeshes.push(sea);
      // Причальные кнехты у корабля в порту
      for (const bx of [-3.5, 0, 3.5]) {
        const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.75, 7), this.mats.metal);
        bollard.position.set(map.evacZone.x + bx, 0.37, map.evacZone.z + 5.2);
        this.scene.add(bollard);
        this.decorMeshes.push(bollard);
      }
    }
  }

  // WHY: Вершинный AO и пятна грязи на камне и полу убирают «стерильность» за 0 дополнительных draw calls
  _paintVertexDirt(geo, opts = {}) {
    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    if (!pos) return;
    const colors = new Float32Array(pos.count * 3);
    const halfX = (opts.sx || 1) * 0.5;
    const halfY = (opts.sy || 1) * 0.5;
    const halfZ = (opts.sz || 1) * 0.5;
    const noise1D = (v) => {
      const s = Math.sin(v * 127.1 + 311.7) * 43758.5453;
      return s - Math.floor(s);
    };

    for (let i = 0; i < pos.count; i++) {
      let r = 1.0, g = 1.0, b = 1.0;
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const u = uv ? uv.getX(i) : x * 0.25;
      const v = uv ? uv.getY(i) : z * 0.25;

      if (opts.isFloor) {
        if (Math.abs(x) > 10) { r *= 0.82; g *= 0.80; b *= 0.76; }
      } else {
        // Углы стены по XZ — темнее на 25–30% со сдвигом в тёплый тёмно-серый
        if (Math.abs(x) >= halfX * 0.9 && Math.abs(z) >= halfZ * 0.9) {
          r *= 0.72; g *= 0.72; b *= 0.67;
        }
        // У пола (низ коробки) — грязь темнее на 18%
        if (y <= -halfY * 0.85) {
          r *= 0.82; g *= 0.81; b *= 0.78;
        }
      }
      if (noise1D(u * 3 + v * 2) > 0.4) {
        r *= 0.9; g *= 0.9; b *= 0.88;
      }
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }

  // WHY: Garnish pass (сколы, мох, паутина, пятна пола) батчится в 3 меша (+3 draw calls на всю карту) и отключается на LOW
  _applyGarnish(map) {
    const qLabel = String(this.quality?.ladder?.[this.quality.level]?.label || this.qualityName || 'HIGH').toUpperCase();
    if (this.qualityName === 'LOW' || qLabel === 'LOW') return;

    // 1. Сколы на каменных стенах (1–3 тёмных треугольника на углах, объединённых в 1 BufferGeometry)
    const chipVerts = [];
    for (const w of map.walls) {
      if (w.mat !== 'stone' && !w.id.startsWith('cwall_')) continue;
      const count = 1 + (Math.abs(Math.round(w.x + w.z)) % 3);
      for (let ci = 0; ci < count; ci++) {
        const sxSign = ci % 2 === 0 ? 1 : -1;
        const szSign = ci > 1 ? -1 : 1;
        const cx = w.x + sxSign * (w.sx * 0.5 + 0.015);
        const cy = w.y - w.sy * 0.25 + (ci * 0.55) % Math.max(0.5, w.sy * 0.6);
        const cz = w.z + szSign * (w.sz * 0.5 - 0.15);
        chipVerts.push(
          cx, cy, cz,
          cx, cy + 0.22, cz,
          cx, cy + 0.06, cz - szSign * 0.24
        );
      }
    }
    if (chipVerts.length > 0) {
      const chipGeo = new THREE.BufferGeometry();
      chipGeo.setAttribute('position', new THREE.Float32BufferAttribute(chipVerts, 3));
      const chipMat = new THREE.MeshBasicMaterial({ color: 0x2a2620, side: THREE.DoubleSide });
      const chipMesh = new THREE.Mesh(chipGeo, chipMat);
      this.scene.add(chipMesh);
      this.decorMeshes.push(chipMesh);
    }

    // 2. Стыки стен (bounding box XZ пересекаются) -> мох у пола и паутина под потолком (в 30% высоких углов)
    const mossMatrices = [];
    const webMatrices = [];
    const dummy = new THREE.Object3D();
    const margin = 0.45;
    const walls = map.walls.filter((w) => w.mat !== 'tree');
    for (let i = 0; i < walls.length; i++) {
      const a = walls[i];
      const ax0 = a.x - a.sx * 0.5 - margin, ax1 = a.x + a.sx * 0.5 + margin;
      const az0 = a.z - a.sz * 0.5 - margin, az1 = a.z + a.sz * 0.5 + margin;
      for (let j = i + 1; j < walls.length; j++) {
        const b = walls[j];
        const bx0 = b.x - b.sx * 0.5 - margin, bx1 = b.x + b.sx * 0.5 + margin;
        const bz0 = b.z - b.sz * 0.5 - margin, bz1 = b.z + b.sz * 0.5 + margin;
        if (ax0 <= bx1 && ax1 >= bx0 && az0 <= bz1 && az1 >= bz0) {
          const jx = (Math.max(ax0, bx0) + Math.min(ax1, bx1)) * 0.5;
          const jz = (Math.max(az0, bz0) + Math.min(az1, bz1)) * 0.5;
          const rotA = a.sx > a.sz ? 0 : Math.PI * 0.5;
          const rotB = b.sx > b.sz ? 0 : Math.PI * 0.5;
          // WHY: Детерминированный хеш от координат стыка даёт одинаковый декор (30% углов) у всех игроков в коопе
          const hMoss = Math.abs(Math.sin(jx * 12.9898 + jz * 78.233) * 43758.5453) % 1;
          if (hMoss < 0.3) {
            for (const ry of [rotA, rotB]) {
              dummy.position.set(jx, 0.2, jz);
              dummy.rotation.set(0, ry, 0);
              dummy.scale.set(1, 1, 1);
              dummy.updateMatrix();
              mossMatrices.push(dummy.matrix.clone());
            }
          }
          const minSy = Math.min(a.sy, b.sy);
          const hWeb = Math.abs(Math.sin(jx * 39.346 + jz * 11.135) * 24634.6345) % 1;
          if (minSy > 3.0 && hWeb < 0.3) {
            dummy.position.set(jx, minSy - 0.35, jz);
            dummy.rotation.set(0, rotA + Math.PI * 0.25, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            webMatrices.push(dummy.matrix.clone());
          }
        }
      }
    }

    if (mossMatrices.length > 0) {
      const mossGeo = new THREE.PlaneGeometry(0.4, 0.6);
      const mossMat = new THREE.MeshBasicMaterial({
        map: createMossTexture(), alphaTest: 0.5, transparent: false, depthWrite: true, side: THREE.DoubleSide
      });
      const mossInst = new THREE.InstancedMesh(mossGeo, mossMat, mossMatrices.length);
      for (let i = 0; i < mossMatrices.length; i++) mossInst.setMatrixAt(i, mossMatrices[i]);
      mossInst.instanceMatrix.needsUpdate = true;
      mossInst.instanceMatrix.setUsage(THREE.StaticDrawUsage);
      // WHY: E-3: отключаем frustum culling у InstancedMesh мха, чтобы он не исчезал при повороте камеры
      mossInst.frustumCulled = false;
      this.scene.add(mossInst);
      this.decorMeshes.push(mossInst);
    }

    if (webMatrices.length > 0) {
      const webGeo = new THREE.PlaneGeometry(0.5, 0.5);
      const webMat = new THREE.MeshBasicMaterial({
        map: createCobwebTexture(), alphaTest: 0.5, transparent: false, depthWrite: true, side: THREE.DoubleSide
      });
      const webInst = new THREE.InstancedMesh(webGeo, webMat, webMatrices.length);
      for (let i = 0; i < webMatrices.length; i++) webInst.setMatrixAt(i, webMatrices[i]);
      webInst.instanceMatrix.needsUpdate = true;
      webInst.instanceMatrix.setUsage(THREE.StaticDrawUsage);
      webInst.frustumCulled = false;
      this.scene.add(webInst);
      this.decorMeshes.push(webInst);
    }

    // 3. Пятна грязи, луж и старого вина на полу через BloodDecalPool (0 доп. draw calls)
    const stainColors = [0x3a2a1a, 0x2a241c, 0x3b1b22];
    for (let i = 0; i < 24; i++) {
      const sx = (Math.random() - 0.5) * 20;
      const sz = 6 + Math.random() * (map.totalLength - 14);
      this.bloodPool.spawn(sx, sz, stainColors[i % stainColors.length]);
    }
  }

  _fireCrossbow() {
    this._crossbowLoaded = false;
    this._crossbowReloadT = 0;
    this._onLocalAction('ranged');
    this.feel.trigger('ranged_shot', { weapon: 'bow' });
  }

  _onBowEvent(ev) {
    if (!this.playing) return;
    this.audio.unlock();
    if (this.myRangedWeapon === 'crossbow') {
      if (ev === 'start') {
        if (this._crossbowLoaded && this.myAmmo > 0) this._fireCrossbow();
      }
      return;
    }
    const w = CONFIG.RANGED_WEAPONS[this.myRangedWeapon] || CONFIG.RANGED_WEAPONS.bow;
    if (!w.bowDraw) {
      if (ev === 'start') {
        this._throwPhase = 0.01;
        this._onLocalAction('ranged');
        this.feel.trigger('ranged_shot', { weapon: 'bow' });
      }
      return;
    }
    if (ev === 'start') {
      this.bowDrawing = true;
      this.bowDrawTime = 0;
      this.bowCharge = 0;
      this.bowOverhold = 0;
      this.audio.play3D('bow_draw', this.net.localPos.x, this.net.localPos.y + 1, this.net.localPos.z);
    } else if (ev === 'cancel') {
      this.bowDrawing = false;
      this.bowDrawTime = 0;
      this.bowCharge = 0;
      this.bowOverhold = 0;
    } else if (ev === 'release' && this.bowDrawing) {
      const charge = Math.max(0.22, this.bowCharge);
      const spreadMult = this.bowSpreadMult;
      this.bowDrawing = false;
      this.bowDrawTime = 0;
      this.bowCharge = 0;
      this.bowOverhold = 0;
      this.feel.trigger('ranged_shot', { scale: charge, weapon: 'bow' });

      const dir = new THREE.Vector3();
      this.camera.getWorldDirection(dir);
      this.net.sendAction({
        type: 'ranged', charge, spreadMult,
        origin: [this.net.localPos.x, this.net.localPos.y + 0.62, this.net.localPos.z],
        dir: [dir.x, dir.y, dir.z]
      });
    }
  }

  _updateBowAndReticle(dt) {
    const cross = document.getElementById('crosshair');
    if (!cross) return;
    const w = CONFIG.RANGED_WEAPONS[this.myRangedWeapon] || CONFIG.RANGED_WEAPONS.bow;
    const cls = CONFIG.CLASSES[this.myClass] || CONFIG.CLASSES.archer;
    if (this._throwPhase > 0) {
      this._throwPhase += dt * 2.0;
      if (this._throwPhase >= 1) this._throwPhase = 0;
    }
    if (this.myRangedWeapon === 'crossbow') {
      this.bowDrawing = false;
      const reloadTime = (w.reloadTime || 1.2) * (cls.rangedReloadMult || 1);
      if (!this._crossbowLoaded) {
        this._crossbowReloadT += dt;
        if (this._crossbowReloadT >= reloadTime) {
          this._crossbowLoaded = true;
          this._crossbowReloadT = reloadTime;
        }
      }
      cross.style.setProperty('--reload', String(this._crossbowLoaded ? 1 : Math.min(1, this._crossbowReloadT / reloadTime)));
    } else {
      cross.style.setProperty('--reload', '1');
    }
    const drawTarget = (w.drawTime || 0.95) * (cls.rangedReloadMult || 1);
    const overhold = w.overholdTime || 2.2;

    const moving = Math.hypot(
      (this.input.keys.has('KeyD') ? 1 : 0) - (this.input.keys.has('KeyA') ? 1 : 0),
      (this.input.keys.has('KeyW') ? 1 : 0) - (this.input.keys.has('KeyS') ? 1 : 0)
    ) > 0.1;

    if (this.bowDrawing && w.bowDraw) {
      this.bowDrawTime += dt;
      this.bowCharge = Math.min(1, this.bowDrawTime / drawTarget);
      this.bowOverhold = this.bowDrawTime > drawTarget + overhold
        ? Math.min(1, (this.bowDrawTime - drawTarget - overhold) / 2.0)
        : 0;

      const movePenalty = moving ? 0.25 : 0;
      const accuracyGap = (1 - this.bowCharge) + this.bowOverhold * 0.95 + movePenalty;
      this.bowSpreadMult = 1.0 + accuracyGap * 8.5;

      const shake = this.bowOverhold > 0 ? Math.sin(performance.now() * 0.04) * this.bowOverhold * 4 : 0;
      const px = Math.round(6 + accuracyGap * 36 + shake);
      cross.style.setProperty('--spread', `${Math.max(4, px)}px`);
      const sweet = this.bowCharge >= 0.88 && this.bowOverhold === 0;
      cross.style.setProperty('--ret-color', this.bowOverhold > 0.2 ? '#ff5544' : sweet ? '#ffe066' : '#f0e2c8');

      // Обновляем пунктирную баллистическую дугу стрелы (до 8 м)
      if (this.bowOverhold > 0.5) this.audio.playOverholdTremor(this.net.localPos.x, this.net.localPos.y + 1, this.net.localPos.z);
      this._updateTrajectoryPreview(w);
    } else {
      this.trajLine.visible = false;
      const basePx = this.input.weaponMode === 'ranged' ? (moving ? 22 : 16) : 11;
      cross.style.setProperty('--spread', `${basePx}px`);
      const parryWin = this.input.blockHeld && this.input.blockAge < 0.35;
      const counterReady = performance.now() < this.parryBuffUntil;
      cross.style.setProperty('--ret-color', (parryWin || counterReady) ? '#ffd84d' : 'rgba(255, 232, 190, 0.85)');
    }
    if (this.input.weaponMode === 'melee' && this.input.meleeHoldStart > 0) {
      const prog = this.input.meleeHoldProgress;
      cross.style.setProperty('--melee-charge', prog.toFixed(2));
      cross.classList.toggle('heavy-ready', prog >= 0.9);
    } else {
      cross.style.setProperty('--melee-charge', '0');
      cross.classList.remove('heavy-ready');
    }

    const baseFov = this.bowDrawing ? 56 : 74;
    const targetFov = baseFov + this.feel.fovOffset;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-14 * dt));
      this.camera.updateProjectionMatrix();
    }

    const targetDof = this.bowDrawing && this.quality?.dofEnabled ? this.bowCharge : 0;
    this.postPass.uniforms.uDof.value += (targetDof - this.postPass.uniforms.uDof.value) * Math.min(1, dt * 8);
  }

  _updateTrajectoryPreview(w) {
    this.trajLine.visible = true;
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    const speed = w.speed * (0.42 + 0.58 * Math.max(0.22, this.bowCharge));
    const grav = w.gravity || 11.5;
    const start = new THREE.Vector3(this.net.localPos.x, this.net.localPos.y + 0.6, this.net.localPos.z).addScaledVector(dir, 0.7);
    const posAttr = this.trajLine.geometry.attributes.position;
    const maxTime = 8.0 / Math.max(10, speed);
    for (let i = 0; i < 16; i++) {
      const t = (i / 15) * maxTime;
      posAttr.setXYZ(i, start.x + dir.x * speed * t, start.y + dir.y * speed * t - 0.5 * grav * t * t, start.z + dir.z * speed * t);
    }
    posAttr.needsUpdate = true;
    this.trajLine.computeLineDistances();
  }

  _onLocalAction(type, slot) {
    if (!this.playing) return;
    this.audio.unlock();

    if (type === 'toggle_cam') {
      this.cameraMode = this.cameraMode === 'first' ? 'third' : 'first';
      this.fpRig.visible = this.cameraMode === 'first';
      this._showBanner(this.cameraMode === 'first' ? 'Вид от 1-го лица' : 'Вид от 3-го лица');
      return;
    }
    if (type === 'toggle_forge') {
      const fp = document.getElementById('forge-panel');
      if (fp) {
        const open = fp.classList.toggle('hidden');
        if (!open) document.exitPointerLock?.();
      }
      return;
    }
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    if (type === 'pickup') {
      this.net.sendAction({ type: 'pickup', propId: slot });
      return;
    }
    if (type === 'drop') {
      this.net.sendAction({ type: 'drop' });
      return;
    }
    if (type === 'throw_prop' || (this.heldPropId && (type === 'melee' || type === 'ranged'))) {
      this.net.sendAction({ type: 'throw', dir: [dir.x, dir.y, dir.z], throwSpeed: 12 });
      return;
    }
    if (type === 'quick_ping') {
      const pPos = this.camera.position.clone().addScaledVector(dir, 4);
      this.net.sendAction({ type: 'ping', x: pPos.x, y: Math.max(1.2, pPos.y), z: pPos.z, label: slot || 'Внимание!' });
      return;
    }
    if (type === 'ability') {
      this.net.sendAction({
        type: 'ability',
        origin: [this.net.localPos.x, this.net.localPos.y + 0.6, this.net.localPos.z],
        dir: [dir.x, dir.y, dir.z]
      });
      return;
    }
    if (type === 'ping') {
      const pPos = this.camera.position.clone().addScaledVector(dir, 14);
      this.net.sendAction({ type: 'ping', x: pPos.x, y: Math.max(1.2, pPos.y), z: pPos.z, label: 'Внимание!' });
      return;
    }
    if (type === 'melee' || type === 'throw') {
      if (type === 'throw') this._throwPhase = 0.01;
      triggerMeleeSwing(this.playerMeshes.get(this.net.selfId));
      if (this.fpRig) {
        this.fpRig.userData.swingActive = true;
        this.fpRig.userData.swingPhase = 0.001;
      }
    }
    const perfectCounter = type === 'melee' && (this._sendPerfectCounterPending || performance.now() < this.parryBuffUntil);
    if (perfectCounter) { this._sendPerfectCounterPending = false; this.parryBuffUntil = 0; }
    this.net.sendAction({
      type, slot, heavy: slot === 'heavy', perfectCounter,
      origin: [this.net.localPos.x, this.net.localPos.y + 0.6, this.net.localPos.z],
      dir: [dir.x, dir.y, dir.z]
    });
  }

  _onSnapshot(snap) {
    if (!this._engineReady || !this.input) return;
    this.lastSnap = snap;
    if (snap.props) { for (const pr of snap.props) this._liveSnapProps.set(pr.id, pr); }
    if (snap.doors) { for (const d of snap.doors) this._liveSnapDoors.set(d.id, d); }
    if (snap.interactives) { for (const it of snap.interactives) this._liveSnapInter.set(it.id, it); }
    const me = snap.players.find((p) => p.id === this.net.selfId);
    if (me) {
      this.myRangedWeapon = me.ranged;
      this.myMeleeWeapon = me.melee;
      this.myAmmo = me.ammo;
      this.myState = me.state;
      this.myBlocking = me.blocking;
      this.myClass = me.cls;
      this.myHasShield = !!CONFIG.CLASSES[me.cls]?.hasShield;
      this.lowHpFactor = me.hp < me.maxHp * 0.35 ? 1 - me.hp / (me.maxHp * 0.35) : 0;

      if (this._initModeClass !== me.cls) {
        this._initModeClass = me.cls;
        if (me.cls === 'archer' || me.cls === 'crossbowman') this.input.setWeaponMode('ranged');
      }
      document.getElementById('hp-fill').style.width = `${Math.max(0, (me.hp / me.maxHp) * 100)}%`;
      document.getElementById('hp-text').textContent = me.state === 'downed' ? `РАНЕН (${me.hp})` : `${me.hp}/${me.maxHp}`;
      document.getElementById('stam-fill').style.width = `${me.stam}%`;
      document.getElementById('slot-melee').textContent = CONFIG.MELEE_WEAPONS[me.melee]?.name || me.melee;
      document.getElementById('slot-ranged').textContent = `${CONFIG.RANGED_WEAPONS[me.ranged]?.name || me.ranged} (${me.ammo})`;
      document.getElementById('slot-1').textContent = `Факел (${me.cons.torch || 0})`;
      document.getElementById('slot-2').textContent = `Масло (${me.cons.oil_pot || 0})`;
      document.getElementById('slot-3').textContent = `Камень (${me.cons.stone || 0})`;
      document.getElementById('slot-4').textContent = `Аптечка (${me.cons.medkit || 0})`;
      const abEl = document.getElementById('slot-ability');
      const abBox = document.getElementById('slot-box-ability');
      if (abEl && abBox) {
        const abName = CONFIG.CLASSES[me.cls]?.ability?.name || 'Умение';
        abEl.textContent = me.abilityCd > 0 ? `КД ${me.abilityCd}с` : abName;
        abBox.classList.toggle('active', !me.abilityCd);
      }
      const gEl = document.getElementById('gold-display');
      if (gEl) gEl.textContent = `🪙 ${me.gold || 0}`;
      const fgEl = document.getElementById('forge-gold');
      if (fgEl) fgEl.textContent = `${me.gold || 0}`;

      // T.3: синхронизация heldPropId, поиск ближайшего поднимаемого prop (<= 30 кг, <= 2 м) и #interact-hint
      this.heldPropId = me.heldPropId || null;
      this.input.heldPropId = this.heldPropId;
      if (this.heldPropPreview) {
        const heldPr = this.heldPropId ? snap.props?.find((q) => q.id === this.heldPropId) : null;
        this.heldPropPreview.visible = !!(heldPr && this.cameraMode === 'first');
        if (heldPr) {
          this.heldPropPreview.userData.wood.visible = heldPr.kind !== 'powder_barrel';
          this.heldPropPreview.userData.powder.visible = heldPr.kind === 'powder_barrel';
        }
      }
      let bestPropId = null;
      if (!this.heldPropId && me.state === 'alive' && snap.props) {
        let bestD2 = 4.0;
        for (const pr of snap.props) {
          if (!pr.alive) continue;
          const mass = CONFIG.DESTRUCTIBLES[pr.kind]?.mass || 0;
          if (mass <= 0 || mass > 30) continue;
          const dx = pr.x - me.x, dz = pr.z - me.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestD2) { bestD2 = d2; bestPropId = pr.id; }
        }
      }
      this.input.nearbyPropId = bestPropId;
      // WHY: Мягкая подсветка поднимаемого предмета в радиусе [E] повышает читаемость интерактива
      if (this._highlightedPropId !== bestPropId) {
        if (this._highlightedPropId) {
          const prevM = this.propMeshes.get(this._highlightedPropId);
          if (prevM?.material?.emissive) prevM.material.emissive.setHex(0x000000);
        }
        this._highlightedPropId = bestPropId;
        if (bestPropId) {
          const curM = this.propMeshes.get(bestPropId);
          if (curM?.material && curM.material === this.mats.wood) curM.material = curM.material.clone();
          if (curM?.material?.emissive) curM.material.emissive.setHex(0x4a3514);
        }
      }
      const hintEl = document.getElementById('interact-hint');
      if (hintEl) {
        if (this.heldPropId) {
          hintEl.textContent = '[E] Бросить · [ЛКМ] Кинуть';
          hintEl.classList.remove('hidden');
        } else if (bestPropId) {
          hintEl.textContent = '[E] Взять';
          hintEl.classList.remove('hidden');
        } else if (me.roomId && this.map?.rooms?.find((r) => r.id === me.roomId)?.type === 'safe') {
          const allHumans = snap.players.filter((pl) => pl.state === 'alive' && !pl.isBot);
          const allIn = allHumans.every((pl) => pl.roomId === me.roomId);
          hintEl.textContent = allIn ? 'БЕЗОПАСНАЯ КОМНАТА · [E] Продолжить · [B] Кузница' : 'БЕЗОПАСНАЯ КОМНАТА · Ждём команду...';
          hintEl.classList.remove('hidden');
        } else {
          hintEl.classList.add('hidden');
        }
      }
    }

    const bossBar = document.getElementById('boss-bar');
    const boss = snap.zombies?.find((z) => z.type === 'executioner' && z.hp > 0);
    if (bossBar) {
      if (boss) {
        bossBar.classList.remove('hidden');
        const bf = document.getElementById('boss-fill');
        if (bf) bf.style.width = `${Math.max(0, (boss.hp / boss.maxHp) * 100)}%`;
      } else {
        bossBar.classList.add('hidden');
      }
    }
    const obj = document.getElementById('objective-box');
    if (snap.gameMode === 'arena') {
      obj.textContent = `АРЕНА · Волна ${snap.arenaWave || 1} · Врагов: ${snap.zombies.length} · [B] Кузница`;
    } else if (snap.evacActive) {
      obj.textContent = `ОБОРОНА ПОРТА! Корабль отплывает через: ${snap.evacTimer} с`;
    } else {
      const segNames = ['Деревня', 'Лес', 'Мост', 'Замок и порт'];
      obj.textContent = `Сегмент ${snap.checkpoint + 1}/4: ${segNames[snap.checkpoint] || 'Порт'} · ${this.qualityName}`;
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

    const zoneMap = ['village', 'forest', 'castle', 'port'];
    // WHY: A4.2: в L4D-карте биом берём по текущей комнате игрока (me.roomBiome), с фолбэком на checkpoint
    const zoneName = me?.roomBiome || zoneMap[snap.checkpoint] || 'village';
    this.audio.setZone(zoneName);
    this.particles.setAmbientType(zoneName === 'forest' ? 'leaf' : 'ash');
    const fogPalette = { village: 0x161210, forest: 0x0c1614, bridge: 0x0d1522, castle_port: 0x12121a, castle: 0x12121a, port: 0x10151e };
    this._targetFogColor.setHex(fogPalette[zoneName] || 0x161210);
    const mInt = snap.evacActive ? 1.0 : snap.directorState === 'PEAK' ? 0.85 : snap.directorState === 'BUILDUP' ? 0.35 : 0.1;
    this.audio.setMusicIntensity(mInt);
    const inSafeRoom = !!(me?.roomId && this.map?.rooms?.find((r) => r.id === me.roomId)?.type === 'safe');
    // WHY: L5.3: в безопасной комнате приглушаем ветер и волков (0.8), давая ощутимую передышку
    const duckAmt = inSafeRoom ? 0.8 : snap.evacActive ? 0.6 : snap.directorState === 'PEAK' ? 0.5 : (me && me.hp < me.maxHp * 0.35) ? 0.3 : 0;
    this.audio.setAmbienceDuck(duckAmt);
    document.getElementById('ping-display').textContent = `${this.net.pingMs} мс`;
    this._drawMinimap(snap, me);
  }

  _onServerEvent(ev) {
    if (!this._engineReady) return;
    if (ev.kind === 'hit') {
      const mat = ev.material || (ev.dmg < 20 ? 'metal' : 'flesh');
      const weight = ev.weight ?? (this.myMeleeWeapon === 'axe' || this.myMeleeWeapon === 'mace' ? 0.85 : 0.45);
      this.particles.blood(ev.x, ev.y, ev.z, { count: 12 });
      if (mat === 'metal') this.particles.spark(ev.x, ev.y, ev.z, { count: 14, color: 0xdbeeff, speed: 6.5, life: 0.42 });
      else this.particles.spark(ev.x, ev.y, ev.z, { count: 3, color: 0x9e0b0b, speed: 3.5, life: 0.3 });
      this.audio.playMeleeHit({ material: mat, weight, x: ev.x, y: ev.y, z: ev.z });
      if (this.damageNumbersEnabled) {
        this._spawnDamageNumber(ev.x, ev.y + 0.5, ev.z, ev.dmg, ev.headshot || ev.dmg >= 65, ev.isPlayer && ev.targetId === this.net.selfId);
      }
      this.bloodPool.spawn(ev.x, ev.z);
      const targetMesh = ev.isPlayer ? this.playerMeshes.get(ev.targetId) : this.zombieMeshes.get(ev.targetId);
      let hitDir = 'front';
      if (targetMesh && ev.isPlayer) {
        const fwdX = -Math.sin(this.input.yaw), fwdZ = -Math.cos(this.input.yaw);
        const hx = ev.x - this.net.localPos.x, hz = ev.z - this.net.localPos.z;
        if (fwdX * hx + fwdZ * hz < 0) hitDir = 'back';
      }
      triggerFlinch(targetMesh, weight, { dir: hitDir });
      // Под-пакет C.3: накопительные пятна крови только на союзниках и боссе-Палаче
      if (targetMesh && ((ev.isPlayer && ev.targetId !== this.net.selfId) || (!ev.isPlayer && targetMesh.userData.rig?.type === 'executioner'))) {
        _tmpHitPt.set(ev.x, ev.y, ev.z);
        _tmpHitNorm.set(ev.x - targetMesh.position.x, 0.15, ev.z - targetMesh.position.z);
        if (_tmpHitNorm.lengthSq() < 0.001) _tmpHitNorm.set(0, 0, 1);
        else _tmpHitNorm.normalize();
        applyBloodDecal(targetMesh, _tmpHitPt, _tmpHitNorm, ev.dmg >= 40 ? 1.25 : 1.0);
      }

      const distToMe = Math.hypot(ev.x - this.net.localPos.x, ev.z - this.net.localPos.z);
      if (ev.isPlayer && ev.targetId === this.net.selfId) {
        if (ev.blocked) {
          // WHY: Окно идеального парирования проверяется авторитативно на сервере в _damagePlayer
          // WHY: Отдача щита, искры стали и звон блока дают тактильную обратную связь при отражении удара
          if (this.fpRig?.userData) this.fpRig.userData.blockRecoil = 1.0;
          this.audio.play3D('parry', this.net.localPos.x, this.net.localPos.y + 0.4, this.net.localPos.z);
          this.particles.spark(ev.x, ev.y + 0.25, ev.z, { count: 14, color: 0xffdf7a, speed: 5.5, life: 0.28 });
          this.damageFlash = Math.max(this.damageFlash, 0.28);
        } else {
          this.damageFlash = 1.0;
        }
        this.audio.duck(0.6, 0.7);
        this.feel.trigger('player_hit', { dirX: (Math.random() - 0.5) * 2, dirY: -0.6 });
        // WHY: Определяем направление к атакующему (если ev.x/z совпали с позицией игрока, берём ближайшего зомби)
        const dmgEl = document.getElementById('damage-direction');
        if (dmgEl) {
          let dx = (ev.attackerX ?? ev.x) - this.net.localPos.x;
          let dz = (ev.attackerZ ?? ev.z) - this.net.localPos.z;
          if (Math.hypot(dx, dz) < 0.25) {
            let bestD2 = 64;
            for (const zm of this.zombieMeshes.values()) {
              const ddx = zm.position.x - this.net.localPos.x;
              const ddz = zm.position.z - this.net.localPos.z;
              const d2 = ddx * ddx + ddz * ddz;
              if (d2 < bestD2) { bestD2 = d2; dx = ddx; dz = ddz; }
            }
          }
          const relAngle = Math.atan2(dx, -dz) + this.input.yaw;
          dmgEl.style.setProperty('--dmg-angle', `${relAngle}rad`);
          dmgEl.classList.remove('hidden');
          dmgEl.style.opacity = '1';
          this._dmgDirT = 0.85;
        }
      } else if (!ev.isPlayer && distToMe < 4.5) {
        const isHeavy = this.myMeleeWeapon === 'axe' || this.myMeleeWeapon === 'mace';
        this.feel.trigger(isHeavy ? 'melee_heavy' : 'melee_light', { weapon: this.myMeleeWeapon, material: mat });
      } else if (!ev.isPlayer && distToMe >= 4.5 && distToMe < 45) {
        this.feel.trigger('ranged_hit');
      }
    } else if (ev.kind === 'shot') {
      this.audio.play3D(ev.weapon === 'crossbow' ? 'crossbow' : 'bow', ev.x, ev.y, ev.z);
      this.particles.smoke(ev.x, ev.y, ev.z, { count: 1, rise: 0.4 });
      if (ev.weapon === 'crossbow' && ev.dx !== undefined) {
        for (let step = 1; step <= 8; step++) {
          this.particles.spark(ev.x + ev.dx * step * 2.2, ev.y + ev.dy * step * 2.2, ev.z + ev.dz * step * 2.2, { count: 1, color: 0xffe8a3, speed: 0.3, gravity: 0, life: 0.16 });
        }
      }
    } else if (ev.kind === 'break') {
      this.audio.play3D('break', ev.x, ev.y, ev.z);
      this.particles.dust(ev.x, ev.y, ev.z, { count: 18, color: 0x7a5432 });
      this.particles.spark(ev.x, ev.y, ev.z, { count: 8, color: 0xb08050, speed: 5.5, life: 0.5 });
      this.feel.trigger('door_hit');
    } else if (ev.kind === 'sound') {
      this.audio.play3D(ev.sound, ev.x, ev.y, ev.z);
      if (ev.sound === 'zombie_attack') {
        for (const zm of this.zombieMeshes.values()) {
          if (Math.hypot(zm.position.x - ev.x, zm.position.z - ev.z) < 2.6) triggerMeleeSwing(zm);
        }
      }
    } else if (ev.kind === 'banner') {
      this._showBanner(ev.text, ev.color || '#ffcf4d');
    } else if (ev.kind === 'pickup') {
      this.audio.play3D('parry', ev.x, ev.y + 0.3, ev.z);
      this.particles.spark(ev.x, ev.y + 0.3, ev.z, { count: 12, color: 0xffd24d, speed: 4.0, life: 0.4 });
      if (ev.playerId === this.net.selfId && ev.gold) {
        this._showBanner(`🪙 +${ev.gold} ЗОЛОТА`, '#ffcf4d');
      }
    } else if (ev.kind === 'horde') {
      this._showBanner(ev.title);
      this.feel.trigger('melee_heavy');
      this.audio.play3D('horn', this.net.localPos.x, 2, this.net.localPos.z);
    } else if (ev.kind === 'safe_room_enter') {
      this._showBanner('БЕЗОПАСНАЯ КОМНАТА · [E] Продолжить');
      this.audio.setAmbienceDuck(0.8);
    } else if (ev.kind === 'safe_room_exit') {
      this._showBanner('ДВЕРЬ УБЕЖИЩА ОТКРЫТА!');
      this.audio.setAmbienceDuck(0);
    } else if (ev.kind === 'checkpoint') {
      this._showBanner('ЧЕКПОИНТ! Безопасная комната');
    } else if (ev.kind === 'evac') {
      this.audio.play3D('horn', ev.x, ev.y, ev.z);
      this._showBanner('ЭВАКУАЦИЯ! ДЕРЖИТЕСЬ 35 СЕКУНД!');
      this.particles.smoke(ev.x, ev.y + 1, ev.z, { count: 12, rise: 2.2 });
      this.particles.fireWisp(ev.x, ev.y + 1, ev.z, { count: 10 });
    } else if (ev.kind === 'parry' || ev.kind === 'perfect_block') {
      // WHY: D-2: определяем perfect строго по серверному событию perfect_block; D-3: не смешиваем два звона
      const perfect = ev.kind === 'perfect_block';
      if (perfect) {
        this.audio.play3D('parry_perfect', ev.x, ev.y, ev.z);
      } else {
        this.audio.playParry(ev.x, ev.y, ev.z);
      }
      if (ev.playerId === this.net.selfId) {
        this.feel.trigger('parry');
        if (perfect) {
          this.feel.triggerParryFreeze(0.12, 0.15);
          this._sendPerfectCounterPending = true;
          this.particles.spark(ev.x, ev.y, ev.z, { count: 30, color: 0xffe680, speed: 8, life: 0.55 });
          this._showBanner('ИДЕАЛЬНОЕ ПАРИРОВАНИЕ!');
        } else {
          this.particles.spark(ev.x, ev.y, ev.z, { count: 22, color: 0xffe680, speed: 7, life: 0.45 });
          this._showBanner('ПАРИРОВАНИЕ!');
        }
      } else {
        this.particles.spark(ev.x, ev.y, ev.z, { count: 22, color: 0xffe680, speed: 7, life: 0.45 });
      }
    } else if (ev.kind === 'prop_hit') {
      if (ev.propKind === 'powder_barrel') {
        this.particles.spark(ev.x, ev.y, ev.z, { count: 4, color: 0xffaa33, speed: 3, life: 0.3 });
      } else if (ev.propKind === 'barrel' || ev.propKind === 'crate') {
        this.particles.spark(ev.x, ev.y, ev.z, { count: 5, color: 0xb08050, speed: 4, life: 0.4 });
      }
      const pMat = ev.propKind === 'powder_barrel' ? 'metal' : 'wood';
      this.audio.playMeleeHit({ material: pMat, weight: 0.3, x: ev.x, y: ev.y, z: ev.z });
      if (this.damageNumbersEnabled) {
        this._spawnDamageNumber(ev.x, ev.y + 0.3, ev.z, ev.dmg, false, false);
      }
    } else if (ev.kind === 'prop_pickup' || ev.kind === 'prop_drop') {
      this.audio.play3D(ev.thrown ? 'throw' : 'step', this.net.localPos.x, this.net.localPos.y, this.net.localPos.z);
    } else if (ev.kind === 'prop_break') {
      this.audio.play3D('break', ev.x, ev.y, ev.z);
      this.particles.spark(ev.x, ev.y + 0.3, ev.z, { count: 30, color: ev.propKind === 'crate' ? 0x888888 : 0x9c6e44, speed: 6.5, life: 0.55 });
      if (ev.propKind === 'powder_barrel') {
        this.particles.spark(ev.x, ev.y + 0.4, ev.z, { count: 15, color: 0xff8822, speed: 8.0, life: 0.6 });
        this.feel.trigger('melee_heavy', { scale: 1.3 });
      } else {
        this.feel.trigger('door_hit');
      }
      const pm = this.propMeshes.get(ev.id);
      if (pm) { this.scene.remove(pm); this.propMeshes.delete(ev.id); }
      // WHY: Физические щепки (бюджет <= 10 живых мешей, живут 1.5 с, очищаются через dt в _loop)
      for (let si = 0; si < 4; si++) {
        if (this._splinters.length >= 10) {
          const old = this._splinters.shift();
          this.scene.remove(old.mesh);
          old.mesh.geometry.dispose();
        }
        const spMesh = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.05, 0.06), this.mats.wood);
        spMesh.position.set(ev.x, ev.y + 0.3, ev.z);
        this.scene.add(spMesh);
        this._splinters.push({
          mesh: spMesh,
          vx: (Math.random() - 0.5) * 7,
          vy: 2.5 + Math.random() * 3.5,
          vz: (Math.random() - 0.5) * 7,
          rx: (Math.random() - 0.5) * 10,
          rz: (Math.random() - 0.5) * 10,
          age: 0
        });
      }
    } else if (ev.kind === 'explosion') {
      this._lastExplosion.x = ev.x; this._lastExplosion.z = ev.z; this._lastExplosion.t = performance.now();
      this.audio.play3D('fire', ev.x, ev.y, ev.z);
      this.particles.fireWisp(ev.x, ev.y + 0.5, ev.z, { count: 28 });
      this.particles.smoke(ev.x, ev.y + 0.8, ev.z, { count: 16, rise: 2.4 });
      this.particles.spark(ev.x, ev.y + 0.5, ev.z, { count: 26, color: 0xffaa33, speed: 9, life: 0.65 });
      this.feel.trigger('melee_heavy', { scale: 1.5 });
    } else if (ev.kind === 'special_spawn') {
      this._showBanner(`⚠ ${ev.hudName} ⚠`, ev.hudColor);
      this.audio.play3D(ev.sound, this.net.localPos.x, 2, this.net.localPos.z);
      this.particles.spark(this.net.localPos.x, 2, this.net.localPos.z, { count: 8, color: parseInt(String(ev.hudColor).replace('#', ''), 16) || 0xff3322, speed: 3, life: 0.6 });
      this._specialIncomingT = 1.5;
    } else if (ev.kind === 'tank_hit') {
      const dist = Math.hypot(ev.x - this.net.localPos.x, ev.z - this.net.localPos.z);
      if (dist < 8) this.feel.trigger('melee_heavy', { scale: 1.8 });
      this.audio.play3D('tank_hit', ev.x, ev.y, ev.z);
    } else if (ev.kind === 'tank_throw') {
      this.audio.play3D('tank_throw', ev.x, ev.y, ev.z);
      this.particles.dust(ev.x, ev.y, ev.z, { count: 6, color: 0x4a3a2a });
    } else if (ev.kind === 'tank_enrage') {
      this.audio.play3D('tank_roar', ev.x, ev.y, ev.z);
      this._showBanner('ПАЛАЧ В ЯРОСТИ!', '#ff3322');
      this.particles.fireWisp(ev.x, ev.y + 1, ev.z, { count: 12 });
    } else if (ev.kind === 'tank_death') {
      this.audio.play3D('tank_hit', ev.x, ev.y, ev.z);
      this._showBanner('ПАЛАЧ ПОВЕРЖЕН! +50 ЗОЛОТА', '#ffcf4d');
      this.particles.spark(ev.x, ev.y + 1, ev.z, { count: 32, color: 0xffaa33, speed: 8, life: 0.7 });
    } else if (ev.kind === 'witch_enrage') {
      this.audio.play3D('witch_cry', ev.x, ev.y, ev.z);
      this._showBanner('ВЕДЬМА ПРОСНУЛАСЬ!', '#cc33ff');
      this.particles.spark(ev.x, ev.y + 1, ev.z, { count: 15, color: 0xcc33ff, speed: 4, life: 0.5 });
      this._specialIncomingT = 1.0;
    } else if (ev.kind === 'witch_death') {
      this.audio.play3D('witch_cry', ev.x, ev.y, ev.z);
      this.particles.spark(ev.x, ev.y + 1, ev.z, { count: ev.fading ? 12 : 22, color: 0xcc33ff, speed: 6, life: 0.6 });
      if (!ev.fading) this._showBanner('ВЕДЬМА ПОВЕРЖЕНА!', '#cc33ff');
    } else if (ev.kind === 'ability') {
      this._showBanner(`⚡ ${ev.name.toUpperCase()}!`);
      this.audio.play3D(ev.cls === 'swordsman' ? 'horn' : 'melee', ev.x, ev.y, ev.z);
      const col = ev.cls === 'swordsman' ? 0xffe680 : ev.cls === 'spearman' ? 0x66ff99 : ev.cls === 'archer' ? 0xffaa44 : 0x88ccff;
      this.particles.spark(ev.x, ev.y, ev.z, { count: 24, color: col, speed: 7.5, life: 0.5 });
      this.feel.trigger('melee_heavy', { scale: 1.1 });
    } else if (ev.kind === 'arrow_stuck') {
      this._spawnStuckArrow(ev);
    } else if (ev.kind === 'brazier_drop') {
      const pm = this.propMeshes.get(ev.id);
      if (pm) { this.scene.remove(pm); this.propMeshes.delete(ev.id); }
      this.audio.play3D('break', ev.x, 0.5, ev.z);
      this.audio.play3D('fire', ev.x, 0.5, ev.z);
      this.particles.spark(ev.x, 0.6, ev.z, { count: 35, color: 0xff8822, speed: 8.5, life: 0.7 });
      this.feel.trigger('melee_heavy', { scale: 1.4 });
    } else if (ev.kind === 'helmet_pop') {
      const zm = this.zombieMeshes.get(ev.targetId);
      if (zm?.userData?.rig?.helmet) zm.userData.rig.helmet.visible = false;
      this.audio.playMeleeHit({ material: 'metal', weight: 0.9, x: ev.x, y: ev.y, z: ev.z });
      this.particles.spark(ev.x, ev.y, ev.z, { count: 16, color: 0xdbeeff, speed: 7, life: 0.45 });
      const helmMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.24, 8), this.mats.metal);
      helmMesh.position.set(ev.x, ev.y, ev.z);
      this.scene.add(helmMesh);
      this._splinters.push({
        mesh: helmMesh, vx: (Math.random() - 0.5) * 6, vy: 4.5, vz: (Math.random() - 0.5) * 6,
        rx: 9, rz: 7, age: 0
      });
    } else if (ev.kind === 'ping') {
      this.audio.play3D('heal', ev.x, ev.y, ev.z);
      this.activePings.push({ x: ev.x, y: ev.y, z: ev.z, text: `⚑ ${ev.sender}: ${ev.label}`, exp: performance.now() + 6000 });
    } else if (ev.kind === 'victory' || ev.kind === 'defeat') {
      document.getElementById('end-title').textContent = ev.kind === 'victory' ? 'ЭВАКУАЦИЯ УСПЕШНА!' : 'КОМАНДА ПАЛА';
      document.getElementById('end-desc').textContent = ev.kind === 'victory'
        ? 'Корабль отчалил от проклятых берегов.'
        : 'Возрождение на последнем чекпоинте через 4 секунды...';
      const tbody = document.querySelector('#stats-table tbody');
      if (tbody && ev.stats) {
        const topKills = Math.max(1, ...ev.stats.map((x) => x.kills || 0));
        const topHs = Math.max(1, ...ev.stats.map((x) => x.headshots || 0));
        const topRev = Math.max(1, ...ev.stats.map((x) => x.revives || 0));
        const topBoss = Math.max(1, ...ev.stats.map((x) => x.bossDmg || 0));
        tbody.innerHTML = ev.stats.map((s) => {
          const badges = [];
          if (s.kills >= topKills && s.kills >= 5) badges.push('⚔ Мясник');
          if (s.headshots >= topHs && s.headshots >= 3) badges.push('🎯 Снайпер');
          if (s.revives >= topRev && s.revives >= 1) badges.push('✚ Спаситель');
          if (s.bossDmg >= topBoss && s.bossDmg >= 150) badges.push('👑 Гроза Палача');
          const title = badges.length ? ` <small style="color:#ffcf4d">[${badges.join(' · ')}]</small>` : '';
          return `<tr><td>${s.name}${title}</td><td>${s.kills}</td><td>${s.headshots}</td><td>${s.revives}</td><td>${s.bossDmg}</td></tr>`;
        }).join('');
      }
      document.getElementById('end-screen').classList.remove('hidden');
    }
  }

  // WHY: B3.2: прикрепляем застрявшую стрелу к кости зомби, propMesh или стене с переводом позиции и ориентации в локальную систему
  _spawnStuckArrow(ev) {
    const arrow = createStuckArrow(ev.projKind || 'arrow', this.mats);
    let parent = null;
    const boneName = ev.bone || null;

    if (ev.targetType === 'zombie' && ev.targetId) {
      const zMesh = this.zombieMeshes.get(ev.targetId);
      if (!zMesh) return; // WHY: Не вешаем стрелу в воздухе, если зомби уже убит и удалён
      const rig = zMesh.userData?.rig;
      parent = (boneName && rig?.[boneName]) || rig?.torso || zMesh;
    } else if (ev.targetType === 'prop' && ev.targetId) {
      parent = this.propMeshes.get(ev.targetId) || null;
      if (!parent) return; // WHY: Не вешаем стрелу в воздухе, если prop уже разрушен
    }
    if (!parent) parent = this.scene;

    const worldPos = new THREE.Vector3(ev.x, ev.y, ev.z);
    const worldNormal = new THREE.Vector3(ev.nx || 0, ev.ny || 0, ev.nz || 1);
    if (worldNormal.lengthSq() < 0.0001) worldNormal.set(0, 0, 1);
    worldNormal.normalize();

    const worldQuat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 0, -1),
      worldNormal.clone().negate()
    );

    if (parent !== this.scene) {
      parent.updateWorldMatrix(true, false);
      const localPos = worldPos.clone();
      parent.worldToLocal(localPos);
      arrow.position.copy(localPos);
      const pQuat = new THREE.Quaternion();
      parent.getWorldQuaternion(pQuat);
      arrow.quaternion.copy(pQuat.invert().multiply(worldQuat));
    } else {
      arrow.position.copy(worldPos);
      arrow.quaternion.copy(worldQuat);
    }

    arrow.rotateZ(Math.random() * Math.PI * 2);
    parent.add(arrow);

    this._stuckArrows.push({
      mesh: arrow,
      expiresAt: performance.now() + (ev.ttl || 10000),
      fadeStart: 0,
      parentId: ev.targetId || null,
      boneName
    });

    while (this._stuckArrows.length > this._stuckArrowLimit) {
      this._removeStuckArrow(this._stuckArrows.shift());
    }
  }

  _updateStuckArrows() {
    const now = performance.now();
    for (let i = this._stuckArrows.length - 1; i >= 0; i--) {
      const a = this._stuckArrows[i];
      let root = a.mesh;
      while (root && root.parent) root = root.parent;
      if (!a.mesh || root !== this.scene) {
        this._removeStuckArrow(a);
        this._stuckArrows.splice(i, 1);
        continue;
      }
      if (now < a.expiresAt) continue;
      if (a.fadeStart === 0) a.fadeStart = now;
      const t = (now - a.fadeStart) / 400;
      if (t >= 1) {
        this._removeStuckArrow(a);
        this._stuckArrows.splice(i, 1);
        continue;
      }
      a.mesh.traverse((c) => {
        if (c.isMesh && c.material) {
          c.material.transparent = true;
          c.material.opacity = 1 - t;
        }
      });
    }
  }

  _removeStuckArrow(entry) {
    if (!entry?.mesh) return;
    entry.mesh.parent?.remove(entry.mesh);
    entry.mesh.traverse((c) => {
      if (!c.isMesh) return;
      c.geometry?.dispose();
      c.material?.dispose();
    });
  }

  _spawnDamageNumber(x, y, z, dmg, isCrit, isSelf) {
    const layer = document.getElementById('damage-layer');
    if (!layer || !dmg) return;
    this.camera.updateMatrixWorld();
    const p = new THREE.Vector3(x, y, z).project(this.camera);
    if (p.z > 1) return;
    const el = document.createElement('div');
    el.className = `dmg-num${isCrit ? ' crit' : ''}${isSelf ? ' self' : ''}`;
    el.textContent = isCrit ? `${dmg}!` : `${dmg}`;
    el.style.left = `${(p.x * 0.5 + 0.5) * 100}%`;
    el.style.top = `${(-p.y * 0.5 + 0.5) * 100}%`;
    while (layer.childElementCount >= 20) layer.firstElementChild.remove();
    layer.appendChild(el);
    setTimeout(() => el.remove(), 620);
  }

  _pushKillFeed(text) {
    const kf = document.getElementById('kill-feed');
    if (!kf) return;
    const el = document.createElement('div');
    el.className = 'kf-item';
    el.textContent = text;
    kf.prepend(el);
    while (kf.children.length > 4) kf.lastChild.remove();
    setTimeout(() => el.remove(), 4500);
  }

  _showBanner(text, color = null) {
    const el = document.getElementById('banner-alert');
    el.textContent = text;
    el.style.color = color || '';
    el.style.borderColor = color || '';
    el.classList.remove('hidden');
    clearTimeout(this._bannerT);
    this._bannerT = setTimeout(() => el.classList.add('hidden'), 3500);
  }

  _appendChat(sender, text) {
    const log = document.getElementById('chat-log');
    const div = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = sender + ':';
    const span = document.createElement('span');
    span.textContent = ' ' + text;
    div.append(strong, span);
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }

  _drawMinimap(snap, me) {
    if (!me || !this.map) return;
    const canvas = document.getElementById('minimap');
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, 150, 150);
    const scale = 2.0;
    const cx = 75, cy = 75;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, 73, 0, Math.PI * 2);
    ctx.clip();

    // WHY: L5.1: отрисовка графа комнат и порталов (safe — зелёным, evac — золотым)
    if (this.map.rooms) {
      ctx.lineWidth = 1.2;
      for (const room of this.map.rooms) {
        const x1 = cx + (room.bounds.x1 - me.x) * scale;
        const y1 = cy - (room.bounds.z2 - me.z) * scale;
        const w = (room.bounds.x2 - room.bounds.x1) * scale;
        const h = (room.bounds.z2 - room.bounds.z1) * scale;
        ctx.fillStyle = room.type === 'safe' ? 'rgba(76, 194, 107, 0.24)'
          : room.type === 'evac' ? 'rgba(255, 207, 77, 0.22)'
          : room.type === 'bridge' ? 'rgba(77, 106, 136, 0.25)'
          : 'rgba(90, 66, 43, 0.22)';
        ctx.strokeStyle = room.type === 'safe' ? '#4cc26b'
          : room.type === 'evac' ? '#ffcf4d'
          : room.type === 'bridge' ? '#6c8eb2'
          : '#5a422b';
        ctx.fillRect(x1, y1, w, h);
        ctx.strokeRect(x1, y1, w, h);
      }
    }
    if (this.map.portals) {
      ctx.fillStyle = '#d9b98b';
      for (const pt of this.map.portals) {
        const px = cx + (pt.x - me.x) * scale;
        const py = cy - (pt.z - me.z) * scale;
        ctx.fillRect(px - 1.5, py - 1.5, 3, 3);
      }
    }

    // Иконки лута (сундуки — голубые, аптечки — зелёный +, рычаг моста — оранжевый)
    if (this.map.weaponCaches) {
      ctx.fillStyle = '#55ccff';
      for (const c of this.map.weaponCaches) {
        const dx = (c.x - me.x) * scale, dz = (c.z - me.z) * scale;
        if (Math.abs(dx) < 70 && Math.abs(dz) < 70) ctx.fillRect(cx + dx - 2.5, cy - dz - 2.5, 5, 5);
      }
    }
    if (snap.props) {
      ctx.fillStyle = '#44ee77';
      for (const pr of snap.props) {
        if (!pr.alive || pr.kind !== 'medkit') continue;
        const dx = (pr.x - me.x) * scale, dz = (pr.z - me.z) * scale;
        if (Math.abs(dx) < 70 && Math.abs(dz) < 70) {
          ctx.fillRect(cx + dx - 3, cy - dz - 1, 6, 2);
          ctx.fillRect(cx + dx - 1, cy - dz - 3, 2, 6);
        }
      }
    }
    const dbInter = this.map.interactives?.find((i) => i.kind === 'drawbridge');
    const dbLive = snap.interactives?.find((i) => i.kind === 'drawbridge');
    if (dbInter && dbLive?.state === 'raised') {
      const dx = (dbInter.leverX - me.x) * scale, dz = (dbInter.leverZ - me.z) * scale;
      if (Math.abs(dx) < 70 && Math.abs(dz) < 70) {
        ctx.fillStyle = '#ff9933';
        ctx.fillRect(cx + dx - 3, cy - dz - 3, 6, 6);
      }
    }

    for (const z of snap.zombies) {
      const dx = (z.x - me.x) * scale;
      const dz = (z.z - me.z) * scale;
      if (Math.abs(dx) < 72 && Math.abs(dz) < 72) {
        const specCfg = CONFIG.SPECIAL_ZOMBIES?.[z.type];
        if (specCfg) {
          ctx.fillStyle = specCfg.minimapColor;
          ctx.beginPath();
          ctx.arc(cx + dx, cy - dz, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#fff';
          ctx.font = 'bold 7px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(specCfg.hudName[0], cx + dx, cy - dz + 2.5);
        } else {
          ctx.fillStyle = ZOMBIE_MINIMAP_COLORS[z.type] || ZOMBIE_MINIMAP_COLORS.peasant;
          ctx.fillRect(cx + dx - 2, cy - dz - 2, 4, 4);
        }
      }
    }
    for (const p of snap.players) {
      const dx = (p.x - me.x) * scale;
      const dz = (p.z - me.z) * scale;
      ctx.fillStyle = p.id === me.id ? '#ffffff' : p.state === 'downed' ? '#ff9900' : '#4cc26b';
      ctx.beginPath();
      ctx.arc(cx + dx, cy - dz, p.id === me.id ? 4 : 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    const drawMarkerOrArrow = (wx, wz, color) => {
      const dx = (wx - me.x) * scale;
      const dz = (wz - me.z) * scale;
      ctx.fillStyle = color;
      if (Math.abs(dx) <= 72 && Math.abs(dz) <= 72) {
        ctx.fillRect(cx + dx - 4, cy - dz - 4, 8, 8);
        return;
      }
      // WHY: Для целей за пределами 72 px рисуем треугольную стрелку на окружности r=68
      const ang = Math.atan2(-dz, dx);
      const ex = cx + Math.cos(ang) * 68;
      const ey = cy + Math.sin(ang) * 68;
      ctx.beginPath();
      ctx.moveTo(ex + Math.cos(ang) * 5, ey + Math.sin(ang) * 5);
      ctx.lineTo(ex + Math.cos(ang + 2.4) * 5, ey + Math.sin(ang + 2.4) * 5);
      ctx.lineTo(ex + Math.cos(ang - 2.4) * 5, ey + Math.sin(ang - 2.4) * 5);
      ctx.closePath();
      ctx.fill();
    };

    if (this.map.evacZone) drawMarkerOrArrow(this.map.evacZone.x, this.map.evacZone.z, '#ffcf4d');
    for (const pg of this.activePings) drawMarkerOrArrow(pg.x, pg.z, '#4cc2ff');
    ctx.restore();
  }

  // WHY: map.segments не содержит данных о наклоне, поэтому высоту пола для IK-ног вычисляем локально по сегментам и drawbridge.progress
  _getGroundY(z, bridgeProgress = 1) {
    if (this.map?.bridgeInfo) {
      const b = this.map.bridgeInfo.bounds;
      if (z >= b.z1 && z <= b.z2) return bridgeProgress * 0.12;
      return 0;
    }
    const segs = this.map?.segments;
    if (!segs || segs.length < 4) return 0;
    const bridgeSeg = segs[2];
    const portSeg = segs[3];
    if (z > bridgeSeg.startZ && z < bridgeSeg.endZ) {
      return bridgeProgress * 0.25;
    }
    if (z > portSeg.startZ) {
      return Math.max(0, Math.min(0.6, (z - portSeg.startZ) * 0.005));
    }
    return 0;
  }

  // WHY: Поверхностные частицы шагов (2–5 шт.) дают тактильную смену локации, отсекаются за пределами lod.mid
  _spawnFootstepParticles(x, y, z, surface, sprinting) {
    const rawLabel = this.quality?.ladder?.[this.quality.level]?.label || this.qualityName || 'HIGH';
    const lod = LOD_DIST[String(rawLabel).toUpperCase()] || LOD_DIST.HIGH;
    const dx = x - this.camera.position.x;
    const dy = y - this.camera.position.y;
    const dz = z - this.camera.position.z;
    if (dx * dx + dy * dy + dz * dz > lod.mid * lod.mid) return;

    const n = sprinting ? 5 : 2;
    switch (surface) {
      case 'dirt':
        this.particles.dust(x, y + 0.05, z, { count: n, color: 0x6a5030 });
        break;
      case 'grass':
        this.particles.emit(x, y + 0.08, z, n, 0x4a7a35, 1.2, -0.5, 0.4);
        break;
      case 'wood':
        this.particles.emit(x, y + 0.05, z, n, 0xb08050, 0.9, -0.3, 0.35);
        if (Math.random() < 0.3) {
          this.particles.spark(x, y + 0.1, z, { count: 1, color: 0x8a6038, speed: 1.2, life: 0.3 });
        }
        break;
      case 'stone':
        this.particles.dust(x, y + 0.03, z, { count: n, color: 0x888888 });
        if (sprinting && Math.random() < 0.4) {
          this.particles.spark(x, y + 0.05, z, { count: 1, color: 0xaaaaaa, speed: 1.5, life: 0.2 });
        }
        break;
    }
  }

  _syncSceneFromInterp(interp, dt) {
    const { prev, next, alpha } = interp;
    const lerp = (a, b) => a + (b - a) * alpha;

    // WHY: Пересчитываем frustum раз в 150 мс — достаточно для отсечения дальних зомби без лишней математики каждый кадр
    this._frustumT += dt;
    if (this._frustumT > 0.15) {
      this._projScreen.multiplyMatrices(
        this.camera.projectionMatrix,
        this.camera.matrixWorldInverse
      );
      this._frustum.setFromProjectionMatrix(this._projScreen);
      this._frustumT = 0;
    }

    const rawQLabel = this.quality?.ladder?.[this.quality.level]?.label || this.qualityName || 'HIGH';
    const lodCfg = LOD_DIST[String(rawQLabel).toUpperCase()] || LOD_DIST.HIGH;
    const bridgeInter = next.interactives?.find((i) => i.kind === 'drawbridge');
    const bridgeProgress = bridgeInter ? bridgeInter.progress : 1;
    this.drawbridgeProgress = bridgeProgress;

    const activeP = new Set();
    for (const pNext of next.players) {
      activeP.add(pNext.id);
      let mesh = this.playerMeshes.get(pNext.id);
      if (!mesh) {
        mesh = createPlayerMesh(pNext.cls);
        this.scene.add(mesh);
        this.playerMeshes.set(pNext.id, mesh);
      }
      const isSelfW = pNext.id === this.net.selfId;
      const wCat = isSelfW && (this.input.weaponMode === 'ranged' || this.bowDrawing) ? 'ranged' : 'melee';
      const wId = wCat === 'ranged' ? pNext.ranged : pNext.melee;
      updatePlayerWeapon(mesh, wId, wCat, this.mats);

      const isSelf = pNext.id === this.net.selfId;
      if (isSelf) {
        const selfGroundY = this._getGroundY(this.net.localPos.z, this.drawbridgeProgress || 1);
        // WHY: Поднимаем тело синхронно с камерой, чтобы на подъёме в порт IK-ноги не «растягивали» торс
        mesh.position.set(this.net.localPos.x, this.net.localPos.y + selfGroundY, this.net.localPos.z);
        mesh.rotation.y = this.input.yaw;
      } else {
        const pPrev = prev.players.find((p) => p.id === pNext.id) || pNext;
        const allyGroundY = (pNext.state === 'alive' && !pNext.rolling) ? this._getGroundY(pNext.z, this.drawbridgeProgress || 1) : 0;
        mesh.position.set(lerp(pPrev.x, pNext.x), lerp(pPrev.y, pNext.y) + allyGroundY, lerp(pPrev.z, pNext.z));
        mesh.rotation.y = pNext.yaw;
      }
      mesh.visible = pNext.state !== 'dead' && !(isSelf && this.cameraMode === 'first');
      const pDist2 = mesh.position.distanceToSquared(this.camera.position);
      const pNoTrail = pDist2 > lodCfg.mid * lodCfg.mid;
      if (pNoTrail && mesh.userData.rig?.swingTrail) mesh.userData.rig.swingTrail.visible = false;
      if (mesh.userData.rig?.weaponMount) mesh.userData.rig.weaponMount.visible = !pNoTrail;

      if (pNext.state === 'alive' && (mesh.userData._prevLifeState === 'downed' || mesh.userData._prevLifeState === 'dead')) {
        clearBloodDecals(mesh);
      }
      mesh.userData._prevLifeState = pNext.state;

      animateCharacter(
        mesh,
        {
          lifeState: pNext.state,
          blocking: pNext.blocking,
          rolling: pNext.rolling,
          drawing: isSelf && this.bowDrawing ? this.bowCharge : 0,
          crossbowLoaded: isSelf ? this._crossbowLoaded : true,
          throwPhase: isSelf ? this._throwPhase : 0,
          isSelf,
          weaponMode: 'melee',
          lookAt: null,
          lodNoTrail: pNoTrail
        },
        dt,
        this.camera.position,
        isSelf ? (sx, sy, sz, isSprint) => {
          const segs = this.map?.segments || [];
          const rmAt = this.map?.rooms?.find((r) => r.type !== 'corridor' && sx >= r.bounds.x1 && sx <= r.bounds.x2 && sz >= r.bounds.z1 && sz <= r.bounds.z2);
          const surf = rmAt
            ? ((rmAt.type === 'safe' || rmAt.biome === 'castle_port') ? 'stone' : rmAt.biome === 'bridge' ? 'wood' : rmAt.biome === 'forest' ? 'grass' : 'dirt')
            : (sz < (segs[0]?.endZ || 15) ? 'dirt' : sz < (segs[1]?.endZ || 32) ? 'grass' : sz < (segs[2]?.endZ || 42) ? 'wood' : 'stone');
          this.audio.playFootstep(sx, sy, sz, surf);
          // WHY: поверхностные частицы дают мгновенную смену «материала под ногами»
          if (isSprint || Math.random() < 0.5) {
            this._spawnFootstepParticles(sx, sy, sz, surf, isSprint);
          }
        } : null
      );
      if (pNext.state === 'alive' && !pNext.rolling && pDist2 < 144) {
        applyFootIK(mesh, mesh.userData.rig, this._ikRaycaster, this.colliderMeshes, dt);
      }
    }
    for (const [id, m] of this.playerMeshes.entries()) {
      if (!activeP.has(id)) { this.scene.remove(m); this.playerMeshes.delete(id); }
    }

    // WHY: Ограничиваем raycast foot IK максимум 4 ближайшими зомби в радиусе 10 м, удерживая кадр < 1 мс при орде
    const ikZombieIds = new Set(
      next.zombies
        .map((z) => ({ z, d2: (z.x - this.net.localPos.x) ** 2 + (z.z - this.net.localPos.z) ** 2 }))
        .filter((o) => o.d2 < 100)
        .sort((a, b) => a.d2 - b.d2)
        .slice(0, 4)
        .map((o) => o.z.id)
    );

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
      if (zNext.type === 'monk' && mesh.userData?.rig?.head) {
        mesh.userData.rig.head.rotation.x = zNext.witchState === 'passive' ? 0.45 : 0;
      }
      // WHY: Ближних (< 25 м) анимируем всегда (они рядом и слышны), дальних вне кадра скрываем и пропускаем animateCharacter
      if (mesh.position.distanceTo(this.camera.position) > 25 && !this._frustum.containsPoint(mesh.position)) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      let dyaw = zNext.yaw - mesh.rotation.y;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      mesh.rotation.y += dyaw * Math.min(1, dt * 12);
      const dist2 = mesh.position.distanceToSquared(this.camera.position);
      const lodSimple = dist2 > lodCfg.detail * lodCfg.detail;
      const showDetail = dist2 <= lodCfg.mid * lodCfg.mid;
      const zRig = mesh.userData.rig;
      const details = zRig?.detailObjects;
      if (details) {
        for (let di = 0; di < details.length; di++) {
          const d = details[di];
          d.visible = showDetail && !d.userData.amputated;
        }
      }
      if (!showDetail && zRig?.swingTrail) zRig.swingTrail.visible = false;
      if (zRig?.weaponMount) zRig.weaponMount.visible = showDetail;
      // WHY: В коопе зомби должен смотреть на ближайшего живого игрока (свою цель), а не на камеру наблюдателя
      let nearestPlayer = null;
      let nearestDist2 = Infinity;
      for (let pi = 0; pi < next.players.length; pi++) {
        const pl = next.players[pi];
        if (pl.state !== 'alive') continue;
        const pdx = pl.x - zNext.x;
        const pdz = pl.z - zNext.z;
        const pd2 = pdx * pdx + pdz * pdz;
        if (pd2 < nearestDist2) { nearestDist2 = pd2; nearestPlayer = pl; }
      }
      let lookAtArg = null;
      if (nearestPlayer && nearestDist2 < 144) {
        _tmpLookAt.set(nearestPlayer.x, nearestPlayer.y + 1.5, nearestPlayer.z);
        lookAtArg = _tmpLookAt;
      }
      animateCharacter(
        mesh,
        {
          hp: zNext.hp,
          maxHp: zNext.maxHp,
          stunned: zNext.stunned,
          attackWindup: zNext.attackWindup ?? 0,
          idleAllowed: nearestDist2 >= 225 && zNext.hp > 0.3 * zNext.maxHp,
          lookAt: lookAtArg,
          lodSimple,
          lodNoTrail: !showDetail
        },
        dt,
        this.camera.position
      );
      if (ikZombieIds.has(zNext.id) && !zRig?.death && !zRig?.rolling) {
        applyFootIK(mesh, zRig, this._ikRaycaster, this.colliderMeshes, dt);
      }
      if (zNext.burning && Math.random() < 0.25) {
        this.particles.emit(mesh.position.x, mesh.position.y + 0.6, mesh.position.z, 1, 0xff6600, 1.5, -2, 0.4);
      }
    }
    // WHY: Умершие зомби сначала проигрывают 0.85 с коллапс в _dyingMeshes, затем без рывка позы переходят в ZombieCorpseManager
    const nowMs = performance.now();
    for (const [id, m] of this.zombieMeshes.entries()) {
      if (!activeZ.has(id)) {
        const fromExpl = (nowMs - this._lastExplosion.t) < 280;
        const ox = fromExpl ? this._lastExplosion.x : this.net.localPos.x;
        const oz = fromExpl ? this._lastExplosion.z : this.net.localPos.z;
        const dx = m.position.x - ox;
        const dz = m.position.z - oz;
        const d = Math.hypot(dx, dz) || 1;
        const zName = CONFIG.ZOMBIES[m.userData.rig?.type]?.name || 'Нежить';
        this._pushKillFeed(`Отряд ⚔ ${zName}`);
        if (Math.hypot(m.position.x - this.net.localPos.x, m.position.z - this.net.localPos.z) < 3.0) {
          this.feel.trigger('zombie_death_near');
        }
        this.particles.blood(m.position.x, m.position.y + 0.6, m.position.z, { count: 8 });
        this.particles.dust(m.position.x, 0.2, m.position.z, { count: 6 });
        this.particles.smoke(m.position.x, 0.5, m.position.z, { count: 2 });
        this.audio.playZombieDeath(m.userData.rig?.type || 'peasant', m.position.x, m.position.y, m.position.z);
        triggerDeath(m, { dirX: dx / d, dirZ: dz / d });
        this._dyingMeshes.set(id, { mesh: m, vx: (dx / d) * 1.6, vz: (dz / d) * 1.6, t: 0, bloodSpawned: false });
        this.zombieMeshes.delete(id);
      }
    }
    for (const [id, entry] of this._dyingMeshes.entries()) {
      entry.t += dt;
      animateCharacter(entry.mesh, { lifeState: 'dying' }, dt, this.camera.position);
      if (entry.t >= 0.35 && !entry.bloodSpawned) {
        entry.bloodSpawned = true;
        this.bloodPool.spawn(entry.mesh.position.x, entry.mesh.position.z);
      }
      if (entry.t >= 0.85) {
        this.corpses.spawnFromMesh(entry.mesh, entry.vx, entry.vz, true);
        this._dyingMeshes.delete(id);
      }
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
      const holder = next.players.find((pl) => pl.heldPropId === pr.id);
      pm.visible = pr.alive && !(holder && holder.id === this.net.selfId && this.cameraMode === 'first');
      if (pr.alive) {
        const pPrev = prev.props?.find((q) => q.id === pr.id && q.alive) || pr;
        // WHY: B.2: быстрые props (> 5 м/с -> > 0.25 м за 50 мс) снапятся без лага, остальные плавно slerp/lerp
        const stepDist = Math.hypot(pr.x - pPrev.x, pr.y - pPrev.y, pr.z - pPrev.z);
        if (stepDist > 0.25) {
          pm.position.set(pr.x, pr.y, pr.z);
          pm.quaternion.set(pr.qx, pr.qy, pr.qz, pr.qw);
        } else {
          pm.position.set(lerp(pPrev.x, pr.x), lerp(pPrev.y, pr.y), lerp(pPrev.z, pr.z));
          _tmpQPrev.set(pPrev.qx, pPrev.qy, pPrev.qz, pPrev.qw);
          _tmpQNext.set(pr.qx, pr.qy, pr.qz, pr.qw);
          pm.quaternion.slerpQuaternions(_tmpQPrev, _tmpQNext, alpha);
        }
      }
    }

    const activePr = new Set();
    for (const pr of next.projectiles) {
      activePr.add(pr.id);
      let m = this.projMeshes.get(pr.id);
      if (!m) {
        m = createProjectileMesh(pr.kind, this.mats);
        this.scene.add(m);
        this.projMeshes.set(pr.id, m);
      }
      m.position.set(pr.x, pr.y, pr.z);
      if (pr.kind === 'throwing_axe') {
        m.rotation.z += dt * 8;
      } else if (pr.vx !== undefined && (Math.abs(pr.vx) + Math.abs(pr.vy) + Math.abs(pr.vz) > 0.2)) {
        m.lookAt(pr.x + pr.vx, pr.y + pr.vy, pr.z + pr.vz);
      }
      if (pr.kind === 'bone_arrow' || pr.kind === 'fire_arrow' || pr.kind === 'bow') {
        const col = pr.kind === 'fire_arrow' ? 0xff7722 : pr.kind === 'bone_arrow' ? 0xaaff66 : 0xfff0c8;
        this.particles.spark(pr.x, pr.y, pr.z, { count: 1, color: col, speed: 0.25, gravity: 0, life: 0.18 });
      }
    }
    for (const [id, m] of this.projMeshes.entries()) {
      if (!activePr.has(id)) { this.scene.remove(m); this.projMeshes.delete(id); }
    }

    const activeF = new Set();
    for (const f of next.fires) {
      activeF.add(f.id);
      let m = this.fireMeshes.get(f.id);
      if (!m) {
        const fMat = f.acid
          ? new THREE.MeshBasicMaterial({ color: 0x38d842, transparent: true, opacity: 0.72, side: THREE.DoubleSide })
          : f.burning ? this.mats.fire : this.mats.oil;
        m = new THREE.Mesh(new THREE.CircleGeometry(f.r, 14), fMat);
        m.rotation.x = -Math.PI / 2;
        this.scene.add(m);
        this.fireMeshes.set(f.id, m);
      }
      m.position.set(f.x, f.y, f.z);
      if (!f.acid) m.material = f.burning ? this.mats.fire : this.mats.oil;
      if (f.burning && Math.random() < 0.35) {
        this.particles.fireWisp(f.x + (Math.random() - 0.5) * f.r, 0.2, f.z + (Math.random() - 0.5) * f.r, { count: 1 });
      }
    }
    for (const [id, m] of this.fireMeshes.entries()) {
      if (!activeF.has(id)) { this.scene.remove(m); this.fireMeshes.delete(id); }
    }

    for (const inter of next.interactives) {
      if (inter.kind === 'drawbridge' && this.drawbridgeMesh) {
        const p = inter.progress;
        if (this.map?.bridgeInfo) {
          const sign = this.drawbridgeMesh.base.leverX < this.drawbridgeMesh.base.x ? 1 : -1;
          this.drawbridgeMesh.mesh.rotation.z = sign * (1 - p) * (Math.PI / 2.2);
          this.drawbridgeMesh.mesh.position.y = 0.25 + (1 - p) * 2.15;
        } else {
          this.drawbridgeMesh.mesh.rotation.x = (1 - p) * (Math.PI / 2.2);
          this.drawbridgeMesh.mesh.position.y = 0.25 + (1 - p) * 3.55;
        }
      } else if (inter.kind === 'safe_room_gate') {
        const gm = this.safeGateMeshes.get(inter.id);
        if (gm && inter.state === 'exit_open') {
          gm.exitGate.position.y = 6.2;
          gm.entryGate.position.y = gm.baseY;
        }
      }
    }
  }

  _updateCameraAndLights(dt) {
    const moving = Math.hypot(
      (this.input.keys.has('KeyD') ? 1 : 0) - (this.input.keys.has('KeyA') ? 1 : 0),
      (this.input.keys.has('KeyW') ? 1 : 0) - (this.input.keys.has('KeyS') ? 1 : 0)
    ) > 0.1;

    const shakeX = this.feel.shakeOffset.x;
    const shakeY = this.feel.shakeOffset.y;
    const shakeZ = this.feel.shakeOffset.z;

    const target = new THREE.Vector3(this.net.localPos.x, this.net.localPos.y + 0.68, this.net.localPos.z);

    const camGroundY = this._getGroundY(this.net.localPos.z, this.drawbridgeProgress || 1);
    if (this.cameraMode === 'first') {
      this.headBobT += dt * (moving ? 10.0 : 1.5);
      const bobY = moving && this.myState === 'alive' ? Math.sin(this.headBobT) * 0.055 : 0;
      const eyeOffset = this.myState === 'downed' ? -0.35 : 0.68;
      this.camera.position.set(this.net.localPos.x + shakeX, this.net.localPos.y + eyeOffset + camGroundY + bobY + shakeY, this.net.localPos.z + shakeZ);
      this.camera.rotation.set(this.input.pitch + shakeY * 0.25, this.input.yaw + shakeX * 0.25, 0, 'YXZ');

      this.fpRig.visible = this.myState !== 'dead';
      const cbReload = CONFIG.RANGED_WEAPONS.crossbow?.reloadTime || 1.2;
      updateFirstPersonRig(this.fpRig, {
        melee: this.myMeleeWeapon,
        ranged: this.myRangedWeapon,
        crossbowLoaded: this._crossbowLoaded,
        crossbowReloadPct: this._crossbowLoaded ? 1 : Math.min(1, this._crossbowReloadT / cbReload),
        throwPhase: this._throwPhase,
        weaponMode: this.input.weaponMode,
        bowDrawing: this.bowDrawing,
        bowCharge: this.bowCharge,
        overhold: this.bowOverhold,
        recoilZ: this.feel.recoilZ,
        recoilRotX: this.feel.recoilRotX,
        ammo: this.myAmmo,
        blocking: this.myBlocking,
        hasShield: this.myHasShield,
        moving
      }, dt);
    } else {
      this.fpRig.visible = false;
      const thirdTarget = new THREE.Vector3(this.net.localPos.x, this.net.localPos.y + 1.35 + camGroundY, this.net.localPos.z);
      const idealDist = 4.6;
      const camDir = new THREE.Vector3(
        Math.sin(this.input.yaw) * Math.cos(this.input.pitch),
        -Math.sin(this.input.pitch),
        Math.cos(this.input.yaw) * Math.cos(this.input.pitch)
      ).normalize();
      let dist = idealDist;
      this.raycaster.set(thirdTarget, camDir);
      this.raycaster.far = idealDist;
      const hits = this.raycaster.intersectObjects(this.colliderMeshes, false);
      if (hits.length > 0) dist = Math.max(1.1, hits[0].distance - 0.35);
      const desiredPos = thirdTarget.clone().addScaledVector(camDir, dist);
      this.camera.position.lerp(desiredPos, Math.min(1, dt * 16));
      this.camera.position.x += shakeX;
      this.camera.position.y += shakeY;
      this.camera.position.z += shakeZ;
      this.camera.lookAt(thirdTarget);
    }

    // Скайбокс всегда привязан к камере
    this.skybox.position.copy(this.camera.position);

    // Основной лунный свет + задний контровой rim light следуют за игроком
    this.moonLight.position.set(target.x + 20, 38, target.z + 24);
    this.moonLight.target.position.copy(target);
    this.rimLight.position.set(target.x - 18, 16, target.z - 22);
    this.rimLight.target.position.copy(target);

    // Проекция луны на экран для God-Rays шейдера
    const moonWorld = this._tmpMoonWorld.copy(this.camera.position).addScaledVector(this.skybox.material.uniforms.uMoonDir.value, 90);
    moonWorld.project(this.camera);
    this.postPass.uniforms.uMoonScreen.value.set(moonWorld.x * 0.5 + 0.5, moonWorld.y * 0.5 + 0.5);

    if (this.map) {
      // WHY: Объединяем факелы с активными очагами огня и кислоты, чтобы динамический свет озарял стены комнат
      const lightSources = this.map.torches.map((t) => ({ x: t.x, y: t.y + 0.3, z: t.z, color: 0xff9b48, baseInt: 38, isTorch: true, t }));
      if (this.lastSnap?.fires) {
        for (const f of this.lastSnap.fires) {
          if (f.burning || f.acid) {
            lightSources.push({ x: f.x, y: 0.9, z: f.z, color: f.acid ? 0x44ee44 : 0xff6618, baseInt: f.acid ? 10 : 15, isTorch: false });
          }
        }
      }
      const sorted = lightSources
        .map((s) => ({ ...s, d: Math.hypot(s.x - target.x, s.z - target.z) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, this.torchLights.length);

      const tNow = performance.now() * 0.014;
      sorted.forEach((item, idx) => {
        const l = this.torchLights[idx];
        l.color.setHex(item.color);
        l.position.set(item.x, item.y, item.z);
        l.intensity = item.baseInt + Math.sin(tNow + idx * 1.7) * 1.8;
        if (item.isTorch && Math.random() < 0.05 && item.d < 22) {
          this.particles.fireWisp(item.t.x, item.t.y + 0.2, item.t.z, { count: 1 });
          if (Math.random() < 0.35) this.particles.smoke(item.t.x, item.t.y + 0.35, item.t.z, { count: 1, rise: 1.1 });
        }
      });

      // Атмосферный пепел/пыль вокруг камеры
      this.particles.ambientUpdate(this.camera.position, this.camera.quaternion, dt);
    }

    const fwd = new THREE.Vector3();
    this.camera.getWorldDirection(fwd);
    this.audio.updateListener(this.camera.position, fwd);
  }

  _updateWorldMarkers() {
    const layer = document.getElementById('world-markers');
    if (!layer || !this.map || !this.lastSnap) return;
    const now = performance.now();
    this.activePings = this.activePings.filter((p) => p.exp > now);

    const items = [];
    const px = this.net.localPos.x, pz = this.net.localPos.z;

    // WHY: Кооперативные маркеры союзников сквозь стены (живой, схвачен монахом, лежит)
    for (const p of this.lastSnap.players) {
      if (p.id === this.net.selfId || p.state === 'dead') continue;
      if (p.state === 'downed') {
        items.push({ x: p.x, y: p.y + 1.4, z: p.z, text: `✚ ПОДНЯТЬ ${p.name}`, cls: 'downed' });
      } else if (p.grabbedBy) {
        items.push({ x: p.x, y: p.y + 1.6, z: p.z, text: `⚠ СХВАЧЕН ${p.name}!`, cls: 'downed' });
      } else if (Math.hypot(p.x - px, p.z - pz) > 6) {
        items.push({ x: p.x, y: p.y + 1.5, z: p.z, text: `● ${p.name}`, cls: '' });
      }
    }
    for (const inter of this.map.interactives) {
      const live = this.lastSnap.interactives.find((i) => i.id === inter.id);
      if (inter.kind === 'safe_room_gate' && live?.state === 'open') {
        items.push({ x: inter.x, y: 3.0, z: inter.z, text: '🛡 SAFE ROOM [E]', cls: '' });
      } else if (inter.kind === 'safe_room_gate' && live?.state === 'exit_open' && Math.abs(pz - (inter.z + inter.exitZ) / 2) < 12) {
        items.push({ x: 3.2, y: 1.8, z: (inter.z + inter.exitZ) / 2, text: '⚒ КУЗНИЦА [B]', cls: '' });
      } else if (inter.kind === 'drawbridge' && live?.state === 'raised') {
        items.push({ x: inter.leverX, y: 2.0, z: inter.leverZ, text: '⚙ РЫЧАГ МОСТА [E]', cls: '' });
      } else if (inter.kind === 'evac_horn' && live?.state === 'idle') {
        items.push({ x: inter.x, y: 2.2, z: inter.z, text: '⚓ ГОРН ЭВАКУАЦИИ [E]', cls: '' });
      }
    }
    for (const pg of this.activePings) {
      items.push({ x: pg.x, y: pg.y, z: pg.z, text: pg.text, cls: 'ping' });
    }

    let html = '';
    const v = new THREE.Vector3();
    for (const it of items) {
      const d = Math.round(Math.hypot(it.x - px, it.z - pz));
      if (d > 140) continue;
      v.set(it.x, it.y, it.z).project(this.camera);
      if (v.z > 1) continue;
      const sx = (v.x * 0.5 + 0.5) * 100;
      const sy = (-v.y * 0.5 + 0.5) * 100;
      if (sx < 2 || sx > 98 || sy < 4 || sy > 94) continue;
      html += `<div class="w-marker ${it.cls}" style="left:${sx}%;top:${sy}%">${it.text} · ${d}м</div>`;
    }
    layer.innerHTML = html;
  }

  _updateFpsCounter(now) {
    this.fpsFrames++;
    if (now - this.fpsTime < 1000) return;
    this.currentFps = this.fpsFrames;
    this.fpsFrames = 0;
    this.fpsTime = now;
    document.getElementById('fps-display').textContent = `${this.currentFps} FPS`;
  }

  _loop(now) {
    requestAnimationFrame((t) => this._loop(t));
    const rawDt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this._updateFpsCounter(now);

    // WHY: QualityManager и GameFeelManager работают по реальному rawDt (O(1)), а timeScale замедляет только визуал
    this.quality?.tick(this.currentFps, rawDt, this.playing);
    this.feel.update(rawDt, this.cameraMode);
    const visDt = rawDt * this.feel.timeScale;

    const elapsed = now * 0.001;
    this.skybox.material.uniforms.uTime.value = elapsed;
    this.postPass.uniforms.uTime.value = elapsed;
    if (this.scene?.fog?.color) this.scene.fog.color.lerp(this._targetFogColor, Math.min(1, rawDt * 1.5));
    if (this.mats?.waterNormal) { this.mats.waterNormal.offset.y = (elapsed * 0.08) % 1; this.mats.waterNormal.offset.x = Math.sin(elapsed * 0.2) * 0.04; }
    for (let wi = 0; wi < this._waterMeshes.length; wi++) {
      this._waterMeshes[wi].position.y = (wi === 0 ? -0.35 : -0.15) + Math.sin(elapsed * 1.4 + wi) * 0.04;
    }
    for (let mi = 0; mi < this._mistMeshes.length; mi++) {
      this._mistMeshes[mi].position.x += Math.sin(elapsed * 0.25 + mi) * 0.004;
    }
    if (this._specialIncomingT > 0) {
      this._specialIncomingT = Math.max(0, this._specialIncomingT - rawDt);
    }

    if (this.playing) {
      try {
        const sample = this.input.sample();
        sample.rangedDrawing = this.bowDrawing;
        this.net.sendInput(sample, rawDt);
        const interp = this.net.getInterpolatedState();
        if (interp) this._syncSceneFromInterp(interp, visDt);
        this._updateBowAndReticle(visDt);
        this._updateCameraAndLights(visDt);
        this._updateWorldMarkers();
      } catch (err) {
        if (!this._lastLoopErr || now - this._lastLoopErr > 2000) {
          this._lastLoopErr = now;
          console.error('[GameClient._loop]', err);
        }
      }
    } else if (this.menuGroup) {
      // Кинематографичный облёт деревни на фоне главного меню
      this.menuOrbitAngle += rawDt * 0.14;
      this.camera.position.set(Math.cos(this.menuOrbitAngle) * 11, 4.8, Math.sin(this.menuOrbitAngle) * 11);
      this.camera.lookAt(0, 1.5, 0);
      this.skybox.position.copy(this.camera.position);
    }

    this.corpses.update(visDt);
    this._updateStuckArrows();
    for (let si = this._splinters.length - 1; si >= 0; si--) {
      const sp = this._splinters[si];
      sp.age += visDt;
      sp.vy -= 14 * visDt;
      sp.mesh.position.x += sp.vx * visDt;
      sp.mesh.position.y = Math.max(0.05, sp.mesh.position.y + sp.vy * visDt);
      sp.mesh.position.z += sp.vz * visDt;
      sp.mesh.rotation.x += sp.rx * visDt;
      sp.mesh.rotation.z += sp.rz * visDt;
      if (sp.age >= 1.5) {
        this.scene.remove(sp.mesh);
        sp.mesh.geometry.dispose();
        this._splinters.splice(si, 1);
      }
    }
    this.bloodPool.update(visDt);
    this.particles.update(visDt, this.camera.quaternion);

    this._updateCrosshairHint();
    this.damageFlash = Math.max(0, this.damageFlash - rawDt * 2.0);
    if (this._dmgDirT > 0) {
      this._dmgDirT = Math.max(0, this._dmgDirT - rawDt);
      const dmgEl = document.getElementById('damage-direction');
      if (dmgEl) {
        dmgEl.style.opacity = String(Math.min(1, this._dmgDirT / 0.45));
        if (this._dmgDirT <= 0) dmgEl.classList.add('hidden');
      }
    }
    // WHY: Живое мерцание языков пламени настенных факелов и мягкое покачивание лута без аллокаций
    const animSec = now * 0.001;
    for (let i = 0; i < this.torchFlames.length; i++) {
      const tf = this.torchFlames[i];
      const f = 0.86 + Math.sin(animSec * 11 + tf.phase) * 0.14 + Math.cos(animSec * 19 + tf.phase) * 0.08;
      tf.outer.scale.set(0.92 + f * 0.12, f, 0.92 + f * 0.12);
      tf.inner.scale.setScalar(0.85 + f * 0.2);
    }
    for (let i = 0; i < this.lootBobMeshes.length; i++) {
      const lb = this.lootBobMeshes[i];
      if (!lb.mesh.visible) continue;
      lb.mesh.position.y = lb.baseY + Math.sin(animSec * 2.4 + lb.phase) * 0.05;
      if (lb.spin) lb.mesh.rotation.y += rawDt * 1.4;
    }
    // WHY: БЛОК 5.2: объединяем damageFlash и special_spawn пульс через Math.max, чтобы красный не моргал дважды
    const incomingPulse = this._specialIncomingT > 0
      ? Math.abs(Math.sin(now * 0.01)) * 0.3 * Math.max(0, this._specialIncomingT / 1.5)
      : 0;
    this.postPass.uniforms.uDamage.value = Math.max(this.damageFlash, incomingPulse);
    this.postPass.uniforms.uLowHp.value = this.lowHpFactor;
    try {
      this.composer.render();
    } catch (renderErr) {
      console.warn('Пост-обработка отключена из-за ошибки WebGL:', renderErr);
      if (this.ssaoPass) this.ssaoPass.enabled = false;
      this.renderer.render(this.scene, this.camera);
    }
  }
}

new GameClient();
