/**
 * Parcel Point Simulator — система защитного наполнителя посылок (js/systems/filler.js).
 * Создаёт три вида защитного наполнителя (пузырчатая плёнка, бумажный наполнитель, воздушные пакеты)
 * с лёгкими 3D-моделями на Three.js 0.174.0, проверяет их размещение в коробке
 * и контролирует обязательную защиту хрупких товаров и электроники.
 */

import * as THREE from 'three';
import {PRODUCT_CATEGORIES} from './orders.js';
import {getParcelInnerDimensions} from './parcels.js';

export const FILLER_TYPES = Object.freeze({
  BUBBLE_WRAP: 'bubble_wrap',
  KRAFT_PAPER: 'kraft_paper',
  AIR_PILLOWS: 'air_pillows',
});

const VALID_FILLER_TYPES = new Set(Object.values(FILLER_TYPES));

const FILLER_DEFINITIONS = Object.freeze({
  [FILLER_TYPES.BUBBLE_WRAP]: Object.freeze({
    type: FILLER_TYPES.BUBBLE_WRAP,
    name: 'Пузырчатая плёнка',
    shortName: 'Плёнка',
    description: 'Для электроники и хрупких предметов',
    width: 0.17,
    height: 0.022,
    depth: 0.14,
    weight: 0.02,
    protectsFragile: true,
    protectsElectronics: true,
    fillsVoid: false,
    absorbsShock: true,
  }),
  [FILLER_TYPES.KRAFT_PAPER]: Object.freeze({
    type: FILLER_TYPES.KRAFT_PAPER,
    name: 'Бумажный наполнитель',
    shortName: 'Бумага',
    description: 'Для заполнения свободного пространства',
    width: 0.14,
    height: 0.042,
    depth: 0.12,
    weight: 0.03,
    protectsFragile: false,
    protectsElectronics: false,
    fillsVoid: true,
    absorbsShock: true,
  }),
  [FILLER_TYPES.AIR_PILLOWS]: Object.freeze({
    type: FILLER_TYPES.AIR_PILLOWS,
    name: 'Воздушные пакеты',
    shortName: 'Пакеты',
    description: 'Для защиты товаров от ударов',
    width: 0.15,
    height: 0.048,
    depth: 0.1,
    weight: 0.01,
    protectsFragile: false,
    protectsElectronics: true,
    fillsVoid: true,
    absorbsShock: true,
  }),
});

const PROXIMITY_PROTECTION_GAP_M = 0.13;

const fillerState = {
  idCounter: 0,
  fillers: [],
  fillersById: new Map(),
};

function roundTwo(value) {
  return Math.round(value * 100) / 100;
}

