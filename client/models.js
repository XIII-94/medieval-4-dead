import * as THREE from 'three';
import { CONFIG } from '/shared/config.js';

function createWeaponModel(weaponId) {
  const g = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0xc2cbd6, metalness: 0.82, roughness: 0.25 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x5c3c22, roughness: 0.85 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xc99a3b, metalness: 0.75, roughness: 0.3 });

  if (weaponId === 'axe') {
    const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 1.05, 6), wood);
    haft.position.y = 0.35;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.36, 0.28), steel);
    blade.position.set(0, 0.72, -0.14);
    g.add(haft, blade);
  } else if (weaponId === 'mace') {
    const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.95, 6), wood);
    haft.position.y = 0.32;
    const head = new THREE.Mesh(new THREE.DodecahedronGeometry(0.16, 0), steel);
    head.position.y = 0.8;
    g.add(haft, head);
  } else if (weaponId === 'spear') {
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 2.0, 6), wood);
    shaft.position.y = 0.65;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.36, 4), steel);
    tip.position.y = 1.75;
    g.add(shaft, tip);
  } else {
    // Меч по умолчанию
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.26, 6), wood);
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, 0.07), gold);
    guard.position.y = 0.14;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.92, 0.03), steel);
    blade.position.y = 0.62;
    g.add(grip, guard, blade);
  }
  return g;
}

