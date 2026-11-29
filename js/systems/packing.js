/**
 * Parcel Point Simulator — система ручной упаковки посылок (js/systems/packing.js).
 * Управляет переходом к упаковочному столу, плавным перемещением камеры,
 * сенсорным выбором, перетаскиванием и поворотом 3D-товаров, проверкой габаритов и веса коробки,
 * а также интерфейсом режима упаковки для Android.
 */

import * as THREE from 'three';
import {getCameraState} from '../core/camera.js';
import {setCameraEnabled} from '../core/camera.js';
import {setPlayerEnabled} from '../core/player.js';
import {
  getSelectedInteraction,
  setInteractionEnabled,
} from './interaction.js';
import {
  ORDER_STATUSES,
  generateOrder,
  getNextOrder,
  getOrderById,
  updateOrderStatus,
} from './orders.js';
import {
  createProductsForOrder,
  removeProduct,
} from './products.js';
import {
  PARCEL_STATES,
  createParcel,
  getParcelInnerDimensions,
  getSuitableParcel,
  removeParcel,
} from './parcels.js';
import {
  clearAllFillers,
  createFiller,
  evaluateOrderProtection,
  getEffectiveFillerDimensions,
  getFillerDefinitions,
  reconcilePlacedFillersSupport,
  removeFiller,
  validateFillerPlacement,
} from './filler.js';

export const PACKING_STATUSES = Object.freeze({
  IDLE: 'idle',
  ENTERING: 'entering',
  ACTIVE: 'active',
  EXITING: 'exiting',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
});

// Фактические координаты стола упаковки из js/world/furniture.js (PackingTable)
const PACKING_TABLE_CENTER = Object.freeze({x: 4.46, z: -0.25});
const PACKING_TABLE_SURFACE_Y = 0.868; // Верхняя поверхность коврика на упаковочном столе
const PACKING_TRIGGER_DISTANCE_M = 2.35;

// Позиция открытой коробки и зоны выкладки товаров на столе
const PARCEL_STATION_POS = Object.freeze({x: 4.38, y: PACKING_TABLE_SURFACE_Y, z: 0.24});
const PARCEL_STATION_YAW = Math.PI / 2;

// Позиция и угол обзора камеры в режиме упаковки (вид сверху на стол и дно коробки)
const PACKING_CAMERA_POS = new THREE.Vector3(4.24, 2.48, 0.02);
const PACKING_CAMERA_LOOK = new THREE.Vector3(4.28, 0.88, -0.05);
const PACKING_CAMERA_UP = new THREE.Vector3(1, 0, 0);
const PACKING_CAMERA_FOV = 56;
const PACKING_CAMERA_DIST_Y = PACKING_CAMERA_POS.y - PACKING_CAMERA_LOOK.y;
const CAMERA_TRANSITION_SPEED = 8.5;

const FILLER_STAGING_POS = Object.freeze({x: 4.42, y: PACKING_TABLE_SURFACE_Y, z: -0.78});

const TABLE_WORKSPACE_BOUNDS = Object.freeze({
  minX: 4.06,
  maxX: 4.74,
  minZ: -0.88,
  maxZ: 0.64,
});

const DRAG_LIFT_HEIGHT = 0.16;
const SELECTION_TAP_MAX_DIST_PX = 10;
const TOUCH_PICK_TOLERANCE_PX = 44;

const EMISSIVE_SAVE_MAP = new WeakMap();

/**
 * Текущее состояние режима и сессии упаковки.
 */
const packingState = {
  initialized: false,
  phase: PACKING_STATUSES.IDLE,
  scene: null,
  camera: null,
  appContainer: null,
  touchControlsEl: null,
  actionButtonsEl: null,
  triggerButtonEl: null,
  uiRoot: null,
  uiRefs: {},
  raycaster: new THREE.Raycaster(),
  dragPlane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -(PACKING_TABLE_SURFACE_Y + DRAG_LIFT_HEIGHT)),
  dragIntersectPoint: new THREE.Vector3(),
  tempPointerNdc: new THREE.Vector2(),
  tempProj: new THREE.Vector3(),

  // Сохранение исходного положения камеры игрока
  savedCameraPose: {
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    yaw: 0,
    pitch: 0,
    fov: 60,
    aspect: 1,
  },
  targetPackingQuat: new THREE.Quaternion(),

  // Текущая игровая сессия упаковки
  session: {
    orderId: null,
    order: null,
    parcelId: null,
    parcel: null,
    products: [], // Array<Product>
    packedProductIds: [],
    fillers: [], // Array<Filler>
    protection: null,
    currentWeight: 0,
    status: PACKING_STATUSES.IDLE,
  },

  // Сенсорное взаимодействие внутри режима упаковки
  selectedProduct: null,
  selectedFiller: null,
  stagedFiller: null,
  isDragging: false,
  activePointerId: null,
  pointerStartX: 0,
  pointerStartY: 0,
  dragOffsetX: 0,
  dragOffsetZ: 0,
  lastValidation: null,
  footprintHelper: null,
  feedbackMessage: '',
  feedbackType: 'info', // 'info' | 'success' | 'error'
  lastExitResult: null,
  onCompleteCallback: null,
  onCancelCallback: null,
  unbindTouchEvents: null,
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function roundTwo(value) {
  return Math.round(value * 100) / 100;
}

function roundThree(value) {
  return Math.round(value * 1000) / 1000;
}

/**
 * Вычисляет целевой кватернион камеры для обзора упаковочного стола сверху.
 */
function computeTargetPackingQuaternion() {
  const mat = new THREE.Matrix4();
  mat.lookAt(PACKING_CAMERA_POS, PACKING_CAMERA_LOOK, PACKING_CAMERA_UP);
  packingState.targetPackingQuat.setFromRotationMatrix(mat);
}

/**
 * Рассчитывает оптимальный вертикальный FOV режима упаковки под пропорции экрана Android,
 * чтобы и товары на столе, и дно открытой коробки полностью помещались в кадр.
 * @param {THREE.PerspectiveCamera} camera
 * @returns {number}
 */
function getTargetPackingFov(camera) {
  const aspect = camera && camera.aspect > 0 ? camera.aspect : 1;
  if (aspect < 1) {
    const minHalfWidth = 0.82;
    const neededVHalfTan = (minHalfWidth / PACKING_CAMERA_DIST_Y) / Math.max(aspect, 0.42);
    const neededFov = THREE.MathUtils.radToDeg(2 * Math.atan(neededVHalfTan));
    return clamp(neededFov, 64, 88);
  }
  return PACKING_CAMERA_FOV;
}

/**
 * Возвращает эффективные размеры товара по X и Z с учётом текущего поворота на столе/в коробке.
 * @param {object} product
 * @returns {{ width: number, height: number, depth: number }}
 */
function getEffectiveProductDimensions(product) {
  const rotStep = ((product.packingData?.rotationStep || 0) % 4 + 4) % 4;
  const swapXZ = rotStep % 2 === 1;
  return {
    width: swapXZ ? product.depth : product.width,
    height: product.height,
    depth: swapXZ ? product.width : product.depth,
  };
}

/**
 * Возвращает внутренние границы открытой коробки в мировых координатах (плоскость XZ + высота пола).
 * @param {object} parcel
 */
