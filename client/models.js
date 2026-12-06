import * as THREE from 'three';
import { CONFIG } from '/shared/config.js';

// WHY: Кешируем процедурные материалы оружия/элементов, чтобы не плодить лишние shader programs на каждого зомби
const SHARED_MATS = {
  steel: new THREE.MeshStandardMaterial({ color: 0xc2cbd6, metalness: 0.84, roughness: 0.24 }),
  darkSteel: new THREE.MeshStandardMaterial({ color: 0x4b535e, metalness: 0.82, roughness: 0.36 }),
  wood: new THREE.MeshStandardMaterial({ color: 0x5c3c22, roughness: 0.86, metalness: 0.04 }),
  gold: new THREE.MeshStandardMaterial({ color: 0xc99a3b, metalness: 0.78, roughness: 0.28 }),
  leather: new THREE.MeshStandardMaterial({ color: 0x452f20, roughness: 0.88 }),
  boot: new THREE.MeshStandardMaterial({ color: 0x261d17, roughness: 0.92 }),
  skin: new THREE.MeshStandardMaterial({ color: 0xd9b89c, roughness: 0.82 }),
  crimson: new THREE.MeshStandardMaterial({ color: 0x8a1c1c, roughness: 0.78 }),
  hoodDark: new THREE.MeshStandardMaterial({ color: 0x201918, roughness: 0.94 }),
  fletch: new THREE.MeshBasicMaterial({ color: 0xe8e0d0 }),
  fletchFire: new THREE.MeshBasicMaterial({ color: 0xff7722 })
};

// WHY: LatheGeometry даёт выразительный low-poly силуэт шлемов, наплечников и торсов без загрузки GLTF
function createLatheHelmet(style, mat) {
  let pts;
  if (style === 'kettle') {
    pts = [
      new THREE.Vector2(0.01, 0.26),
      new THREE.Vector2(0.16, 0.22),
      new THREE.Vector2(0.21, 0.1),
      new THREE.Vector2(0.31, 0.02),
      new THREE.Vector2(0.29, 0.0)
    ];
  } else if (style === 'hood') {
    pts = [
      new THREE.Vector2(0.01, 0.42),
      new THREE.Vector2(0.12, 0.28),
      new THREE.Vector2(0.23, 0.12),
      new THREE.Vector2(0.26, -0.02)
    ];
  } else {
    // Рыцарский бацинет / барбют
    pts = [
      new THREE.Vector2(0.01, 0.3),
      new THREE.Vector2(0.17, 0.24),
      new THREE.Vector2(0.21, 0.1),
      new THREE.Vector2(0.19, -0.04)
    ];
  }
  const geo = new THREE.LatheGeometry(pts, 8);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  return mesh;
}

export function createWeaponModel(weaponId) {
  const g = new THREE.Group();

  if (weaponId === 'axe') {
    const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.036, 1.08, 6), SHARED_MATS.wood);
    haft.position.y = 0.36;
    const shape = new THREE.Shape();
    shape.moveTo(0, -0.1);
    shape.quadraticCurveTo(0.24, -0.22, 0.32, -0.02);
    shape.quadraticCurveTo(0.26, 0.22, 0, 0.12);
    shape.closePath();
    const bladeGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.035, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 1 });
    bladeGeo.center();
    const blade = new THREE.Mesh(bladeGeo, SHARED_MATS.steel);
    blade.position.set(0, 0.72, -0.12);
    blade.rotation.y = Math.PI / 2;
    g.add(haft, blade);
  } else if (weaponId === 'mace') {
    const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.036, 0.96, 6), SHARED_MATS.wood);
    haft.position.y = 0.32;
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.24, 6), SHARED_MATS.darkSteel);
    core.position.y = 0.8;
    g.add(haft, core);
    // 6 боевых перьев булавы
    for (let i = 0; i < 6; i++) {
      const flange = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.22, 0.14), SHARED_MATS.steel);
      flange.position.y = 0.8;
      flange.rotation.y = (i / 6) * Math.PI;
      g.add(flange);
    }
  } else if (weaponId === 'spear') {
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.032, 2.05, 6), SHARED_MATS.wood);
    shaft.position.y = 0.65;
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.034, 0.14, 6), SHARED_MATS.darkSteel);
    collar.position.y = 1.66;
    const leaf = new THREE.Shape();
    leaf.moveTo(0, 0);
    leaf.quadraticCurveTo(0.09, 0.14, 0, 0.42);
    leaf.quadraticCurveTo(-0.09, 0.14, 0, 0);
    const tipGeo = new THREE.ExtrudeGeometry(leaf, { depth: 0.02, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.006, bevelSegments: 1 });
    tipGeo.center();
    const tip = new THREE.Mesh(tipGeo, SHARED_MATS.steel);
    tip.position.y = 1.88;
    g.add(shaft, collar, tip);
  } else {
    // Полуторный меч с гардой, навершием и гранёным клинком
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 0.26, 6), SHARED_MATS.leather);
    const pommel = new THREE.Mesh(new THREE.OctahedronGeometry(0.048, 0), SHARED_MATS.gold);
    pommel.position.y = -0.14;
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.045, 0.065), SHARED_MATS.gold);
    guard.position.y = 0.14;

    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(-0.042, 0);
    bladeShape.lineTo(0.042, 0);
    bladeShape.lineTo(0.03, 0.82);
    bladeShape.lineTo(0, 0.98);
    bladeShape.lineTo(-0.03, 0.82);
    bladeShape.closePath();
    const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, { depth: 0.018, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.006, bevelSegments: 1 });
    bladeGeo.translate(0, 0.15, -0.009);
    const blade = new THREE.Mesh(bladeGeo, SHARED_MATS.steel);
    g.add(grip, pommel, guard, blade);
  }

  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