function roundThree(value) {
  return Math.round(value * 1000) / 1000;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function createUniqueFillerId() {
  fillerState.idCounter += 1;
  const suffix = Math.random().toString(36).slice(2, 6);
  return `filler_${Date.now().toString(36)}_${fillerState.idCounter}_${suffix}`;
}

function normalizeFillerType(type) {
  return VALID_FILLER_TYPES.has(type) ? type : FILLER_TYPES.BUBBLE_WRAP;
}

/**
 * Создаёт лёгкий трекер геометрий, материалов и текстур Three.js для последующего освобождения.
 */
function createResourceTracker() {
  const disposables = {
    geometries: [],
    materials: [],
    textures: [],
  };

  const trackGeo = (geo) => {
    disposables.geometries.push(geo);
    return geo;
  };
  const trackMat = (mat) => {
    disposables.materials.push(mat);
    return mat;
  };
  const trackTex = (tex) => {
    disposables.textures.push(tex);
    return tex;
  };

  return {disposables, trackGeo, trackMat, trackTex};
}

/**
 * Создаёт лёгкую процедурную текстуру сетки пузырьков для пузырчатой плёнки.
 * @param {ReturnType<typeof createResourceTracker>} tracker
 * @returns {THREE.CanvasTexture}
 */
function createBubbleSheetTexture(tracker) {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#cbeafe';
    ctx.fillRect(0, 0, size, size);

    const step = 16;
    for (let y = step / 2; y < size; y += step) {
      for (let x = step / 2; x < size; x += step) {
        const offsetX = ((y / step) % 2) * 4;
        const cx = (x + offsetX) % size;
        ctx.beginPath();
        ctx.arc(cx, y, 5.2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.58)';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.72)';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx - 1.6, y - 1.6, 1.6, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.fill();
      }
    }
  }

  const tex = tracker.trackTex(new THREE.CanvasTexture(canvas));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

/**
 * Собирает 3D-модель пузырчатой плёнки (прозрачный лист + выпуклые пузырьки).
 */
function buildBubbleWrapModel(group, spec, tracker) {
  const {width: w, height: h, depth: d} = spec;
  const bubbleTex = createBubbleSheetTexture(tracker);

  const filmMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xdbeafe,
      map: bubbleTex,
      transparent: true,
      opacity: 0.62,
      roughness: 0.18,
      metalness: 0.08,
      depthWrite: false,
    }),
  );

  const domeMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf0f9ff,
      transparent: true,
      opacity: 0.72,
      roughness: 0.12,
      metalness: 0.12,
      depthWrite: false,
    }),
  );

  const sheetH = Math.max(0.005, h * 0.36);
  const sheetGeo = tracker.trackGeo(new THREE.BoxGeometry(w, sheetH, d));
  const sheetMesh = new THREE.Mesh(sheetGeo, filmMat);
  sheetMesh.position.set(0, sheetH / 2, 0);
  sheetMesh.castShadow = false;
  sheetMesh.receiveShadow = true;
  group.add(sheetMesh);

  // Лёгкий массив выпуклых пузырьков (общая геометрия и материал для экономии GPU на Android)
  const cols = 4;
  const rows = 3;
  const bubbleRadius = Math.min(w / (cols * 2.4), d / (rows * 2.4));
  const bubbleGeo = tracker.trackGeo(new THREE.SphereGeometry(bubbleRadius, 8, 6));
  const domeHeight = h - sheetH;

  for (let r = 0; r < rows; r += 1) {
    const tz = rows > 1 ? r / (rows - 1) - 0.5 : 0;
    for (let c = 0; c < cols; c += 1) {
      const tx = cols > 1 ? c / (cols - 1) - 0.5 : 0;
      const stagger = (r % 2 === 1 ? 0.006 : -0.006);
      const bx = clamp(tx * (w - bubbleRadius * 2.6) + stagger, -w * 0.43, w * 0.43);
      const bz = tz * (d - bubbleRadius * 2.6);

      const dome = new THREE.Mesh(bubbleGeo, domeMat);
      dome.scale.set(1, domeHeight / bubbleRadius, 1);
      dome.position.set(bx, sheetH + domeHeight * 0.32, bz);
      dome.castShadow = false;
      dome.receiveShadow = false;
      group.add(dome);
    }
  }
}

/**
 * Собирает 3D-модель бумажного наполнителя (несколько скомканных крафт-элементов).
 */
function buildKraftPaperModel(group, spec, tracker) {
  const {width: w, height: h, depth: d} = spec;

  const kraftLightMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc9a06e,
      roughness: 0.94,
      metalness: 0.01,
      flatShading: true,
    }),
  );

  const kraftDarkMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xb18352,
      roughness: 0.96,
      metalness: 0.01,
      flatShading: true,
    }),
  );

  // Небольшие скомканные комки крафт-бумаги (low-poly додекаэдры с разными наклонами)
  const crumpleGeo = tracker.trackGeo(new THREE.DodecahedronGeometry(0.024, 0));
  const placements = [
    {x: -w * 0.27, z: -d * 0.2, sx: 1.25, sy: 0.72, sz: 1.1, ry: 0.3, rx: 0.2, mat: kraftLightMat},
    {x: 0.0, z: -d * 0.22, sx: 1.35, sy: 0.78, sz: 1.05, ry: 1.1, rx: -0.25, mat: kraftDarkMat},
    {x: w * 0.26, z: -d * 0.14, sx: 1.18, sy: 0.7, sz: 1.15, ry: 2.0, rx: 0.15, mat: kraftLightMat},
    {x: -w * 0.22, z: d * 0.2, sx: 1.2, sy: 0.74, sz: 1.2, ry: 0.85, rx: -0.18, mat: kraftDarkMat},
    {x: w * 0.06, z: d * 0.18, sx: 1.3, sy: 0.8, sz: 1.15, ry: 1.75, rx: 0.28, mat: kraftLightMat},
    {x: w * 0.28, z: d * 0.22, sx: 1.1, sy: 0.68, sz: 1.08, ry: 2.6, rx: -0.22, mat: kraftDarkMat},
  ];

  for (const p of placements) {
    const chunk = new THREE.Mesh(crumpleGeo, p.mat);
    const radiusY = 0.024 * p.sy;
    chunk.scale.set(p.sx, p.sy, p.sz);
    chunk.position.set(p.x, Math.min(h * 0.48, radiusY), p.z);
    chunk.rotation.set(p.rx, p.ry, p.rx * 0.5);
    chunk.castShadow = true;
    chunk.receiveShadow = true;
    group.add(chunk);
  }

  // Тонкая смятая бумажная лента-подложка, объединяющая элементы в единый модуль
  const stripGeo = tracker.trackGeo(new THREE.BoxGeometry(w * 0.86, 0.006, d * 0.68));
  const stripMesh = new THREE.Mesh(stripGeo, kraftDarkMat);
  stripMesh.position.set(0, 0.004, 0);
  stripMesh.rotation.y = 0.08;
  stripMesh.castShadow = false;
  stripMesh.receiveShadow = true;
  group.add(stripMesh);
}