function getParcelWorldInnerBounds(parcel) {
  const inner = getParcelInnerDimensions(parcel);
  const yaw = parcel.model ? parcel.model.rotation.y : PARCEL_STATION_YAW;
  const swapXZ = Math.abs(Math.sin(yaw)) > 0.707;
  const spanX = swapXZ ? inner.depth : inner.width;
  const spanZ = swapXZ ? inner.width : inner.depth;
  const cx = parcel.model ? parcel.model.position.x : PARCEL_STATION_POS.x;
  const cz = parcel.model ? parcel.model.position.z : PARCEL_STATION_POS.z;
  const floorY = (parcel.model ? parcel.model.position.y : PARCEL_STATION_POS.y) + inner.floorY;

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
 * Проверяет, находится ли точка (x, z) над областью открытой коробки.
 * @param {number} worldX
 * @param {number} worldZ
 * @param {object} parcel
 * @returns {boolean}
 */
function isPointOverParcelZone(worldX, worldZ, parcel) {
  if (!parcel) {
    return false;
  }
  const bounds = getParcelWorldInnerBounds(parcel);
  const margin = 0.08;
  return (
    worldX >= bounds.minX - margin &&
    worldX <= bounds.maxX + margin &&
    worldZ >= bounds.minZ - margin &&
    worldZ <= bounds.maxZ + margin
  );
}

/**
 * Пересчитывает текущий вес, список уложенных товаров и оценку защиты наполнителем.
 */
function syncSessionMetrics() {
  const {session} = packingState;
  const packedProducts = session.products.filter((p) => p.packingData?.packed);
  const placedFillers = session.fillers.filter((f) => f && f.placed);

  let weight = 0;
  for (const product of packedProducts) {
    weight += Number(product.weight) || 0;
  }
  for (const filler of placedFillers) {
    weight += Number(filler.weight) || 0;
  }

  session.packedProductIds = packedProducts.map((p) => p.id);
  session.currentWeight = roundTwo(weight);
  session.protection = evaluateOrderProtection({
    order: session.order,
    products: session.products,
    parcel: session.parcel,
    fillers: session.fillers,
  });

  if (session.parcel) {
    session.parcel.items = packedProducts.map((p) => ({
      productId: p.id,
      orderItemId: p.orderItemId,
      templateId: p.templateId,
      name: p.name,
      weight: p.weight,
      fragile: p.fragile,
    }));
    session.parcel.fillers = placedFillers.map((f) => ({
      fillerId: f.id,
      type: f.type,
      name: f.name,
      weight: f.weight,
      placementZone: f.placementZone,
    }));
  }
}

/**
 * Проверяет корректность размещения товара в коробке в указанной мировой позиции (worldX, worldZ).
 * Учитывает внутренние границы, вес, габариты, высоту коробки и пересечения с уже уложенными товарами.
 *
 * @param {object} product
 * @param {number} worldX
 * @param {number} worldZ
 * @returns {{
 *   valid: boolean,
 *   reason: string,
 *   snappedX: number,
 *   snappedY: number,
 *   snappedZ: number,
 *   effDims: { width: number, height: number, depth: number },
 * }}
 */
function validateParcelPlacement(product, worldX, worldZ) {
  const {session} = packingState;
  const parcel = session.parcel;
  const effDims = getEffectiveProductDimensions(product);

  if (!parcel) {
    return {
      valid: false,
      reason: 'Коробка не найдена на столе',
      snappedX: worldX,
      snappedY: PACKING_TABLE_SURFACE_Y,
      snappedZ: worldZ,
      effDims,
    };
  }

  const bounds = getParcelWorldInnerBounds(parcel);
  const halfW = effDims.width / 2;
  const halfD = effDims.depth / 2;
  const wallTolerance = 0.004;

  // 1. Проверка выхода за внутренние стенки коробки
  const minAllowedX = bounds.minX + halfW - wallTolerance;
  const maxAllowedX = bounds.maxX - halfW + wallTolerance;
  const minAllowedZ = bounds.minZ + halfD - wallTolerance;
  const maxAllowedZ = bounds.maxZ - halfD + wallTolerance;

  if (minAllowedX > maxAllowedX || minAllowedZ > maxAllowedZ) {
    return {
      valid: false,
      reason: 'Товар не помещается по габаритам — попробуйте повернуть',
      snappedX: bounds.centerX,
      snappedY: bounds.floorY,
      snappedZ: bounds.centerZ,
      effDims,
    };
  }

  if (
    worldX < bounds.minX + halfW - wallTolerance ||
    worldX > bounds.maxX - halfW + wallTolerance ||
    worldZ < bounds.minZ + halfD - wallTolerance ||
    worldZ > bounds.maxZ - halfD + wallTolerance
  ) {
    return {
      valid: false,
      reason: 'Товар выходит за границы коробки — сдвиньте внутрь или поверните',
      snappedX: clamp(worldX, minAllowedX, maxAllowedX),
      snappedY: bounds.floorY,
      snappedZ: clamp(worldZ, minAllowedZ, maxAllowedZ),
      effDims,
    };
  }

  const snappedX = clamp(worldX, bounds.minX + halfW, bounds.maxX - halfW);
  const snappedZ = clamp(worldZ, bounds.minZ + halfD, bounds.maxZ - halfD);

  // 2. Проверка допустимого веса коробки
  syncSessionMetrics();
  const projectedWeight = roundTwo(session.currentWeight + (Number(product.weight) || 0));
  if (projectedWeight > parcel.maxWeight + 0.001) {
    return {
      valid: false,
      reason: `Превышен допустимый вес коробки (${projectedWeight} / ${parcel.maxWeight} кг)`,
      snappedX,
      snappedY: bounds.floorY,
      snappedZ,
      effDims,
    };
  }

  // 3. Проверка пересечений с уже помещёнными в коробку товарами (высота укладки и хрупкость)
  let supportY = bounds.floorY;
  let stackedOnFragile = false;
  let stackedOnUpright = false;

  const pMinX = snappedX - halfW + 0.006;
  const pMaxX = snappedX + halfW - 0.006;
  const pMinZ = snappedZ - halfD + 0.006;
  const pMaxZ = snappedZ + halfD - 0.006;

  for (const other of session.products) {
    if (other.id === product.id || !other.packingData?.packed) {
      continue;
    }

    const oDims = getEffectiveProductDimensions(other);
    const ox = other.model.position.x;
    const oz = other.model.position.z;
    const oy = other.model.position.y;

    const oMinX = ox - oDims.width / 2 + 0.006;
    const oMaxX = ox + oDims.width / 2 - 0.006;
    const oMinZ = oz - oDims.depth / 2 + 0.006;
    const oMaxZ = oz + oDims.depth / 2 - 0.006;

    const overlapsXZ = pMinX < oMaxX && pMaxX > oMinX && pMinZ < oMaxZ && pMaxZ > oMinZ;
    if (overlapsXZ) {
      const otherTopY = oy + oDims.height;
      if (otherTopY > supportY) {
        supportY = otherTopY;
        stackedOnFragile = Boolean(other.fragile);
        stackedOnUpright =
          other.modelType === 'bottle' ||
          other.modelType === 'mug' ||
          other.modelType === 'vase' ||
          other.modelType === 'headphones';
      }
    }
  }

  // Товар можно укладывать поверх размещённого на дне защитного наполнителя
  for (const filler of session.fillers) {
    if (!filler || !filler.placed || !filler.model) {
      continue;
    }
    const fDims = getEffectiveFillerDimensions(filler);
    const fx = filler.model.position.x;
    const fz = filler.model.position.z;
    const fy = filler.model.position.y;
    const overlapsXZ =
      pMinX < fx + fDims.width / 2 - 0.006 &&
      pMaxX > fx - fDims.width / 2 + 0.006 &&
      pMinZ < fz + fDims.depth / 2 - 0.006 &&
      pMaxZ > fz - fDims.depth / 2 + 0.006;

    if (overlapsXZ) {
      const fillerTopY = fy + fDims.height;
      if (fillerTopY > supportY) {
        supportY = fillerTopY;
      }
    }
  }

  if (stackedOnFragile) {
    return {
      valid: false,
      reason: 'Нельзя ставить товар поверх хрупкого предмета — выберите свободное место',
      snappedX,
      snappedY: supportY,
      snappedZ,
      effDims,
    };
  }

  if (stackedOnUpright) {
    return {
      valid: false,
      reason: 'На этот предмет нельзя укладывать сверху — сдвиньте товар в сторону',
      snappedX,
      snappedY: supportY,
      snappedZ,
      effDims,
    };
  }

  // 4. Проверка вместимости по высоте коробки
  if (supportY + effDims.height > bounds.maxY + 0.004) {
    return {
      valid: false,
      reason: 'Не помещается по высоте коробки — освободите место на дне',
      snappedX,
      snappedY: supportY,
      snappedZ,
      effDims,
    };
  }

  return {
    valid: true,
    reason: 'Отлично! Отпустите палец, чтобы уложить товар в коробку',
    snappedX,
    snappedY: roundThree(supportY),
    snappedZ,
    effDims,
  };
}

/**
 * Применяет цветовой акцент выделения к 3D-модели товара без порчи оригинальных материалов.
 * @param {object | null} product
 * @param {'none' | 'selected' | 'valid' | 'invalid'} mode
 */
function setProductHighlight(product, mode = 'none') {
  if (!product || !product.model) {
    return;
  }

  product.model.traverse((child) => {
    if (!child.isMesh || !child.material) {
      return;
    }

    const mat = child.material;
    if (!('emissive' in mat)) {
      return;
    }

    if (!EMISSIVE_SAVE_MAP.has(mat)) {
      EMISSIVE_SAVE_MAP.set(mat, {
        hex: mat.emissive.getHex(),
        intensity: mat.emissiveIntensity ?? 1,
      });
    }

    const saved = EMISSIVE_SAVE_MAP.get(mat);
    if (mode === 'none') {
      mat.emissive.setHex(saved.hex);
      mat.emissiveIntensity = saved.intensity;
    } else if (mode === 'valid') {
      mat.emissive.setHex(0x16a34a);
      mat.emissiveIntensity = Math.max(0.45, saved.intensity);
    } else if (mode === 'invalid') {
      mat.emissive.setHex(0xdc2626);
      mat.emissiveIntensity = Math.max(0.5, saved.intensity);
    } else {
      mat.emissive.setHex(0x2563eb);
      mat.emissiveIntensity = Math.max(0.38, saved.intensity);
    }
  });
}

/**
 * Создаёт или обновляет визуальную 3D-рамку зоны размещения товара на дне/поверхности.
 */
function updateFootprintHelper(visible, x = 0, y = 0, z = 0, width = 0.2, depth = 0.2, valid = true) {
  if (!packingState.scene) {
    return;
  }

  if (!packingState.footprintHelper) {
    const geo = new THREE.PlaneGeometry(1, 1);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.visible = false;
    mesh.name = 'PackingPlacementGuide';
    packingState.scene.add(mesh);
    packingState.footprintHelper = mesh;
  }

  const helper = packingState.footprintHelper;
  helper.visible = Boolean(visible);
  if (!visible) {
    return;
  }

  helper.position.set(x, y + 0.003, z);
  helper.scale.set(Math.max(0.04, width), Math.max(0.04, depth), 1);
  helper.material.color.setHex(valid ? 0x22c55e : 0xef4444);
}

/**
 * Раскладывает созданные товары заказа на левой половине упаковочного стола.
 * @param {Array<object>} products
 */
function arrangeProductsOnTable(products) {
  const count = products.length;
  const cols = count <= 3 ? 1 : 2;
  const rows = Math.ceil(count / cols);

  const zStart = -0.68;
  const zEnd = -0.18;
  const xCols = cols === 1 ? [4.34] : [4.2, 4.54];

  for (let i = 0; i < count; i += 1) {
    const product = products[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const t = rows > 1 ? row / (rows - 1) : 0.5;
    const posX = xCols[col];
    const posZ = zStart + (zEnd - zStart) * t;
    const posY = PACKING_TABLE_SURFACE_Y;

    product.model.position.set(posX, posY, posZ);
    product.model.rotation.set(0, 0, 0);
    product.packingData.packed = false;
    product.packingData.parcelId = null;
    product.packingData.rotationStep = 0;
    product.packingData.rotationY = 0;
    product.packingData.homePosition = {x: posX, y: posY, z: posZ};
  }
}

/**
 * Возвращает товар на его место выкладки на упаковочном столе.
 * @param {object} product
 */
function returnProductToStaging(product) {
  if (!product || !product.model) {
    return;
  }
  const home = product.packingData?.homePosition || {
    x: 4.34,
    y: PACKING_TABLE_SURFACE_Y,
    z: -0.45,
  };
  product.packingData.packed = false;
  product.packingData.parcelId = null;
  product.model.position.set(home.x, home.y, home.z);
}

/**
 * Устанавливает сообщение подсказки/ошибки в интерфейсе упаковки.
 * @param {string} message
 * @param {'info' | 'success' | 'error'} [type='info']
 */
function setPackingFeedback(message, type = 'info') {
  packingState.feedbackMessage = message;
  packingState.feedbackType = type;

  const {feedbackEl} = packingState.uiRefs;
  if (feedbackEl) {
    feedbackEl.textContent = message;
    feedbackEl.dataset.tone = type;
  }
}

/**
 * Создаёт DOM-интерфейс режима упаковки (адаптирован под touch-экран Android).
 */
function ensurePackingUI() {
  if (packingState.uiRoot && packingState.uiRoot.isConnected) {
    return;
  }

  const container = packingState.appContainer || document.getElementById('app');
  if (!container) {
    return;
  }

  const root = document.createElement('section');
  root.id = 'packing-ui';
  root.className = 'is-hidden';
  root.setAttribute('aria-hidden', 'true');
  root.setAttribute('aria-label', 'Режим упаковки посылки');

  root.innerHTML = `
    <div id="packing-touch-area" aria-label="Рабочая область упаковки"></div>

    <header class="packing-top-bar">
      <div class="packing-order-summary">
        <div class="packing-order-title">Заказ</div>
        <div class="packing-order-meta"></div>
      </div>
      <div class="packing-top-right">
        <div class="packing-progress-badge">0 / 0</div>
        <button type="button" class="packing-exit-btn">Выйти</button>
      </div>
    </header>

    <div class="packing-bottom-panel">
      <div class="packing-feedback" data-tone="info">Нажмите на товар и перетащите его в коробку</div>
      <div class="packing-items-strip" aria-label="Список товаров заказа"></div>
      <div class="packing-filler-strip" aria-label="Выбор защитного наполнителя"></div>
      <div class="packing-actions-row">
        <button type="button" class="packing-rotate-btn" disabled>Повернуть 90°</button>
        <button type="button" class="packing-deselect-btn" disabled>Снять выбор</button>
        <button type="button" class="packing-finish-btn" disabled>Завершить упаковку</button>
      </div>
    </div>
  `;

  container.appendChild(root);

  packingState.uiRoot = root;
  packingState.uiRefs = {
    touchArea: root.querySelector('#packing-touch-area'),
    orderTitleEl: root.querySelector('.packing-order-title'),
    orderMetaEl: root.querySelector('.packing-order-meta'),
    progressBadgeEl: root.querySelector('.packing-progress-badge'),
    exitBtn: root.querySelector('.packing-exit-btn'),
    feedbackEl: root.querySelector('.packing-feedback'),
    itemsStripEl: root.querySelector('.packing-items-strip'),
    fillerStripEl: root.querySelector('.packing-filler-strip'),
    rotateBtn: root.querySelector('.packing-rotate-btn'),
    deselectBtn: root.querySelector('.packing-deselect-btn'),
    finishBtn: root.querySelector('.packing-finish-btn'),
  };

  bindPackingUIEvents();
}

/**
 * Обновляет отображение заказа, прогресса, списка товаров и кнопок управления в интерфейсе упаковки.
 */
function renderPackingUI() {
  const {session, uiRefs, selectedProduct, selectedFiller} = packingState;
  if (!packingState.uiRoot || !session.order) {
    return;
  }

  syncSessionMetrics();

  const totalCount = session.products.length;
  const packedCount = session.packedProductIds.length;
  const maxWeight = session.parcel ? session.parcel.maxWeight : session.order.totalWeight;
  const boxName = session.parcel ? session.parcel.name : 'Коробка';
  const protection = session.protection || evaluateOrderProtection({
    order: session.order,
    products: session.products,
    parcel: session.parcel,
    fillers: session.fillers,
  });

  if (uiRefs.orderTitleEl) {
    uiRefs.orderTitleEl.textContent = `Заказ ${session.order.orderNumber} • ${boxName}`;
  }
  if (uiRefs.orderMetaEl) {
    uiRefs.orderMetaEl.textContent =
      `Вес: ${session.currentWeight.toFixed(2)} / ${maxWeight} кг • ${protection.summaryText}`;
  }
  if (uiRefs.progressBadgeEl) {
    uiRefs.progressBadgeEl.textContent = `Товары: ${packedCount} / ${totalCount}`;
  }

  if (uiRefs.itemsStripEl) {
    uiRefs.itemsStripEl.replaceChildren();
    for (const product of session.products) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'packing-item-chip';
      if (product.packingData?.packed) {
        chip.classList.add('is-packed');
      }
      if (selectedProduct && selectedProduct.id === product.id) {
        chip.classList.add('is-selected');
      }

      const statusMark = product.packingData?.packed ? '✓ ' : '';
      const fragileTag = product.fragile ? ' [хруп.]' : '';
      chip.textContent = `${statusMark}${product.name}${fragileTag}`;
      chip.addEventListener('click', () => {
        if (packingState.phase !== PACKING_STATUSES.ACTIVE) {
          return;
        }
        selectProduct(product);
      });
      uiRefs.itemsStripEl.appendChild(chip);
    }
  }

  if (uiRefs.fillerStripEl) {
    uiRefs.fillerStripEl.replaceChildren();
    const defs = getFillerDefinitions();
    for (const def of defs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'packing-filler-chip';
      const usedCount = protection.countsByType[def.type] || 0;
      if (selectedFiller && selectedFiller.type === def.type) {
        btn.classList.add('is-active');
      }
      btn.textContent = usedCount > 0 ? `+ ${def.shortName} (${usedCount})` : `+ ${def.shortName}`;
      btn.addEventListener('click', () => {
        if (packingState.phase !== PACKING_STATUSES.ACTIVE) {
          return;
        }
        spawnOrSelectFillerType(def.type);
      });
      uiRefs.fillerStripEl.appendChild(btn);
    }

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'packing-remove-filler-btn';
    removeBtn.textContent = 'Удалить';
    removeBtn.disabled = !selectedFiller;
    removeBtn.addEventListener('click', () => {
      if (packingState.phase !== PACKING_STATUSES.ACTIVE) {
        return;
      }
      removeSelectedFiller();
    });
    uiRefs.fillerStripEl.appendChild(removeBtn);
  }

  const hasSelection = Boolean(selectedProduct || selectedFiller);
  if (uiRefs.rotateBtn) {
    uiRefs.rotateBtn.disabled = !hasSelection;
  }
  if (uiRefs.deselectBtn) {
    uiRefs.deselectBtn.disabled = !hasSelection;
  }

  const weightValid = session.parcel ? session.currentWeight <= session.parcel.maxWeight + 0.001 : false;
  const allProductsPacked = totalCount > 0 && packedCount === totalCount;
  const canComplete = allProductsPacked && weightValid && protection.valid;
  if (uiRefs.finishBtn) {
    uiRefs.finishBtn.disabled = !canComplete;
  }

  if (
    allProductsPacked &&
    weightValid &&
    !protection.valid &&
    protection.missingReason &&
    !packingState.isDragging &&
    !selectedProduct &&
    !selectedFiller
  ) {
    setPackingFeedback(protection.missingReason, 'error');
  }
}

/**
 * Выбирает товар и подсвечивает его в сцене.
 * @param {object | null} product
 */
function selectProduct(product) {
  if (packingState.selectedFiller) {
    setProductHighlight(packingState.selectedFiller, 'none');
    if (!packingState.selectedFiller.placed && packingState.selectedFiller.homePosition) {
      const fHome = packingState.selectedFiller.homePosition;
      packingState.selectedFiller.model.position.set(fHome.x, fHome.y, fHome.z);
    }
    packingState.selectedFiller = null;
  }

  if (packingState.selectedProduct && packingState.selectedProduct !== product) {
    setProductHighlight(packingState.selectedProduct, 'none');
    if (
      !packingState.selectedProduct.packingData?.packed &&
      packingState.selectedProduct.packingData?.homePosition
    ) {
      const home = packingState.selectedProduct.packingData.homePosition;
      packingState.selectedProduct.model.position.set(home.x, home.y, home.z);
    }
  }

  packingState.selectedProduct = product;

  if (product) {
    setProductHighlight(product, 'selected');
    if (!product.packingData?.packed && product.packingData?.homePosition) {
      const home = product.packingData.homePosition;
      product.model.position.set(home.x, home.y + 0.025, home.z);
    }
    setPackingFeedback(
      `Выбрано: «${product.name}» (${product.weight} кг). Перетащите в коробку или поверните.`,
      'info',
    );
  } else {
    updateFootprintHelper(false);
    setPackingFeedback('Нажмите на товар или выберите наполнитель для укладки в коробку.', 'info');
  }

  renderPackingUI();
}

/**
 * Выбирает экземпляр защитного наполнителя для перетаскивания, поворота или удаления.
 * @param {object | null} filler
 */
function selectFiller(filler) {
  if (packingState.selectedProduct) {
    setProductHighlight(packingState.selectedProduct, 'none');
    if (
      !packingState.selectedProduct.packingData?.packed &&
      packingState.selectedProduct.packingData?.homePosition
    ) {
      const home = packingState.selectedProduct.packingData.homePosition;
      packingState.selectedProduct.model.position.set(home.x, home.y, home.z);
    }
    packingState.selectedProduct = null;
  }

  if (packingState.selectedFiller && packingState.selectedFiller !== filler) {
    setProductHighlight(packingState.selectedFiller, 'none');
    if (!packingState.selectedFiller.placed && packingState.selectedFiller.homePosition) {
      const home = packingState.selectedFiller.homePosition;
      packingState.selectedFiller.model.position.set(home.x, home.y, home.z);
    }
  }

  packingState.selectedFiller = filler;

  if (filler) {
    setProductHighlight(filler, 'selected');
    if (!filler.placed && filler.homePosition) {
      filler.model.position.set(filler.homePosition.x, filler.homePosition.y + 0.025, filler.homePosition.z);
    }
    const hintAction = filler.placed
      ? 'Перетащите по коробке, вытащите наружу или нажмите «Удалить».'
      : 'Перетащите в коробку рядом с товарами или поверх них.';
    setPackingFeedback(`Выбрано: «${filler.name}». ${hintAction}`, 'info');
  } else {
    updateFootprintHelper(false);
    setPackingFeedback('Нажмите на товар или выберите наполнитель для укладки в коробку.', 'info');
  }

  renderPackingUI();
}

/**
 * Создаёт на столе выбранный тип наполнителя (или выделяет уже выложенный заготовкой на столе).
 * @param {string} fillerType
 */
function spawnOrSelectFillerType(fillerType) {
  const {session} = packingState;
  if (!session.order || !packingState.scene) {
    return null;
  }

  if (packingState.stagedFiller && !packingState.stagedFiller.placed) {
    if (packingState.stagedFiller.type === fillerType) {
      selectFiller(packingState.stagedFiller);
      return packingState.stagedFiller;
    }
    const oldId = packingState.stagedFiller.id;
    session.fillers = session.fillers.filter((f) => f.id !== oldId);
    removeFiller(oldId);
    packingState.stagedFiller = null;
  }

  const filler = createFiller({
    type: fillerType,
    orderId: session.orderId,
    parcelId: session.parcelId,
    scene: packingState.scene,
    position: FILLER_STAGING_POS,
    placed: false,
  });
  filler.homePosition = {...FILLER_STAGING_POS};
  session.fillers.push(filler);
  packingState.stagedFiller = filler;
  selectFiller(filler);
  return filler;
}

/**
 * Удаляет выбранный наполнитель (с коробки или со стола).
 */
export function removeSelectedFiller() {
  const filler = packingState.selectedFiller;
  if (!filler || packingState.phase !== PACKING_STATUSES.ACTIVE) {
    return false;
  }

  const removedName = filler.name;
  if (packingState.stagedFiller && packingState.stagedFiller.id === filler.id) {
    packingState.stagedFiller = null;
  }
  packingState.selectedFiller = null;
  packingState.session.fillers = packingState.session.fillers.filter((f) => f.id !== filler.id);
  removeFiller(filler.id);

  if (packingState.session.parcel) {
    reconcilePlacedFillersSupport({
      parcel: packingState.session.parcel,
      parcelBounds: getParcelWorldInnerBounds(packingState.session.parcel),
      products: packingState.session.products,
      fillers: packingState.session.fillers,
    });
  }

  updateFootprintHelper(false);
  setPackingFeedback(`Наполнитель «${removedName}» удалён.`, 'info');
  renderPackingUI();
  return true;
}

/**
 * Возвращает неразмещённый наполнитель на точку выдачи на столе.
 * @param {object} filler
 */
function returnFillerToStaging(filler) {
  if (!filler || !filler.model) {
    return;
  }
  const home = filler.homePosition || FILLER_STAGING_POS;
  filler.placed = false;
  filler.placementZone = 'staged';
  filler.model.position.set(home.x, home.y, home.z);
  packingState.stagedFiller = filler;
}

/**
 * Поворачивает выбранный товар или наполнитель на 90° вокруг вертикальной оси.
 */
export function rotateSelectedProduct() {
  if (packingState.phase !== PACKING_STATUSES.ACTIVE) {
    return false;
  }

  if (packingState.selectedFiller) {
    const filler = packingState.selectedFiller;
    const nextStep = ((filler.rotationStep || 0) + 1) % 4;
    filler.rotationStep = nextStep;
    filler.rotationY = (Math.PI / 2) * nextStep;
    filler.model.rotation.y = filler.rotationY;

    if (filler.placed && packingState.session.parcel) {
      filler.placed = false;
      syncSessionMetrics();
      const check = validateFillerPlacement({
        filler,
        parcel: packingState.session.parcel,
        worldX: filler.model.position.x,
        worldZ: filler.model.position.z,
        parcelBounds: getParcelWorldInnerBounds(packingState.session.parcel),
        products: packingState.session.products,
        existingFillers: packingState.session.fillers,
        currentWeight: packingState.session.currentWeight,
      });
      if (check.valid) {
        filler.placed = true;
        filler.placementZone = check.placementZone;
        filler.model.position.set(check.snappedX, check.snappedY, check.snappedZ);
        setPackingFeedback(`«${filler.name}» повёрнут на 90°.`, 'success');
      } else {
        returnFillerToStaging(filler);
        setPackingFeedback(check.reason, 'error');
      }
    } else {
      setPackingFeedback(`«${filler.name}» повёрнут на 90°. Перетащите в коробку.`, 'info');
    }

    renderPackingUI();
    return true;
  }

  const product = packingState.selectedProduct;
  if (!product) {
    return false;
  }

  const nextStep = ((product.packingData?.rotationStep || 0) + 1) % 4;
  product.packingData.rotationStep = nextStep;
  product.packingData.rotationY = (Math.PI / 2) * nextStep;
  product.model.rotation.y = product.packingData.rotationY;

  // Если товар уже лежит в коробке — проверяем, помещается ли он после поворота
  if (product.packingData.packed && packingState.session.parcel) {
    product.packingData.packed = false;
    const check = validateParcelPlacement(
      product,
      product.model.position.x,
      product.model.position.z,
    );
    if (check.valid) {
      product.packingData.packed = true;
      product.model.position.set(check.snappedX, check.snappedY, check.snappedZ);
      setPackingFeedback(`«${product.name}» повёрнут на 90°.`, 'success');
    } else {
      returnProductToStaging(product);
      setPackingFeedback(check.reason, 'error');
    }
  } else {
    setPackingFeedback(`«${product.name}» повёрнут на 90°. Перетащите в коробку.`, 'info');
  }

  renderPackingUI();
  return true;
}

/**
 * Снимает выделение с выбранного товара или наполнителя.
 */
export function deselectPackingProduct() {
  if (packingState.selectedFiller) {
    selectFiller(null);
    return;
  }
  if (!packingState.selectedProduct) {
    return;
  }
  selectProduct(null);
}

/**
 * Ищет товар или наполнитель по касанию экрана (Raycaster + допуск ближайшего центра на экране для Android).
 * @param {number} clientX
 * @param {number} clientY
 * @returns {{ kind: 'product' | 'filler', item: object } | null}
 */
function pickProductAtClientPos(clientX, clientY) {
  const {touchArea} = packingState.uiRefs;
  const {camera, raycaster, session, tempPointerNdc, tempProj} = packingState;
  const allPickables = [...session.products, ...session.fillers];
  if (!touchArea || !camera || allPickables.length === 0) {
    return null;
  }

  const rect = touchArea.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }

  tempPointerNdc.set(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1,
  );

  camera.updateMatrixWorld();
  raycaster.near = 0.05;
  raycaster.far = 10;
  raycaster.setFromCamera(tempPointerNdc, camera);

  const models = allPickables.map((entry) => entry.model).filter(Boolean);
  const hits = raycaster.intersectObjects(models, true);

  if (hits.length > 0) {
    let curr = hits[0].object;
    while (curr) {
      const productId = curr.userData?.productId;
      if (productId) {
        const found = session.products.find((p) => p.id === productId);
        if (found) {
          return {kind: 'product', item: found};
        }
      }
      const fillerId = curr.userData?.fillerId;
      if (fillerId) {
        const foundFiller = session.fillers.find((f) => f.id === fillerId);
        if (foundFiller) {
          return {kind: 'filler', item: foundFiller};
        }
      }
      curr = curr.parent;
    }
  }

  // Запасной мягкий поиск ближайшего товара или наполнителя в радиусе касания пальцем
  let bestHit = null;
  let bestDistPx = TOUCH_PICK_TOLERANCE_PX;

  for (const product of session.products) {
    if (!product.model) {
      continue;
    }
    tempProj.copy(product.model.position);
    tempProj.y += product.height * 0.5;
    tempProj.project(camera);

    const sx = rect.left + ((tempProj.x + 1) * 0.5) * rect.width;
    const sy = rect.top + ((-tempProj.y + 1) * 0.5) * rect.height;
    const dist = Math.hypot(clientX - sx, clientY - sy);
    if (dist < bestDistPx) {
      bestDistPx = dist;
      bestHit = {kind: 'product', item: product};
    }
  }

  for (const filler of session.fillers) {
    if (!filler.model) {
      continue;
    }
    tempProj.copy(filler.model.position);
    tempProj.y += filler.height * 0.5;
    tempProj.project(camera);

    const sx = rect.left + ((tempProj.x + 1) * 0.5) * rect.width;
    const sy = rect.top + ((-tempProj.y + 1) * 0.5) * rect.height;
    const dist = Math.hypot(clientX - sx, clientY - sy);
    if (dist < bestDistPx) {
      bestDistPx = dist;
      bestHit = {kind: 'filler', item: filler};
    }
  }

  return bestHit;
}

