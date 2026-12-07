import { io } from '/socket.io/socket.io.esm.min.js';
import { CONFIG } from '/shared/config.js';
import { MSG } from '/shared/protocol.js';

export class NetClient {
  constructor(handlers) {
    this.handlers = handlers;
    this.socket = io();
    this.selfId = null;
    this.map = null;
    this._liveDoors = new Map();
    this._liveBarricades = new Map();
    this._drawbridgeOpen = false;
    this.pingMs = 0;
    this.snapshots = [];
    this.inputSeq = 0;
    this.pendingInputs = [];
    this.localPos = { x: 0, y: CONFIG.PHYSICS.PLAYER_HALF_HEIGHT + CONFIG.PHYSICS.PLAYER_RADIUS, z: 4 };
    this.localVel = { x: 0, y: 0, z: 0 };
    this.localOnGround = true;

    this.socket.on(MSG.ROOM_STATE, (d) => handlers.onRoomState(d));
    this.socket.on(MSG.GAME_INIT, (d) => {
      this.selfId = d.selfId;
      this.map = d.map || null;
      this.snapshots = [];
      this.pendingInputs = [];
      if (d.map?.playerSpawns?.[0]) {
        const sp = d.map.playerSpawns[0];
        this.localPos = { x: sp.x, y: CONFIG.PHYSICS.PLAYER_HALF_HEIGHT + CONFIG.PHYSICS.PLAYER_RADIUS, z: sp.z };
        this.localVel = { x: 0, y: 0, z: 0 };
      }
      handlers.onGameInit(d);
    });
    this.socket.on(MSG.SNAPSHOT, (snap) => {
      snap._recvTime = performance.now();
      this.snapshots.push(snap);
      if (this.snapshots.length > 25) this.snapshots.shift();
      this._reconcileLocal(snap);
      handlers.onSnapshot(snap);
    });
    this.socket.on(MSG.EVENT, (ev) => handlers.onEvent(ev));
    this.socket.on(MSG.CHAT_BROADCAST, (m) => handlers.onChat(m));
    this.socket.on(MSG.ERROR, (e) => handlers.onError(e));
    this.socket.on(MSG.PONG, (t) => { this.pingMs = Math.round(performance.now() - t); });

    setInterval(() => this.socket.emit(MSG.PING, performance.now()), 2000);
  }

  createRoom(name) { this.socket.emit(MSG.ROOM_CREATE, { name }); }
  joinRoom(code, name) { this.socket.emit(MSG.ROOM_JOIN, { code, name }); }
  selectClass(cls) { this.socket.emit(MSG.LOBBY_SELECT_CLASS, { cls }); }
  setDifficulty(difficulty) { this.socket.emit(MSG.LOBBY_DIFFICULTY, { difficulty }); }
  setGameMode(mode) { this.socket.emit(MSG.LOBBY_MODE, { mode }); }
  toggleReady() { this.socket.emit(MSG.LOBBY_READY); }
  startGame() { this.socket.emit(MSG.LOBBY_START); }
  restart() { this.socket.emit(MSG.RESTART); }
  sendChat(text) { this.socket.emit(MSG.CHAT, { text }); }

  sendInput(input, dt) {
    this.inputSeq += 1;
    const pkt = { ...input, seq: this.inputSeq, dt, clientTime: Date.now() };
    this.socket.emit(MSG.INPUT, pkt);
    this.pendingInputs.push(pkt);
    if (this.pendingInputs.length > 60) this.pendingInputs.shift();
    this._applyPrediction(pkt);
  }

  sendAction(action) {
    this.socket.emit(MSG.ACTION, { ...action, clientTime: Date.now() });
  }

  _applyFriction(vel, dt, onGround) {
    if (!onGround) return;
    const P = CONFIG.PHYSICS;
    const stopSpeed = P.sv_stopspeed * P.unitToMeter;
    const speed = Math.hypot(vel.x, vel.z);
    if (speed < 0.01) { vel.x = 0; vel.z = 0; return; }
    // WHY: Зеркальная клиентская CGameMovement::Friction для нулевого input-lag
    const control = speed < stopSpeed ? stopSpeed : speed;
    const drop = control * P.sv_friction * dt;
    const newSpeed = Math.max(0, speed - drop);
    const mult = newSpeed / speed;
    vel.x *= mult;
    vel.z *= mult;
  }