function makeSculptedTorso(scale, mat, isSkeleton = false) {
  if (isSkeleton) {
    const g = new THREE.Group();
    const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.05 * scale, 0.05 * scale, 0.65 * scale, 5), mat);
    spine.position.y = 0.33 * scale;
    g.add(spine);
    for (let i = 0; i < 4; i++) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(0.18 * scale, 0.024 * scale, 4, 8, Math.PI * 1.45), mat);
      rib.position.y = (0.24 + i * 0.1) * scale;
      rib.rotation.x = Math.PI / 2;
      rib.rotation.z = -Math.PI * 0.22;
      g.add(rib);
    }
    return g;
  }
  const pts = [
    new THREE.Vector2(0.19 * scale, 0.0),
    new THREE.Vector2(0.24 * scale, 0.18 * scale),
    new THREE.Vector2(0.3 * scale, 0.56 * scale),
    new THREE.Vector2(0.2 * scale, 0.68 * scale),
    new THREE.Vector2(0.01, 0.7 * scale)
  ];
  const geo = new THREE.LatheGeometry(pts, 7);
  // WHY: Слегка сплющиваем торс по Z, чтобы фигура читалась как анатомичная грудная клетка, а не бочка
  geo.scale(1.05, 1.0, 0.68);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function createPlayerMesh(cls) {
  const cfg = CONFIG.CLASSES[cls] || CONFIG.CLASSES.swordsman;
  const group = new THREE.Group();
  const root = new THREE.Group();
  group.add(root);

  const tunicMat = new THREE.MeshStandardMaterial({ color: cfg.color, roughness: 0.72, metalness: 0.22 });

  const torso = new THREE.Group();
  torso.position.y = 0.06;
  const chest = makeSculptedTorso(1.0, tunicMat, false);
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.09, 7), SHARED_MATS.leather);
  belt.scale.set(1.06, 1, 0.72);
  belt.position.y = 0.1;

  // Наплечники (паульдроны) для выразительного средневекового силуэта
  const pauldronGeo = new THREE.SphereGeometry(0.14, 7, 6, 0, Math.PI * 2, 0, Math.PI * 0.62);
  const pL = new THREE.Mesh(pauldronGeo, SHARED_MATS.darkSteel);
  pL.position.set(-0.34, 0.62, 0);
  pL.rotation.z = 0.35;
  const pR = new THREE.Mesh(pauldronGeo, SHARED_MATS.darkSteel);
  pR.position.set(0.34, 0.62, 0);
  pR.rotation.z = -0.35;

  const cape = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.72, 0.04), tunicMat);
  cape.position.set(0, 0.25, 0.19);
  cape.rotation.x = 0.14;
  torso.add(chest, belt, pL, pR, cape);
  root.add(torso);

  // Голова + классовый шлем
  const head = new THREE.Group();
  head.position.set(0, 0.71, 0);
  const skull = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18, 0), SHARED_MATS.skin);
  skull.position.y = 0.16;
  skull.castShadow = true;
  head.add(skull);

  if (cls === 'archer') {
    const hood = createLatheHelmet('hood', tunicMat);
    hood.position.set(0, 0.08, 0.02);
    head.add(hood);
  } else if (cls === 'swordsman') {
    const helm = createLatheHelmet('knight', SHARED_MATS.darkSteel);
    helm.position.y = 0.08;
    const plume = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.34), SHARED_MATS.crimson);
    plume.position.set(0, 0.38, 0.02);
    head.add(helm, plume);
  } else {
    const kettle = createLatheHelmet('kettle', SHARED_MATS.darkSteel);
    kettle.position.y = 0.14;
    head.add(kettle);
  }
  torso.add(head);

  // Правая рука + оружие
  const armR = new THREE.Group();
  armR.position.set(0.36, 0.6, 0);
  const upperR = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.065, 0.52, 6), tunicMat);
  upperR.position.y = -0.24;
  upperR.castShadow = true;
  const gauntletR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.16, 0.12), SHARED_MATS.darkSteel);
  gauntletR.position.y = -0.52;
  const weaponMount = new THREE.Group();
  weaponMount.position.set(0, -0.52, -0.06);
  weaponMount.rotation.x = -Math.PI / 2.2;
  weaponMount.add(createWeaponModel(cfg.startMelee));
  armR.add(upperR, gauntletR, weaponMount);
  torso.add(armR);

  // Левая рука + щит
  const armL = new THREE.Group();
  armL.position.set(-0.36, 0.6, 0);
  const upperL = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.065, 0.52, 6), tunicMat);
  upperL.position.y = -0.24;
  upperL.castShadow = true;
  const gauntletL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.16, 0.12), SHARED_MATS.darkSteel);
  gauntletL.position.y = -0.52;
  armL.add(upperL, gauntletL);

  const shieldMount = new THREE.Group();
  if (cfg.hasShield) {
    const shShape = new THREE.Shape();
    shShape.moveTo(-0.22, 0.34);
    shShape.lineTo(0.22, 0.34);
    shShape.lineTo(0.2, -0.1);
    shShape.quadraticCurveTo(0, -0.38, -0.2, -0.1);
    shShape.closePath();
    const shGeo = new THREE.ExtrudeGeometry(shShape, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 1 });
    shGeo.center();
    const shield = new THREE.Mesh(shGeo, SHARED_MATS.wood);
    shield.rotation.y = Math.PI / 2;
    const boss = new THREE.Mesh(new THREE.SphereGeometry(0.08, 7, 6), SHARED_MATS.darkSteel);
    boss.position.x = -0.04;
    shieldMount.add(shield, boss);
    shieldMount.position.set(-0.1, -0.34, -0.14);
  }
  armL.add(shieldMount);
  torso.add(armL);

  // Двухсегментные ноги (бедро + голень с коленом для IK-сгибания)
  const makeLeg = (xOff) => {
    const hip = new THREE.Group();
    hip.position.set(xOff, 0.06, 0);
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.08, 0.38, 6), SHARED_MATS.leather);
    thigh.position.y = -0.19;
    thigh.castShadow = true;
    const knee = new THREE.Group();
    knee.position.y = -0.38;
    const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.07, 0.34, 6), SHARED_MATS.boot);
    shin.position.y = -0.17;
    shin.castShadow = true;
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 0.24), SHARED_MATS.boot);
    foot.position.set(0, -0.34, -0.05);
    knee.add(shin, foot);
    hip.add(thigh, knee);
    hip.userData.knee = knee;
    return hip;
  };
  const legL = makeLeg(-0.15);
  const legR = makeLeg(0.15);
  root.add(legL, legR);
  root.position.y = -0.22;

  group.userData.rig = {
    root, torso, head, armL, armR, legL, legR, weaponMount, shieldMount,
    currentWeapon: cfg.startMelee,
    walkPhase: 0,
    swingPhase: 0, // 0..1 (anticipation -> impact -> recovery)
    swingActive: false,
    hurtT: 0,
    flinchSign: 1,
    rollAngle: 0,
    prevX: null,
    prevZ: null,
    // WHY: Плавные веса состояний исключают резкие щелчки поз при смене idle/walk/run/block/downed
    weights: { move: 0, run: 0, block: 0, draw: 0, downed: 0 }
  };
  return group;
}