/**
 * Проецирует касание на горизонтальную плоскость перетаскивания над столом.
 * @param {number} clientX
 * @param {number} clientY
 * @returns {THREE.Vector3 | null}
 */
function raycastToDragPlane(clientX, clientY) {
  const {touchArea} = packingState.uiRefs;
  const {camera, raycaster, dragPlane, dragIntersectPoint, tempPointerNdc} = packingState;
  if (!touchArea || !camera) {
    return null;
  }

  const rect = touchArea.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }

  tempPointerNdc.set(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1,
  );

  raycaster.setFromCamera(tempPointerNdc, camera);
  const hit = raycaster.ray.intersectPlane(dragPlane, dragIntersectPoint);
  return hit ? dragIntersectPoint : null;
}

/**
 * Подключает сенсорные обработчики (только Pointer Events) к интерфейсу упаковки.
 */
function bindPackingUIEvents() {
  const {touchArea, exitBtn, rotateBtn, deselectBtn, finishBtn} = packingState.uiRefs;

  if (packingState.unbindTouchEvents) {
    packingState.unbindTouchEvents();
    packingState.unbindTouchEvents = null;
  }

  const handleExit = () => cancelPacking();
  const handleRotate = () => rotateSelectedProduct();
  const handleDeselect = () => deselectPackingProduct();
  const handleFinish = () => completePacking();

  exitBtn?.addEventListener('click', handleExit);
  rotateBtn?.addEventListener('click', handleRotate);
  deselectBtn?.addEventListener('click', handleDeselect);
  finishBtn?.addEventListener('click', handleFinish);

  const handlePointerDown = (event) => {
    if (
      packingState.phase !== PACKING_STATUSES.ACTIVE ||
      packingState.activePointerId !== null
    ) {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }

    event.preventDefault();

    const picked = pickProductAtClientPos(event.clientX, event.clientY);
    if (!picked) {
      if (packingState.selectedProduct || packingState.selectedFiller) {
        deselectPackingProduct();
      }
      return;
    }

    if (picked.kind === 'filler') {
      const filler = picked.item;
      if (filler.placed) {
        filler.placed = false;
        filler.placementZone = 'staged';
        syncSessionMetrics();
        if (packingState.session.parcel) {
          reconcilePlacedFillersSupport({
            parcel: packingState.session.parcel,
            parcelBounds: getParcelWorldInnerBounds(packingState.session.parcel),
            products: packingState.session.products,
            fillers: packingState.session.fillers,
          });
        }
      }
      selectFiller(filler);
      packingState.activePointerId = event.pointerId;
      packingState.isDragging = false;
      packingState.pointerStartX = event.clientX;
      packingState.pointerStartY = event.clientY;

      const planePoint = raycastToDragPlane(event.clientX, event.clientY);
      if (planePoint) {
        packingState.dragOffsetX = filler.model.position.x - planePoint.x;
        packingState.dragOffsetZ = filler.model.position.z - planePoint.z;
      } else {
        packingState.dragOffsetX = 0;
        packingState.dragOffsetZ = 0;
      }
    } else {
      const product = picked.item;
      // Если товар уже был в коробке — временно освобождаем его для перекладки
      if (product.packingData?.packed) {
        product.packingData.packed = false;
        product.packingData.parcelId = null;
        syncSessionMetrics();
        if (packingState.session.parcel) {
          reconcilePlacedFillersSupport({
            parcel: packingState.session.parcel,
            parcelBounds: getParcelWorldInnerBounds(packingState.session.parcel),
            products: packingState.session.products,
            fillers: packingState.session.fillers,
          });
        }
      }

      selectProduct(product);
      packingState.activePointerId = event.pointerId;
      packingState.isDragging = false;
      packingState.pointerStartX = event.clientX;
      packingState.pointerStartY = event.clientY;

      const planePoint = raycastToDragPlane(event.clientX, event.clientY);
      if (planePoint) {
        packingState.dragOffsetX = product.model.position.x - planePoint.x;
        packingState.dragOffsetZ = product.model.position.z - planePoint.z;
      } else {
        packingState.dragOffsetX = 0;
        packingState.dragOffsetZ = 0;
      }
    }

    try {
      touchArea?.setPointerCapture?.(event.pointerId);
    } catch {
      // Игнорируем ошибку, если захват указателя недоступен
    }
  };

  const handlePointerMove = (event) => {
    const activeEntity = packingState.selectedProduct || packingState.selectedFiller;
    if (
      event.pointerId !== packingState.activePointerId ||
      packingState.phase !== PACKING_STATUSES.ACTIVE ||
      !activeEntity
    ) {
      return;
    }

    event.preventDefault();
    const isFiller = Boolean(packingState.selectedFiller);

    if (!packingState.isDragging) {
      const dist = Math.hypot(
        event.clientX - packingState.pointerStartX,
        event.clientY - packingState.pointerStartY,
      );
      if (dist < SELECTION_TAP_MAX_DIST_PX) {
        return;
      }
      packingState.isDragging = true;
    }

    const planePoint = raycastToDragPlane(event.clientX, event.clientY);
    if (!planePoint) {
      return;
    }

    const targetX = clamp(
      planePoint.x + packingState.dragOffsetX,
      TABLE_WORKSPACE_BOUNDS.minX,
      TABLE_WORKSPACE_BOUNDS.maxX,
    );
    const targetZ = clamp(
      planePoint.z + packingState.dragOffsetZ,
      TABLE_WORKSPACE_BOUNDS.minZ,
      TABLE_WORKSPACE_BOUNDS.maxZ,
    );

    activeEntity.model.position.set(
      targetX,
      PACKING_TABLE_SURFACE_Y + DRAG_LIFT_HEIGHT,
      targetZ,
    );

    const overParcel = isPointOverParcelZone(targetX, targetZ, packingState.session.parcel);
    if (overParcel) {
      const validation = isFiller
        ? validateFillerPlacement({
            filler: activeEntity,
            parcel: packingState.session.parcel,
            worldX: targetX,
            worldZ: targetZ,
            parcelBounds: getParcelWorldInnerBounds(packingState.session.parcel),
            products: packingState.session.products,
            existingFillers: packingState.session.fillers,
            currentWeight: packingState.session.currentWeight,
          })
        : validateParcelPlacement(activeEntity, targetX, targetZ);

      packingState.lastValidation = validation;
      setProductHighlight(activeEntity, validation.valid ? 'valid' : 'invalid');
      updateFootprintHelper(
        true,
        validation.snappedX,
        validation.snappedY,
        validation.snappedZ,
        validation.effDims.width,
        validation.effDims.depth,
        validation.valid,
      );
      setPackingFeedback(validation.reason, validation.valid ? 'success' : 'error');
    } else {
      packingState.lastValidation = null;
      setProductHighlight(activeEntity, 'selected');
      updateFootprintHelper(false);
      setPackingFeedback(
        isFiller
          ? 'Перетащите наполнитель в коробку или отпустите снаружи, чтобы убрать.'
          : 'Перетащите товар внутрь открытой коробки.',
        'info',
      );
    }
  };

  const finishPointerDrag = (event) => {
    if (event.pointerId !== packingState.activePointerId) {
      return;
    }

    try {
      if (touchArea?.hasPointerCapture?.(event.pointerId)) {
        touchArea.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Игнорируем ошибку освобождения
    }

    const wasDragging = packingState.isDragging;
    const filler = packingState.selectedFiller;
    const product = packingState.selectedProduct;
    packingState.activePointerId = null;
    packingState.isDragging = false;
    updateFootprintHelper(false);

    if ((!product && !filler) || !wasDragging) {
      renderPackingUI();
      return;
    }

    if (filler) {
      const curX = filler.model.position.x;
      const curZ = filler.model.position.z;
      const overParcel = isPointOverParcelZone(curX, curZ, packingState.session.parcel);

      if (overParcel) {
        const check = validateFillerPlacement({
          filler,
          parcel: packingState.session.parcel,
          worldX: curX,
          worldZ: curZ,
          parcelBounds: getParcelWorldInnerBounds(packingState.session.parcel),
          products: packingState.session.products,
          existingFillers: packingState.session.fillers,
          currentWeight: packingState.session.currentWeight,
        });
        if (check.valid) {
          filler.model.position.set(check.snappedX, check.snappedY, check.snappedZ);
          filler.placed = true;
          filler.parcelId = packingState.session.parcel.id;
          filler.placementZone = check.placementZone;
          if (packingState.stagedFiller && packingState.stagedFiller.id === filler.id) {
            packingState.stagedFiller = null;
          }
          setProductHighlight(filler, 'none');
          packingState.selectedFiller = null;
          syncSessionMetrics();
          setPackingFeedback(`Наполнитель «${filler.name}» уложен в коробку.`, 'success');
        } else {
          returnFillerToStaging(filler);
          setProductHighlight(filler, 'selected');
          setPackingFeedback(check.reason, 'error');
        }
      } else {
        // Вытащенный за пределы коробки наполнитель удаляется, чтобы не мешать на столе
        if (packingState.stagedFiller && packingState.stagedFiller.id === filler.id) {
          packingState.stagedFiller = null;
        }
        packingState.selectedFiller = null;
        packingState.session.fillers = packingState.session.fillers.filter((f) => f.id !== filler.id);
        removeFiller(filler.id);
        syncSessionMetrics();
        setPackingFeedback(`Наполнитель «${filler.name}» убран.`, 'info');
      }

      renderPackingUI();
      return;
    }

    const curX = product.model.position.x;
    const curZ = product.model.position.z;
    const overParcel = isPointOverParcelZone(curX, curZ, packingState.session.parcel);

    if (overParcel) {
      const check = validateParcelPlacement(product, curX, curZ);
      if (check.valid) {
        product.model.position.set(check.snappedX, check.snappedY, check.snappedZ);
        product.packingData.packed = true;
        product.packingData.parcelId = packingState.session.parcel.id;
        product.packingData.slotOffset = {
          x: roundThree(check.snappedX - packingState.session.parcel.model.position.x),
          y: roundThree(check.snappedY - packingState.session.parcel.model.position.y),
          z: roundThree(check.snappedZ - packingState.session.parcel.model.position.z),
        };
        setProductHighlight(product, 'none');
        packingState.selectedProduct = null;
        syncSessionMetrics();
        setPackingFeedback(`Товар «${product.name}» помещён в коробку.`, 'success');
      } else {
        // Ошибка размещения: возвращаем товар обратно на стол без застревания в стенках коробки
        returnProductToStaging(product);
        setProductHighlight(product, 'selected');
        setPackingFeedback(check.reason, 'error');
      }
    } else {
      returnProductToStaging(product);
      setProductHighlight(product, 'selected');
      setPackingFeedback(`«${product.name}» возвращён на стол. Перетащите его в коробку.`, 'info');
    }

    renderPackingUI();
  };

  touchArea?.addEventListener('pointerdown', handlePointerDown);
  touchArea?.addEventListener('pointermove', handlePointerMove);
  touchArea?.addEventListener('pointerup', finishPointerDrag);
  touchArea?.addEventListener('pointercancel', finishPointerDrag);

  packingState.unbindTouchEvents = () => {
    exitBtn?.removeEventListener('click', handleExit);
    rotateBtn?.removeEventListener('click', handleRotate);
    deselectBtn?.removeEventListener('click', handleDeselect);
    finishBtn?.removeEventListener('click', handleFinish);
    touchArea?.removeEventListener('pointerdown', handlePointerDown);
    touchArea?.removeEventListener('pointermove', handlePointerMove);
    touchArea?.removeEventListener('pointerup', finishPointerDrag);
    touchArea?.removeEventListener('pointercancel', finishPointerDrag);
  };
}

/**
 * Управляет видимостью интерфейса упаковки и переключением с основным HUD.
 * @param {boolean} visible
 */
function setPackingUIVisible(visible) {
  if (packingState.uiRoot) {
    packingState.uiRoot.classList.toggle('is-hidden', !visible);
    packingState.uiRoot.setAttribute('aria-hidden', String(!visible));
  }

  if (packingState.touchControlsEl) {
    packingState.touchControlsEl.classList.toggle('is-hidden', visible);
    packingState.touchControlsEl.setAttribute('aria-hidden', String(visible));
  }
}

/**
 * Освобождает созданные товары и коробку текущей сессии упаковки.
 */
function cleanupSessionObjects() {
  const {session} = packingState;

  if (packingState.selectedProduct) {
    setProductHighlight(packingState.selectedProduct, 'none');
    packingState.selectedProduct = null;
  }

  if (packingState.selectedFiller) {
    setProductHighlight(packingState.selectedFiller, 'none');
    packingState.selectedFiller = null;
  }
  packingState.stagedFiller = null;

  updateFootprintHelper(false);

  for (const product of session.products) {
    removeProduct(product.id);
  }
  session.products = [];

  clearAllFillers();
  session.fillers = [];
  session.protection = null;

  if (session.parcel) {
    removeParcel(session.parcel.id);
    session.parcel = null;
  }

  session.packedProductIds = [];
  session.currentWeight = 0;
}

/**
 * Обновляет отображение сенсорной кнопки «Начать упаковку» рядом со столом упаковки.
 */
function updatePackingTriggerButton() {
  const btn = packingState.triggerButtonEl;
  const actionContainer = packingState.actionButtonsEl;
  if (!actionContainer) {
    return;
  }

  if (packingState.phase !== PACKING_STATUSES.IDLE || !packingState.camera) {
    if (btn && btn.parentNode) {
      btn.parentNode.removeChild(btn);
    }
    return;
  }

  const selected = getSelectedInteraction();
  const isLookingAtTable = selected?.entry?.id === 'PackingTable';
  const camPos = packingState.camera.position;
  const distToTable = Math.hypot(
    camPos.x - PACKING_TABLE_CENTER.x,
    camPos.z - PACKING_TABLE_CENTER.z,
  );
  const shouldShow = isLookingAtTable || distToTable <= PACKING_TRIGGER_DISTANCE_M;

  if (shouldShow) {
    if (!packingState.triggerButtonEl) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.packingTrigger = 'true';
      button.textContent = 'Начать упаковку';
      button.addEventListener('click', () => {
        startPackingSession();
      });
      packingState.triggerButtonEl = button;
    }
    if (packingState.triggerButtonEl.parentNode !== actionContainer) {
      actionContainer.appendChild(packingState.triggerButtonEl);
    }
  } else if (btn && btn.parentNode) {
    btn.parentNode.removeChild(btn);
  }
}

