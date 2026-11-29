/**
 * Parcel Point Simulator — система упаковочных коробок и их 3D-моделей (js/systems/parcels.js).
 * Создаёт реалистичные открытые картонные коробки (маленькая, средняя, большая) средствами Three.js 0.174.0,
 * подбирает подходящий размер под заказ/товары и предоставляет доступ к внутренним габаритам для packing.js.
 */

import * as THREE from 'three';
import {getOrderById} from './orders.js';

export const PARCEL_SIZES = Object.freeze({
  SMALL: 'small',
  MEDIUM: 'medium',
  LARGE: 'large',
});

export const PARCEL_STATES = Object.freeze({
  OPEN: 'open',
  CLOSED: 'closed',
  SEALED: 'sealed',
  LABELED: 'labeled',
  SHIPPED: 'shipped',
});

const VALID_PARCEL_SIZES = new Set(Object.values(PARCEL_SIZES));
const VALID_PARCEL_STATES = new Set(Object.values(PARCEL_STATES));

/**
 * Спецификации трёх размеров упаковочных коробок (габариты в метрах, вес в кг).
 * Внешние размеры согласованы с BOX_DIMENSIONS_M в js/systems/orders.js.
 */
const PARCEL_DEFINITIONS = Object.freeze({
  [PARCEL_SIZES.SMALL]: Object.freeze({
    size: PARCEL_SIZES.SMALL,
    name: 'Маленькая коробка',
    width: 0.28,
    height: 0.18,
    depth: 0.24,
    wallThickness: 0.006,
    maxWeight: 4.0,
  }),
  [PARCEL_SIZES.MEDIUM]: Object.freeze({
    size: PARCEL_SIZES.MEDIUM,
    name: 'Средняя коробка',
    width: 0.42,
    height: 0.28,
    depth: 0.34,
    wallThickness: 0.007,
    maxWeight: 10.0,
  }),
  [PARCEL_SIZES.LARGE]: Object.freeze({
    size: PARCEL_SIZES.LARGE,
    name: 'Большая коробка',
    width: 0.58,
    height: 0.4,
    depth: 0.46,
    wallThickness: 0.008,
    maxWeight: 20.0,
  }),
});

/**
 * Внутреннее состояние активных коробок.
 */
const parcelsState = {
  idCounter: 0,
  parcels: [],
  parcelsById: new Map(),
};

function roundThree(value) {
  return Math.round(value * 1000) / 1000;
}

function roundFour(value) {
  return Math.round(value * 10000) / 10000;
}

function roundTwo(value) {
  return Math.round(value * 100) / 100;
}

function createUniqueParcelId() {
  parcelsState.idCounter += 1;
  const randomSuffix = Math.random().toString(36).slice(2, 6);
  return `parcel_${Date.now().toString(36)}_${parcelsState.idCounter}_${randomSuffix}`;
}

/**
 * Нормализует ключ размера коробки (включая маппинг extra_large -> large при приходе из orders.js).
 * @param {string} [size]
 * @returns {'small' | 'medium' | 'large'}
 */
function normalizeParcelSize(size) {
  if (size === 'extra_large') {
    return PARCEL_SIZES.LARGE;
  }
  if (VALID_PARCEL_SIZES.has(size)) {
    return size;
  }
  return PARCEL_SIZES.MEDIUM;
}

/**
 * Рассчитывает внутренние размеры и внутренний объём коробки по её характеристикам.
 * @param {{ width: number, height: number, depth: number, wallThickness?: number }} spec
 */
function computeInnerMetrics(spec) {
  const wall = Number.isFinite(spec.wallThickness) && spec.wallThickness > 0
    ? spec.wallThickness
    : 0.007;
  const innerWidth = roundThree(Math.max(0.05, spec.width - wall * 2));
  const innerHeight = roundThree(Math.max(0.05, spec.height - wall));
  const innerDepth = roundThree(Math.max(0.05, spec.depth - wall * 2));
  const innerVolume = roundFour(innerWidth * innerHeight * innerDepth);

  return {
    wallThickness: wall,
    innerWidth,
    innerHeight,
    innerDepth,
    innerVolume,
    floorY: wall,
  };
}

