import { CONFIG } from './config.js';
import { createRNG } from './rng.js';

export function generateMap(seed) {
  const rng = createRNG(seed);
  const segLen = CONFIG.MAP.SEGMENT_LENGTH;
  const safeLen = CONFIG.MAP.SAFE_ROOM_LENGTH;
  const halfW = CONFIG.MAP.CORRIDOR_HALF_WIDTH;

  const map = {
    seed,
    totalLength: CONFIG.MAP.SEGMENTS.length * (segLen + safeLen),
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
    evacZone: null
  };

  let idCounter = 1;
  const nextId = (prefix) => `${prefix}_${idCounter++}`;

  for (let i = 0; i < 4; i++) {
    map.playerSpawns.push({ x: (i - 1.5) * 2.2, y: 1.2, z: 4.0 });
  }

  let cursorZ = 0;

  CONFIG.MAP.SEGMENTS.forEach((biome, segIdx) => {
    const startZ = cursorZ;
    const endZ = startZ + segLen;
    const safeStartZ = endZ;
    const safeEndZ = safeStartZ + safeLen;

    map.segments.push({ index: segIdx, biome, startZ, endZ, safeStartZ, safeEndZ });

    const segHalfW = biome === 'bridge' ? 6.5 : halfW;
    const wallHeight = biome === 'bridge' ? 1.4 : 6.0;
    const wallMat = biome === 'forest' ? 'wood' : 'stone';

    map.walls.push(
      { id: nextId('w'), x: -segHalfW - 0.5, y: wallHeight / 2, z: (startZ + endZ) / 2, sx: 1, sy: wallHeight, sz: segLen, mat: wallMat, biome },
      { id: nextId('w'), x: segHalfW + 0.5, y: wallHeight / 2, z: (startZ + endZ) / 2, sx: 1, sy: wallHeight, sz: segLen, mat: wallMat, biome }
    );

    for (let z = startZ + 18; z < endZ - 10; z += 18) {
      map.zombieSpawners.push({ x: rng.range(-segHalfW + 2, segHalfW - 2), y: 1.1, z, segment: segIdx });
    }

    map.rescuePoints.push({ x: rng.range(-3, 3), y: 1.1, z: startZ + segLen * 0.55, segment: segIdx });

    for (let z = startZ + 8; z < endZ; z += 16) {
      const side = (Math.floor(z / 16) % 2 === 0) ? -1 : 1;
      map.torches.push({ x: side * (segHalfW - 0.6), y: 2.8, z, segment: segIdx });
    }

    if (biome === 'village') {
      for (let z = startZ + 16; z < endZ - 14; z += 22) {
        const side = rng.next() > 0.5 ? 1 : -1;
        const hx = side * (segHalfW - 4.5);
        map.walls.push({ id: nextId('house'), x: hx, y: 2.6, z, sx: 7.5, sy: 5.2, sz: 10, mat: 'wood', biome });
        const bx = -side * 3.5;
        map.walls.push({ id: nextId('bar'), x: -side * (segHalfW - 3), y: 1.8, z, sx: 5.5, sy: 3.6, sz: 0.7, mat: 'stone', biome });
        map.doors.push({
          id: nextId('door'), x: bx, y: 1.5, z, sx: 2.4, sy: 3.0, sz: 0.25,
          hp: CONFIG.DESTRUCTIBLES.door.hp, maxHp: CONFIG.DESTRUCTIBLES.door.hp, segment: segIdx
        });
      }
    } else if (biome === 'forest') {
      for (let i = 0; i < 24; i++) {
        const tx = rng.range(-segHalfW + 1.8, segHalfW - 1.8);
        const tz = rng.range(startZ + 8, endZ - 8);
        if (Math.abs(tx) < 2.2) continue;
        map.walls.push({ id: nextId('tree'), x: tx, y: 3.5, z: tz, sx: 1.3, sy: 7.0, sz: 1.3, mat: 'tree', biome });
      }
      map.doors.push({
        id: nextId('door'), x: 0, y: 1.5, z: startZ + segLen * 0.5,
        sx: 3.0, sy: 3.0, sz: 0.25,
        hp: CONFIG.DESTRUCTIBLES.door.hp, maxHp: CONFIG.DESTRUCTIBLES.door.hp, segment: segIdx
      });
    } else if (biome === 'bridge') {
      const bridgeZ = startZ + segLen * 0.52;
      map.interactives.push({
        id: nextId('drawbridge'), kind: 'drawbridge',
        x: 0, y: 0.2, z: bridgeZ,
        leverX: -segHalfW + 1.8, leverY: 1.1, leverZ: bridgeZ - 7.5,
        sx: segHalfW * 1.9, sy: 0.5, sz: 8.5,
        state: 'raised', progress: 0, segment: segIdx
      });
      for (let z = startZ + 18; z < endZ - 14; z += 26) {
        if (Math.abs(z - bridgeZ) < 12) continue;
        map.walls.push(
          { id: nextId('pillar'), x: -3.2, y: 2.2, z, sx: 1.6, sy: 4.4, sz: 1.6, mat: 'stone', biome },
          { id: nextId('pillar'), x: 3.2, y: 2.2, z, sx: 1.6, sy: 4.4, sz: 1.6, mat: 'stone', biome }
        );
      }
    } else if (biome === 'castle_port') {
      const gateZ = startZ + 38;
      map.walls.push(
        { id: nextId('cwall'), x: -8.5, y: 3.2, z: gateZ, sx: 11, sy: 6.4, sz: 1.4, mat: 'stone', biome },
        { id: nextId('cwall'), x: 8.5, y: 3.2, z: gateZ, sx: 11, sy: 6.4, sz: 1.4, mat: 'stone', biome }
      );
      map.doors.push({
        id: nextId('door'), x: 0, y: 1.8, z: gateZ,
        sx: 3.6, sy: 3.6, sz: 0.35, hp: 160, maxHp: 160, segment: segIdx
      });

      const evacZ = endZ - 12;
      map.evacZone = { x: 0, y: 0.5, z: evacZ, radius: 7.5 };
      map.interactives.push({
        id: nextId('horn'), kind: 'evac_horn',
        x: 0, y: 1.2, z: evacZ - 6, state: 'idle', progress: 0, segment: segIdx
      });
    }

    // WHY: Сценарная расстановка props (Пакет E.3) вместо случайного разброса — мир читается обжитым и не блокирует проход
    const isBlocked = (x, z, r = 1.0, allowCenter = false) => {
      if (!allowCenter && Math.abs(x) < 2.2) return true;
      if (biome === 'bridge' && Math.abs(z - (startZ + segLen * 0.52)) < 9.5) return true;
      for (const w of map.walls) {
        if (Math.abs(x - w.x) < w.sx * 0.5 + r && Math.abs(z - w.z) < w.sz * 0.5 + r) return true;
      }
      for (const d of map.doors) {
        if (Math.abs(x - d.x) < d.sx * 0.5 + r + 0.6 && Math.abs(z - d.z) < d.sz * 0.5 + r + 1.2) return true;
      }
      for (const pr of map.props) {
        if (Math.hypot(x - pr.x, z - pr.z) < (pr.sx * 0.5 + r)) return true;
      }
      return false;
    };

    const addProp = (kind, x, y, z, sx, sy, sz, scenario, subkind = kind) => {
      map.props.push({
        id: nextId(kind), kind, subkind, scenario, x, y, z, sx, sy, sz,
        hp: CONFIG.DESTRUCTIBLES[kind].hp, segment: segIdx
      });
    };

    const scenariosByBiome = {
      village:     ['stack_corner', 'table_scatter', 'firewood_pile', 'barrel_wall', 'debris_entrance'],
      forest:      ['debris_entrance', 'firewood_pile', 'barrel_wall', 'stack_corner'],
      bridge:      ['barrel_wall', 'debris_entrance', 'stack_corner'],
      castle_port: ['stack_corner', 'barrel_wall', 'table_scatter', 'firewood_pile', 'debris_entrance']
    };
    const scenarios = scenariosByBiome[biome] || ['stack_corner', 'barrel_wall'];

    scenarios.forEach((scenario, sIdx) => {
      const side = (sIdx % 2 === 0 ? -1 : 1);
      const baseZ = startZ + 14 + ((sIdx + 0.5) / scenarios.length) * (segLen - 28);
      const wallX = side * (segHalfW - 1.6);

      if (scenario === 'stack_corner') {
        if (isBlocked(wallX, baseZ, 1.3)) return;
        addProp('barrel', wallX, 0.55, baseZ, 0.95, 1.1, 0.95, scenario);
        addProp(rng.next() < 0.35 ? 'powder_barrel' : 'barrel', wallX - side * 0.95, 0.55, baseZ + 0.2, 0.95, 1.1, 0.95, scenario);
        addProp('barrel', wallX - side * 0.25, 0.55, baseZ - 0.95, 0.95, 1.1, 0.95, scenario);
      } else if (scenario === 'barrel_wall') {
        if (isBlocked(wallX, baseZ, 0.9)) return;
        addProp(rng.next() < 0.4 ? 'powder_barrel' : 'barrel', wallX, 0.55, baseZ, 1.0, 1.1, 1.0, scenario);
      } else if (scenario === 'debris_entrance') {
        const ex = side * Math.min(segHalfW - 2.2, 3.4);
        const ez = startZ + 11 + sIdx * 2.5;
        if (isBlocked(ex, ez, 1.2, true)) return;
        addProp('crate', ex, 0.55, ez, 1.35, 1.05, 0.95, scenario, 'cart');
        addProp('fence', ex - side * 1.1, 0.55, ez + 0.6, 1.8, 0.95, 0.3, scenario, 'debris');
      } else if (scenario === 'table_scatter') {
        const tx = side * (segHalfW - 2.6);
        if (isBlocked(tx, baseZ, 1.4)) return;
        addProp('crate', tx, 0.45, baseZ, 1.8, 0.9, 1.1, scenario, 'table');
        // Мелкие props на столе: 3 кружки/свечи + 1 кувшин
        addProp('barrel', tx - 0.45, 1.02, baseZ - 0.2, 0.18, 0.24, 0.18, scenario, 'mug');
        addProp('barrel', tx + 0.35, 1.02, baseZ + 0.15, 0.16, 0.22, 0.16, scenario, 'mug');
        addProp('barrel', tx + 0.05, 1.06, baseZ - 0.25, 0.12, 0.28, 0.12, scenario, 'candle');
        addProp('barrel', tx - 0.1, 1.1, baseZ + 0.2, 0.28, 0.38, 0.28, scenario, 'pitcher');
      } else if (scenario === 'firewood_pile') {
        const fx = side * (segHalfW - 1.9);
        if (isBlocked(fx, baseZ, 1.1)) return;
        for (let k = 0; k < 3; k++) {
          addProp('barrel', fx - side * (k * 0.28), 0.2 + (k === 2 ? 0.22 : 0), baseZ + (k - 1) * 0.22, 0.26, 0.85, 0.26, scenario, 'firewood');
        }
      }
    });

    const allMelee = Object.keys(CONFIG.MELEE_WEAPONS);
    const allRanged = Object.keys(CONFIG.RANGED_WEAPONS);
    map.weaponCaches.push({
      id: nextId('cache'), x: rng.range(-segHalfW + 3, segHalfW - 3), y: 0.7, z: startZ + segLen * 0.45,
      melee: rng.pick(allMelee), ranged: rng.pick(allRanged), segment: segIdx
    });

    if (segIdx < CONFIG.MAP.SEGMENTS.length - 1) {
      const srHalfW = 6.5;
      map.walls.push(
        { id: nextId('srw'), x: -srHalfW - 0.5, y: 2.5, z: (safeStartZ + safeEndZ) / 2, sx: 1, sy: 5, sz: safeLen, mat: 'stone', biome: 'safe' },
        { id: nextId('srw'), x: srHalfW + 0.5, y: 2.5, z: (safeStartZ + safeEndZ) / 2, sx: 1, sy: 5, sz: safeLen, mat: 'stone', biome: 'safe' },
        { id: nextId('srw'), x: -4.2, y: 2.5, z: safeStartZ, sx: 4.8, sy: 5, sz: 0.8, mat: 'stone', biome: 'safe' },
        { id: nextId('srw'), x: 4.2, y: 2.5, z: safeStartZ, sx: 4.8, sy: 5, sz: 0.8, mat: 'stone', biome: 'safe' },
        { id: nextId('srw'), x: -4.2, y: 2.5, z: safeEndZ, sx: 4.8, sy: 5, sz: 0.8, mat: 'stone', biome: 'safe' },
        { id: nextId('srw'), x: 4.2, y: 2.5, z: safeEndZ, sx: 4.8, sy: 5, sz: 0.8, mat: 'stone', biome: 'safe' }
      );
      map.torches.push(
        { x: -srHalfW + 0.7, y: 2.6, z: safeStartZ + safeLen * 0.5, segment: segIdx },
        { x: srHalfW - 0.7, y: 2.6, z: safeStartZ + safeLen * 0.5, segment: segIdx }
      );
      map.interactives.push({
        id: nextId('saferoom'), kind: 'safe_room_gate',
        x: 0, y: 1.8, z: safeStartZ, exitZ: safeEndZ,
        sx: 3.6, sy: 3.6, sz: 0.4, state: 'open', progress: 0, segment: segIdx
      });
    }

    cursorZ = safeEndZ;
  });

  map.walls.push(
    { id: nextId('bound'), x: 0, y: 3, z: -2, sx: halfW * 2 + 2, sy: 6, sz: 1, mat: 'stone', biome: 'village' },
    { id: nextId('bound'), x: 0, y: 3, z: cursorZ + 4, sx: halfW * 2 + 2, sy: 6, sz: 1, mat: 'stone', biome: 'castle_port' }
  );

  return map;
}
