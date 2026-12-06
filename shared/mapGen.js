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

    const propCount = biome === 'bridge' ? 10 : 16;
    for (let i = 0; i < propCount; i++) {
      const kind = rng.pick(['barrel', 'powder_barrel', 'crate', 'fence']);
      const px = rng.range(-segHalfW + 2.2, segHalfW - 2.2);
      const pz = rng.range(startZ + 10, endZ - 10);
      if (biome === 'bridge' && Math.abs(pz - (startZ + segLen * 0.52)) < 9) continue;
      map.props.push({
        id: nextId(kind), kind, x: px,
        y: (kind === 'barrel' || kind === 'powder_barrel') ? 0.65 : kind === 'crate' ? 0.6 : 0.75, z: pz,
        sx: kind === 'fence' ? 2.6 : 1.0, sy: kind === 'fence' ? 1.3 : 1.1, sz: kind === 'fence' ? 0.3 : 1.0,
        hp: CONFIG.DESTRUCTIBLES[kind].hp, segment: segIdx
      });
    }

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