export function updatePlayerWeapon(mesh, weaponId) {
  const rig = mesh.userData.rig;
  if (!rig || rig.currentWeapon === weaponId) return;
  rig.currentWeapon = weaponId;
  while (rig.weaponMount.children.length > 0) rig.weaponMount.remove(rig.weaponMount.children[0]);
  rig.weaponMount.add(createWeaponModel(weaponId));
}

export function triggerMeleeSwing(mesh) {
  const rig = mesh?.userData?.rig;
  if (!rig) return;
  rig.swingActive = true;
  rig.swingPhase = 0.001;
}

export function triggerFlinch(mesh, amount = 1.0) {
  const rig = mesh?.userData?.rig;
  if (!rig) return;
  // WHY: Палач (мини-босс) почти не отшатывается от лёгких ударов — ощущается «тяжеловесным»
  const resist = rig.type === 'executioner' ? 0.22 : rig.type === 'knight' ? 0.55 : 1.0;
  rig.hurtT = Math.min(1.0, amount * resist);
  rig.flinchSign = Math.random() > 0.5 ? 1 : -1;
}

export function createZombieMesh(type) {
  const cfg = CONFIG.ZOMBIES[type] || CONFIG.ZOMBIES.peasant;
  const group = new THREE.Group();
  const root = new THREE.Group();
  group.add(root);

  const scale = type === 'executioner' ? 1.5 : type === 'knight' ? 1.14 : 1.0;
  const isSkeleton = type === 'archer';

  const bodyMat = new THREE.MeshStandardMaterial({
    color: cfg.color,
    roughness: type === 'knight' ? 0.34 : 0.9,
    metalness: type === 'knight' ? 0.82 : 0.05
  });
  const limbMat = new THREE.MeshStandardMaterial({
    color: isSkeleton ? 0xd8d2c2 : type === 'knight' ? 0x454c56 : 0x4f5941,
    roughness: type === 'knight' ? 0.4 : 0.9,
    metalness: type === 'knight' ? 0.78 : 0.05
  });

  const torso = new THREE.Group();
  torso.position.y = 0.06 * scale;
  const chest = makeSculptedTorso(scale, bodyMat, isSkeleton);
  torso.add(chest);
  root.add(torso);

  const head = new THREE.Group();
  head.position.set(0, 0.7 * scale, 0);
  const skull = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18 * scale, 0), limbMat);
  skull.position.y = 0.16 * scale;
  skull.castShadow = true;
  head.add(skull);

  const eyeMat = new THREE.MeshBasicMaterial({ color: type === 'executioner' ? 0xff2200 : type === 'monk' ? 0xff55cc : 0xd9ff44 });
  const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.055 * scale, 0.045 * scale, 0.045 * scale), eyeMat);
  const eyeR = eyeL.clone();
  eyeL.position.set(-0.07 * scale, 0.19 * scale, -0.15 * scale);
  eyeR.position.set(0.07 * scale, 0.19 * scale, -0.15 * scale);
  head.add(eyeL, eyeR);

  if (type === 'knight') {
    const helm = createLatheHelmet('knight', SHARED_MATS.darkSteel);
    helm.scale.setScalar(scale);
    helm.position.y = 0.08 * scale;
    const crest = new THREE.Mesh(new THREE.BoxGeometry(0.09 * scale, 0.22 * scale, 0.38 * scale), SHARED_MATS.crimson);
    crest.position.set(0, 0.38 * scale, 0);
    head.add(helm, crest);
  } else if (type === 'monk') {
    const hood = createLatheHelmet('hood', new THREE.MeshStandardMaterial({ color: 0x3b121c, roughness: 0.9 }));
    hood.scale.setScalar(scale);
    hood.position.y = 0.08 * scale;
    head.add(hood);
  } else if (type === 'executioner') {
    const hood = createLatheHelmet('hood', SHARED_MATS.hoodDark);
    hood.scale.setScalar(scale * 1.05);
    hood.position.y = 0.06 * scale;
    head.add(hood);
  }
  torso.add(head);

  const armThick = (isSkeleton ? 0.045 : 0.075) * scale;
  const makeArm = (xOff) => {
    const arm = new THREE.Group();
    arm.position.set(xOff * scale, 0.6 * scale, 0);
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(armThick, armThick * 0.82, 0.62 * scale, 6), limbMat);
    seg.position.y = -0.28 * scale;
    seg.castShadow = true;
    arm.add(seg);
    return arm;
  };
  const armL = makeArm(-0.34);
  const armR = makeArm(0.34);

  if (type === 'pitchfork') {
    const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 1.85, 6), SHARED_MATS.wood);
    staff.position.set(0, -0.52, -0.45);
    staff.rotation.x = Math.PI / 2;
    const prong = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.3), SHARED_MATS.steel);
    prong.position.set(0, -0.52, -1.35);
    armR.add(staff, prong);
  } else if (type === 'knight') {
    const sword = createWeaponModel('sword');
    sword.position.set(0, -0.54 * scale, -0.05);
    sword.rotation.x = -Math.PI / 2.2;
    armR.add(sword);
  } else if (type === 'archer') {
    const bow = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.032, 6, 12, Math.PI), SHARED_MATS.wood);
    bow.position.set(0, -0.45, -0.25);
    bow.rotation.y = Math.PI / 2;
    armL.add(bow);
  } else if (type === 'executioner') {
    const axe = createWeaponModel('axe');
    axe.scale.setScalar(1.65);
    axe.position.set(0, -0.6 * scale, -0.1);
    axe.rotation.x = -Math.PI / 2.2;
    armR.add(axe);
  }
  torso.add(armL, armR);

  const legThick = (isSkeleton ? 0.05 : 0.09) * scale;
  const makeLeg = (xOff) => {
    const hip = new THREE.Group();
    hip.position.set(xOff * scale, 0.06 * scale, 0);
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(legThick, legThick * 0.85, 0.36 * scale, 6), SHARED_MATS.hoodDark);
    thigh.position.y = -0.18 * scale;
    const knee = new THREE.Group();
    knee.position.y = -0.36 * scale;
    const shin = new THREE.Mesh(new THREE.CylinderGeometry(legThick * 0.85, legThick * 0.72, 0.36 * scale, 6), SHARED_MATS.boot);
    shin.position.y = -0.18 * scale;
    knee.add(shin);
    hip.add(thigh, knee);
    hip.userData.knee = knee;
    return hip;
  };
  const legL = makeLeg(-0.15);
  const legR = makeLeg(0.15);
  root.add(legL, legR);

  const hpBg = new THREE.Mesh(new THREE.PlaneGeometry(0.85 * scale, 0.1), new THREE.MeshBasicMaterial({ color: 0x161616, side: THREE.DoubleSide }));
  const hpFill = new THREE.Mesh(new THREE.PlaneGeometry(0.82 * scale, 0.07), new THREE.MeshBasicMaterial({ color: 0xd9362b, side: THREE.DoubleSide }));
  hpFill.position.z = 0.005;
  const hpBar = new THREE.Group();
  hpBar.add(hpBg, hpFill);
  hpBar.position.y = 1.28 * scale;
  hpBar.visible = false;
  root.add(hpBar);

  root.position.y = -0.22 * scale;

  group.userData.rig = {
    root, torso, head, armL, armR, legL, legR, hpBar, hpFill,
    isZombie: true, type, scale,
    walkPhase: Math.random() * Math.PI * 2,
    swingPhase: 0, swingActive: false,
    hurtT: 0, flinchSign: 1,
    prevX: null, prevZ: null,
    weights: { move: 0, run: 0 }
  };
  return group;
}