/**
 * Создаёт процедурную текстуру гофрокартона с волокнистой структурой, складками и транспортными знаками.
 * @param {'outer' | 'inner' | 'edge'} variant
 * @returns {THREE.CanvasTexture}
 */
function createCardboardTexture(variant = 'outer') {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    if (variant === 'inner') {
      ctx.fillStyle = '#b48957';
    } else if (variant === 'edge') {
      ctx.fillStyle = '#996e40';
    } else {
      ctx.fillStyle = '#c89e6c';
    }
    ctx.fillRect(0, 0, size, size);

    // Волокна и лёгкая зернистость крафт-картона
    for (let i = 0; i < 420; i += 1) {
      const px = (i * 73) % size;
      const py = (i * 137) % size;
      const len = 4 + (i % 9);
      ctx.fillStyle = i % 2 === 0 ? 'rgba(92, 58, 28, 0.08)' : 'rgba(245, 222, 188, 0.09)';
      ctx.fillRect(px, py, len, 1.5);
    }

    if (variant === 'edge') {
      // Волнистый торец гофрокартона
      ctx.fillStyle = 'rgba(65, 38, 16, 0.36)';
      for (let x = 0; x < size; x += 8) {
        ctx.fillRect(x, 0, 3, size);
      }
    } else if (variant === 'outer') {
      // Тонкие линии сгиба и едва заметная рамка по периметру
      ctx.strokeStyle = 'rgba(104, 67, 32, 0.22)';
      ctx.lineWidth = 3;
      ctx.strokeRect(2, 2, size - 4, size - 4);

      // Минималистичная транспортная маркировка «верх» в углу панели
      ctx.fillStyle = 'rgba(72, 44, 20, 0.42)';
      ctx.fillRect(18, size - 40, 22, 3);
      ctx.fillRect(22, size - 56, 3, 13);
      ctx.fillRect(33, size - 56, 3, 13);
      ctx.beginPath();
      ctx.moveTo(23.5, size - 64);
      ctx.lineTo(18, size - 55);
      ctx.lineTo(29, size - 55);
      ctx.closePath();
      ctx.fill();
    } else {
      // Внутренние линии сгибов
      ctx.strokeStyle = 'rgba(84, 52, 24, 0.26)';
      ctx.lineWidth = 2;
      ctx.strokeRect(3, 3, size - 6, size - 6);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Создаёт 3D-модель открытой картонной коробки средствами Three.js 0.174.0.
 * Локальное дно коробки находится ровно на y = 0, внутреннее пространство открыто сверху.
 *
 * @param {object} [parcelOrOptions]
 * @param {'small' | 'medium' | 'large'} [parcelOrOptions.size='medium']
 * @param {string} [parcelOrOptions.id]
 * @param {string} [parcelOrOptions.name]
 * @param {number} [parcelOrOptions.width]
 * @param {number} [parcelOrOptions.height]
 * @param {number} [parcelOrOptions.depth]
 * @param {number} [parcelOrOptions.wallThickness]
 * @returns {THREE.Group}
 */
export function createParcelModel(parcelOrOptions = {}) {
  const size = normalizeParcelSize(parcelOrOptions.size);
  const def = PARCEL_DEFINITIONS[size];

  const w = Number.isFinite(parcelOrOptions.width) && parcelOrOptions.width > 0
    ? parcelOrOptions.width
    : def.width;
  const h = Number.isFinite(parcelOrOptions.height) && parcelOrOptions.height > 0
    ? parcelOrOptions.height
    : def.height;
  const d = Number.isFinite(parcelOrOptions.depth) && parcelOrOptions.depth > 0
    ? parcelOrOptions.depth
    : def.depth;
  const wall = Number.isFinite(parcelOrOptions.wallThickness) && parcelOrOptions.wallThickness > 0
    ? parcelOrOptions.wallThickness
    : def.wallThickness;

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

  const outerTex = trackTex(createCardboardTexture('outer'));
  const innerTex = trackTex(createCardboardTexture('inner'));
  const edgeTex = trackTex(createCardboardTexture('edge'));

  const outerCardboardMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: outerTex,
      roughness: 0.88,
      metalness: 0.02,
    }),
  );
  const innerCardboardMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: innerTex,
      roughness: 0.92,
      metalness: 0.01,
    }),
  );
  const edgeCardboardMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: edgeTex,
      roughness: 0.94,
      metalness: 0.01,
    }),
  );
  const creaseMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x7c532c,
      roughness: 0.95,
      metalness: 0.0,
    }),
  );

  const addBox = (parent, bw, bh, bd, material, x, y, z, castShadow = true) => {
    const mesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(bw, bh, bd)), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const group = new THREE.Group();
  const parcelId = String(parcelOrOptions.id || 'preview_parcel');
  const parcelName = String(parcelOrOptions.name || def.name);
  group.name = `Parcel_${parcelId}`;

  const sideWallH = h - wall;
  const sideWallCenterY = wall + sideWallH / 2;
  const innerW = Math.max(0.02, w - wall * 2);
  const innerD = Math.max(0.02, d - wall * 2);

  // 1. Отдельное дно коробки + внутренний вкладыш дна (хорошо читаемое дно внутри)
  addBox(group, w, wall, d, outerCardboardMat, 0, wall / 2, 0, true);
  addBox(group, innerW, 0.002, innerD, innerCardboardMat, 0, wall + 0.001, 0, false);

  // 2. Четыре отдельные стенки коробки (наружная + внутренняя обшивка для реалистичности)
  // Передняя стенка (-Z)
  addBox(group, w, sideWallH, wall, outerCardboardMat, 0, sideWallCenterY, -d / 2 + wall / 2, true);
  addBox(group, innerW, sideWallH - 0.002, 0.0015, innerCardboardMat, 0, sideWallCenterY, -d / 2 + wall + 0.0005, false);

  // Задняя стенка (+Z)
  addBox(group, w, sideWallH, wall, outerCardboardMat, 0, sideWallCenterY, d / 2 - wall / 2, true);
  addBox(group, innerW, sideWallH - 0.002, 0.0015, innerCardboardMat, 0, sideWallCenterY, d / 2 - wall - 0.0005, false);

  // Левая стенка (-X)
  addBox(group, wall, sideWallH, innerD, outerCardboardMat, -w / 2 + wall / 2, sideWallCenterY, 0, true);
  addBox(group, 0.0015, sideWallH - 0.002, innerD, innerCardboardMat, -w / 2 + wall + 0.0005, sideWallCenterY, 0, false);

  // Правая стенка (+X)
  addBox(group, wall, sideWallH, innerD, outerCardboardMat, w / 2 - wall / 2, sideWallCenterY, 0, true);
  addBox(group, 0.0015, sideWallH - 0.002, innerD, innerCardboardMat, w / 2 - wall - 0.0005, sideWallCenterY, 0, false);

  // 3. Детали краёв гофрокартона и вертикальных сгибов по углам
  addBox(group, w - 0.004, 0.002, 0.003, creaseMat, 0, h - 0.001, -d / 2 + wall / 2, false);
  addBox(group, w - 0.004, 0.002, 0.003, creaseMat, 0, h - 0.001, d / 2 - wall / 2, false);
  addBox(group, 0.003, 0.002, innerD, creaseMat, -w / 2 + wall / 2, h - 0.001, 0, false);
  addBox(group, 0.003, 0.002, innerD, creaseMat, w / 2 - wall / 2, h - 0.001, 0, false);

  // 4. Четыре верхних клапана, закреплённых на шарнирах и отогнутых наружу
  const flapThickness = Math.max(0.004, wall * 0.85);
  const hingeInsetZ = wall * 0.18;
  const majorFlapLen = roundThree(d * 0.5 - hingeInsetZ);
  const minorFlapLen = roundThree(w * 0.45);

  // Передний (-Z) и задний (+Z) широкие клапаны (в закрытом состоянии смыкаются вплотную по центру z = 0)
  const frontPivot = new THREE.Group();
  frontPivot.name = 'FlapFrontPivot';
  frontPivot.position.set(0, h, -d / 2 + hingeInsetZ);
  addBox(
    frontPivot,
    w - 0.001,
    flapThickness,
    majorFlapLen,
    outerCardboardMat,
    0,
    flapThickness / 2,
    majorFlapLen / 2,
    true,
  );
  // Тёмный торец внешнего края клапана и линия сгиба у основания
  addBox(
    frontPivot,
    w - 0.001,
    flapThickness * 0.85,
    0.003,
    edgeCardboardMat,
    0,
    flapThickness / 2,
    majorFlapLen,
    false,
  );
  addBox(
    frontPivot,
    w - 0.003,
    0.0015,
    0.004,
    creaseMat,
    0,
    flapThickness + 0.0005,
    0.004,
    false,
  );
  // Положительный угол вокруг +X поворачивает локальный +Z вверх и вперёд (наружу к -Z)
  frontPivot.rotation.x = THREE.MathUtils.degToRad(122);
  group.add(frontPivot);

  const backPivot = new THREE.Group();
  backPivot.name = 'FlapBackPivot';
  backPivot.position.set(0, h, d / 2 - hingeInsetZ);
  addBox(
    backPivot,
    w - 0.001,
    flapThickness,
    majorFlapLen,
    outerCardboardMat,
    0,
    flapThickness / 2,
    -majorFlapLen / 2,
    true,
  );
  addBox(
    backPivot,
    w - 0.001,
    flapThickness * 0.85,
    0.003,
    edgeCardboardMat,
    0,
    flapThickness / 2,
    -majorFlapLen,
    false,
  );
  addBox(
    backPivot,
    w - 0.003,
    0.0015,
    0.004,
    creaseMat,
    0,
    flapThickness + 0.0005,
    -0.004,
    false,
  );
  // Отрицательный угол вокруг +X поворачивает локальный -Z вверх и назад (наружу к +Z)
  backPivot.rotation.x = THREE.MathUtils.degToRad(-122);
  group.add(backPivot);

  // Левый (-X) и правый (+X) боковые клапаны (при закрытии ложатся ровно под верхние клапаны без щелей)
  const leftPivot = new THREE.Group();
  leftPivot.name = 'FlapLeftPivot';
  leftPivot.position.set(-w / 2 + wall * 0.55, h, 0);
  addBox(
    leftPivot,
    minorFlapLen,
    flapThickness,
    innerD - 0.002,
    outerCardboardMat,
    minorFlapLen / 2,
    flapThickness / 2,
    0,
    true,
  );
  addBox(
    leftPivot,
    0.003,
    flapThickness * 0.8,
    innerD - 0.002,
    edgeCardboardMat,
    minorFlapLen,
    flapThickness / 2,
    0,
    false,
  );
  addBox(
    leftPivot,
    0.004,
    0.0015,
    innerD - 0.006,
    creaseMat,
    0.004,
    flapThickness + 0.0005,
    0,
    false,
  );
  // Отрицательный угол вокруг +Z поворачивает локальный +X вверх и влево (наружу к -X)
  leftPivot.rotation.z = THREE.MathUtils.degToRad(-112);
  group.add(leftPivot);

  const rightPivot = new THREE.Group();
  rightPivot.name = 'FlapRightPivot';
  rightPivot.position.set(w / 2 - wall * 0.55, h, 0);
  addBox(
    rightPivot,
    minorFlapLen,
    flapThickness,
    innerD - 0.002,
    outerCardboardMat,
    -minorFlapLen / 2,
    flapThickness / 2,
    0,
    true,
  );
  addBox(
    rightPivot,
    0.003,
    flapThickness * 0.8,
    innerD - 0.002,
    edgeCardboardMat,
    -minorFlapLen,
    flapThickness / 2,
    0,
    false,
  );
  addBox(
    rightPivot,
    0.004,
    0.0015,
    innerD - 0.006,
    creaseMat,
    -0.004,
    flapThickness + 0.0005,
    0,
    false,
  );
  // Положительный угол вокруг +Z поворачивает локальный -X вверх и вправо (наружу к +X)
  rightPivot.rotation.z = THREE.MathUtils.degToRad(112);
  group.add(rightPivot);

  // Метаданные для interaction.js и будущих модулей packing.js / shipping.js
  group.userData.type = 'parcel';
  group.userData.parcelId = parcelId;
  group.userData.size = size;
  group.userData.label = parcelName;
  group.userData.state = PARCEL_STATES.OPEN;
  group.userData.interactive = true;
  group.userData.flapPivots = {
    front: frontPivot,
    back: backPivot,
    left: leftPivot,
    right: rightPivot,
  };
  group.userData._disposables = disposables;

  group.traverse((child) => {
    if (child !== group && child.isMesh) {
      child.userData.type = 'parcel';
      child.userData.parcelId = parcelId;
      child.userData.label = parcelName;
      child.userData.interactive = true;
      child.userData.rootGroup = group;
    }
  });

  return group;
}