  _accelerate(vel, wishX, wishZ, wishSpeed, accel, dt) {
    const currentSpeed = vel.x * wishX + vel.z * wishZ;
    const addSpeed = wishSpeed - currentSpeed;
    if (addSpeed <= 0) return;
    let accelSpeed = accel * dt * wishSpeed;
    if (accelSpeed > addSpeed) accelSpeed = addSpeed;
    vel.x += accelSpeed * wishX;
    vel.z += accelSpeed * wishZ;
  }

  _stepSourcePhysics(pos, vel, onGround, pkt) {
    const P = CONFIG.PHYSICS;
    const dt = pkt.dt || 0.016;
    const scale = P.unitToMeter;
    const maxSpeed = P.sv_maxspeed * scale;
    const jumpVel = P.sv_jumpvelocity * scale;
    const gravity = P.sv_gravity * scale;
    const minY = P.PLAYER_HALF_HEIGHT + P.PLAYER_RADIUS;

    const sin = Math.sin(pkt.yaw);
    const cos = Math.cos(pkt.yaw);
    let wx = pkt.moveX * cos - pkt.moveZ * sin;
    let wz = -pkt.moveX * sin - pkt.moveZ * cos;
    const wLen = Math.hypot(wx, wz);
    let wishSpeed = 0;
    if (wLen > 0.001) {
      wx /= wLen; wz /= wLen;
      wishSpeed = maxSpeed;
      if (pkt.sprint && !pkt.block && !pkt.rangedDrawing) wishSpeed *= P.PLAYER_SPRINT_MULT;
      if (pkt.block) wishSpeed *= 0.55;
      if (pkt.rangedDrawing) wishSpeed *= 0.6;
    }

    if (pkt.roll) {
      const rx = wLen > 0.001 ? wx : -sin;
      const rz = wLen > 0.001 ? wz : -cos;
      vel.x = rx * P.ROLL_SPEED;
      vel.z = rz * P.ROLL_SPEED;
    } else {
      this._applyFriction(vel, dt, onGround);
      if (onGround) {
        this._accelerate(vel, wx, wz, wishSpeed, P.sv_accelerate, dt);
      } else {
        const airWish = Math.min(wishSpeed, 30 * scale);
        this._accelerate(vel, wx, wz, airWish, P.sv_airaccelerate, dt);
        const horiz = Math.hypot(vel.x, vel.z);
        if (horiz > maxSpeed) {
          const k = maxSpeed / horiz;
          vel.x *= k; vel.z *= k;
        }
      }
    }

    // WHY: Предиктивный прыжок стартует мгновенно на клиенте без ожидания RTT до сервера
    if (pkt.jump && onGround) {
      vel.y = jumpVel;
      onGround = false;
    }
    if (!onGround) {
      vel.y -= gravity * dt;
      const maxV = P.sv_maxvelocity * scale;
      if (vel.y < -maxV) vel.y = -maxV;
    }

    pos.x += vel.x * dt;
    pos.y += vel.y * dt;
    pos.z += vel.z * dt;
    // WHY: Клиентская коллизия со стенами карты не даёт камере и предикции проходить сквозь стены до ответа сервера
    if (this.map?.walls) {
      const r = P.PLAYER_RADIUS;
      for (let i = 0; i < this.map.walls.length; i++) {
        const w = this.map.walls[i];
        const hx = w.sx * 0.5 + r, hz = w.sz * 0.5 + r;
        const dx = pos.x - w.x, dz = pos.z - w.z;
        if (Math.abs(dx) < hx && Math.abs(dz) < hz) {
          const penX = hx - Math.abs(dx);
          const penZ = hz - Math.abs(dz);
          if (penX < penZ) {
            pos.x = w.x + (dx >= 0 ? hx : -hx);
            vel.x = 0;
          } else {
            pos.z = w.z + (dz >= 0 ? hz : -hz);
            vel.z = 0;
          }
        }
      }
      // WHY: Коллизия с закрытыми дверями и поднятым мостом убирает «отпружинивание» камеры на клиенте
      if (this.map.doors) {
        for (let i = 0; i < this.map.doors.length; i++) {
          const d = this.map.doors[i];
          const live = this._liveDoors.get(d.id);
          if (live && (!live.alive || Math.abs(live.angle) > 0.35)) continue;
          const hx = d.sx * 0.5 + r, hz = d.sz * 0.5 + r;
          const dx = pos.x - d.x, dz = pos.z - d.z;
          if (Math.abs(dx) < hx && Math.abs(dz) < hz) {
            if (hx - Math.abs(dx) < hz - Math.abs(dz)) { pos.x = d.x + (dx >= 0 ? hx : -hx); vel.x = 0; }
            else { pos.z = d.z + (dz >= 0 ? hz : -hz); vel.z = 0; }
          }
        }
      }
      if (this.map.props) {
        for (let i = 0; i < this.map.props.length; i++) {
          const p = this.map.props[i];
          if (p.kind !== 'barricade') continue;
          const live = this._liveBarricades.get(p.id);
          if (live && !live.alive) continue;
          const hx = p.sx * 0.5 + r, hz = p.sz * 0.5 + r;
          const dx = pos.x - p.x, dz = pos.z - p.z;
          if (Math.abs(dx) < hx && Math.abs(dz) < hz) {
            if (hx - Math.abs(dx) < hz - Math.abs(dz)) { pos.x = p.x + (dx >= 0 ? hx : -hx); vel.x = 0; }
            else { pos.z = p.z + (dz >= 0 ? hz : -hz); vel.z = 0; }
          }
        }
      }
      if (!this._drawbridgeOpen && this.map.interactives) {
        const db = this.map.interactives.find((it) => it.kind === 'drawbridge');
        if (db) {
          const hx = db.sx * 0.5 + r, hz = db.sz * 0.5 + r;
          const dx = pos.x - db.x, dz = pos.z - db.z;
          if (Math.abs(dx) < hx && Math.abs(dz) < hz) {
            if (hx - Math.abs(dx) < hz - Math.abs(dz)) { pos.x = db.x + (dx >= 0 ? hx : -hx); vel.x = 0; }
            else { pos.z = db.z + (dz >= 0 ? hz : -hz); vel.z = 0; }
          }
        }
      }
    }
    if (pos.y <= minY) {
      pos.y = minY;
      if (vel.y < 0) vel.y = 0;
      onGround = true;
    }
    return onGround;
  }