// WHY: 3-фазная кривая взмаха (anticipation -> impact -> recovery) даёт ощущение веса оружия как в Vermintide/Mordhau
function evalSwingCurve(phase) {
  if (phase <= 0 || phase >= 1) return { pitch: 0, yaw: 0, torsoYaw: 0 };
  if (phase < 0.24) {
    // Замах назад (anticipation)
    const t = phase / 0.24;
    const e = t * t;
    return { pitch: -0.55 * e, yaw: 0.45 * e, torsoYaw: 0.32 * e };
  }
  if (phase < 0.52) {
    // Резкий удар (impact)
    const t = (phase - 0.24) / 0.28;
    const e = 1 - Math.pow(1 - t, 3);
    return { pitch: -0.55 + 2.25 * e, yaw: 0.45 - 1.35 * e, torsoYaw: 0.32 - 0.85 * e };
  }
  // Возврат в стойку (recovery)
  const t = (phase - 0.52) / 0.48;
  const e = 1 - Math.pow(1 - t, 2);
  return { pitch: 1.7 * (1 - e), yaw: -0.9 * (1 - e), torsoYaw: -0.53 * (1 - e) };
}

export function animateCharacter(mesh, state, dt, cameraPos = null, onStep = null) {
  const rig = mesh.userData.rig;
  if (!rig) return;

  const px = mesh.position.x;
  const pz = mesh.position.z;
  let speed = 0;
  if (rig.prevX !== null) {
    speed = Math.hypot(px - rig.prevX, pz - rig.prevZ) / Math.max(dt, 0.001);
  }
  rig.prevX = px;
  rig.prevZ = pz;

  // Экспоненциальный бленд весов состояний (frame-rate independent)
  const blend = (cur, target, rate) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
  const isMoving = speed > 0.3 && state.lifeState !== 'downed';
  rig.weights.move = blend(rig.weights.move, isMoving ? 1 : 0, 10);
  rig.weights.run = blend(rig.weights.run, speed > 6.8 ? 1 : 0, 8);
  if (!rig.isZombie) {
    rig.weights.block = blend(rig.weights.block, state.blocking ? 1 : 0, 14);
    rig.weights.draw = blend(rig.weights.draw, state.drawing > 0 ? 1 : 0, 14);
    rig.weights.downed = blend(rig.weights.downed, state.lifeState === 'downed' ? 1 : 0, 10);
  }

  const prevSin = Math.sin(rig.walkPhase);
  rig.walkPhase += dt * (isMoving ? Math.min(14, 4.5 + speed * 1.1) : 1.7);
  const curSin = Math.sin(rig.walkPhase);
  const curCos = Math.cos(rig.walkPhase);

  if (onStep && isMoving && ((prevSin < 0 && curSin >= 0) || (prevSin > 0 && curSin <= 0))) {
    onStep(px, mesh.position.y, pz, speed > 6.8);
  }

  // Продвижение 3-фазного взмаха с учётом «веса» оружия
  if (rig.swingActive) {
    const weightSpeed = rig.currentWeapon === 'axe' || rig.currentWeapon === 'mace' ? 1.85 : rig.isZombie ? 2.1 : 2.55;
    rig.swingPhase += dt * weightSpeed;
    if (rig.swingPhase >= 1) {
      rig.swingPhase = 0;
      rig.swingActive = false;
    }
  }
  if (rig.hurtT > 0) rig.hurtT = Math.max(0, rig.hurtT - dt * 4.5);

  // Перекат (dodge roll)
  if (!rig.isZombie && state.rolling) {
    rig.rollAngle += dt * Math.PI * 5.6;
    rig.root.rotation.x = -rig.rollAngle;
    rig.root.position.y = -0.35;
    return;
  } else if (!rig.isZombie) {
    rig.rollAngle = 0;
  }

  const baseRootY = -0.22 * (rig.scale || 1);
  const bob = rig.weights.move * Math.abs(curSin) * 0.085 + (1 - rig.weights.move) * Math.sin(rig.walkPhase) * 0.018;
  const downedW = rig.isZombie ? 0 : rig.weights.downed;
  rig.root.rotation.x = downedW * (Math.PI / 2.15);
  rig.root.position.y = THREE.MathUtils.lerp(baseRootY + bob, -0.58, downedW);

  // Процедурный IK-шаг для ног: бедро + сгибание колена в фазе переноса (без «скольжения»)
  const legAmp = (0.32 + rig.weights.run * 0.45) * rig.weights.move;
  rig.legL.rotation.x = curSin * legAmp;
  rig.legR.rotation.x = -curSin * legAmp;
  if (rig.legL.userData.knee) {
    rig.legL.userData.knee.rotation.x = Math.max(0, -curCos) * legAmp * 1.15;
    rig.legR.userData.knee.rotation.x = Math.max(0, curCos) * legAmp * 1.15;
  }

  // Наклон корпуса + направленный флинч при получении урона
  const flinch = rig.hurtT * rig.hurtT;
  const baseLean = rig.isZombie ? 0.24 : (rig.weights.move * (0.1 + rig.weights.run * 0.14));
  rig.torso.rotation.x = baseLean - flinch * 0.42;
  rig.torso.rotation.z = (rig.isZombie ? curSin * 0.11 * rig.weights.move : 0) + flinch * 0.28 * rig.flinchSign;

  if (state.stunned) {
    rig.torso.rotation.z = Math.sin(performance.now() * 0.022) * 0.3;
    rig.head.rotation.y = Math.sin(performance.now() * 0.018) * 0.45;
  } else {
    rig.head.rotation.y = -flinch * 0.35 * rig.flinchSign;
  }

  const swing = evalSwingCurve(rig.swingPhase);

  if (rig.isZombie) {
    rig.armL.rotation.x = 1.25 - curSin * 0.22 * rig.weights.move - swing.pitch * 0.35;
    rig.armR.rotation.x = 1.25 + curSin * 0.22 * rig.weights.move - swing.pitch * 0.7;
    rig.torso.rotation.y = swing.torsoYaw * 0.6;

    if (rig.hpBar && state.hp !== undefined && state.maxHp) {
      const ratio = Math.max(0, Math.min(1, state.hp / state.maxHp));
      rig.hpBar.visible = ratio < 0.99 && ratio > 0;
      if (rig.hpBar.visible) {
        rig.hpFill.scale.x = Math.max(0.01, ratio);
        rig.hpFill.position.x = -(1 - ratio) * 0.41 * rig.scale;
        if (cameraPos) rig.hpBar.lookAt(cameraPos);
      }
    }
  } else {
    const armSwing = curSin * legAmp * 0.75;
    const drawW = rig.weights.draw;
    const blkW = rig.weights.block;

    const baseArmRX = 0.28 + armSwing + swing.pitch;
    const baseArmRZ = -0.08 + swing.yaw * 0.5;
    rig.armR.rotation.x = THREE.MathUtils.lerp(baseArmRX, 1.45 - (state.drawing || 0) * 0.55, drawW);
    rig.armR.rotation.z = THREE.MathUtils.lerp(baseArmRZ, -0.35, drawW);

    const idleArmLX = 0.15 - armSwing;
    const blkArmLX = THREE.MathUtils.lerp(idleArmLX, 1.18, blkW);
    const blkArmLZ = THREE.MathUtils.lerp(0.08, 0.58, blkW);
    rig.armL.rotation.x = THREE.MathUtils.lerp(blkArmLX, 1.48, drawW);
    rig.armL.rotation.z = THREE.MathUtils.lerp(blkArmLZ, 0.18, drawW);
    rig.torso.rotation.y = THREE.MathUtils.lerp(swing.torsoYaw, 0.38, drawW);
  }
}