/**
 * Создаёт упаковочную коробку с характеристиками, списком товаров и 3D-моделью.
 *
 * @param {object} [options]
 * @param {string} [options.id]
 * @param {'small' | 'medium' | 'large'} [options.size='medium']
 * @param {string} [options.name]
 * @param {'open' | 'closed' | 'sealed'} [options.state='open']
 * @param {string | null} [options.orderId=null]
 * @param {THREE.Object3D | null} [options.scene=null]
 * @param {{ x?: number, y?: number, z?: number } | null} [options.position=null]
 * @returns {object | null}
 */
export function createParcel(options = {}) {
  if (options !== undefined && options !== null && typeof options !== 'object') {
    console.warn('[ParcelPoint:Parcels] Переданы некорректные параметры коробки.');
    return null;
  }

  const opts = options || {};
  const size = normalizeParcelSize(opts.size);
  const def = PARCEL_DEFINITIONS[size];

  const requestedState = opts.state ?? PARCEL_STATES.OPEN;
  if (!VALID_PARCEL_STATES.has(requestedState)) {
    console.warn(`[ParcelPoint:Parcels] Недопустимое состояние коробки: "${requestedState}".`);
    return null;
  }

  let id =
    typeof opts.id === 'string' && opts.id.trim().length > 0
      ? opts.id.trim()
      : createUniqueParcelId();

  if (parcelsState.parcelsById.has(id)) {
    id = createUniqueParcelId();
  }

  const name =
    typeof opts.name === 'string' && opts.name.trim().length > 0
      ? opts.name.trim()
      : def.name;

  const width = Number.isFinite(opts.width) && opts.width > 0 ? roundThree(opts.width) : def.width;
  const height = Number.isFinite(opts.height) && opts.height > 0 ? roundThree(opts.height) : def.height;
  const depth = Number.isFinite(opts.depth) && opts.depth > 0 ? roundThree(opts.depth) : def.depth;
  const wallThickness =
    Number.isFinite(opts.wallThickness) && opts.wallThickness > 0
      ? roundThree(opts.wallThickness)
      : def.wallThickness;
  const maxWeight =
    Number.isFinite(opts.maxWeight) && opts.maxWeight > 0
      ? roundTwo(opts.maxWeight)
      : def.maxWeight;

  const inner = computeInnerMetrics({width, height, depth, wallThickness});
  const model = createParcelModel({
    id,
    size,
    name,
    width,
    height,
    depth,
    wallThickness,
  });

  const orderId =
    typeof opts.orderId === 'string' && opts.orderId.trim().length > 0
      ? opts.orderId.trim()
      : null;

  model.userData.orderId = orderId;
  model.userData.state = requestedState;

  const parcel = {
    id,
    name,
    size,
    width,
    height,
    depth,
    dimensions: {width, height, depth},
    wallThickness: inner.wallThickness,
    innerWidth: inner.innerWidth,
    innerHeight: inner.innerHeight,
    innerDepth: inner.innerDepth,
    innerDimensions: {
      width: inner.innerWidth,
      height: inner.innerHeight,
      depth: inner.innerDepth,
    },
    floorY: inner.floorY,
    maxWeight,
    innerVolume: inner.innerVolume,
    state: requestedState,
    items: Array.isArray(opts.items) ? [...opts.items] : [],
    fillers: Array.isArray(opts.fillers) ? [...opts.fillers] : [],
    labelApplied: Boolean(opts.labelApplied),
    trackingNumber: typeof opts.trackingNumber === 'string' ? opts.trackingNumber : null,
    shippedShelfId: typeof opts.shippedShelfId === 'string' ? opts.shippedShelfId : null,
    orderId,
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

  parcelsState.parcels.push(parcel);
  parcelsState.parcelsById.set(parcel.id, parcel);

  return parcel;
}

/**
 * Возвращает коробку по её уникальному ID.
 * @param {string} parcelId
 * @returns {object | null}
 */
export function getParcelById(parcelId) {
  if (typeof parcelId !== 'string' || !parcelId.trim()) {
    return null;
  }
  return parcelsState.parcelsById.get(parcelId.trim()) || null;
}

/**
 * Возвращает список всех активных коробок (с опциональной фильтрацией).
 * @param {{ size?: string, state?: string, orderId?: string } | null} [filter]
 * @returns {Array<object>}
 */
export function getAllParcels(filter = null) {
  if (!filter || typeof filter !== 'object') {
    return [...parcelsState.parcels];
  }

  return parcelsState.parcels.filter((parcel) => {
    if (filter.size && parcel.size !== filter.size) {
      return false;
    }
    if (filter.state && parcel.state !== filter.state) {
      return false;
    }
    if (filter.orderId && parcel.orderId !== filter.orderId) {
      return false;
    }
    return true;
  });
}

/**
 * Изменяет состояние коробки ('open' | 'closed' | 'sealed') для последующих модулей упаковки и отправки.
 * @param {object | string} parcelOrId
 * @param {'open' | 'closed' | 'sealed'} nextState
 * @returns {object | null}
 */
export function setParcelState(parcelOrId, nextState) {
  if (!VALID_PARCEL_STATES.has(nextState)) {
    console.warn(`[ParcelPoint:Parcels] Недопустимое состояние коробки: "${nextState}".`);
    return null;
  }

  const parcel =
    typeof parcelOrId === 'string' ? getParcelById(parcelOrId) : parcelOrId;
  if (!parcel || !parcelsState.parcelsById.has(parcel.id)) {
    return null;
  }

  parcel.state = nextState;
  if (parcel.model) {
    parcel.model.userData.state = nextState;
  }
  return parcel;
}

/**
 * Возвращает внутренние габариты и полезный объём коробки по её экземпляру или размеру.
 * @param {object | 'small' | 'medium' | 'large'} parcelOrSize
 * @returns {{ width: number, height: number, depth: number, volume: number, floorY: number, wallThickness: number } | null}
 */
export function getParcelInnerDimensions(parcelOrSize) {
  if (parcelOrSize && typeof parcelOrSize === 'object' && parcelOrSize.innerDimensions) {
    return {
      width: parcelOrSize.innerDimensions.width,
      height: parcelOrSize.innerDimensions.height,
      depth: parcelOrSize.innerDimensions.depth,
      volume: parcelOrSize.innerVolume,
      floorY: parcelOrSize.floorY,
      wallThickness: parcelOrSize.wallThickness,
    };
  }

  const size = normalizeParcelSize(
    typeof parcelOrSize === 'string' ? parcelOrSize : parcelOrSize?.size,
  );
  const def = PARCEL_DEFINITIONS[size];
  const inner = computeInnerMetrics(def);

  return {
    width: inner.innerWidth,
    height: inner.innerHeight,
    depth: inner.innerDepth,
    volume: inner.innerVolume,
    floorY: inner.floorY,
    wallThickness: inner.wallThickness,
  };
}

/**
 * Подбирает наиболее подходящий размер коробки (маленькая, средняя или большая) под заказ или список товаров.
 *
 * @param {object | string | Array<object>} orderOrItems - Заказ из orders.js, его ID или массив товаров.
 * @returns {{
 *   size: 'small' | 'medium' | 'large',
 *   name: string,
 *   width: number,
 *   height: number,
 *   depth: number,
 *   innerDimensions: { width: number, height: number, depth: number },
 *   innerVolume: number,
 *   maxWeight: number,
 *   fits: boolean,
 *   metrics: {
 *     totalWeight: number,
 *     requiredVolume: number,
 *     needsFiller: boolean,
 *     maxItemDimensions: { width: number, height: number, depth: number },
 *   },
 * } | null}
 */
export function getSuitableParcel(orderOrItems) {
  let items = null;
  let needsFiller = false;

  if (typeof orderOrItems === 'string') {
    const foundOrder = getOrderById(orderOrItems);
    if (!foundOrder) {
      console.warn(`[ParcelPoint:Parcels] Заказ "${orderOrItems}" не найден для подбора коробки.`);
      return null;
    }
    items = foundOrder.items;
    needsFiller = Boolean(foundOrder.needsProtectiveFiller);
  } else if (Array.isArray(orderOrItems)) {
    items = orderOrItems;
  } else if (orderOrItems && typeof orderOrItems === 'object' && Array.isArray(orderOrItems.items)) {
    items = orderOrItems.items;
    needsFiller = Boolean(orderOrItems.needsProtectiveFiller);
  }

  if (!Array.isArray(items) || items.length === 0) {
    console.warn('[ParcelPoint:Parcels] Нет товаров для подбора подходящей коробки.');
    return null;
  }

  let totalWeight = 0;
  let totalVolume = 0;
  let maxW = 0;
  let maxH = 0;
  let maxD = 0;

  for (const item of items) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const qty = Math.max(1, Math.floor(Number(item.quantity ?? 1)));
    const weight = Number(item.weight);
    const w = Number(item.width ?? item.dimensions?.width ?? 0.12);
    const h = Number(item.height ?? item.dimensions?.height ?? 0.08);
    const d = Number(item.depth ?? item.dimensions?.depth ?? 0.12);

    totalWeight += (Number.isFinite(weight) && weight > 0 ? weight : 0.4) * qty;
    totalVolume +=
      (Number.isFinite(w) && w > 0 ? w : 0.12) *
      (Number.isFinite(h) && h > 0 ? h : 0.08) *
      (Number.isFinite(d) && d > 0 ? d : 0.12) *
      qty;

    maxW = Math.max(maxW, Number.isFinite(w) && w > 0 ? w : 0.12);
    maxH = Math.max(maxH, Number.isFinite(h) && h > 0 ? h : 0.08);
    maxD = Math.max(maxD, Number.isFinite(d) && d > 0 ? d : 0.12);

    if (item.fragile || item.category === 'fragile' || item.category === 'electronics') {
      needsFiller = true;
    }
  }

  const volumeMultiplier = needsFiller ? 1.55 : 1.25;
  const requiredVolume = roundFour(totalVolume * volumeMultiplier);
  const clearance = needsFiller ? 0.03 : 0.015;

  const sizeOrder = [PARCEL_SIZES.SMALL, PARCEL_SIZES.MEDIUM, PARCEL_SIZES.LARGE];
  let chosenDef = PARCEL_DEFINITIONS[PARCEL_SIZES.LARGE];
  let chosenInner = computeInnerMetrics(chosenDef);
  let fits = false;

  for (const sizeKey of sizeOrder) {
    const def = PARCEL_DEFINITIONS[sizeKey];
    const inner = computeInnerMetrics(def);

    // Проверяем размещение самого крупного предмета с учётом возможного поворота в плоскости XZ
    const fitsXZDirect =
      maxW + clearance <= inner.innerWidth && maxD + clearance <= inner.innerDepth;
    const fitsXZRotated =
      maxD + clearance <= inner.innerWidth && maxW + clearance <= inner.innerDepth;
    const fitsHeight = maxH + clearance <= inner.innerHeight;
    const fitsWeight = totalWeight <= def.maxWeight;
    const fitsVolume = requiredVolume <= inner.innerVolume * 0.85;

    if ((fitsXZDirect || fitsXZRotated) && fitsHeight && fitsWeight && fitsVolume) {
      chosenDef = def;
      chosenInner = inner;
      fits = true;
      break;
    }
  }

  return {
    size: chosenDef.size,
    name: chosenDef.name,
    width: chosenDef.width,
    height: chosenDef.height,
    depth: chosenDef.depth,
    innerDimensions: {
      width: chosenInner.innerWidth,
      height: chosenInner.innerHeight,
      depth: chosenInner.innerDepth,
    },
    innerVolume: chosenInner.innerVolume,
    maxWeight: chosenDef.maxWeight,
    fits,
    metrics: {
      totalWeight: roundTwo(totalWeight),
      requiredVolume,
      needsFiller,
      maxItemDimensions: {
        width: roundThree(maxW),
        height: roundThree(maxH),
        depth: roundThree(maxD),
      },
    },
  };
}

