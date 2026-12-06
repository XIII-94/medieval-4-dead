import RAPIER from '@dimforge/rapier3d-compat';
import { CONFIG } from '../shared/config.js';

let rapierInitialized = false;

export async function initRapier() {
  if (!rapierInitialized) {
    await RAPIER.init();
    rapierInitialized = true;
  }
}

export class PhysicsWorld {
  constructor(mapData) {
    this.world = new RAPIER.World({ x: 0, y: CONFIG.PHYSICS.GRAVITY, z: 0 });
    this.mapData = mapData;
    this.bodies = new Map();
    this.colliders = new Map();
    this.colliderToEntity = new Map();
    this.doors = new Map();
    this.props = new Map();
    this._rbToPropId = new Map();
    this.drawbridgeCollider = null;
    this.safeGateColliders = new Map();
    // WHY: KinematicCharacterController решает скольжение капсулы и step-up 0.25 м; try/catch страхует от версионных отличий Rapier WASM
    this.charController = null;
    try {
      if (typeof this.world.createCharacterController === 'function') {
        this.charController = this.world.createCharacterController(0.02);
        this.charController.enableAutostep?.(CONFIG.PHYSICS.stepHeight || 0.25, 0.2, true);
        this.charController.setApplyImpulsesToDynamicBodies?.(true);
      }
    } catch (e) {
      console.warn('[Physics] CharacterController недоступен, используется AABB-коллизия:', e.message);
      this.charController = null;
    }

    this._buildStaticWorld();
  }