/**
 * Запускает режим ручной упаковки посылок у упаковочного стола.
 *
 * @param {object} [options]
 * @param {object | string | null} [options.order] - Конкретный заказ или его ID; если не задан, берётся из orders.js или генерируется.
 * @returns {boolean}
 */
export function startPackingSession(options = {}) {
  if (!packingState.initialized || !packingState.scene || !packingState.camera) {
    console.warn('[ParcelPoint:Packing] Модуль упаковки не инициализирован.');
    return false;
  }

  if (packingState.phase !== PACKING_STATUSES.IDLE) {
    return false;
  }

  let order = null;
  if (typeof options.order === 'string') {
    order = getOrderById(options.order);
  } else if (options.order && typeof options.order === 'object') {
    order = options.order;
  } else {
    order = getNextOrder();
    if (!order) {
      order = generateOrder({status: ORDER_STATUSES.WAITING_FOR_PACKING});
    }
  }

  if (!order) {
    console.warn('[ParcelPoint:Packing] Не удалось получить заказ для упаковки.');
    return false;
  }

  cleanupSessionObjects();
  ensurePackingUI();
  computeTargetPackingQuaternion();

  // Сохраняем текущее положение и углы камеры игрока
  const cam = packingState.camera;
  const camState = getCameraState();
  packingState.savedCameraPose.position.copy(cam.position);
  packingState.savedCameraPose.quaternion.copy(cam.quaternion);
  packingState.savedCameraPose.yaw = camState.yaw;
  packingState.savedCameraPose.pitch = camState.pitch;
  packingState.savedCameraPose.fov = cam.fov;
  packingState.savedCameraPose.aspect = cam.aspect > 0 ? cam.aspect : 1;

  // Отключаем обычное управление камерой, движением и осмотром
  setCameraEnabled(false);
  setPlayerEnabled(false);
  setInteractionEnabled(false);

  updateOrderStatus(order.id, ORDER_STATUSES.PACKING);
  const freshOrder = getOrderById(order.id) || order;

  // Подбираем и создаём открытую коробку подходящего размера на столе
  const fit = getSuitableParcel(freshOrder);
  const parcelSize = fit ? fit.size : freshOrder.requiredBoxSize || 'medium';
  const parcel = createParcel({
    size: parcelSize,
    orderId: freshOrder.id,
    scene: packingState.scene,
    position: PARCEL_STATION_POS,
  });
  if (parcel?.model) {
    parcel.model.rotation.y = PARCEL_STATION_YAW;
  }

  // Создаём 3D-товары заказа и раскладываем их на левой стороне упаковочного стола
  const products = createProductsForOrder(freshOrder, {scene: packingState.scene});
  arrangeProductsOnTable(products);

  packingState.session = {
    orderId: freshOrder.id,
    order: freshOrder,
    parcelId: parcel ? parcel.id : null,
    parcel,
    products,
    packedProductIds: [],
    fillers: [],
    protection: null,
    currentWeight: 0,
    status: PACKING_STATUSES.ACTIVE,
  };
  packingState.phase = PACKING_STATUSES.ENTERING;
  packingState.selectedProduct = null;
  packingState.selectedFiller = null;
  packingState.stagedFiller = null;
  packingState.activePointerId = null;
  packingState.isDragging = false;

  updatePackingTriggerButton();
  setPackingUIVisible(true);
  setPackingFeedback('Нажмите на товар и перетащите его в коробку.', 'info');
  renderPackingUI();

  return true;
}