/**
 * Собирает 3D-модель воздушных пакетов (лента из 2 прозрачных надувных подушек).
 */
function buildAirPillowsModel(group, spec, tracker) {
  const {width: w, height: h, depth: d} = spec;

  const airMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.54,
      roughness: 0.12,
      metalness: 0.08,
      depthWrite: false,
    }),
  );

  const seamMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      transparent: true,
      opacity: 0.82,
      roughness: 0.35,
      metalness: 0.05,
    }),
  );

  const pillowCount = 2;
  const pillowW = (w - 0.012) / pillowCount;
  const pillowGeo = tracker.trackGeo(new THREE.SphereGeometry(0.5, 12, 8));
  const seamGeo = tracker.trackGeo(new THREE.BoxGeometry(0.008, 0.005, d * 0.88));

  for (let i = 0; i < pillowCount; i += 1) {
    const px = -w / 2 + pillowW * (i + 0.5) + 0.006 * i;
    const pillow = new THREE.Mesh(pillowGeo, airMat);
    pillow.scale.set(pillowW * 0.94, h, d * 0.96);
    pillow.position.set(px, h / 2, 0);
    pillow.castShadow = false;
    pillow.receiveShadow = true;
    group.add(pillow);
  }

  // Сварные швы по краям и посередине между подушками
  const seamPositions = [-w / 2 + 0.004, 0, w / 2 - 0.004];
  for (const sx of seamPositions) {
    const seam = new THREE.Mesh(seamGeo, seamMat);
    seam.position.set(sx, h * 0.42, 0);
    seam.castShadow = false;
    seam.receiveShadow = false;
    group.add(seam);
  }
}

/**
 * Создаёт 3D-модель защитного наполнителя средствами Three.js 0.174.0 (дно модели на y = 0).
 *
 * @param {object} [fillerOrOptions]
 * @param {'bubble_wrap' | 'kraft_paper' | 'air_pillows'} [fillerOrOptions.type='bubble_wrap']
 * @param {string} [fillerOrOptions.id]
 * @param {string} [fillerOrOptions.name]
 * @returns {THREE.Group}
 */
export function createFillerModel(fillerOrOptions = {}) {
  const type = normalizeFillerType(fillerOrOptions.type);
  const def = FILLER_DEFINITIONS[type];
  const spec = {
    id: String(fillerOrOptions.id || 'preview_filler'),
    type,
    name: String(fillerOrOptions.name || def.name),
    width: Number.isFinite(fillerOrOptions.width) && fillerOrOptions.width > 0 ? fillerOrOptions.width : def.width,
    height: Number.isFinite(fillerOrOptions.height) && fillerOrOptions.height > 0 ? fillerOrOptions.height : def.height,
    depth: Number.isFinite(fillerOrOptions.depth) && fillerOrOptions.depth > 0 ? fillerOrOptions.depth : def.depth,
  };

  const tracker = createResourceTracker();
  const group = new THREE.Group();
  group.name = `Filler_${spec.id}`;

  switch (type) {
    case FILLER_TYPES.KRAFT_PAPER:
      buildKraftPaperModel(group, spec, tracker);
      break;
    case FILLER_TYPES.AIR_PILLOWS:
      buildAirPillowsModel(group, spec, tracker);
      break;
    case FILLER_TYPES.BUBBLE_WRAP:
    default:
      buildBubbleWrapModel(group, spec, tracker);
      break;
  }

  group.userData.type = 'filler';
  group.userData.fillerId = spec.id;
  group.userData.fillerType = type;
  group.userData.label = spec.name;
  group.userData.interactive = true;
  group.userData._disposables = tracker.disposables;

  group.traverse((child) => {
    if (child !== group && child.isMesh) {
      child.userData.type = 'filler';
      child.userData.fillerId = spec.id;
      child.userData.fillerType = type;
      child.userData.label = spec.name;
      child.userData.interactive = true;
      child.userData.rootGroup = group;
    }
  });

  return group;
}