export function createProjectileMesh(kind, mats) {
  if (kind === 'bow' || kind === 'fire_arrow' || kind === 'bone_arrow') {
    const g = new THREE.Group();
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.016, 0.96, 5),
      kind === 'bone_arrow' ? SHARED_MATS.skin : SHARED_MATS.wood
    );
    shaft.rotation.x = Math.PI / 2;
    const tip = new THREE.Mesh(
      new THREE.ConeGeometry(0.042, 0.16, 4),
      kind === 'fire_arrow' ? mats.fire : kind === 'bone_arrow' ? new THREE.MeshBasicMaterial({ color: 0xaaff66 }) : SHARED_MATS.steel
    );
    tip.rotation.x = Math.PI / 2;
    tip.position.z = 0.5;
    const fletch = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.018, 0.18),
      kind === 'fire_arrow' ? SHARED_MATS.fletchFire : SHARED_MATS.fletch
    );
    fletch.position.z = -0.38;
    g.add(shaft, tip, fletch);
    return g;
  }
  if (kind === 'throwing_axe') {
    const ax = createWeaponModel('axe');
    ax.scale.setScalar(0.55);
    return ax;
  }
  return new THREE.Mesh(
    new THREE.SphereGeometry(kind === 'oil_pot' ? 0.2 : 0.14, 7, 7),
    kind === 'torch' ? mats.fire : kind === 'oil_pot' ? SHARED_MATS.wood : SHARED_MATS.darkSteel
  );
}

