import * as THREE from 'three';

function makeProceduralSet(baseRGB, grain, lines) {
  const size = 256;
  const cColor = document.createElement('canvas');
  cColor.width = cColor.height = size;
  const ctx = cColor.getContext('2d');

  const cBump = document.createElement('canvas');
  cBump.width = cBump.height = size;
  const bCtx = cBump.getContext('2d');

  ctx.fillStyle = `rgb(${baseRGB[0]},${baseRGB[1]},${baseRGB[2]})`;
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < grain; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const w = 2 + Math.random() * 8;
    const h = 2 + Math.random() * 8;
    const delta = (Math.random() - 0.5) * 38;
    ctx.fillStyle = `rgb(${baseRGB[0] + delta},${baseRGB[1] + delta},${baseRGB[2] + delta})`;
    ctx.fillRect(x, y, w, h);
    const bv = 128 + delta * 1.5;
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.fillRect(x, y, w, h);
  }

  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  bCtx.strokeStyle = '#303030';
  ctx.lineWidth = 2;
  bCtx.lineWidth = 2;
  if (lines === 'brick') {
    for (let y = 0; y < size; y += 32) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y); ctx.stroke();
      bCtx.beginPath(); bCtx.moveTo(0, y); bCtx.lineTo(size, y); bCtx.stroke();
      const offset = (y / 32) % 2 === 0 ? 0 : 32;
      for (let x = offset; x < size; x += 64) {
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 32); ctx.stroke();
        bCtx.beginPath(); bCtx.moveTo(x, y); bCtx.lineTo(x, y + 32); bCtx.stroke();
      }
    }
  } else if (lines === 'plank') {
    for (let x = 0; x < size; x += 32) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, size); ctx.stroke();
      bCtx.beginPath(); bCtx.moveTo(x, 0); bCtx.lineTo(x, size); bCtx.stroke();
    }
  }

  const map = new THREE.CanvasTexture(cColor);
  const bumpMap = new THREE.CanvasTexture(cBump);
  map.wrapS = map.wrapT = bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  return { map, bumpMap };
}

export function createMaterialLibrary() {
  const stoneSet = makeProceduralSet([78, 82, 88], 1800, 'brick');
  const woodSet = makeProceduralSet([92, 64, 42], 1400, 'plank');
  const dirtSet = makeProceduralSet([54, 48, 42], 2400, 'none');
  const metalSet = makeProceduralSet([96, 102, 110], 900, 'none');

  dirtSet.map.repeat.set(22, 120);
  dirtSet.bumpMap.repeat.set(22, 120);

  return {
    stone: new THREE.MeshStandardMaterial({ map: stoneSet.map, bumpMap: stoneSet.bumpMap, bumpScale: 0.08, roughness: 0.88, metalness: 0.08 }),
    wood: new THREE.MeshStandardMaterial({ map: woodSet.map, bumpMap: woodSet.bumpMap, bumpScale: 0.06, roughness: 0.82, metalness: 0.04 }),
    dirt: new THREE.MeshStandardMaterial({ map: dirtSet.map, bumpMap: dirtSet.bumpMap, bumpScale: 0.05, roughness: 0.96, metalness: 0.0 }),
    metal: new THREE.MeshStandardMaterial({ map: metalSet.map, bumpMap: metalSet.bumpMap, bumpScale: 0.04, roughness: 0.42, metalness: 0.78 }),
    tree: new THREE.MeshStandardMaterial({ color: 0x3b2d22, roughness: 0.92 }),
    foliage: new THREE.MeshStandardMaterial({ color: 0x1e3324, roughness: 0.9 }),
    fire: new THREE.MeshBasicMaterial({ color: 0xff7722 }),
    oil: new THREE.MeshStandardMaterial({ color: 0x161412, roughness: 0.15, metalness: 0.25 })
  };
}