/**
 * Создаёт экземпляр защитного наполнителя с 3D-моделью и параметрами размещения.
 *
 * @param {object} [options]
 * @param {'bubble_wrap' | 'kraft_paper' | 'air_pillows'} [options.type='bubble_wrap']
 * @param {string | null} [options.orderId=null]
 * @param {string | null} [options.parcelId=null]
 * @param {THREE.Object3D | null} [options.scene=null]
 * @param {{ x?: number, y?: number, z?: number } | null} [options.position=null]
 * @returns {object}
 */
export function createFiller(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const type = normalizeFillerType(opts.type);
  const def = FILLER_DEFINITIONS[type];
  const id =
    typeof opts.id === 'string' && opts.id.trim().length > 0 && !fillerState.fillersById.has(opts.id.trim())
      ? opts.id.trim()
      : createUniqueFillerId();

  const width = Number.isFinite(opts.width) && opts.width > 0 ? roundThree(opts.width) : def.width;
  const height = Number.isFinite(opts.height) && opts.height > 0 ? roundThree(opts.height) : def.height;
  const depth = Number.isFinite(opts.depth) && opts.depth > 0 ? roundThree(opts.depth) : def.depth;
  const weight = Number.isFinite(opts.weight) && opts.weight >= 0 ? roundTwo(opts.weight) : def.weight;

  const model = createFillerModel({
    id,
    type,
    name: def.name,
    width,
    height,
    depth,
  });

  const filler = {
    id,
    type,
    name: def.name,
    shortName: def.shortName,
    description: def.description,
    width,
    height,
    depth,
    dimensions: {width, height, depth},
    weight,
    protectsFragile: def.protectsFragile,
    protectsElectronics: def.protectsElectronics,
    fillsVoid: def.fillsVoid,
    absorbsShock: def.absorbsShock,
    orderId: typeof opts.orderId === 'string' ? opts.orderId : null,
    parcelId: typeof opts.parcelId === 'string' ? opts.parcelId : null,
    placed: Boolean(opts.placed),
    placementZone: 'staged', // 'staged' | 'floor' | 'over_product' | 'stacked_filler'
    rotationStep: 0,
    rotationY: 0,
    homePosition: null,
    model,
  };

  if (opts.position && typeof opts.position === 'object') {
    model.position.set(
      Number(opts.position.x) || 0,
      Number(opts.position.y) || 0,
      Number(opts.position.z) || 0,
    );
  }

  const targetContainer = opts.scene || opts.parent || null;
  if (targetContainer && targetContainer.isObject3D) {
    targetContainer.add(model);
  }

  fillerState.fillers.push(filler);
  fillerState.fillersById.set(filler.id, filler);

  return filler;
}

/**
 * Возвращает наполнитель по ID.
 * @param {string} fillerId
 * @returns {object | null}
 */
export function getFillerById(fillerId) {
  if (typeof fillerId !== 'string' || !fillerId.trim()) {
    return null;
  }
  return fillerState.fillersById.get(fillerId.trim()) || null;
}

/**
 * Возвращает список всех активных наполнителей (с опциональным фильтром).
 * @param {{ parcelId?: string, orderId?: string, type?: string, placed?: boolean } | null} [filter]
 * @returns {Array<object>}
 */
export function getAllFillers(filter = null) {
  if (!filter || typeof filter !== 'object') {
    return [...fillerState.fillers];
  }

  return fillerState.fillers.filter((filler) => {
    if (filter.parcelId && filler.parcelId !== filter.parcelId) {
      return false;
    }
    if (filter.orderId && filler.orderId !== filter.orderId) {
      return false;
    }
    if (filter.type && filler.type !== filter.type) {
      return false;
    }
    if (typeof filter.placed === 'boolean' && filler.placed !== filter.placed) {
      return false;
    }
    return true;
  });
}

/**
 * Удаляет наполнитель по ссылке или ID и освобождает ресурсы Three.js.
 * @param {object | string} fillerOrId
 * @returns {boolean}
 */
export function removeFiller(fillerOrId) {
  const id =
    typeof fillerOrId === 'string'
      ? fillerOrId.trim()
      : fillerOrId && typeof fillerOrId === 'object'
        ? fillerOrId.id
        : '';

  if (!id) {
    return false;
  }

  const filler = fillerState.fillersById.get(id);
  if (!filler) {
    return false;
  }

  if (filler.model) {
    if (filler.model.parent) {
      filler.model.parent.remove(filler.model);
    }

    const disposables = filler.model.userData?._disposables;
    if (disposables) {
      for (const geo of disposables.geometries) {
        geo.dispose();
      }
      for (const mat of disposables.materials) {
        mat.dispose();
      }
      for (const tex of disposables.textures) {
        tex.dispose();
      }
      disposables.geometries.length = 0;
      disposables.materials.length = 0;
      disposables.textures.length = 0;
    }
  }

  fillerState.fillersById.delete(id);
  const idx = fillerState.fillers.findIndex((f) => f.id === id);
  if (idx !== -1) {
    fillerState.fillers.splice(idx, 1);
  }

  return true;
}