  _buildStaticWorld() {
    const g = this.mapData.grid;
    const fCx = g ? g.originX + (g.cols * g.cellSize) * 0.5 : 0;
    const fCz = g ? g.originZ + (g.rows * g.cellSize) * 0.5 : this.mapData.totalLength / 2;
    const fHx = g ? (g.cols * g.cellSize) * 0.5 + 20 : 40;
    const fHz = g ? (g.rows * g.cellSize) * 0.5 + 20 : this.mapData.totalLength / 2 + 20;
    const floorBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(fCx, -0.5, fCz));
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(fHx, 0.5, fHz), floorBody);

    for (const w of this.mapData.walls) {
      const rb = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(w.x, w.y, w.z));
      const col = this.world.createCollider(RAPIER.ColliderDesc.cuboid(w.sx / 2, w.sy / 2, w.sz / 2), rb);
      this.colliderToEntity.set(col.handle, { type: 'wall', id: w.id });
    }

    for (const d of this.mapData.doors) {
      const rb = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(d.x, d.y, d.z));
      const col = this.world.createCollider(RAPIER.ColliderDesc.cuboid(d.sx / 2, d.sy / 2, d.sz / 2), rb);
      this.colliderToEntity.set(col.handle, { type: 'door', id: d.id });
      this.doors.set(d.id, {
        id: d.id, body: rb, collider: col,
        baseX: d.x, baseY: d.y, baseZ: d.z, sx: d.sx, sy: d.sy, sz: d.sz,
        hp: d.hp, maxHp: d.maxHp, stage: 0, angle: 0, targetAngle: 0, open: false, alive: true,
        _safeRoomDoor: !!d._safeRoomDoor, roomId: d.roomId || null, isSafeExit: !!d.isSafeExit, locked: !!d.locked
      });
    }

    let dynamicPropCount = 0;
    for (const p of this.mapData.props) {
      const cfg = CONFIG.DESTRUCTIBLES[p.kind] || { hp: 35, mass: 25 };
      // WHY: L3.4: лут-пропы (medkit, gold, weapon_cache) с hp=0 не блокируют проход и не создают RigidBody
      if (cfg.hp === 0 && cfg.mass === 0) {
        this.props.set(p.id, {
          id: p.id, kind: p.kind, body: null, collider: null, mass: 0,
          hp: 0, maxHp: 0, alive: true, x: p.x, y: p.y, z: p.z, sx: p.sx, sy: p.sy, sz: p.sz, roomId: p.roomId || null
        });
        continue;
      }
      const useDynamic = cfg.mass > 0 && dynamicPropCount < 30;
      if (useDynamic) dynamicPropCount++;
      // WHY: Пониженное демпфирование (0.4/0.6) и трение 0.7 дают HL2-перекатывание бочек и ящиков
      const desc = useDynamic
        ? RAPIER.RigidBodyDesc.dynamic().setTranslation(p.x, p.y, p.z).setLinearDamping(0.4).setAngularDamping(0.6)
        : RAPIER.RigidBodyDesc.fixed().setTranslation(p.x, p.y, p.z);
      const rb = this.world.createRigidBody(desc);
      const colDesc = (p.kind === 'barrel' || p.kind === 'powder_barrel')
        ? RAPIER.ColliderDesc.cylinder(p.sy / 2, p.sx * 0.45).setMass(cfg.mass || 25).setFriction(0.7).setRestitution(0.15)
        : RAPIER.ColliderDesc.cuboid(p.sx / 2, p.sy / 2, p.sz / 2).setMass(cfg.mass || 35).setFriction(0.7).setRestitution(0.15);
      const col = this.world.createCollider(colDesc, rb);
      this.colliderToEntity.set(col.handle, { type: 'prop', id: p.id });
      // WHY: Не мутируем mapData.props объектами Rapier WASM (_rb/_col), иначе Socket.IO падает при сериализации MSG.GAME_INIT
      this._rbToPropId.set(rb.handle, p.id);
      this.props.set(p.id, {
        id: p.id, kind: p.kind, body: rb, collider: col, mass: cfg.mass || 0,
        hp: p.hp, maxHp: p.hp, alive: true, sx: p.sx, sy: p.sy, sz: p.sz
      });
    }

    for (const inter of this.mapData.interactives) {
      if (inter.kind === 'drawbridge') {
        const rb = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(inter.x, 2.5, inter.z));
        const col = this.world.createCollider(RAPIER.ColliderDesc.cuboid(inter.sx / 2, 2.5, inter.sz / 2), rb);
        this.drawbridgeCollider = { id: inter.id, body: rb, collider: col, active: true };
      } else if (inter.kind === 'safe_room_gate') {
        const rb = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(inter.x, inter.y, inter.exitZ));
        const col = this.world.createCollider(RAPIER.ColliderDesc.cuboid(inter.sx / 2, inter.sy / 2, inter.sz / 2), rb);
        this.safeGateColliders.set(inter.id, { body: rb, collider: col, active: true });
      }
    }
  }

  createCharacterBody(id, type, x, y, z, radius, halfHeight) {
    // WHY: Игрок управляется Source-физикой через kinematicPositionBased, чтобы трение/демпфирование Rapier не ломало ускорение
    const desc = type === 'player'
      ? RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y, z)
      : RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, z).lockRotations().setLinearDamping(4.0);
    const rb = this.world.createRigidBody(desc);
    const colDesc = RAPIER.ColliderDesc.capsule(halfHeight, radius)
      .setFriction(type === 'player' ? 0.0 : 0.15)
      .setRestitution(type === 'player' ? 0.0 : 0.05)
      .setDensity(type === 'player' ? 2.0 : 1.2);
    const col = this.world.createCollider(colDesc, rb);
    this.bodies.set(id, rb);
    this.colliders.set(id, col);
    this.colliderToEntity.set(col.handle, { type, id });
    return rb;
  }

  resolveCharacterMove(id, curPos, desiredPos, vel) {
    const rb = this.bodies.get(id);
    const col = this.colliders.get(id);
    const minY = CONFIG.PHYSICS.PLAYER_HALF_HEIGHT + CONFIG.PHYSICS.PLAYER_RADIUS;
    if (!rb || !col) {
      const ny = Math.max(minY, desiredPos.y);
      return { x: desiredPos.x, y: ny, z: desiredPos.z, onGround: ny <= minY + 0.02 };
    }

    const dx = desiredPos.x - curPos.x;
    const dy = desiredPos.y - curPos.y;
    const dz = desiredPos.z - curPos.z;
    let nx = desiredPos.x;
    let ny = desiredPos.y;
    let nz = desiredPos.z;
    let grounded = false;

    let usedController = false;
    if (this.charController) {
      try {
        this.charController.computeColliderMovement(col, { x: dx, y: dy, z: dz });
        const m = this.charController.computedMovement();
        nx = curPos.x + m.x;
        ny = curPos.y + m.y;
        nz = curPos.z + m.z;
        grounded = !!this.charController.computedGrounded();
        // WHY: ClipVelocity по заблокированным осям убирает «прилипание» скорости в стену и потолок
        if (Math.abs(dx) > 1e-4 && Math.abs(m.x) < Math.abs(dx) * 0.2) vel.x = 0;
        if (Math.abs(dz) > 1e-4 && Math.abs(m.z) < Math.abs(dz) * 0.2) vel.z = 0;
        if (dy > 1e-4 && m.y < dy * 0.2) vel.y = 0;
        usedController = true;
      } catch (e) {
        console.warn('[Physics] CharacterController fallback:', e.message);
        this.charController = null;
      }
    }

    // WHY: Жёсткий AABB-кламп по всем стенам карты выполняется всегда (поверх CharacterController),
    // чтобы игрок гарантированно не мог пройти сквозь стены даже на стыках или при сбое WASM-контроллера
    {
      const r = CONFIG.PHYSICS.PLAYER_RADIUS;
      for (const w of this.mapData.walls) {
        const hx = w.sx * 0.5 + r, hz = w.sz * 0.5 + r;
        if (Math.abs(nx - w.x) < hx && Math.abs(nz - w.z) < hz) {
          const penX = hx - Math.abs(nx - w.x);
          const penZ = hz - Math.abs(nz - w.z);
          if (penX < penZ) {
            nx = w.x + (nx >= w.x ? hx : -hx);
            vel.x = 0;
          } else {
            nz = w.z + (nz >= w.z ? hz : -hz);
            vel.z = 0;
          }
        }
      }
    }

    if (ny < minY) {
      ny = minY;
      grounded = true;
    }

    rb.setNextKinematicTranslation({ x: nx, y: ny, z: nz });

    if (!grounded && vel.y <= 0.05) {
      // WHY: Дополнительный raycast на 0.05 м от низа капсулы страхует определение onGround на стыках
      const footY = ny - CONFIG.PHYSICS.PLAYER_HALF_HEIGHT - CONFIG.PHYSICS.PLAYER_RADIUS + 0.02;
      const ray = new RAPIER.Ray({ x: nx, y: footY, z: nz }, { x: 0, y: -1, z: 0 });
      const hit = this.world.castRay(ray, 0.07, true, undefined, undefined, undefined, rb);
      if (hit) grounded = true;
    }
    return { x: nx, y: ny, z: nz, onGround: grounded };
  }

  removeBody(id) {
    const col = this.colliders.get(id);
    if (col) this.colliderToEntity.delete(col.handle);
    const rb = this.bodies.get(id);
    if (rb) this.world.removeRigidBody(rb);
    this.bodies.delete(id);
    this.colliders.delete(id);
  }

  damageDoor(doorId, dmg) {
    const d = this.doors.get(doorId);
    if (!d || !d.alive || d.locked || d._safeRoomDoor) return null;
    d.hp = Math.max(0, d.hp - dmg);
    const stages = CONFIG.DESTRUCTIBLES.door.stages;
    if (d.hp <= 0) {
      d.stage = 3;
      d.alive = false;
      this.colliderToEntity.delete(d.collider.handle);
      this.world.removeRigidBody(d.body);
      return { broken: true, stage: 3, x: d.baseX, y: d.baseY, z: d.baseZ };
    }
    const newStage = d.hp <= stages[2] ? 2 : d.hp <= stages[1] ? 1 : 0;
    const changed = newStage !== d.stage;
    d.stage = newStage;
    return { broken: false, stage: d.stage, changed, x: d.baseX, y: d.baseY, z: d.baseZ };
  }

  toggleDoor(doorId) {
    const d = this.doors.get(doorId);
    if (!d || !d.alive || d.locked) return false;
    d.open = !d.open;
    d.targetAngle = d.open ? Math.PI * 0.48 : 0;
    return true;
  }

  // WHY: L3.1/L3.3: централизованная блокировка/открытие двери safe room для синхронизации коллайдера и клиента
  setDoorLocked(doorId, locked, open = false) {
    const d = this.doors.get(doorId);
    if (!d || !d.alive) return false;
    d.locked = !!locked;
    d.open = !!open;
    d.targetAngle = d.open ? Math.PI * 0.48 : 0;
    return true;
  }

  damageProp(propId, dmg, impulseVec = null) {
    const p = this.props.get(propId);
    if (!p || !p.alive || !p.body) return null;
    p.hp = Math.max(0, p.hp - dmg);
    if (impulseVec && p.body.isDynamic()) {
      p.body.applyImpulse(impulseVec, true);
    }
    const pos = p.body.translation();
    if (p.hp <= 0) {
      p.alive = false;
      this.colliderToEntity.delete(p.collider.handle);
      this.world.removeRigidBody(p.body);
      return { broken: true, kind: p.kind, x: pos.x, y: pos.y, z: pos.z };
    }
    return { broken: false, kind: p.kind, x: pos.x, y: pos.y, z: pos.z };
  }

  // WHY: B.3: радиальный импульс разбрасывает соседние динамические бочки/ящики при разрушении
  impulsePropsInRadius(x, z, radius = 3.0, impulse = 40, excludeId = null) {
    for (const pr of this.props.values()) {
      if (!pr.alive || pr.id === excludeId || !pr.body || !pr.body.isDynamic()) continue;
      const pos = pr.body.translation();
      const dx = pos.x - x, dz = pos.z - z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.01 && dist < radius) {
        const k = impulse * (1 - dist / radius);
        pr.body.applyImpulse({ x: (dx / dist) * k, y: 8, z: (dz / dist) * k }, true);
      }
    }
  }

  // WHY: B.4: идущий игрок (> 1 м/с) толкает бочки/ящики массой <= 50 кг без риска WASM-алиасинга
  pushNearbyProps(px, pz, velX, velZ) {
    const speed = Math.hypot(velX, velZ);
    if (speed <= 1.0) return;
    const pRad = CONFIG.PHYSICS.PLAYER_RADIUS;
    for (const pr of this.props.values()) {
      if (!pr.alive || !pr.body || !pr.body.isDynamic() || pr.mass > 50) continue;
      const pos = pr.body.translation();
      const dx = pos.x - px, dz = pos.z - pz;
      const dist = Math.hypot(dx, dz);
      const touchDist = pRad + Math.max(pr.sx, pr.sz) * 0.5 + 0.14;
      if (dist > 0.01 && dist < touchDist) {
        const k = speed * 3.0;
        pr.body.applyImpulse({ x: velX * k, y: 0, z: velZ * k }, true);
      }
    }
  }

  lowerDrawbridge() {
    if (this.drawbridgeCollider && this.drawbridgeCollider.active) {
      this.world.removeRigidBody(this.drawbridgeCollider.body);
      this.drawbridgeCollider.active = false;
    }
  }

  openSafeRoomExit(interId, inter = null) {
    const gate = this.safeGateColliders.get(interId);
    if (gate && gate.active) {
      this.world.removeRigidBody(gate.body);
      gate.active = false;
    }
    // Опускаем входную решётку за спиной команды, чтобы орда не зашла в Safe Room
    if (inter) {
      const rb = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(inter.x, inter.y, inter.z));
      this.world.createCollider(RAPIER.ColliderDesc.cuboid(inter.sx / 2, inter.sy / 2, inter.sz / 2), rb);
    }
  }

  step(dt) {
    for (const d of this.doors.values()) {
      if (!d.alive) continue;
      if (Math.abs(d.angle - d.targetAngle) > 0.01) {
        d.angle += (d.targetAngle - d.angle) * Math.min(1, dt * 8);
        let nx = d.baseX, nz = d.baseZ;
        if (d.sz > d.sx) {
          const half = d.sz / 2;
          const hingeZ = d.baseZ - half;
          nx = d.baseX - Math.sin(d.angle) * half;
          nz = hingeZ + Math.cos(d.angle) * half;
        } else {
          const half = d.sx / 2;
          const hingeX = d.baseX - half;
          nx = hingeX + Math.cos(d.angle) * half;
          nz = d.baseZ + Math.sin(d.angle) * half;
        }
        d.body.setNextKinematicTranslation({ x: nx, y: d.baseY, z: nz });
        const halfA = -d.angle / 2;
        d.body.setNextKinematicRotation({ x: 0, y: Math.sin(halfA), z: 0, w: Math.cos(halfA) });
      }
    }
    this.world.timestep = dt;
    this.world.step();
  }

  raycastStatic(origin, dir, maxDist, excludeBody = null) {
    const ray = new RAPIER.Ray(origin, dir);
    let hit = null;
    try {
      if (typeof this.world.castRayAndGetNormal === 'function') {
        hit = excludeBody
          ? this.world.castRayAndGetNormal(ray, maxDist, true, undefined, undefined, undefined, excludeBody)
          : this.world.castRayAndGetNormal(ray, maxDist, true);
      }
    } catch {}
    if (!hit) {
      hit = excludeBody
        ? this.world.castRay(ray, maxDist, true, undefined, undefined, undefined, excludeBody)
        : this.world.castRay(ray, maxDist, true);
    }
    if (!hit) return null;
    const toi = hit.toi ?? hit.timeOfImpact ?? 0;
    const meta = this.colliderToEntity.get(hit.collider.handle) || { type: 'world', id: null };
    return {
      toi,
      t: toi,
      normal: hit.normal ? { x: hit.normal.x, y: hit.normal.y, z: hit.normal.z } : null,
      x: origin.x + dir.x * toi,
      y: origin.y + dir.y * toi,
      z: origin.z + dir.z * toi,
      meta
    };
  }

  // WHY: S.2: быстрый Rapier raycast от prev до next с обратным маппингом rb.handle -> propId
  raycastProps(prev, next, excludeBody = null) {
    const dx = next.x - prev.x, dy = next.y - prev.y, dz = next.z - prev.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.001) return null;
    const dir = { x: dx / len, y: dy / len, z: dz / len };
    const ray = new RAPIER.Ray(prev, dir);
    const hit = excludeBody
      ? this.world.castRay(ray, len, true, undefined, undefined, undefined, excludeBody)
      : this.world.castRay(ray, len, true);
    if (!hit) return null;
    const rb = hit.collider?.parent?.();
    const propId = (rb && this._rbToPropId.get(rb.handle)) || (this.colliderToEntity.get(hit.collider.handle)?.type === 'prop' ? this.colliderToEntity.get(hit.collider.handle).id : null);
    if (!propId) return null;
    const toi = hit.toi ?? hit.timeOfImpact ?? 0;
    return {
      propId,
      t: toi,
      x: prev.x + dir.x * toi,
      y: prev.y + dir.y * toi,
      z: prev.z + dir.z * toi
    };
  }

  // WHY: T.2: проверка пути held-пропа против статических стен (shape cast + AABB фолбэк)
  isPropPathBlocked(pr, tx, ty, tz) {
    const r = Math.max(pr.sx, pr.sz) * 0.5;
    for (const w of this.mapData.walls) {
      if (Math.abs(tx - w.x) < w.sx * 0.5 + r && Math.abs(tz - w.z) < w.sz * 0.5 + r && Math.abs(ty - w.y) < w.sy * 0.5 + pr.sy * 0.5) {
        return true;
      }
    }
    return false;
  }

  setPropKinematic(pr, isKinematic, linvel = null, angvel = null) {
    if (!pr?.body) return;
    try {
      const targetType = isKinematic ? RAPIER.RigidBodyType.KinematicPositionBased : RAPIER.RigidBodyType.Dynamic;
      pr.body.setBodyType(targetType, true);
      if (linvel) pr.body.setLinvel(linvel, true);
      if (angvel) pr.body.setAngvel(angvel, true);
    } catch (e) {
      console.warn('[Physics] setPropKinematic fallback:', e.message);
    }
  }

  isGrounded(body, halfHeight, radius) {
    const pos = body.translation();
    const ray = new RAPIER.Ray({ x: pos.x, y: pos.y - halfHeight, z: pos.z }, { x: 0, y: -1, z: 0 });
    const hit = this.world.castRay(ray, radius + 0.18, true, undefined, undefined, undefined, body);
    return !!hit;
  }

  dispose() {
    this.world.free();
  }
}
