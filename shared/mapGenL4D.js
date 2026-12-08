import { CONFIG } from './config.js';
import { createRNG } from './rng.js';

const GRID_COLS = 30;
const GRID_ROWS = 30;
const CELL_SIZE = 2.0;
const ORIGIN_X = -30.0;
const ORIGIN_Z = 0.0;
const WALL_H = 5.0;

// WHY: Конвертация ячейки (c, r) в мировые координаты центра ячейки
function cellToWorld(c, r) {
  return {
    x: ORIGIN_X + (c + 0.5) * CELL_SIZE,
    z: ORIGIN_Z + (r + 0.5) * CELL_SIZE
  };
}

// WHY: Пакет L1: генератор L4D-графа комнат, коридоров, тупиков с лутом, safe rooms и прямого моста на сетке 30x30 (60x60 м)
export function generateMapL4D(seed) {
  const rng = createRNG(seed);
  const tiles = new Uint8Array(GRID_COLS * GRID_ROWS); // 0 = wall, 1 = floor, 2 = door/portal, 3 = safe room
  const tileIdx = (c, r) => r * GRID_COLS + c;
  const inBounds = (c, r) => c >= 1 && c < GRID_COLS - 1 && r >= 1 && r < GRID_ROWS - 1;
  const setTile = (c, r, val) => {
    if (inBounds(c, r)) tiles[tileIdx(c, r)] = val;
  };

  let idCounter = 1;
  const nextId = (prefix) => `${prefix}_${idCounter++}`;

  const map = {
    seed,
    totalLength: GRID_ROWS * CELL_SIZE,
    wallHeight: WALL_H,
    grid: {
      cols: GRID_COLS,
      rows: GRID_ROWS,
      cellSize: CELL_SIZE,
      tiles: null,
      originX: ORIGIN_X,
      originZ: ORIGIN_Z
    },
    rooms: [],
    portals: [],
    segments: [],
    walls: [],
    doors: [],
    props: [],
    torches: [],
    interactives: [],
    weaponCaches: [],
    playerSpawns: [],
    rescuePoints: [],
    zombieSpawners: [],
    evacZone: null,
    bridgeInfo: null
  };

  const roomById = new Map();

  // Создаёт прямоугольную комнату на сетке и вырезает пол
  const addRoom = (id, c1, r1, w, h, type, biome, extra = {}) => {
    const c2 = c1 + w - 1;
    const r2 = r1 + h - 1;
    const cells = [];
    const tileVal = type === 'safe' ? 3 : 1;
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        setTile(c, r, tileVal);
        cells.push({ c, r });
      }
    }
    const x1 = ORIGIN_X + c1 * CELL_SIZE;
    const x2 = ORIGIN_X + (c2 + 1) * CELL_SIZE;
    const z1 = ORIGIN_Z + r1 * CELL_SIZE;
    const z2 = ORIGIN_Z + (r2 + 1) * CELL_SIZE;
    const room = {
      id,
      type, // 'normal' | 'safe' | 'branch' | 'bridge' | 'evac'
      biome, // 'village' | 'forest' | 'bridge' | 'castle_port'
      c1, r1, c2, r2, w, h,
      cells,
      doors: [],
      centerX: (x1 + x2) * 0.5,
      centerZ: (z1 + z2) * 0.5,
      bounds: { x1, x2, z1, z2, w: x2 - x1, h: z2 - z1 },
      ...extra
    };
    map.rooms.push(room);
    roomById.set(id, room);
    return room;
  };

  // Прорезает коридор между двумя комнатами и регистрирует двусторонний портал + опциональную дверь
  const connectRooms = (fromId, toId, cells, opts = {}) => {
    const fromRoom = roomById.get(fromId);
    const toRoom = roomById.get(toId);
    if (!fromRoom || !toRoom || cells.length === 0) return null;

    for (const cell of cells) {
      setTile(cell.c, cell.r, 1);
    }
    const mid = cells[Math.floor(cells.length / 2)];
    setTile(mid.c, mid.r, 2);
    const pos = cellToWorld(mid.c, mid.r);

    const dx = toRoom.centerX - fromRoom.centerX;
    const dz = toRoom.centerZ - fromRoom.centerZ;
    const dLen = Math.hypot(dx, dz) || 1;
    const dirX = Math.abs(dx) >= Math.abs(dz) ? Math.sign(dx) : 0;
    const dirZ = Math.abs(dz) > Math.abs(dx) ? Math.sign(dz) : 0;

    const portalId = nextId('portal');
    const portal = {
      id: portalId,
      from: fromId,
      to: toId,
      c: mid.c,
      r: mid.r,
      x: pos.x,
      z: pos.z,
      dirX,
      dirZ,
      doorId: null
    };

    const isSafeDoor = opts.safeDoor || fromRoom.type === 'safe' || toRoom.type === 'safe';
    if (opts.withDoor || isSafeDoor) {
      const doorId = nextId('door');
      const alongX = Math.abs(dirX) > 0;
      const doorObj = {
        id: doorId,
        x: pos.x,
        y: 1.5,
        z: pos.z,
        sx: alongX ? 0.3 : CELL_SIZE * (opts.wide ? 1.8 : 1.1),
        sy: 3.0,
        sz: alongX ? CELL_SIZE * (opts.wide ? 1.8 : 1.1) : 0.3,
        hp: isSafeDoor ? 9999 : CONFIG.DESTRUCTIBLES.door.hp,
        maxHp: isSafeDoor ? 9999 : CONFIG.DESTRUCTIBLES.door.hp,
        segment: opts.segment ?? 0,
        _safeRoomDoor: isSafeDoor,
        roomId: toRoom.type === 'safe' ? toRoom.id : fromRoom.type === 'safe' ? fromRoom.id : null,
        isSafeExit: fromRoom.type === 'safe',
        locked: false
      };
      map.doors.push(doorObj);
      portal.doorId = doorId;
    }

    map.portals.push(portal);

    // WHY: БАГ 3 (Вариант A): регистрируем коридор как отдельную комнату type: 'corridor' в map.rooms,
    // чтобы _roomAt и BFS _findPath вели зомби через оба конца коридора без застревания на поворотах
    const cMin = Math.min(...cells.map((k) => k.c));
    const cMax = Math.max(...cells.map((k) => k.c));
    const rMin = Math.min(...cells.map((k) => k.r));
    const rMax = Math.max(...cells.map((k) => k.r));
    const startPos = cellToWorld(cells[0].c, cells[0].r);
    const endPos = cellToWorld(cells[cells.length - 1].c, cells[cells.length - 1].r);
    const corrId = `corr_${fromId}_${toId}`;
    const cx1 = ORIGIN_X + cMin * CELL_SIZE;
    const cx2 = ORIGIN_X + (cMax + 1) * CELL_SIZE;
    const cz1 = ORIGIN_Z + rMin * CELL_SIZE;
    const cz2 = ORIGIN_Z + (rMax + 1) * CELL_SIZE;
    const corridor = {
      id: corrId,
      type: 'corridor',
      biome: fromRoom.biome,
      segment: opts.segment ?? fromRoom.segment ?? 0,
      c1: cMin, r1: rMin, c2: cMax, r2: rMax,
      w: cMax - cMin + 1, h: rMax - rMin + 1,
      cells,
      centerX: pos.x,
      centerZ: pos.z,
      bounds: { x1: cx1, x2: cx2, z1: cz1, z2: cz2, w: cx2 - cx1, h: cz2 - cz1 },
      doors: [
        { toRoomId: fromId, portalId, cell: cells[0], x: startPos.x, z: startPos.z, _corridorEnd: true, _safeRoomDoor: isSafeDoor },
        { toRoomId: toId, portalId, cell: cells[cells.length - 1], x: endPos.x, z: endPos.z, _corridorEnd: true, _safeRoomDoor: isSafeDoor }
      ]
    };
    map.rooms.push(corridor);
    roomById.set(corrId, corridor);

    fromRoom.doors.push({ toRoomId: corrId, portalId, cell: cells[0], x: startPos.x, z: startPos.z, dir: { x: dirX, z: dirZ }, _safeRoomDoor: isSafeDoor });
    toRoom.doors.push({ toRoomId: corrId, portalId, cell: cells[cells.length - 1], x: endPos.x, z: endPos.z, dir: { x: -dirX, z: -dirZ }, _safeRoomDoor: isSafeDoor });
    return portal;
  };

  // --- L1.2: Сборка графа комнат (S-образная цепочка + 3 safe rooms + 3 side branches + прямой мост + evac) ---
  // Небольшой seed-джиттер размеров (±1 ячейка) без пересечений
  const j1 = rng.int(0, 1);
  const j2 = rng.int(0, 1);
  // WHY: Зеркалирование по оси X по сиду даёт 2 разных направления маршрута при гарантированной 4-связности
  const mirrorX = rng.next() > 0.5;
  const mx = (c, w = 1) => (mirrorX ? (GRID_COLS - c - w) : c);
  const mAddRoom = (id, c1, r1, w, h, type, biome, extra = {}) => addRoom(id, mx(c1, w), r1, w, h, type, biome, extra);
  const mConnect = (fromId, toId, cells, opts = {}) => connectRooms(fromId, toId, cells.map((pt) => ({ c: mx(pt.c, 1), r: pt.r })), opts);

  // Глава 1: Деревня (village)
  mAddRoom('start', 2, 2, 5, 5, 'normal', 'village', { segment: 0 });
  mAddRoom('village_hall', 9, 2, 5 + j1, 5, 'normal', 'village', { segment: 0 });
  mAddRoom('branch_village', 2, 9, 3, 3, 'branch', 'village', { segment: 0 });
  mAddRoom('safe_1', 17, 2, 3, 3, 'safe', 'village', { segment: 0, checkpointIndex: 1 });

  // Глава 2: Лес (forest)
  mAddRoom('forest_entry', 22, 2, 6, 5, 'normal', 'forest', { segment: 1 });
  mAddRoom('forest_clearing', 22, 9, 6, 5 + j2, 'normal', 'forest', { segment: 1 });

  // Глава 3: Прямой мост через реку (bridge) + Safe Room 2
  const bridgeRoom = mAddRoom('bridge_span', 14, 10, 7, 3, 'bridge', 'bridge', { segment: 2 });
  mAddRoom('safe_2', 10, 10, 3, 3, 'safe', 'bridge', { segment: 2, checkpointIndex: 2 });
  mAddRoom('forest_ruins', 2, 13, 6, 6, 'normal', 'forest', { segment: 1 });
  mAddRoom('branch_forest', 15, 15, 3, 3, 'branch', 'forest', { segment: 1 });

  // Глава 4: Замок и порт (castle_port) + Safe Room 3 + Evac
  mAddRoom('castle_hall', 2, 21, 7, 6, 'normal', 'castle_port', { segment: 3 });
  mAddRoom('branch_castle', 10, 16, 3, 3, 'branch', 'castle_port', { segment: 3 });
  mAddRoom('safe_3', 11, 22, 3, 3, 'safe', 'castle_port', { segment: 3, checkpointIndex: 3 });
  mAddRoom('port_yard', 16, 21, 3, 6, 'normal', 'castle_port', { segment: 3 });
  const evacRoom = mAddRoom('evac', 20, 19, 9, 10, 'evac', 'castle_port', { segment: 3 });

  // Коридоры и порталы (2 ячейки шириной на основном пути, 1-2 в ветках)
  mConnect('start', 'village_hall', [{ c: 7, r: 3 }, { c: 7, r: 4 }, { c: 8, r: 3 }, { c: 8, r: 4 }], { withDoor: true, segment: 0 });
  mConnect('start', 'branch_village', [{ c: 3, r: 7 }, { c: 3, r: 8 }], { withDoor: false, segment: 0 });
  mConnect('village_hall', 'safe_1', [
    { c: 14 + j1, r: 3 }, { c: 15, r: 3 }, { c: 16, r: 3 }
  ], { safeDoor: true, segment: 0 });
  mConnect('safe_1', 'forest_entry', [{ c: 20, r: 3 }, { c: 21, r: 3 }], { safeDoor: true, segment: 1 });
  mConnect('forest_entry', 'forest_clearing', [{ c: 24, r: 7 }, { c: 25, r: 7 }, { c: 24, r: 8 }, { c: 25, r: 8 }], { withDoor: true, segment: 1 });

  // Прямой мост соединяет forest_clearing (восток) и safe_2 (запад)
  mConnect('forest_clearing', 'bridge_span', [{ c: 21, r: 10 }, { c: 21, r: 11 }, { c: 21, r: 12 }], { withDoor: false, segment: 2 });
  mConnect('bridge_span', 'safe_2', [{ c: 13, r: 11 }], { safeDoor: true, segment: 2 });

  // После safe_2 — руины и спуск к замку
  mConnect('safe_2', 'forest_ruins', [{ c: 9, r: 11 }, { c: 8, r: 11 }, { c: 7, r: 12 }, { c: 8, r: 12 }], { safeDoor: true, segment: 2 });
  mConnect('forest_clearing', 'branch_forest', [{ c: 22, r: 14 }, { c: 21, r: 14 }, { c: 21, r: 15 }, { c: 20, r: 15 }, { c: 19, r: 15 }, { c: 18, r: 15 }], { withDoor: false, segment: 1 });
  mConnect('forest_ruins', 'castle_hall', [{ c: 5, r: 19 }, { c: 6, r: 19 }, { c: 5, r: 20 }, { c: 6, r: 20 }], { withDoor: true, segment: 3 });
  mConnect('castle_hall', 'branch_castle', [{ c: 8, r: 20 }, { c: 9, r: 20 }, { c: 10, r: 19 }, { c: 9, r: 19 }], { withDoor: false, segment: 3 });
  mConnect('castle_hall', 'safe_3', [{ c: 9, r: 23 }, { c: 10, r: 23 }], { safeDoor: true, segment: 3 });
  mConnect('safe_3', 'port_yard', [{ c: 14, r: 23 }, { c: 15, r: 23 }], { safeDoor: true, segment: 3 });
  mConnect('port_yard', 'evac', [{ c: 19, r: 23 }, { c: 19, r: 24 }], { withDoor: true, wide: true, segment: 3 });

  // Сохраняем tiles как обычный массив (900 байт), чтобы Socket.IO сериализовал его без потерь
  map.grid.tiles = Array.from(tiles);

  // --- Спавн игроков в стартовой комнате ---
  const startRoom = roomById.get('start');
  for (let i = 0; i < 4; i++) {
    const ox = (i % 2 === 0 ? -1.4 : 1.4);
    const oz = (i < 2 ? -1.4 : 1.4);
    map.playerSpawns.push({ x: startRoom.centerX + ox, y: 1.2, z: startRoom.centerZ + oz });
  }

  // --- L1.5: Прямой мост + drawbridge + река ---
  map.bridgeInfo = {
    x: bridgeRoom.centerX,
    z: bridgeRoom.centerZ,
    w: bridgeRoom.bounds.w,
    h: bridgeRoom.bounds.h,
    c1: bridgeRoom.c1, c2: bridgeRoom.c2, r1: bridgeRoom.r1, r2: bridgeRoom.r2,
    bounds: bridgeRoom.bounds
  };
  // WHY: При mirrorX игрок приходит на мост с запада (x1), а не с востока (x2) — рычаг всегда на стороне входа
  map.interactives.push({
    id: nextId('drawbridge'),
    kind: 'drawbridge',
    x: bridgeRoom.centerX,
    y: 0.2,
    z: bridgeRoom.centerZ,
    leverX: mirrorX ? (bridgeRoom.bounds.x1 + 1.2) : (bridgeRoom.bounds.x2 - 1.2),
    leverY: 1.1,
    leverZ: bridgeRoom.bounds.z1 + 1.0,
    sx: 4.5,
    sy: 0.5,
    sz: bridgeRoom.bounds.h - 0.4,
    state: 'raised',
    progress: 0,
    segment: 2
  });

  // WHY: Crescendo Event — укреплённая деревянная баррикада на подходе к мосту + 2 пороховые бочки рядом
  const barX = mirrorX ? (bridgeRoom.bounds.x1 - 0.55) : (bridgeRoom.bounds.x2 + 0.55);
  const barrelApproachX = mirrorX ? (barX - 3.8) : (barX + 3.8);
  map.props.push({
    id: nextId('prop'),
    kind: 'barricade',
    x: barX,
    y: 1.45,
    z: bridgeRoom.centerZ,
    sx: 0.9,
    sy: 2.9,
    sz: bridgeRoom.bounds.h - 0.25,
    hp: 280,
    maxHp: 280,
    mass: 0,
    segment: 2
  });
  for (const bzOff of [-1.4, 1.4]) {
    map.props.push({
      id: nextId('prop'),
      kind: 'powder_barrel',
      x: barrelApproachX,
      y: 0.55,
      z: bridgeRoom.centerZ + bzOff,
      sx: 0.85,
      sy: 1.05,
      sz: 0.85,
      hp: 25,
      maxHp: 25,
      mass: 20,
      segment: 2
    });
  }

  // --- Evac zone и горн в последней комнате (зеркалируются вместе с входом из port_yard) ---
  map.evacZone = { x: mirrorX ? (evacRoom.centerX - 2.0) : (evacRoom.centerX + 2.0), y: 0.5, z: evacRoom.centerZ, radius: 6.5 };
  map.interactives.push({
    id: nextId('horn'),
    kind: 'evac_horn',
    x: mirrorX ? (evacRoom.bounds.x2 - 3.0) : (evacRoom.bounds.x1 + 3.0),
    y: 1.2,
    z: evacRoom.centerZ,
    state: 'idle',
    progress: 0,
    segment: 3
  });

  // --- Конвертация grid walls (tile === 0) в объединённые AABB-стены для Rapier (чтобы физика работала быстро) ---
  // Только те стены, которые граничат с проходимой клеткой (8-связность), чтобы не плодить сотни невидимых коллайдеров
  const isNearFloor = (c, r) => {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const nc = c + dc, nr = r + dr;
        if (nc >= 0 && nc < GRID_COLS && nr >= 0 && nr < GRID_ROWS && tiles[tileIdx(nc, nr)] !== 0) return true;
      }
    }
    return false;
  };

  for (let r = 0; r < GRID_ROWS; r++) {
    let runStart = -1;
    for (let c = 0; c <= GRID_COLS; c++) {
      const isWall = c < GRID_COLS && tiles[tileIdx(c, r)] === 0 && isNearFloor(c, r);
      if (isWall && runStart === -1) {
        runStart = c;
      } else if (!isWall && runStart !== -1) {
        const runLen = c - runStart;
        const wx = ORIGIN_X + (runStart + runLen * 0.5) * CELL_SIZE;
        const wz = ORIGIN_Z + (r + 0.5) * CELL_SIZE;
        const isBridgeEdge = r >= (bridgeRoom.r1 - 1) && r <= (bridgeRoom.r2 + 1) && runStart >= (bridgeRoom.c1 - 1) && c <= (bridgeRoom.c2 + 2);
        const h = isBridgeEdge ? 1.4 : WALL_H;
        const mat = r < 8 ? 'stone' : r < 18 ? 'wood' : 'stone';
        map.walls.push({
          id: nextId('w'),
          x: wx,
          y: h * 0.5,
          z: wz,
          sx: runLen * CELL_SIZE,
          sy: h,
          sz: CELL_SIZE,
          mat,
          biome: r < 8 ? 'village' : r < 18 ? 'forest' : 'castle_port'
        });
        runStart = -1;
      }
    }
  }

  // --- Наполнение комнат: факелы, спавнеры, props, лут в safe rooms и side branches ---
  const allMelee = Object.keys(CONFIG.MELEE_WEAPONS);
  const allRanged = Object.keys(CONFIG.RANGED_WEAPONS);

  for (const room of map.rooms) {
    if (room.type === 'corridor') continue;
    const { x1, x2, z1, z2 } = room.bounds;
    const segIdx = room.segment ?? 0;

    // Факелы (2-4 на комнату по углам/стенам)
    if (room.type === 'safe') {
      map.torches.push(
        { x: x1 + 0.6, y: 2.6, z: z1 + 0.6, segment: segIdx, roomId: room.id },
        { x: x2 - 0.6, y: 2.6, z: z2 - 0.6, segment: segIdx, roomId: room.id }
      );
      // L3.4: Аптечка + сундук + золото в каждой safe room
      map.props.push(
        { id: nextId('medkit'), kind: 'medkit', x: room.centerX - 1.3, y: 0.35, z: room.centerZ, sx: 0.6, sy: 0.4, sz: 0.6, hp: 0, segment: segIdx, roomId: room.id },
        { id: nextId('gold'), kind: 'gold', x: room.centerX + 1.3, y: 0.3, z: room.centerZ, sx: 0.55, sy: 0.35, sz: 0.55, hp: 0, segment: segIdx, roomId: room.id }
      );
      map.weaponCaches.push({
        id: nextId('cache'),
        x: room.centerX,
        y: 0.7,
        z: room.centerZ - 1.2,
        melee: rng.pick(allMelee),
        ranged: rng.pick(allRanged),
        segment: segIdx,
        roomId: room.id
      });
      map.rescuePoints.push({ x: room.centerX, y: 1.1, z: room.centerZ, segment: segIdx, roomId: room.id });
    } else if (room.type === 'branch') {
      // L1.6: Тупик с лутом + 1-2 зомби-патруля
      map.torches.push({ x: room.centerX, y: 2.7, z: z1 + 0.7, segment: segIdx, roomId: room.id });
      map.weaponCaches.push({
        id: nextId('cache'),
        x: room.centerX,
        y: 0.7,
        z: room.centerZ,
        melee: rng.pick(allMelee),
        ranged: rng.pick(allRanged),
        segment: segIdx,
        roomId: room.id
      });
      map.props.push(
        { id: nextId('medkit'), kind: 'medkit', x: room.centerX - 1.2, y: 0.35, z: room.centerZ + 1.0, sx: 0.6, sy: 0.4, sz: 0.6, hp: 0, segment: segIdx, roomId: room.id },
        { id: nextId('gold'), kind: 'gold', x: room.centerX + 1.2, y: 0.3, z: room.centerZ + 1.0, sx: 0.55, sy: 0.35, sz: 0.55, hp: 0, segment: segIdx, roomId: room.id }
      );
      map.zombieSpawners.push({ x: room.centerX, y: 1.1, z: room.centerZ, segment: segIdx, roomId: room.id, patrol: true });
    } else {
      // Обычные комнаты, мост и evac
      const pad = 1.0;
      map.torches.push(
        { x: x1 + pad, y: 2.7, z: z1 + pad, segment: segIdx, roomId: room.id },
        { x: x2 - pad, y: 2.7, z: z2 - pad, segment: segIdx, roomId: room.id }
      );
      if (room.bounds.w >= 10 || room.bounds.h >= 10) {
        map.torches.push(
          { x: x2 - pad, y: 2.7, z: z1 + pad, segment: segIdx, roomId: room.id },
          { x: x1 + pad, y: 2.7, z: z2 - pad, segment: segIdx, roomId: room.id }
        );
      }

      if (room.id !== 'start') {
        map.zombieSpawners.push({ x: room.centerX, y: 1.1, z: room.centerZ, segment: segIdx, roomId: room.id });
      }

      // WHY: Подвесные жаровни в крупных залах — выстрел сбивает их на головы зомби, разливая огонь
      if (room.id === 'village_hall' || room.id === 'castle_hall' || room.id === 'port_yard') {
        map.props.push({
          id: nextId('brazier'), kind: 'brazier',
          x: room.centerX, y: WALL_H - 1.2, z: room.centerZ,
          sx: 1.1, sy: 0.7, sz: 1.1,
          hp: CONFIG.DESTRUCTIBLES.brazier.hp, segment: segIdx, roomId: room.id
        });
      }

      // Интерактивные физические бочки и ящики по углам комнаты (не перекрывают порталы)
      const corners = [
        { x: x1 + 1.5, z: z1 + 1.5 },
        { x: x2 - 1.5, z: z2 - 1.5 }
      ];
      for (const pt of corners) {
        const nearDoor = room.doors.some((d) => Math.hypot(d.x - pt.x, d.z - pt.z) < 2.6);
        if (nearDoor) continue;
        const rKind = rng.next();
        const kind = rKind < 0.35 ? 'powder_barrel' : rKind < 0.72 ? 'barrel' : 'crate';
        map.props.push({
          id: nextId(kind),
          kind,
          x: pt.x,
          y: 0.55,
          z: pt.z,
          sx: kind === 'crate' ? 1.1 : 0.9,
          sy: 1.1,
          sz: kind === 'crate' ? 1.1 : 0.9,
          hp: CONFIG.DESTRUCTIBLES[kind].hp,
          segment: segIdx,
          roomId: room.id
        });
      }
    }
  }

  // --- Производные map.segments (для обратной совместимости с footstep, checkpoint, HUD, audio) ---
  CONFIG.MAP.SEGMENTS.forEach((biome, segIdx) => {
    const segRooms = map.rooms.filter((r) => (r.segment ?? 0) === segIdx);
    const minZ = segRooms.length ? Math.min(...segRooms.map((r) => r.bounds.z1)) : segIdx * 15;
    const maxZ = segRooms.length ? Math.max(...segRooms.map((r) => r.bounds.z2)) : (segIdx + 1) * 15;
    const safeRoom = segRooms.find((r) => r.type === 'safe') || map.rooms.find((r) => r.checkpointIndex === segIdx);
    const spawnRoom = safeRoom || segRooms[0] || startRoom;
    map.segments.push({
      index: segIdx,
      biome,
      startZ: minZ,
      endZ: maxZ,
      safeStartZ: safeRoom ? safeRoom.bounds.z1 : maxZ - 4,
      safeEndZ: safeRoom ? safeRoom.bounds.z2 : maxZ,
      spawnX: spawnRoom.centerX,
      spawnZ: spawnRoom.centerZ,
      roomIds: segRooms.map((r) => r.id)
    });
  });

  return map;
}

