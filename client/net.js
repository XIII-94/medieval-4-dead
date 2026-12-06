import { io } from '/socket.io/socket.io.esm.min.js';
import { CONFIG } from '/shared/config.js';
import { MSG } from '/shared/protocol.js';

export class NetClient {
  constructor(handlers) {
    this.handlers = handlers;
    this.socket = io();
    this.selfId = null;
    this.pingMs = 0;
    this.snapshots = [];
    this.inputSeq = 0;
    this.pendingInputs = [];
    this.localPos = { x: 0, y: 1.4, z: 4 };

    this.socket.on(MSG.ROOM_STATE, (d) => handlers.onRoomState(d));
    this.socket.on(MSG.GAME_INIT, (d) => {
      this.selfId = d.selfId;
      this.snapshots = [];
      this.pendingInputs = [];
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

  _applyPrediction(pkt) {
    const sin = Math.sin(pkt.yaw);
    const cos = Math.cos(pkt.yaw);
    let mx = pkt.moveX * cos - pkt.moveZ * sin;
    let mz = -pkt.moveX * sin - pkt.moveZ * cos;
    const mag = Math.hypot(mx, mz);
    if (mag > 0.001) { mx /= mag; mz /= mag; }
    const speed = pkt.roll ? CONFIG.PHYSICS.ROLL_SPEED : pkt.sprint ? CONFIG.PHYSICS.PLAYER_SPEED * CONFIG.PHYSICS.PLAYER_SPRINT_MULT : CONFIG.PHYSICS.PLAYER_SPEED;
    this.localPos.x += mx * speed * pkt.dt;
    this.localPos.z += mz * speed * pkt.dt;
  }

  _reconcileLocal(snap) {
    const me = snap.players.find((p) => p.id === this.selfId);
    if (!me) return;
    this.pendingInputs = this.pendingInputs.filter((i) => i.seq > me.ackSeq);
    let px = me.x, pz = me.z;
    for (const pkt of this.pendingInputs) {
      const sin = Math.sin(pkt.yaw), cos = Math.cos(pkt.yaw);
      let mx = pkt.moveX * cos - pkt.moveZ * sin;
      let mz = -pkt.moveX * sin - pkt.moveZ * cos;
      const mag = Math.hypot(mx, mz);
      if (mag > 0.001) { mx /= mag; mz /= mag; }
      const speed = pkt.sprint ? CONFIG.PHYSICS.PLAYER_SPEED * CONFIG.PHYSICS.PLAYER_SPRINT_MULT : CONFIG.PHYSICS.PLAYER_SPEED;
      px += mx * speed * pkt.dt;
      pz += mz * speed * pkt.dt;
    }
    const err = Math.hypot(px - this.localPos.x, pz - this.localPos.z);
    if (err > 2.2) {
      this.localPos.x = me.x;
      this.localPos.z = me.z;
    } else {
      this.localPos.x += (px - this.localPos.x) * 0.25;
      this.localPos.z += (pz - this.localPos.z) * 0.25;
    }
    this.localPos.y += (me.y - this.localPos.y) * 0.35;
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
