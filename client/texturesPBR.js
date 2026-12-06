import * as THREE from 'three';

// WHY: 6 ключевых фотореалистичных PBR-наборов (Poly Haven 1K CC0) + процедурный flesh
export const PBR_MANIFEST = {
  stone: {
    label: 'Камень',
    diff: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/rocky_terrain_02/rocky_terrain_02_diff_1k.jpg',
    nor: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/rocky_terrain_02/rocky_terrain_02_nor_gl_1k.jpg',
    rough: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/rocky_terrain_02/rocky_terrain_02_rough_1k.jpg',
    ao: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/rocky_terrain_02/rocky_terrain_02_ao_1k.jpg',
    repeat: [3, 3]
  },
  wood: {
    label: 'Дерево',
    diff: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/weathered_planks/weathered_planks_diff_1k.jpg',
    nor: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/weathered_planks/weathered_planks_nor_gl_1k.jpg',
    rough: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/weathered_planks/weathered_planks_rough_1k.jpg',
    ao: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/weathered_planks/weathered_planks_ao_1k.jpg',
    repeat: [2, 2]
  },
  metal: {
    label: 'Металл',
    diff: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/metal_plate_02/metal_plate_02_diff_1k.jpg',
    nor: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/metal_plate_02/metal_plate_02_nor_gl_1k.jpg',
    rough: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/metal_plate_02/metal_plate_02_rough_1k.jpg',
    ao: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/metal_plate_02/metal_plate_02_ao_1k.jpg',
    repeat: [2, 2]
  },
  dirt: {
    label: 'Земля',
    diff: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/brown_mud_leaves_01/brown_mud_leaves_01_diff_1k.jpg',
    nor: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/brown_mud_leaves_01/brown_mud_leaves_01_nor_gl_1k.jpg',
    rough: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/brown_mud_leaves_01/brown_mud_leaves_01_rough_1k.jpg',
    ao: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/brown_mud_leaves_01/brown_mud_leaves_01_ao_1k.jpg',
    repeat: [4, 4]
  },
  leather: {
    label: 'Кожа',
    diff: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/leather_red_02/leather_red_02_diff_1k.jpg',
    nor: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/leather_red_02/leather_red_02_nor_gl_1k.jpg',
    rough: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/leather_red_02/leather_red_02_rough_1k.jpg',
    ao: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/leather_red_02/leather_red_02_ao_1k.jpg',
    repeat: [1, 1]
  },
  cloth: {
    label: 'Ткань',
    diff: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/fabric_pattern_07/fabric_pattern_07_diff_1k.jpg',
    nor: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/fabric_pattern_07/fabric_pattern_07_nor_gl_1k.jpg',
    rough: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/fabric_pattern_07/fabric_pattern_07_rough_1k.jpg',
    ao: null,
    repeat: [2, 2]
  },
  // WHY: Плоть нежити оставляем на улучшенном процедурном генераторе (без CDN)
  flesh: {
    label: 'Плоть',
    diff: null,
    nor: null,
    rough: null,
    ao: null,
    repeat: [1, 1]
  }
};

// WHY: Таймаут на загрузку одной CDN-текстуры (не hot path — вызывается только 1 раз при старте)
const LOAD_TIMEOUT_MS = 8000;

export class PBRTextureLoader {
  constructor(renderer) {
    this.loader = new THREE.TextureLoader();
    this.loader.setCrossOrigin('anonymous');
    this.maxAniso = Math.min(8, Math.max(1, renderer?.capabilities?.getMaxAnisotropy?.() || 4));
    this.cache = new Map();
    this.loadedCount = 0;
    this.failedKeys = [];
  }