/**
 * Завершает упаковку заказа (доступно, когда все товары уложены и хрупкие предметы защищены).
 * @returns {object | null} Итоговое состояние упаковки.
 */
export function completePacking() {
  const {session} = packingState;
  if (
    packingState.phase !== PACKING_STATUSES.ACTIVE &&
    packingState.phase !== PACKING_STATUSES.ENTERING
  ) {
    return null;
  }

  syncSessionMetrics();
  const allPacked =
    session.products.length > 0 &&
    session.packedProductIds.length === session.products.length;
  const weightOk =
    !session.parcel || session.currentWeight <= session.parcel.maxWeight + 0.001;
  const protection = session.protection || evaluateOrderProtection({
    order: session.order,
    products: session.products,
    parcel: session.parcel,
    fillers: session.fillers,
  });

  if (!allPacked || !weightOk) {
    setPackingFeedback('Поместите все товары в коробку без перегруза.', 'error');
    return null;
  }

  if (!protection.valid) {
    setPackingFeedback(
      protection.missingReason || 'Добавьте подходящий защитный наполнитель для хрупких товаров.',
      'error',
    );
    return null;
  }

  updateOrderStatus(session.orderId, ORDER_STATUSES.READY_TO_SHIP);

  const summary = {
    orderId: session.orderId,
    parcelId: session.parcelId,
    packedItemIds: [...session.packedProductIds],
    fillers: session.fillers
      .filter((f) => f && f.placed)
      .map((f) => ({id: f.id, type: f.type, name: f.name, placementZone: f.placementZone})),
    protectionValid: protection.valid,
    currentWeight: session.currentWeight,
    status: PACKING_STATUSES.COMPLETED,
  };

  session.status = PACKING_STATUSES.COMPLETED;
  packingState.lastExitResult = summary;

  // На текущем этапе освобождаем временные объекты со стола и возвращаемся к игре
  cleanupSessionObjects();
  setPackingUIVisible(false);
  packingState.phase = PACKING_STATUSES.EXITING;

  if (typeof packingState.onCompleteCallback === 'function') {
    packingState.onCompleteCallback(summary);
  }

  return summary;
}