/**
 * Удаляет все наполнители, привязанные к указанной коробке.
 * @param {string} parcelId
 */
export function clearFillersForParcel(parcelId) {
  if (typeof parcelId !== 'string' || !parcelId.trim()) {
    return;
  }
  const ids = fillerState.fillers
    .filter((f) => f.parcelId === parcelId.trim())
    .map((f) => f.id);
  for (const id of ids) {
    removeFiller(id);
  }
}

/**
 * Удаляет все активные наполнители.
 */
export function clearAllFillers() {
  const ids = fillerState.fillers.map((f) => f.id);
  for (const id of ids) {
    removeFiller(id);
  }
}

/**
 * Возвращает список определений всех видов защитного наполнителя.
 */
export function getFillerDefinitions() {
  return Object.values(FILLER_DEFINITIONS).map((def) => ({...def}));
}

/**
 * Возвращает эффективные размеры наполнителя с учётом поворота на 90°.
 * @param {object} filler
 * @returns {{ width: number, height: number, depth: number }}
 */
export function getEffectiveFillerDimensions(filler) {
  const rotStep = ((filler?.rotationStep || 0) % 4 + 4) % 4;
  const swapXZ = rotStep % 2 === 1;
  return {
    width: swapXZ ? filler.depth : filler.width,
    height: filler.height,
    depth: swapXZ ? filler.width : filler.depth,
  };
}

function getEffectiveProductBoundsXZ(product) {
  const rotStep = ((product.packingData?.rotationStep || 0) % 4 + 4) % 4;
  const swapXZ = rotStep % 2 === 1;
  const w = swapXZ ? product.depth : product.width;
  const d = swapXZ ? product.width : product.depth;
  const px = product.model.position.x;
  const pz = product.model.position.z;
  return {
    minX: px - w / 2,
    maxX: px + w / 2,
    minZ: pz - d / 2,
    maxZ: pz + d / 2,
    width: w,
    depth: d,
    height: product.height,
    y: product.model.position.y,
  };
}

function resolveParcelInnerBounds(parcel, providedBounds = null) {
  if (providedBounds) {
    return providedBounds;
  }
  const inner = getParcelInnerDimensions(parcel);
  const yaw = parcel.model ? parcel.model.rotation.y : 0;
  const swapXZ = Math.abs(Math.sin(yaw)) > 0.707;
  const spanX = swapXZ ? inner.depth : inner.width;
  const spanZ = swapXZ ? inner.width : inner.depth;
  const cx = parcel.model ? parcel.model.position.x : 0;
  const cz = parcel.model ? parcel.model.position.z : 0;
  const floorY = (parcel.model ? parcel.model.position.y : 0) + inner.floorY;

  return {
    centerX: cx,
    centerZ: cz,
    spanX,
    spanZ,
    innerHeight: inner.height,
    floorY,
    minX: cx - spanX / 2,
    maxX: cx + spanX / 2,
    minZ: cz - spanZ / 2,
    maxZ: cz + spanZ / 2,
    maxY: floorY + inner.height,
  };
}

/**
 * Вычисляет минимальный горизонтальный зазор между двумя прямоугольниками на плоскости XZ.
 * Возвращает 0, если прямоугольники пересекаются.
 */
function rectGapXZ(a, b) {
  const dx = Math.max(0, b.minX - a.maxX, a.minX - b.maxX);
  const dz = Math.max(0, b.minZ - a.maxZ, a.minZ - b.maxZ);
  return Math.hypot(dx, dz);
}

/**
 * Проверяет корректность размещения защитного наполнителя в открытой коробке
 * (рядом с товарами на дне или поверх уже уложенных товаров/слоёв).
 *
 * @param {object} params
 * @param {object} params.filler
 * @param {object} params.parcel
 * @param {number} params.worldX
 * @param {number} params.worldZ
 * @param {object | null} [params.parcelBounds]
 * @param {Array<object>} [params.products]
 * @param {Array<object>} [params.existingFillers]
 * @param {number} [params.currentWeight=0] - Текущий вес товаров и остальных размещённых наполнителей.
 */