export function createFirstPersonRig() {
  const rig = new THREE.Group();

  const rightHand = new THREE.Group();
  rightHand.position.set(0.44, -0.46, -0.52);
  const sleeveR = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.44, 6), SHARED_MATS.darkSteel);
  sleeveR.rotation.x = Math.PI / 2;
  sleeveR.position.set(0, -0.05, 0.18);
  const weaponHolder = new THREE.Group();
  weaponHolder.position.set(0, 0.02, -0.08);
  weaponHolder.scale.setScalar(0.72);
  weaponHolder.rotation.set(-0.48, 0.18, 0.18);
  weaponHolder.add(createWeaponModel('sword'));
  rightHand.add(sleeveR, weaponHolder);

  const leftHand = new THREE.Group();
  leftHand.position.set(-0.46, -0.38, -0.55);
  const shShape = new THREE.Shape();
  shShape.moveTo(-0.22, 0.3);
  shShape.lineTo(0.22, 0.3);
  shShape.lineTo(0.19, -0.08);
  shShape.quadraticCurveTo(0, -0.34, -0.19, -0.08);
  shShape.closePath();
  const shGeo = new THREE.ExtrudeGeometry(shShape, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 1 });
  shGeo.center();
  const shield = new THREE.Mesh(shGeo, SHARED_MATS.wood);
  const shieldBoss = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), SHARED_MATS.darkSteel);
  shieldBoss.position.z = -0.04;
  leftHand.add(shield, shieldBoss);

  // Лук от 1-го лица с натяжением и тремором
  const bowGroup = new THREE.Group();
  bowGroup.position.set(-0.26, -0.25, -0.56);
  const bowLimb = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.019, 6, 18, Math.PI * 1.04), SHARED_MATS.wood);
  bowLimb.rotation.set(0, Math.PI / 2, -Math.PI / 2);

  // Живая тетива из 3 точек (верхнее плечо -> хвостовик -> нижнее плечо)
  const strGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0.33, 0.02),
    new THREE.Vector3(0.04, 0.0, 0.08),
    new THREE.Vector3(0, -0.33, 0.02)
  ]);
  const bowString = new THREE.Line(strGeo, new THREE.LineBasicMaterial({ color: 0xd8cbb8 }));

  const nockedArrow = new THREE.Group();
  const aShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.72, 5), SHARED_MATS.wood);
  aShaft.rotation.x = Math.PI / 2;
  const aTip = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.09, 4), SHARED_MATS.steel);
  aTip.rotation.x = -Math.PI / 2;
  aTip.position.z = -0.38;
  nockedArrow.add(aShaft, aTip);
  nockedArrow.position.set(0.05, 0.02, 0.08);
  bowGroup.add(bowLimb, bowString, nockedArrow);
  bowGroup.visible = false;

  rig.add(rightHand, leftHand, bowGroup);
  rig.userData = {
    rightHand, leftHand, weaponHolder, bowGroup, bowString, nockedArrow,
    currentWeapon: 'sword', swingPhase: 0, swingActive: false, recoil: 0, swayT: 0, blockW: 0
  };
  return rig;
}