/**
 * Отменяет режим упаковки и плавно возвращает игрока к управлению от первого лица.
 */
export function cancelPacking() {
  if (
    packingState.phase !== PACKING_STATUSES.ACTIVE &&
    packingState.phase !== PACKING_STATUSES.ENTERING
  ) {
    return;
  }

  const {session} = packingState;
  if (session.orderId) {
    updateOrderStatus(session.orderId, ORDER_STATUSES.WAITING_FOR_PACKING);
  }

  const summary = {
    orderId: session.orderId,
    parcelId: session.parcelId,
    packedItemIds: [...session.packedProductIds],
    currentWeight: session.currentWeight,
    status: PACKING_STATUSES.CANCELLED,
  };

  session.status = PACKING_STATUSES.CANCELLED;
  packingState.lastExitResult = summary;

  cleanupSessionObjects();
  setPackingUIVisible(false);
  packingState.phase = PACKING_STATUSES.EXITING;

  if (typeof packingState.onCancelCallback === 'function') {
    packingState.onCancelCallback(summary);
  }
}

/**
 * Обновляет плавный переход камеры режима упаковки и видимость кнопки «Начать упаковку».
 * Вызывается каждый кадр в игровом цикле.
 * @param {number} deltaTime
 */
export function updatePacking(deltaTime) {
  if (!packingState.initialized || !packingState.camera) {
    return;
  }

  updatePackingTriggerButton();

  const dt = Number.isFinite(deltaTime) && deltaTime > 0
    ? Math.min(deltaTime, 0.05)
    : 0.016;
  const alpha = 1 - Math.exp(-CAMERA_TRANSITION_SPEED * dt);
  const cam = packingState.camera;

  const targetPackingFov = getTargetPackingFov(cam);

  if (packingState.phase === PACKING_STATUSES.ENTERING) {
    cam.position.lerp(PACKING_CAMERA_POS, alpha);
    cam.quaternion.slerp(packingState.targetPackingQuat, alpha);
    cam.fov += (targetPackingFov - cam.fov) * alpha;
    cam.updateProjectionMatrix();

    const dist = cam.position.distanceTo(PACKING_CAMERA_POS);
    const angle = cam.quaternion.angleTo(packingState.targetPackingQuat);
    if (dist < 0.006 && angle < 0.008) {
      cam.position.copy(PACKING_CAMERA_POS);
      cam.quaternion.copy(packingState.targetPackingQuat);
      cam.fov = targetPackingFov;
      cam.updateProjectionMatrix();
      packingState.phase = PACKING_STATUSES.ACTIVE;
    }
  } else if (packingState.phase === PACKING_STATUSES.ACTIVE) {
    if (Math.abs(cam.fov - targetPackingFov) > 0.05) {
      cam.fov += (targetPackingFov - cam.fov) * alpha;
      cam.updateProjectionMatrix();
    }
  } else if (packingState.phase === PACKING_STATUSES.EXITING) {
    const saved = packingState.savedCameraPose;
    const exitFov = (saved.aspect < 1) !== (cam.aspect < 1)
      ? (cam.aspect < 1 ? 72 : 60)
      : saved.fov;
    cam.position.lerp(saved.position, alpha);
    cam.quaternion.slerp(saved.quaternion, alpha);
    cam.fov += (exitFov - cam.fov) * alpha;
    cam.updateProjectionMatrix();

    const dist = cam.position.distanceTo(saved.position);
    const angle = cam.quaternion.angleTo(saved.quaternion);
    if (dist < 0.006 && angle < 0.008) {
      cam.position.copy(saved.position);
      cam.rotation.order = 'YXZ';
      cam.rotation.set(saved.pitch, saved.yaw, 0);
      cam.fov = exitFov;
      cam.updateProjectionMatrix();

      const camState = getCameraState();
      camState.yaw = saved.yaw;
      camState.pitch = saved.pitch;
      camState.targetYaw = saved.yaw;
      camState.targetPitch = saved.pitch;

      packingState.phase = PACKING_STATUSES.IDLE;
      packingState.session.status = PACKING_STATUSES.IDLE;

      // Возвращаем управление персонажу и обычной камере от первого лица
      setCameraEnabled(true);
      setPlayerEnabled(true);
      setInteractionEnabled(true);
    }
  }
}