export function validateFillerPlacement({
  filler,
  parcel,
  worldX,
  worldZ,
  parcelBounds = null,
  products = [],
  existingFillers = [],
  currentWeight = 0,
}) {
  const effDims = getEffectiveFillerDimensions(filler);

  if (!parcel) {
    return {
      valid: false,
      reason: 'Коробка не найдена на столе',
      snappedX: worldX,
      snappedY: 0,
      snappedZ: worldZ,
      effDims,
      placementZone: 'staged',
    };
  }

  const bounds = resolveParcelInnerBounds(parcel, parcelBounds);
  const halfW = effDims.width / 2;
  const halfD = effDims.depth / 2;
  const wallTolerance = 0.005;

  const minAllowedX = bounds.minX + halfW - wallTolerance;
  const maxAllowedX = bounds.maxX - halfW + wallTolerance;
  const minAllowedZ = bounds.minZ + halfD - wallTolerance;
  const maxAllowedZ = bounds.maxZ - halfD + wallTolerance;

  if (minAllowedX > maxAllowedX || minAllowedZ > maxAllowedZ) {
    return {
      valid: false,
      reason: 'Наполнитель не помещается в коробку — поверните на 90°',
      snappedX: bounds.centerX,
      snappedY: bounds.floorY,
      snappedZ: bounds.centerZ,
      effDims,
      placementZone: 'staged',
    };
  }

  if (
    worldX < minAllowedX ||
    worldX > maxAllowedX ||
    worldZ < minAllowedZ ||
    worldZ > maxAllowedZ
  ) {
    return {
      valid: false,
      reason: 'Сдвиньте наполнитель внутрь границ коробки',
      snappedX: clamp(worldX, bounds.minX + halfW, bounds.maxX - halfW),
      snappedY: bounds.floorY,
      snappedZ: clamp(worldZ, bounds.minZ + halfD, bounds.maxZ - halfD),
      effDims,
      placementZone: 'staged',
    };
  }

  const snappedX = clamp(worldX, bounds.minX + halfW, bounds.maxX - halfW);
  const snappedZ = clamp(worldZ, bounds.minZ + halfD, bounds.maxZ - halfD);

  const projectedWeight = roundTwo((Number(currentWeight) || 0) + (Number(filler.weight) || 0));
  if (projectedWeight > parcel.maxWeight + 0.001) {
    return {
      valid: false,
      reason: `Превышен максимальный вес коробки (${projectedWeight} / ${parcel.maxWeight} кг)`,
      snappedX,
      snappedY: bounds.floorY,
      snappedZ,
      effDims,
      placementZone: 'staged',
    };
  }

  // Определяем высоту опоры: наполнитель можно класть на дно рядом с товарами либо поверх товаров/слоёв
  let supportY = bounds.floorY;
  let placementZone = 'floor';
  const fMinX = snappedX - halfW + 0.006;
  const fMaxX = snappedX + halfW - 0.006;
  const fMinZ = snappedZ - halfD + 0.006;
  const fMaxZ = snappedZ + halfD - 0.006;

  const nearProtectedNames = [];
  const fRect = {minX: snappedX - halfW, maxX: snappedX + halfW, minZ: snappedZ - halfD, maxZ: snappedZ + halfD};

  for (const product of products) {
    if (!product?.packingData?.packed || !product.model) {
      continue;
    }
    const pRect = getEffectiveProductBoundsXZ(product);
    const overlapsXZ =
      fMinX < pRect.maxX - 0.006 &&
      fMaxX > pRect.minX + 0.006 &&
      fMinZ < pRect.maxZ - 0.006 &&
      fMaxZ > pRect.minZ + 0.006;

    if (overlapsXZ) {
      const topY = pRect.y + pRect.height;
      if (topY > supportY) {
        supportY = topY;
        placementZone = 'over_product';
      }
    }

    if (rectGapXZ(fRect, pRect) <= PROXIMITY_PROTECTION_GAP_M) {
      nearProtectedNames.push(product.name);
    }
  }

  for (const other of existingFillers) {
    if (!other || other.id === filler.id || !other.placed || !other.model) {
      continue;
    }
    const oDims = getEffectiveFillerDimensions(other);
    const ox = other.model.position.x;
    const oz = other.model.position.z;
    const oy = other.model.position.y;
    const overlapsXZ =
      fMinX < ox + oDims.width / 2 - 0.006 &&
      fMaxX > ox - oDims.width / 2 + 0.006 &&
      fMinZ < oz + oDims.depth / 2 - 0.006 &&
      fMaxZ > oz - oDims.depth / 2 + 0.006;

    if (overlapsXZ) {
      const topY = oy + oDims.height;
      if (topY > supportY) {
        supportY = topY;
        if (placementZone === 'floor') {
          placementZone = 'stacked_filler';
        }
      }
    }
  }

  if (supportY + effDims.height > bounds.maxY + 0.006) {
    return {
      valid: false,
      reason: 'Наполнитель не помещается по высоте — положите его рядом на дно коробки',
      snappedX,
      snappedY: supportY,
      snappedZ,
      effDims,
      placementZone,
    };
  }

  let reason = 'Отпустите, чтобы уложить наполнитель в коробку';
  if (placementZone === 'over_product') {
    reason = 'Наполнитель ляжет поверх товара для защиты от ударов';
  } else if (nearProtectedNames.length > 0) {
    reason = `Наполнитель защитит рядом: ${nearProtectedNames[0]}`;
  }

  return {
    valid: true,
    reason,
    snappedX,
    snappedY: roundThree(supportY),
    snappedZ,
    effDims,
    placementZone,
  };
}