export function createPlayerMesh(cls) {
  const cfg = CONFIG.CLASSES[cls] || CONFIG.CLASSES.swordsman;
  const group = new THREE.Group();
  const root = new THREE.Group();
  group.add(root);

  const tunicMat = new THREE.MeshStandardMaterial({ color: cfg.color, roughness: 0.72, metalness: 0.18 });
  const armorMat = new THREE.MeshStandardMaterial({ color: 0x6f7782, metalness: 0.75, roughness: 0.35 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xd9b89c, roughness: 0.82 });
  const bootMat = new THREE.MeshStandardMaterial({ color: 0x2b211a, roughness: 0.9 });
  const leatherMat = new THREE.MeshStandardMaterial({ color: 0x4a3322, roughness: 0.85 });

  // Торс + пояс + плащ
  const torso = new THREE.Group();
  torso.position.y = 0.05;
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.68, 0.32), tunicMat);
  chest.position.y = 0.34;
  chest.castShadow = true;
  const belt = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.1, 0.34), leatherMat);
  belt.position.y = 0.08;
  const cape = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.72, 0.05), tunicMat);
  cape.position.set(0, 0.26, 0.19);
  cape.rotation.x = 0.12;
  torso.add(chest, belt, cape);
  root.add(torso);

  // Голова + классовый шлем
  const head = new THREE.Group();
  head.position.set(0, 0.72, 0);
  const skull = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.32), skinMat);
  skull.position.y = 0.17;
  skull.castShadow = true;
  head.add(skull);

  if (cls === 'archer') {
    const hood = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.38, 6), tunicMat);
    hood.position.set(0, 0.34, 0.03);
    hood.rotation.x = -0.15;
    head.add(hood);
  } else if (cls === 'swordsman') {
    const helm = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.34, 0.36), armorMat);
    helm.position.y = 0.2;
    const plume = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.18, 0.36), new THREE.MeshStandardMaterial({ color: 0xb52b2b }));
    plume.position.set(0, 0.42, 0.02);
    head.add(helm, plume);
  } else {
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.27, 0.25, 8), armorMat);
    cap.position.y = 0.36;
    head.add(cap);
  }
  torso.add(head);

  // Правая рука (плечевой сустав) + крепление оружия
  const armR = new THREE.Group();
  armR.position.set(0.37, 0.62, 0);
  const upperR = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.56, 0.16), tunicMat);
  upperR.position.y = -0.24;
  upperR.castShadow = true;
  const handR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.14), skinMat);
  handR.position.y = -0.54;
  const weaponMount = new THREE.Group();
  weaponMount.position.set(0, -0.52, -0.06);
  weaponMount.rotation.x = -Math.PI / 2.2;
  weaponMount.add(createWeaponModel(cfg.startMelee));
  armR.add(upperR, handR, weaponMount);
  torso.add(armR);

  // Левая рука + щит (если есть)
  const armL = new THREE.Group();
  armL.position.set(-0.37, 0.62, 0);
  const upperL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.56, 0.16), tunicMat);
  upperL.position.y = -0.24;
  upperL.castShadow = true;
  const handL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.14), skinMat);
  handL.position.y = -0.54;
  armL.add(upperL, handL);

  const shieldMount = new THREE.Group();
  if (cfg.hasShield) {
    const shield = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.68, 0.48),
      new THREE.MeshStandardMaterial({ color: 0x5c3e26, roughness: 0.72, metalness: 0.25 })
    );
    const rim = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.16, 0.16), armorMat);
    shieldMount.add(shield, rim);
    shieldMount.position.set(-0.1, -0.35, -0.14);
  }
  armL.add(shieldMount);
  torso.add(armL);

  // Левая и правая ноги (тазобедренные суставы)
  const makeLeg = (xOff) => {
    const leg = new THREE.Group();
    leg.position.set(xOff, 0.05, 0);
    const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.44, 0.2), leatherMat);
    thigh.position.y = -0.22;
    thigh.castShadow = true;
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.34, 0.26), bootMat);
    boot.position.set(0, -0.58, -0.03);
    boot.castShadow = true;
    leg.add(thigh, boot);
    return leg;
  };
  const legL = makeLeg(-0.15);
  const legR = makeLeg(0.15);
  root.add(legL, legR);

  // Опускаем визуал так, чтобы ступни касались пола при капсуле игрока
  root.position.y = -0.22;

  group.userData.rig = {
    root, torso, head, armL, armR, legL, legR, weaponMount, shieldMount,
    currentWeapon: cfg.startMelee,
    walkPhase: 0,
    swingT: 0,
    hurtT: 0,
    rollAngle: 0,
    prevX: null,
    prevZ: null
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

export function createZombieMesh(type) {
  const cfg = CONFIG.ZOMBIES[type] || CONFIG.ZOMBIES.peasant;
  const group = new THREE.Group();
  const root = new THREE.Group();
  group.add(root);

  const scale = type === 'executioner' ? 1.48 : type === 'knight' ? 1.12 : 1.0;
  const isSkeleton = type === 'archer';

  const bodyMat = new THREE.MeshStandardMaterial({
    color: cfg.color,
    roughness: type === 'knight' ? 0.35 : 0.9,
    metalness: type === 'knight' ? 0.8 : 0.05
  });
  const limbMat = new THREE.MeshStandardMaterial({
    color: isSkeleton ? 0xd8d2c2 : type === 'knight' ? 0x454c56 : 0x4f5941,
    roughness: type === 'knight' ? 0.4 : 0.9,
    metalness: type === 'knight' ? 0.75 : 0.05
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x221b18, roughness: 0.92 });

  // Торс
  const torso = new THREE.Group();
  torso.position.y = 0.05 * scale;
  const chest = new THREE.Mesh(
    new THREE.BoxGeometry((isSkeleton ? 0.42 : 0.54) * scale, 0.66 * scale, (isSkeleton ? 0.22 : 0.3) * scale),
    bodyMat
  );
  chest.position.y = 0.33 * scale;
  chest.castShadow = true;
  torso.add(chest);
  root.add(torso);

  // Голова + светящиеся глаза
  const head = new THREE.Group();
  head.position.set(0, 0.7 * scale, 0);
  const skull = new THREE.Mesh(new THREE.BoxGeometry(0.32 * scale, 0.32 * scale, 0.32 * scale), limbMat);
  skull.position.y = 0.16 * scale;
  skull.castShadow = true;
  head.add(skull);

  const eyeMat = new THREE.MeshBasicMaterial({ color: type === 'executioner' ? 0xff2200 : type === 'monk' ? 0xff55cc : 0xd9ff44 });
  const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.06 * scale, 0.05 * scale, 0.05 * scale), eyeMat);
  const eyeR = eyeL.clone();
  eyeL.position.set(-0.08 * scale, 0.19 * scale, -0.16 * scale);
  eyeR.position.set(0.08 * scale, 0.19 * scale, -0.16 * scale);
  head.add(eyeL, eyeR);

  if (type === 'knight') {
    const crest = new THREE.Mesh(new THREE.BoxGeometry(0.1 * scale, 0.24 * scale, 0.4 * scale), new THREE.MeshStandardMaterial({ color: 0x8a1c1c }));
    crest.position.set(0, 0.38 * scale, 0);
    head.add(crest);
  } else if (type === 'monk') {
    const hood = new THREE.Mesh(new THREE.ConeGeometry(0.32 * scale, 0.5 * scale, 6), new THREE.MeshStandardMaterial({ color: 0x3b121c }));
    hood.position.set(0, 0.34 * scale, 0.03 * scale);
    head.add(hood);
  } else if (type === 'executioner') {
    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.38 * scale, 0.38 * scale, 0.38 * scale), darkMat);
    hood.position.y = 0.18 * scale;
    head.add(hood);
  }
  torso.add(head);

  // Руки зомби (вытянуты вперёд)
  const armThick = (isSkeleton ? 0.09 : 0.15) * scale;
  const makeArm = (xOff) => {
    const arm = new THREE.Group();
    arm.position.set(xOff * scale, 0.6 * scale, 0);
    const seg = new THREE.Mesh(new THREE.BoxGeometry(armThick, 0.62 * scale, armThick), limbMat);
    seg.position.y = -0.28 * scale;
    seg.castShadow = true;
    arm.add(seg);
    return arm;
  };
  const armL = makeArm(-0.35);
  const armR = makeArm(0.35);

  if (type === 'pitchfork') {
    const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.8, 6), new THREE.MeshStandardMaterial({ color: 0x4b3320 }));
    staff.position.set(0, -0.52, -0.45);
    staff.rotation.x = Math.PI / 2;
    const prong = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.3), new THREE.MeshStandardMaterial({ color: 0x8c949e, metalness: 0.7 }));
    prong.position.set(0, -0.52, -1.35);
    armR.add(staff, prong);
  } else if (type === 'knight') {
    const sword = createWeaponModel('sword');
    sword.position.set(0, -0.54 * scale, -0.05);
    sword.rotation.x = -Math.PI / 2.2;
    armR.add(sword);
  } else if (type === 'archer') {
    const bow = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.035, 6, 12, Math.PI), new THREE.MeshStandardMaterial({ color: 0x6b4b2b }));
    bow.position.set(0, -0.45, -0.25);
    bow.rotation.y = Math.PI / 2;
    armL.add(bow);
  } else if (type === 'executioner') {
    const axe = createWeaponModel('axe');
    axe.scale.setScalar(1.6);
    axe.position.set(0, -0.6 * scale, -0.1);
    axe.rotation.x = -Math.PI / 2.2;
    armR.add(axe);
  }
  torso.add(armL, armR);

  // Ноги зомби
  const legThick = (isSkeleton ? 0.1 : 0.18) * scale;
  const makeLeg = (xOff) => {
    const leg = new THREE.Group();
    leg.position.set(xOff * scale, 0.05 * scale, 0);
    const seg = new THREE.Mesh(new THREE.BoxGeometry(legThick, 0.72 * scale, legThick), darkMat);
    seg.position.y = -0.36 * scale;
    seg.castShadow = true;
    leg.add(seg);
    return leg;
  };
  const legL = makeLeg(-0.15);
  const legR = makeLeg(0.15);
  root.add(legL, legR);

  // Полоска HP над головой (появляется при получении урона)
  const hpBg = new THREE.Mesh(new THREE.PlaneGeometry(0.85 * scale, 0.1), new THREE.MeshBasicMaterial({ color: 0x1a1a1a, side: THREE.DoubleSide }));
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
    isZombie: true,
    type,
    scale,
    walkPhase: Math.random() * Math.PI * 2,
    swingT: 0,
    hurtT: 0,
    prevX: null,
    prevZ: null
  };
  return group;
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

  const isMoving = speed > 0.35 && state.lifeState !== 'downed';
  const prevSin = Math.sin(rig.walkPhase);
  if (isMoving) {
    rig.walkPhase += dt * Math.min(14, 4.5 + speed * 1.15);
  } else {
    rig.walkPhase += dt * 1.8;
  }
  const curSin = Math.sin(rig.walkPhase);

  // Коллбэк звука шага при смене фазы
  if (onStep && isMoving && ((prevSin < 0 && curSin >= 0) || (prevSin > 0 && curSin <= 0))) {
    onStep();
  }

  // Таймеры удара и получения урона
  if (rig.swingT > 0) rig.swingT = Math.max(0, rig.swingT - dt * 3.8);
  if (rig.hurtT > 0) rig.hurtT = Math.max(0, rig.hurtT - dt * 4.5);

  // Состояние Downed (ранен)
  if (!rig.isZombie && state.lifeState === 'downed') {
    rig.root.rotation.x = Math.PI / 2.15;
    rig.root.position.y = -0.58;
    rig.armL.rotation.x = -0.4 + Math.sin(rig.walkPhase) * 0.1;
    rig.armR.rotation.x = -0.4 - Math.sin(rig.walkPhase) * 0.1;
    return;
  }

  // Перекат (dodge roll)
  if (!rig.isZombie && state.rolling) {
    rig.rollAngle += dt * Math.PI * 5.6;
    rig.root.rotation.x = -rig.rollAngle;
    rig.root.position.y = -0.35;
    return;
  } else if (!rig.isZombie) {
    rig.rollAngle = 0;
    rig.root.rotation.x = 0;
  }

  const baseRootY = -0.22 * (rig.scale || 1);
  const bob = isMoving ? Math.abs(curSin) * 0.08 : Math.sin(rig.walkPhase) * 0.02;
  rig.root.position.y = baseRootY + bob;

  // Ноги: шаг при движении
  const legAmp = isMoving ? Math.min(0.85, 0.25 + speed * 0.09) : 0.03;
  rig.legL.rotation.x = curSin * legAmp;
  rig.legR.rotation.x = -curSin * legAmp;

  // Корпус: наклон вперёд при беге / сгорбленность зомби + отдача при уроне
  const baseLean = rig.isZombie ? 0.22 : (isMoving ? Math.min(0.22, speed * 0.025) : 0.0);
  rig.torso.rotation.x = baseLean - rig.hurtT * 0.35;
  rig.torso.rotation.z = rig.isZombie && isMoving ? curSin * 0.1 : 0;

  if (state.stunned) {
    rig.torso.rotation.z = Math.sin(performance.now() * 0.02) * 0.28;
    rig.head.rotation.y = Math.sin(performance.now() * 0.018) * 0.45;
  } else {
    rig.head.rotation.y = 0;
  }

  // Руки и боевые анимации
  if (rig.isZombie) {
    // Зомби тянут руки вперёд и бьют на swingT
    const attackArc = Math.sin(rig.swingT * Math.PI) * 1.15;
    rig.armL.rotation.x = 1.25 - curSin * 0.22 - attackArc * 0.6;
    rig.armR.rotation.x = 1.25 + curSin * 0.22 - attackArc;
    rig.armL.rotation.z = 0.08;
    rig.armR.rotation.z = -0.08;

    // Обновляем 3D HP-бар зомби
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
    // Игрок: размах рук при ходьбе + взмах оружием + блок щитом
    const armSwing = isMoving ? curSin * legAmp * 0.75 : 0;
    if (rig.swingT > 0) {
      const s = Math.sin(rig.swingT * Math.PI);
      rig.armR.rotation.x = 0.35 + s * 1.65;
      rig.armR.rotation.z = -0.25 - s * 0.55;
      rig.torso.rotation.y = -s * 0.45;
    } else {
      rig.armR.rotation.x = 0.28 + armSwing;
      rig.armR.rotation.z = -0.08;
      rig.torso.rotation.y = 0;
    }

    if (state.blocking) {
      rig.armL.rotation.x = 1.15;
      rig.armL.rotation.z = 0.55;
    } else {
      rig.armL.rotation.x = 0.15 - armSwing;
      rig.armL.rotation.z = 0.08;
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
    const geo = new THREE.CircleGeometry(0.45, 7);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color: 0x5c0909, transparent: true, opacity: 0.78, depthWrite: false });
    this.mesh = new THREE.InstancedMesh(geo, mat, maxCount);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < maxCount; i++) {
      this.dummy.position.set(0, -50, 0);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    scene.add(this.mesh);
  }

  spawn(x, z) {
    this.dummy.position.set(x + (Math.random() - 0.5) * 0.5, 0.04, z + (Math.random() - 0.5) * 0.5);
    this.dummy.rotation.y = Math.random() * Math.PI * 2;
    const s = 0.6 + Math.random() * 1.1;
    this.dummy.scale.set(s, 1, s);
    this.dummy.updateMatrix();
    this.mesh.setMatrixAt(this.index, this.dummy.matrix);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.index = (this.index + 1) % this.maxCount;
  }
}