// WHY: Режим «Арена (Волны)» — просторный средневековый зал 36x36 м с 4 жаровнями, лутом и 4 спавн-нишами
export function generateArenaMap(seed) {
  const rng = createRNG(seed);
  const COLS = 20, ROWS = 20, CELL = 2.0, OX = -20.0, OZ = 0.0, WH = 5.5;
  const tiles = new Uint8Array(COLS * ROWS);
  const idx = (c, r) => r * COLS + c;
  for (let r = 1; r < ROWS - 1; r++) {
    for (let c = 1; c < COLS - 1; c++) tiles[idx(c, r)] = 1;
  }
  // 4 внутренних каменных столба для тактического укрытия
  for (const [pc, pr] of [[5, 5], [14, 5], [5, 14], [14, 14]]) tiles[idx(pc, pr)] = 0;

  let idc = 1;
  const nid = (p) => `${p}_${idc++}`;
  const hall = {
    id: 'arena_hall', type: 'evac', biome: 'castle_port', segment: 3,
    c1: 1, r1: 1, c2: 18, r2: 18, w: 18, h: 18, cells: [], doors: [],
    centerX: 0, centerZ: 20,
    bounds: { x1: -18, x2: 18, z1: 2, z2: 38, w: 36, h: 36 }
  };

  const walls = [];
  for (let r = 0; r < ROWS; r++) {
    let rs = -1;
    for (let c = 0; c <= COLS; c++) {
      const isW = c < COLS && tiles[idx(c, r)] === 0;
      if (isW && rs === -1) rs = c;
      else if (!isW && rs !== -1) {
        const len = c - rs;
        walls.push({
          id: nid('w'), x: OX + (rs + len * 0.5) * CELL, y: WH * 0.5, z: OZ + (r + 0.5) * CELL,
          sx: len * CELL, sy: WH, sz: CELL, mat: 'stone', biome: 'castle_port'
        });
        rs = -1;
      }
    }
  }

  const props = [];
  // 4 подвесные жаровни + пороховые бочки + аптечки
  for (const [bx, bz] of [[-8, 12], [8, 12], [-8, 28], [8, 28]]) {
    props.push({ id: nid('brazier'), kind: 'brazier', x: bx, y: WH - 1.2, z: bz, sx: 1.1, sy: 0.7, sz: 1.1, hp: 15, segment: 3, roomId: 'arena_hall' });
  }
  for (const [px, pz, kind] of [[-14, 10, 'powder_barrel'], [14, 10, 'powder_barrel'], [-14, 30, 'barrel'], [14, 30, 'barrel'], [0, 8, 'medkit'], [0, 32, 'medkit']]) {
    props.push({ id: nid(kind), kind, x: px, y: kind === 'medkit' ? 0.35 : 0.55, z: pz, sx: 0.9, sy: kind === 'medkit' ? 0.4 : 1.1, sz: 0.9, hp: CONFIG.DESTRUCTIBLES[kind].hp, segment: 3, roomId: 'arena_hall' });
  }

  const allMelee = Object.keys(CONFIG.MELEE_WEAPONS);
  const allRanged = Object.keys(CONFIG.RANGED_WEAPONS);
  const map = {
    seed, isArena: true, totalLength: ROWS * CELL, wallHeight: WH,
    grid: { cols: COLS, rows: ROWS, cellSize: CELL, tiles: Array.from(tiles), originX: OX, originZ: OZ },
    rooms: [hall], portals: [], walls, doors: [], props,
    torches: [
      { x: -16, y: 2.8, z: 4, segment: 3 }, { x: 16, y: 2.8, z: 4, segment: 3 },
      { x: -16, y: 2.8, z: 36, segment: 3 }, { x: 16, y: 2.8, z: 36, segment: 3 },
      { x: -16, y: 2.8, z: 20, segment: 3 }, { x: 16, y: 2.8, z: 20, segment: 3 }
    ],
    interactives: [],
    weaponCaches: [
      { id: nid('cache'), x: -12, y: 0.7, z: 20, melee: rng.pick(allMelee), ranged: rng.pick(allRanged), segment: 3 },
      { id: nid('cache'), x: 12, y: 0.7, z: 20, melee: rng.pick(allMelee), ranged: rng.pick(allRanged), segment: 3 }
    ],
    playerSpawns: [
      { x: -2, y: 1.2, z: 18 }, { x: 2, y: 1.2, z: 18 },
      { x: -2, y: 1.2, z: 22 }, { x: 2, y: 1.2, z: 22 }
    ],
    rescuePoints: [{ x: 0, y: 1.1, z: 20, segment: 3 }],
    zombieSpawners: [
      { x: -15, y: 1.1, z: 5, segment: 3 }, { x: 15, y: 1.1, z: 5, segment: 3 },
      { x: -15, y: 1.1, z: 35, segment: 3 }, { x: 15, y: 1.1, z: 35, segment: 3 }
    ],
    evacZone: null, bridgeInfo: null,
    segments: [{ index: 0, biome: 'castle_port', startZ: 2, endZ: 38, safeStartZ: 38, safeEndZ: 38, spawnX: 0, spawnZ: 20, roomIds: ['arena_hall'] }]
  };
  return map;
}