/**
 * Пересчитывает вертикальную позицию (Y) уже размещённых в коробке наполнителей
 * при снятии/перекладке лежащих под ними товаров.
 */
export function reconcilePlacedFillersSupport({
  parcel,
  parcelBounds = null,
  products = [],
  fillers = [],
}) {
  if (!parcel) {
    return;
  }

  const bounds = resolveParcelInnerBounds(parcel, parcelBounds);
  const placedFillers = fillers
    .filter((f) => f && f.placed && f.model)
    .sort((a, b) => a.model.position.y - b.model.position.y);

  for (let i = 0; i < placedFillers.length; i += 1) {
    const f = placedFillers[i];
    const fDims = getEffectiveFillerDimensions(f);
    const fx = f.model.position.x;
    const fz = f.model.position.z;
    const fMinX = fx - fDims.width / 2 + 0.006;
    const fMaxX = fx + fDims.width / 2 - 0.006;
    const fMinZ = fz - fDims.depth / 2 + 0.006;
    const fMaxZ = fz + fDims.depth / 2 - 0.006;

    let supportY = bounds.floorY;
    let zone = 'floor';

    for (const product of products) {
      if (!product?.packingData?.packed || !product.model) {
        continue;
      }
      const pRect = getEffectiveProductBoundsXZ(product);
      if (
        fMinX < pRect.maxX - 0.006 &&
        fMaxX > pRect.minX + 0.006 &&
        fMinZ < pRect.maxZ - 0.006 &&
        fMaxZ > pRect.minZ + 0.006
      ) {
        const topY = pRect.y + pRect.height;
        if (topY > supportY) {
          supportY = topY;
          zone = 'over_product';
        }
      }
    }

    for (let j = 0; j < i; j += 1) {
      const below = placedFillers[j];
      const bDims = getEffectiveFillerDimensions(below);
      const bx = below.model.position.x;
      const bz = below.model.position.z;
      if (
        fMinX < bx + bDims.width / 2 - 0.006 &&
        fMaxX > bx - bDims.width / 2 + 0.006 &&
        fMinZ < bz + bDims.depth / 2 - 0.006 &&
        fMaxZ > bz - bDims.depth / 2 + 0.006
      ) {
        const topY = below.model.position.y + bDims.height;
        if (topY > supportY) {
          supportY = topY;
          if (zone === 'floor') {
            zone = 'stacked_filler';
          }
        }
      }
    }

    f.model.position.y = roundThree(supportY);
    f.placementZone = zone;
  }
}

/**
 * Проверяет достаточность защитного наполнителя по данным товаров из products.js и требованиям заказа из orders.js.
 *
 * @param {object} params
 * @param {object | null} params.order
 * @param {Array<object>} [params.products]
 * @param {object | null} [params.parcel]
 * @param {Array<object>} [params.fillers]
 */