/**
 * Удаляет коробку по ссылке или ID, убирает 3D-модель из сцены и освобождает ресурсы Three.js.
 * @param {object | string} parcelOrId
 * @returns {boolean}
 */
export function removeParcel(parcelOrId) {
  const id =
    typeof parcelOrId === 'string'
      ? parcelOrId.trim()
      : parcelOrId && typeof parcelOrId === 'object'
        ? parcelOrId.id
        : '';

  if (!id) {
    return false;
  }

  const parcel = parcelsState.parcelsById.get(id);
  if (!parcel) {
    return false;
  }

  if (parcel.model) {
    if (parcel.model.parent) {
      parcel.model.parent.remove(parcel.model);
    }

    const disposables = parcel.model.userData?._disposables;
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

  parcelsState.parcelsById.delete(id);
  const index = parcelsState.parcels.findIndex((p) => p.id === id);
  if (index !== -1) {
    parcelsState.parcels.splice(index, 1);
  }

  return true;
}

/**
 * Удаляет все активные коробки и освобождает их ресурсы.
 */
export function clearAllParcels() {
  const ids = parcelsState.parcels.map((p) => p.id);
  for (const id of ids) {
    removeParcel(id);
  }
}

/**
 * Возвращает определения всех поддерживаемых размеров коробок.
 * @returns {Array<object>}
 */
export function getParcelDefinitions() {
  return Object.values(PARCEL_DEFINITIONS).map((def) => {
    const inner = computeInnerMetrics(def);
    return {
      ...def,
      innerDimensions: {
        width: inner.innerWidth,
        height: inner.innerHeight,
        depth: inner.innerDepth,
      },
      innerVolume: inner.innerVolume,
    };
  });
}