export function updateFirstPersonRig(fpRig, opts, dt) {
  const u = fpRig.userData;
  if (opts.melee && u.currentWeapon !== opts.melee) {
    u.currentWeapon = opts.melee;
    while (u.weaponHolder.children.length > 0) u.weaponHolder.remove(u.weaponHolder.children[0]);
    u.weaponHolder.add(createWeaponModel(opts.melee));
  }

  const showBow = opts.weaponMode === 'ranged' || opts.bowDrawing;
  u.bowGroup.visible = showBow;
  u.rightHand.visible = !showBow;
  u.leftHand.visible = !showBow && !!opts.hasShield;

  if (u.swingActive) {
    const speed = opts.melee === 'axe' || opts.melee === 'mace' ? 2.1 : 2.9;
    u.swingPhase += dt * speed;
    if (u.swingPhase >= 1) { u.swingPhase = 0; u.swingActive = false; }
  }
  u.recoil = Math.max(0, u.recoil - dt * 5.5);
  u.blockW += ((opts.blocking ? 1 : 0) - u.blockW) * (1 - Math.exp(-14 * dt));

  u.swayT += dt * (opts.moving ? 9.5 : 1.8);
  const swayX = Math.cos(u.swayT) * (opts.moving ? 0.022 : 0.004);
  const swayY = Math.abs(Math.sin(u.swayT)) * (opts.moving ? 0.025 : 0.005);

  if (showBow) {
    const draw = opts.bowDrawing ? opts.bowCharge : 0;
    const tremor = (opts.overhold || 0) * 0.012;
    const tx = tremor > 0 ? Math.sin(performance.now() * 0.048) * tremor : 0;
    const ty = tremor > 0 ? Math.cos(performance.now() * 0.037) * tremor : 0;
    u.bowGroup.position.set(
      -0.26 + draw * 0.07 + swayX * 0.4 + tx,
      -0.25 + draw * 0.05 - swayY * 0.4 + ty,
      -0.56 - draw * 0.04 + (opts.recoilZ || u.recoil * 0.1)
    );
    u.bowGroup.rotation.z = -0.18 - draw * 0.1;
    const pullZ = 0.06 + draw * 0.28;
    u.nockedArrow.position.z = pullZ;
    u.nockedArrow.visible = opts.ammo > 0;
    if (u.bowString) {
      const sp = u.bowString.geometry.attributes.position;
      sp.setXYZ(1, 0.04, 0.02, pullZ + 0.22);
      sp.needsUpdate = true;
    }
  } else {
    const sw = evalSwingCurve(u.swingPhase);
    u.rightHand.position.set(
      0.44 - sw.pitch * 0.16 + swayX,
      -0.46 + sw.pitch * 0.06 - swayY,
      -0.52 - sw.pitch * 0.1 + (opts.recoilZ || 0)
    );
    u.rightHand.rotation.set(-sw.pitch * 0.72 + (opts.recoilRotX || 0), -sw.yaw * 0.65, -sw.yaw * 0.45);

    u.leftHand.position.set(
      -0.46 + u.blockW * 0.26 + swayX * 0.4,
      -0.38 + u.blockW * 0.2 - swayY * 0.4,
      -0.55 - u.blockW * 0.08 + u.recoil * 0.06
    );
    u.leftHand.rotation.y = u.blockW * 0.38;
  }
}

// WHY: Ragdoll-lite для умерших зомби: даёт физическое падение + dissolve в частицы через 2 сек без нагрузки на серверный Rapier
export class ZombieCorpseManager {
  constructor(scene, particles) {
    this.scene = scene;
    this.particles = particles;
    this.corpses = [];
  }

  spawnFromMesh(mesh, impulseX = 0, impulseZ = 0) {
    if (mesh.userData.rig?.hpBar) mesh.userData.rig.hpBar.visible = false;
    this.corpses.push({
      mesh,
      vx: impulseX + (Math.random() - 0.5) * 2.4,
      vy: 2.2 + Math.random() * 1.4,
      vz: impulseZ + (Math.random() - 0.5) * 2.4,
      rotSpeedX: (Math.random() > 0.5 ? 1 : -1) * 4.5,
      rotSpeedZ: (Math.random() - 0.5) * 3.0,
      age: 0,
      dissolveAt: 2.0
    });
  }