/**
 * Возвращает true, если игрок сейчас находится в режиме упаковки (включая анимацию перехода камеры).
 * @returns {boolean}
 */
export function isPackingActive() {
  return (
    packingState.phase === PACKING_STATUSES.ENTERING ||
    packingState.phase === PACKING_STATUSES.ACTIVE ||
    packingState.phase === PACKING_STATUSES.EXITING
  );
}

/**
 * Возвращает текущее состояние упаковки (для save.js и будущих этапов).
 */
export function getPackingState() {
  syncSessionMetrics();
  return {
    orderId: packingState.session.orderId,
    parcelId: packingState.session.parcelId,
    items: packingState.session.parcel
      ? [...packingState.session.parcel.items]
      : [],
    fillers: packingState.session.parcel && Array.isArray(packingState.session.parcel.fillers)
      ? [...packingState.session.parcel.fillers]
      : [],
    fillerCount: packingState.session.protection?.placedFillerCount || 0,
    protection: packingState.session.protection || null,
    currentWeight: packingState.session.currentWeight,
    status: packingState.session.status,
    phase: packingState.phase,
  };
}

/**
 * Полностью освобождает ресурсы и DOM-элементы режима упаковки.
 */
export function disposePacking() {
  cleanupSessionObjects();

  if (packingState.footprintHelper) {
    if (packingState.footprintHelper.parent) {
      packingState.footprintHelper.parent.remove(packingState.footprintHelper);
    }
    packingState.footprintHelper.geometry?.dispose();
    packingState.footprintHelper.material?.dispose();
    packingState.footprintHelper = null;
  }

  if (packingState.unbindTouchEvents) {
    packingState.unbindTouchEvents();
    packingState.unbindTouchEvents = null;
  }

  if (packingState.triggerButtonEl && packingState.triggerButtonEl.parentNode) {
    packingState.triggerButtonEl.parentNode.removeChild(packingState.triggerButtonEl);
  }
  packingState.triggerButtonEl = null;

  if (packingState.uiRoot && packingState.uiRoot.parentNode) {
    packingState.uiRoot.parentNode.removeChild(packingState.uiRoot);
  }
  packingState.uiRoot = null;
  packingState.uiRefs = {};
  packingState.phase = PACKING_STATUSES.IDLE;
  packingState.session = {
    orderId: null,
    order: null,
    parcelId: null,
    parcel: null,
    products: [],
    packedProductIds: [],
    currentWeight: 0,
    status: PACKING_STATUSES.IDLE,
  };
  packingState.scene = null;
  packingState.camera = null;
  packingState.initialized = false;
}