  // WHY: Загружаем все наборы из PBR_MANIFEST с прогрессом; при недоступности CDN остаётся процедурный fallback
  async loadAll(onProgress) {
    const entries = Object.entries(PBR_MANIFEST).filter(([, spec]) => Boolean(spec.diff));
    const total = entries.length;
    let done = 0;

    if (onProgress) onProgress(0, total, 'Подключение к Poly Haven CDN...');

    await Promise.all(entries.map(async ([key, spec]) => {
      try {
        const maps = await this._loadMaterial(key, spec);
        if (maps) {
          this.cache.set(key, maps);
          this.loadedCount++;
        } else {
          this.failedKeys.push(key);
        }
      } catch (err) {
        console.warn(`[PBR] Fallback на процедурную текстуру для "${key}":`, err?.message || err);
        this.failedKeys.push(key);
      } finally {
        done++;
        if (onProgress) onProgress(done, total, spec.label || key);
      }
    }));

    return { loaded: this.loadedCount, total, failed: this.failedKeys };
  }

  _loadSingleTexture(url, isColor, repeat) {
    if (!url) return Promise.resolve(null);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (tex) => {
        if (settled) return;
        settled = true;
        resolve(tex);
      };

      // WHY: Защита от зависания стартового экрана при медленном/заблокированном CDN (только 1 раз при загрузке)
      const timer = globalThis.setTimeout(() => finish(null), LOAD_TIMEOUT_MS);

      this.loader.load(
        url,
        (tex) => {
          globalThis.clearTimeout(timer);
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          if (repeat) tex.repeat.set(repeat[0], repeat[1]);
          tex.anisotropy = this.maxAniso;
          tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          tex.needsUpdate = true;
          finish(tex);
        },
        undefined,
        () => {
          globalThis.clearTimeout(timer);
          finish(null);
        }
      );
    });
  }

  async _loadMaterial(key, spec) {
    const [map, normalMap, roughnessMap, aoMap] = await Promise.all([
      this._loadSingleTexture(spec.diff, true, spec.repeat),
      this._loadSingleTexture(spec.nor, false, spec.repeat),
      this._loadSingleTexture(spec.rough, false, spec.repeat),
      this._loadSingleTexture(spec.ao, false, spec.repeat)
    ]);

    // WHY: Если даже albedo не загрузился — не подменяем процедурный материал битым набором
    if (!map) {
      normalMap?.dispose();
      roughnessMap?.dispose();
      aoMap?.dispose();
      return null;
    }

    // WHY: В Three.js r164 aoMap по умолчанию использует uv1; channel=0 позволяет работать на обычных геометриях
    if (aoMap) aoMap.channel = 0;

    return { key, map, normalMap, roughnessMap, aoMap };
  }

  // WHY: Подменяет текстуры существующего MeshStandardMaterial in-place, сохраняя ссылки для пресетов качества
  applyToMaterial(mat, key, opts = {}) {
    if (!mat) return false;
    const maps = this.cache.get(key);
    if (!maps) return false;

    const repeat = opts.repeat;
    const useTex = (tex) => {
      if (!tex) return null;
      if (!repeat) return tex;
      const cloned = tex.clone();
      cloned.repeat.set(repeat[0], repeat[1]);
      cloned.needsUpdate = true;
      return cloned;
    };

    const nextMap = useTex(maps.map);
    const nextNor = useTex(maps.normalMap);
    const nextRough = useTex(maps.roughnessMap);
    const nextAo = useTex(maps.aoMap);

    mat.map = nextMap;
    if (nextNor) {
      mat.normalMap = nextNor;
      mat.userData._pbrNormalMap = nextNor;
      const ns = opts.normalScale ?? 0.8;
      if (mat.normalScale) mat.normalScale.set(ns, ns);
      else mat.normalScale = new THREE.Vector2(ns, ns);
    }
    if (nextRough) mat.roughnessMap = nextRough;
    if (nextAo) {
      mat.aoMap = nextAo;
      mat.aoMapIntensity = opts.aoMapIntensity ?? 0.55;
    }
    mat.userData._isPBR = true;
    mat.needsUpdate = true;
    return true;
  }
}