  update(dt) {
    for (let i = this.corpses.length - 1; i >= 0; i--) {
      const c = this.corpses[i];
      c.age += dt;
      c.vy -= 18 * dt;
      c.mesh.position.x += c.vx * dt;
      c.mesh.position.y += c.vy * dt;
      c.mesh.position.z += c.vz * dt;

      if (c.mesh.position.y <= 0.35) {
        c.mesh.position.y = 0.35;
        c.vx *= 0.82;
        c.vz *= 0.82;
        c.vy = 0;
        c.mesh.rotation.x += (Math.PI / 2 - c.mesh.rotation.x) * Math.min(1, dt * 8);
      } else {
        c.mesh.rotation.x += c.rotSpeedX * dt;
        c.mesh.rotation.z += c.rotSpeedZ * dt;
      }

      if (c.age >= c.dissolveAt) {
        const t = (c.age - c.dissolveAt) / 0.65;
        const s = Math.max(0.01, 1 - t);
        c.mesh.scale.setScalar(s);
        if (Math.random() < 0.45) {
          this.particles.emit(c.mesh.position.x, 0.4, c.mesh.position.z, 2, 0x3b2a26, 2.2, -1.5, 0.6);
        }
        if (t >= 1) {
          this.scene.remove(c.mesh);
          this.corpses.splice(i, 1);
        }
      }
    }
  }
}

export function createDoorMesh(d, mats) {
  const pivot = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(d.sx, d.sy, d.sz), mats.wood.clone());
  mesh.position.x = d.sx / 2;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  pivot.position.set(d.x - d.sx / 2, d.y, d.z);
  pivot.add(mesh);
  pivot.userData.mesh = mesh;
  return pivot;
}

export function createShipMesh(ez, mats) {
  const ship = new THREE.Group();
  const hull = new THREE.Mesh(new THREE.BoxGeometry(9, 2.4, 16), mats.wood);
  hull.position.set(ez.x, 1.0, ez.z + 7);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 12, 8), mats.wood);
  mast.position.set(ez.x, 7.0, ez.z + 7);
  const sail = new THREE.Mesh(new THREE.PlaneGeometry(6.5, 6.5), new THREE.MeshStandardMaterial({ color: 0xd8cdb8, side: THREE.DoubleSide }));
  sail.position.set(ez.x, 8.2, ez.z + 6.6);
  ship.add(hull, mast, sail);
  return ship;
}

export class BloodDecalPool {
  constructor(scene, maxCount = CONFIG.GRAPHICS.BLOOD_DECAL_POOL) {
    this.maxCount = maxCount;
    this.index = 0;
    this.dummy = new THREE.Object3D();
    this.color = new THREE.Color();
    this.records = [];

    const bc = document.createElement('canvas');
    bc.width = bc.height = 128;
    const bctx = bc.getContext('2d');
    const rg = bctx.createRadialGradient(64, 64, 6, 64, 64, 42);
    rg.addColorStop(0, 'rgba(255,255,255,0.95)');
    rg.addColorStop(0.6, 'rgba(210,210,210,0.75)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    bctx.fillStyle = rg;
    bctx.beginPath(); bctx.arc(64, 64, 42, 0, Math.PI * 2); bctx.fill();
    bctx.fillStyle = 'rgba(230,230,230,0.85)';
    for (let k = 0; k < 18; k++) {
      const a = (k / 18) * Math.PI * 2 + (k % 3) * 0.2;
      const dist = 20 + (k * 7) % 34;
      const r = 3 + (k * 5) % 11;
      bctx.beginPath(); bctx.arc(64 + Math.cos(a) * dist, 64 + Math.sin(a) * dist, r, 0, Math.PI * 2); bctx.fill();
    }
    const bloodTex = new THREE.CanvasTexture(bc);
    const geo = new THREE.PlaneGeometry(1.15, 1.15);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ map: bloodTex, color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false });
    this.mesh = new THREE.InstancedMesh(geo, mat, maxCount);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    for (let i = 0; i < maxCount; i++) {
      this.records.push({ active: false, x: 0, z: 0, rot: 0, baseScale: 1, age: 0 });
      this.dummy.position.set(0, -50, 0);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, this.color.setHex(0x6e0808));
    }
    scene.add(this.mesh);
  }

  spawn(x, z) {
    const rec = this.records[this.index];
    rec.active = true;
    rec.x = x + (Math.random() - 0.5) * 0.5;
    rec.z = z + (Math.random() - 0.5) * 0.5;
    rec.rot = Math.random() * Math.PI * 2;
    rec.baseScale = 0.55 + Math.random() * 0.95;
    rec.age = 0;
    this._applyRecord(this.index, rec);
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.index = (this.index + 1) % this.maxCount;
  }

  _applyRecord(i, rec) {
    // WHY: Лужа крови плавно растекается первые 1.5 сек, затем темнеет (подсыхает) за 18 сек
    const spread = Math.min(1.25, 0.75 + rec.age * 0.35);
    const dry = Math.min(1, rec.age / 18.0);
    this.dummy.position.set(rec.x, 0.035, rec.z);
    this.dummy.rotation.y = rec.rot;
    this.dummy.scale.set(rec.baseScale * spread, 1, rec.baseScale * spread);
    this.dummy.updateMatrix();
    this.mesh.setMatrixAt(i, this.dummy.matrix);
    this.color.setRGB(0.28 - dry * 0.14, 0.015, 0.015);
    this.mesh.setColorAt(i, this.color);
  }

  update(dt) {
    let dirty = false;
    for (let i = 0; i < this.maxCount; i++) {
      const rec = this.records[i];
      if (!rec.active || rec.age > 19) continue;
      rec.age += dt;
      this._applyRecord(i, rec);
      dirty = true;
    }
    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
  }
}