/**
 * Инициализирует систему режима упаковки.
 *
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {THREE.PerspectiveCamera} options.camera
 * @param {HTMLElement | null} [options.appContainer]
 * @param {HTMLElement | null} [options.touchControlsEl]
 * @param {HTMLElement | null} [options.actionButtonsEl]
 * @param {(summary: object) => void} [options.onComplete]
 * @param {(summary: object) => void} [options.onCancel]
 * @param {boolean} [options.forceRecreate=false]
 */
export function initPacking(options = {}) {
  const {
    scene,
    camera,
    appContainer = document.getElementById('app'),
    touchControlsEl = document.getElementById('touch-controls'),
    actionButtonsEl = document.getElementById('touch-action-buttons'),
    onComplete = null,
    onCancel = null,
    forceRecreate = false,
  } = options;

  if (!scene || !scene.isScene || !camera || !camera.isCamera) {
    throw new Error('[ParcelPoint:Packing] Для инициализации требуются 3D-сцена и камера.');
  }

  if (packingState.initialized && forceRecreate) {
    disposePacking();
  }

  packingState.scene = scene;
  packingState.camera = camera;
  packingState.appContainer = appContainer;
  packingState.touchControlsEl = touchControlsEl;
  packingState.actionButtonsEl = actionButtonsEl;
  packingState.onCompleteCallback = typeof onComplete === 'function' ? onComplete : null;
  packingState.onCancelCallback = typeof onCancel === 'function' ? onCancel : null;
  packingState.initialized = true;

  ensurePackingUI();
  setPackingUIVisible(false);

  return {
    start: startPackingSession,
    complete: completePacking,
    cancel: cancelPacking,
    update: updatePacking,
    rotateSelected: rotateSelectedProduct,
    deselect: deselectPackingProduct,
    isActive: isPackingActive,
    getState: getPackingState,
    dispose: disposePacking,
  };
}