export function evaluateOrderProtection({
  order,
  products = [],
  parcel = null,
  fillers = [],
}) {
  const placedFillers = fillers.filter((f) => f && f.placed && f.model);
  const countsByType = {
    [FILLER_TYPES.BUBBLE_WRAP]: 0,
    [FILLER_TYPES.KRAFT_PAPER]: 0,
    [FILLER_TYPES.AIR_PILLOWS]: 0,
  };

  for (const filler of placedFillers) {
    if (countsByType[filler.type] !== undefined) {
      countsByType[filler.type] += 1;
    }
  }

  const fragileProducts = products.filter(
    (p) =>
      Boolean(p.fragile) ||
      p.category === PRODUCT_CATEGORIES.FRAGILE ||
      Boolean(p.packingData?.needsBubbleWrap),
  );
  const electronicsProducts = products.filter(
    (p) =>
      !fragileProducts.includes(p) &&
      (p.category === PRODUCT_CATEGORIES.ELECTRONICS || Boolean(p.packingData?.requiresFiller)),
  );

  const orderRequiresFiller = Boolean(
    order?.needsProtectiveFiller ||
      order?.packingRequirements?.requiresFiller ||
      fragileProducts.length > 0 ||
      electronicsProducts.length > 0,
  );

  const unprotectedFragileProducts = [];
  for (const product of fragileProducts) {
    if (!product.packingData?.packed || !product.model) {
      unprotectedFragileProducts.push(product);
      continue;
    }

    const pRect = getEffectiveProductBoundsXZ(product);
    const hasBubbleProtection = placedFillers.some((filler) => {
      if (filler.type !== FILLER_TYPES.BUBBLE_WRAP) {
        return false;
      }
      const fDims = getEffectiveFillerDimensions(filler);
      const fx = filler.model.position.x;
      const fz = filler.model.position.z;
      const fRect = {
        minX: fx - fDims.width / 2,
        maxX: fx + fDims.width / 2,
        minZ: fz - fDims.depth / 2,
        maxZ: fz + fDims.depth / 2,
      };
      return rectGapXZ(pRect, fRect) <= PROXIMITY_PROTECTION_GAP_M;
    });

    if (!hasBubbleProtection) {
      unprotectedFragileProducts.push(product);
    }
  }

  const unprotectedElectronicsProducts = [];
  for (const product of electronicsProducts) {
    if (!product.packingData?.packed || !product.model) {
      unprotectedElectronicsProducts.push(product);
      continue;
    }

    const pRect = getEffectiveProductBoundsXZ(product);
    const hasShockProtection = placedFillers.some((filler) => {
      if (
        filler.type !== FILLER_TYPES.BUBBLE_WRAP &&
        filler.type !== FILLER_TYPES.AIR_PILLOWS
      ) {
        return false;
      }
      const fDims = getEffectiveFillerDimensions(filler);
      const fx = filler.model.position.x;
      const fz = filler.model.position.z;
      const fRect = {
        minX: fx - fDims.width / 2,
        maxX: fx + fDims.width / 2,
        minZ: fz - fDims.depth / 2,
        maxZ: fz + fDims.depth / 2,
      };
      return rectGapXZ(pRect, fRect) <= PROXIMITY_PROTECTION_GAP_M;
    });

    if (!hasShockProtection) {
      unprotectedElectronicsProducts.push(product);
    }
  }

  const requiresFragileProtection = fragileProducts.length > 0;
  let valid = true;
  let missingReason = '';

  if (requiresFragileProtection && unprotectedFragileProducts.length > 0) {
    valid = false;
    const first = unprotectedFragileProducts[0];
    if (!first.packingData?.packed) {
      missingReason = `Уложите хрупкий товар «${first.name}» и защитите пузырчатой плёнкой`;
    } else if (countsByType[FILLER_TYPES.BUBBLE_WRAP] === 0) {
      missingReason = `Хрупкий товар «${first.name}» требует пузырчатую плёнку`;
    } else {
      missingReason = `Разместите пузырчатую плёнку рядом или поверх «${first.name}»`;
    }
  } else if (electronicsProducts.length > 0 && unprotectedElectronicsProducts.length > 0) {
    valid = false;
    const first = unprotectedElectronicsProducts[0];
    if (!first.packingData?.packed) {
      missingReason = `Уложите «${first.name}» и добавьте плёнку или воздушные пакеты`;
    } else {
      missingReason = `Добавьте плёнку или воздушные пакеты рядом/поверх «${first.name}»`;
    }
  } else if (orderRequiresFiller && placedFillers.length === 0) {
    valid = false;
    missingReason = 'По условиям заказа добавьте защитный наполнитель в коробку';
  }

  let summaryText = `Наполнитель: ${placedFillers.length} шт.`;
  if (!orderRequiresFiller) {
    summaryText += ' • Защита: по желанию';
  } else if (valid) {
    summaryText += ' • Защита: OK';
  } else if (requiresFragileProtection) {
    summaryText += ' • Нужна пузырчатая плёнка';
  } else {
    summaryText += ' • Нужен наполнитель';
  }

  return {
    requiresProtection: orderRequiresFiller,
    requiresFragileProtection,
    valid,
    placedFillerCount: placedFillers.length,
    countsByType,
    unprotectedFragileProducts,
    unprotectedElectronicsProducts,
    missingReason,
    summaryText,
    parcelId: parcel ? parcel.id : null,
  };
}