  _applyPrediction(pkt) {
    this.localOnGround = this._stepSourcePhysics(this.localPos, this.localVel, this.localOnGround, pkt);
  }

  _reconcileLocal(snap) {
    if (snap.doors) {
      for (const d of snap.doors) this._liveDoors.set(d.id, d);
    }
    if (snap.props) {
      for (const pr of snap.props) {
        if (pr.kind === 'barricade' || this._liveBarricades.has(pr.id)) this._liveBarricades.set(pr.id, pr);
      }
    }
    const db = snap.interactives?.find((i) => i.kind === 'drawbridge');
    if (db) this._drawbridgeOpen = db.state === 'lowered';
    const me = snap.players.find((p) => p.id === this.selfId);
    if (!me) return;
    this.pendingInputs = this.pendingInputs.filter((i) => i.seq > me.ackSeq);

    const pos = { x: me.x, y: me.y, z: me.z };
    const vel = { x: me.vx ?? 0, y: me.vy ?? 0, z: me.vz ?? 0 };
    let onGround = me.onGround !== undefined ? me.onGround : true;
    for (let i = 0; i < this.pendingInputs.length; i++) {
      onGround = this._stepSourcePhysics(pos, vel, onGround, this.pendingInputs[i]);
    }

    const err = Math.hypot(pos.x - this.localPos.x, pos.y - this.localPos.y, pos.z - this.localPos.z);
    if (err > 0.5) {
      this.localPos.x = pos.x;
      this.localPos.y = pos.y;
      this.localPos.z = pos.z;
      this.localVel.x = vel.x;
      this.localVel.y = vel.y;
      this.localVel.z = vel.z;
      this.localOnGround = onGround;
    } else {
      this.localPos.x += (pos.x - this.localPos.x) * 0.15;
      this.localPos.y += (pos.y - this.localPos.y) * 0.15;
      this.localPos.z += (pos.z - this.localPos.z) * 0.15;
      this.localVel.x += (vel.x - this.localVel.x) * 0.2;
      this.localVel.y += (vel.y - this.localVel.y) * 0.2;
      this.localVel.z += (vel.z - this.localVel.z) * 0.2;
      this.localOnGround = onGround;
    }
  }

  getInterpolatedState() {
    if (this.snapshots.length === 0) return null;
    const renderTime = performance.now() - CONFIG.NET.INTERP_DELAY_MS;
    let prev = this.snapshots[0];
    let next = this.snapshots[this.snapshots.length - 1];
    for (let i = 0; i < this.snapshots.length - 1; i++) {
      if (this.snapshots[i]._recvTime <= renderTime && this.snapshots[i + 1]._recvTime >= renderTime) {
        prev = this.snapshots[i];
        next = this.snapshots[i + 1];
        break;
      }
    }
    const span = Math.max(1, next._recvTime - prev._recvTime);
    const alpha = Math.max(0, Math.min(1, (renderTime - prev._recvTime) / span));
    return { prev, next, alpha };
  }
}
