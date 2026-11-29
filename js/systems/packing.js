/**
 * Parcel Point Simulator — система упаковки посылок (js/systems/packing.js).
 * Управляет переходом к упаковочному столу, плавным перемещением камеры,
 * автоматической плавной укладкой 3D-товаров по нажатию, распределением белого поролона
 * внутри коробки, проверкой габаритов и веса, а также интерфейсом режима упаковки для Android.
 */

import * as THREE from 'three';
import {getCameraState, setCameraEnabled} from '../core/camera.js';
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
  createParcel,
  getParcelInnerDimensions,
  getSuitableParcel,
  removeParcel,
} from './parcels.js';
import {
  clearAllFillers,
  clearFillersForParcel,
  distributeFoamInParcel,
  evaluateOrderProtection,
} from './filler.js';
import {
  disposeSealing,
  getSealingState,
  handleSealingPointerDown,
  handleSealingPointerMove,
  handleSealingPointerUp,
  initSealingSession,
  isParcelSealed,
  isSealingLockedForItems,
  setSealingReadyForClosing,
  updateSealing,
} from './sealing.js';
import {chargePackingMaterials} from './economy.js';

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

// Позиция открытой коробки на столе
const PARCEL_STATION_POS = Object.freeze({x: 4.38, y: PACKING_TABLE_SURFACE_Y, z: 0.24});
const PARCEL_STATION_YAW = Math.PI / 2;

// Позиция и угол обзора камеры в режиме упаковки (вид сверху на стол и дно коробки)
const PACKING_CAMERA_POS = new THREE.Vector3(4.24, 2.48, 0.02);
const PACKING_CAMERA_LOOK = new THREE.Vector3(4.28, 0.88, -0.05);
const PACKING_CAMERA_UP = new THREE.Vector3(1, 0, 0);
const PACKING_CAMERA_FOV = 56;
const PACKING_CAMERA_DIST_Y = PACKING_CAMERA_POS.y - PACKING_CAMERA_LOOK.y;
const CAMERA_TRANSITION_SPEED = 8.5;

const TAP_MAX_MOVE_PX = 24;
const TOUCH_PICK_TOLERANCE_PX = 48;
const ITEM_MOVE_DURATION_S = 0.36;
const FOAM_SETTLE_DURATION_S = 0.28;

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

  // Плавные анимации товаров и поролона
  animations: [],
  foamAnimation: null,

  // Сенсорное нажатие внутри режима упаковки
  activePointerId: null,
  pointerStartX: 0,
  pointerStartY: 0,
  feedbackMessage: '',
  feedbackType: 'info', // 'info' | 'success' | 'error'
  currentNextProduct: null,
  lastUiStep: '',
  lastExitResult: null,
  canStartCallback: null,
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

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2;
}

function easeOutCubic(t) {
  return 1 - (1 - t) ** 3;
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
 * Возвращает эффективные размеры товара по X и Z с учётом шага поворота на 90°.
 * @param {object} product
 * @param {number} [overrideRotStep]
 * @returns {{ width: number, height: number, depth: number }}
 */
function getEffectiveProductDimensions(product, overrideRotStep = null) {
  const step = overrideRotStep !== null ? overrideRotStep : product.packingData?.rotationStep || 0;
  const rotStep = ((step % 4) + 4) % 4;
  const swapXZ = rotStep % 2 === 1;
  return {
    width: swapXZ ? product.depth : product.width,
    height: product.height,
    depth: swapXZ ? product.width : product.depth,
  };
}

/**
 * Возвращает логическую позицию уложенного товара (целевую позицию, если товар ещё летит в коробку).
 * @param {object} product
 * @returns {{ x: number, y: number, z: number }}
 */
function getLogicalProductPosition(product) {
  if (product.packingData?.targetPosition) {
    return product.packingData.targetPosition;
  }
  return product.model.position;
}

/**
 * Возвращает внутренние границы открытой коробки в мировых координатах.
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
 * Пересчитывает текущий вес, список уложенных товаров и статус белого поролона.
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
 * Проверяет корректность размещения товара в указанной точке коробки (с учётом поворота).
 */
function validateParcelPlacement(product, worldX, worldZ, rotStep = 0) {
  const {session} = packingState;
  const parcel = session.parcel;
  const effDims = getEffectiveProductDimensions(product, rotStep);

  if (!parcel) {
    return {
      valid: false,
      reason: 'Коробка не найдена на столе',
      snappedX: worldX,
      snappedY: PACKING_TABLE_SURFACE_Y,
      snappedZ: worldZ,
      effDims,
      supportY: PACKING_TABLE_SURFACE_Y,
    };
  }

  const bounds = getParcelWorldInnerBounds(parcel);
  const halfW = effDims.width / 2;
  const halfD = effDims.depth / 2;
  const wallTolerance = 0.004;

  const minAllowedX = bounds.minX + halfW - wallTolerance;
  const maxAllowedX = bounds.maxX - halfW + wallTolerance;
  const minAllowedZ = bounds.minZ + halfD - wallTolerance;
  const maxAllowedZ = bounds.maxZ - halfD + wallTolerance;

  if (minAllowedX > maxAllowedX || minAllowedZ > maxAllowedZ) {
    return {
      valid: false,
      reason: 'Товар не помещается по габаритам коробки',
      snappedX: bounds.centerX,
      snappedY: bounds.floorY,
      snappedZ: bounds.centerZ,
      effDims,
      supportY: bounds.floorY,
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
      reason: 'Товар выходит за границы коробки',
      snappedX: clamp(worldX, bounds.minX + halfW, bounds.maxX - halfW),
      snappedY: bounds.floorY,
      snappedZ: clamp(worldZ, bounds.minZ + halfD, bounds.maxZ - halfD),
      effDims,
      supportY: bounds.floorY,
    };
  }

  const snappedX = clamp(worldX, bounds.minX + halfW, bounds.maxX - halfW);
  const snappedZ = clamp(worldZ, bounds.minZ + halfD, bounds.maxZ - halfD);

  let supportY = bounds.floorY;
  let stackedOnFragile = false;
  let stackedOnUpright = false;

  const pMinX = snappedX - halfW + 0.005;
  const pMaxX = snappedX + halfW - 0.005;
  const pMinZ = snappedZ - halfD + 0.005;
  const pMaxZ = snappedZ + halfD - 0.005;

  for (const other of session.products) {
    if (other.id === product.id || !other.packingData?.packed) {
      continue;
    }

    const oDims = getEffectiveProductDimensions(other);
    const oPos = getLogicalProductPosition(other);
    const ox = oPos.x;
    const oz = oPos.z;
    const oy = oPos.y;

    const oMinX = ox - oDims.width / 2 + 0.005;
    const oMaxX = ox + oDims.width / 2 - 0.005;
    const oMinZ = oz - oDims.depth / 2 + 0.005;
    const oMaxZ = oz + oDims.depth / 2 - 0.005;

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

  if (stackedOnFragile) {
    return {
      valid: false,
      reason: 'Нельзя ставить товар поверх хрупкого предмета',
      snappedX,
      snappedY: supportY,
      snappedZ,
      effDims,
      supportY,
    };
  }

  if (stackedOnUpright) {
    return {
      valid: false,
      reason: 'На этот предмет нельзя укладывать сверху',
      snappedX,
      snappedY: supportY,
      snappedZ,
      effDims,
      supportY,
    };
  }

  if (supportY + effDims.height > bounds.maxY + 0.004) {
    return {
      valid: false,
      reason: 'Не хватает места по высоте коробки',
      snappedX,
      snappedY: supportY,
      snappedZ,
      effDims,
      supportY,
    };
  }

  return {
    valid: true,
    reason: 'OK',
    snappedX,
    snappedY: roundThree(supportY),
    snappedZ,
    effDims,
    supportY: roundThree(supportY),
  };
}

/**
 * Автоматически подбирает оптимальное свободное место (и при необходимости поворот на 90°)
 * для товара внутри открытой коробки.
 * @param {object} product
 */
function findAutoPlacementSlot(product) {
  const {session} = packingState;
  const parcel = session.parcel;
  if (!parcel) {
    return {valid: false, reason: 'Коробка не найдена на столе'};
  }

  syncSessionMetrics();
  const projectedWeight = roundTwo(session.currentWeight + (Number(product.weight) || 0));
  if (projectedWeight > parcel.maxWeight + 0.001) {
    return {
      valid: false,
      reason: `Превышен допустимый вес коробки (${projectedWeight} / ${parcel.maxWeight} кг)`,
    };
  }

  const bounds = getParcelWorldInnerBounds(parcel);
  const packedOthers = session.products.filter(
    (p) => p.id !== product.id && p.packingData?.packed,
  );
  const wallPad = 0.008;
  const itemGap = 0.008;

  let bestCandidate = null;
  let bestScore = Infinity;

  for (const rotStep of [0, 1]) {
    const effDims = getEffectiveProductDimensions(product, rotStep);
    const halfW = effDims.width / 2;
    const halfD = effDims.depth / 2;

    const minX = bounds.minX + halfW;
    const maxX = bounds.maxX - halfW;
    const minZ = bounds.minZ + halfD;
    const maxZ = bounds.maxZ - halfD;

    if (minX > maxX + 0.004 || minZ > maxZ + 0.004) {
      continue;
    }

    const safeMinX = Math.min(maxX, minX + wallPad);
    const safeMaxX = Math.max(minX, maxX - wallPad);
    const safeMinZ = Math.min(maxZ, minZ + wallPad);
    const safeMaxZ = Math.max(minZ, maxZ - wallPad);

    const xs = new Set([
      roundThree(safeMinX),
      roundThree(safeMaxX),
      roundThree((minX + maxX) / 2),
    ]);
    const zs = new Set([
      roundThree(safeMinZ),
      roundThree(safeMaxZ),
      roundThree((minZ + maxZ) / 2),
    ]);

    for (const other of packedOthers) {
      const oDims = getEffectiveProductDimensions(other);
      const oPos = getLogicalProductPosition(other);
      const oMinX = oPos.x - oDims.width / 2;
      const oMaxX = oPos.x + oDims.width / 2;
      const oMinZ = oPos.z - oDims.depth / 2;
      const oMaxZ = oPos.z + oDims.depth / 2;

      xs.add(roundThree(clamp(oMaxX + halfW + itemGap, minX, maxX)));
      xs.add(roundThree(clamp(oMinX - halfW - itemGap, minX, maxX)));
      xs.add(roundThree(clamp(oMinX + halfW, minX, maxX)));
      xs.add(roundThree(clamp(oPos.x, minX, maxX)));

      zs.add(roundThree(clamp(oMaxZ + halfD + itemGap, minZ, maxZ)));
      zs.add(roundThree(clamp(oMinZ - halfD - itemGap, minZ, maxZ)));
      zs.add(roundThree(clamp(oMinZ + halfD, minZ, maxZ)));
      zs.add(roundThree(clamp(oPos.z, minZ, maxZ)));
    }

    // Резервная равномерная сетка на случай нестандартного набора товаров
    const steps = 8;
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      xs.add(roundThree(minX + (maxX - minX) * t));
      zs.add(roundThree(minZ + (maxZ - minZ) * t));
    }

    for (const cx of xs) {
      for (const cz of zs) {
        const check = validateParcelPlacement(product, cx, cz, rotStep);
        if (!check.valid) {
          continue;
        }

        // Предпочитаем укладку на дно коробки, от угла (minZ, minX), чтобы оставлять больше места крупным товарам
        const heightPenalty = (check.snappedY - bounds.floorY) * 100;
        const cornerScore = (check.snappedZ - bounds.minZ) * 2 + (check.snappedX - bounds.minX);
        const rotPenalty = rotStep === 0 ? 0 : 0.002;
        const score = heightPenalty + cornerScore + rotPenalty;

        if (score < bestScore) {
          bestScore = score;
          bestCandidate = {
            valid: true,
            snappedX: check.snappedX,
            snappedY: check.snappedY,
            snappedZ: check.snappedZ,
            rotationStep: rotStep,
            rotationY: (Math.PI / 2) * rotStep,
            effDims: check.effDims,
          };
        }
      }
    }
  }

  if (!bestCandidate) {
    return {
      valid: false,
      reason: `Не удалось разместить «${product.name}» — недостаточно свободного места в коробке`,
    };
  }

  return bestCandidate;
}

/**
 * Применяет цветовой акцент выделения к 3D-модели товара без порчи оригинальных материалов.
 * @param {object | null} product
 * @param {'none' | 'valid' | 'invalid'} mode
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
      mat.emissiveIntensity = Math.max(0.4, saved.intensity);
    } else {
      mat.emissive.setHex(0xdc2626);
      mat.emissiveIntensity = Math.max(0.45, saved.intensity);
    }
  });
}

/**
 * Запускает плавное перемещение 3D-товара (в коробку или обратно на стол).
 */
function startProductMoveAnimation(product, toPos, toRotY, arcHeight = 0.14, duration = ITEM_MOVE_DURATION_S) {
  if (!product || !product.model) {
    return;
  }

  packingState.animations = packingState.animations.filter(
    (anim) => anim.product.id !== product.id,
  );

  packingState.animations.push({
    product,
    fromPos: product.model.position.clone(),
    toPos: new THREE.Vector3(toPos.x, toPos.y, toPos.z),
    fromRotY: product.model.rotation.y,
    toRotY,
    arcHeight,
    elapsed: 0,
    duration,
  });
}

/**
 * Обновляет активные плавные анимации товаров и поролона.
 */
function updatePackingAnimations(dt) {
  if (packingState.animations.length > 0) {
    const remaining = [];
    for (const anim of packingState.animations) {
      anim.elapsed += dt;
      const rawT = clamp(anim.elapsed / anim.duration, 0, 1);
      const t = easeInOutCubic(rawT);

      const x = THREE.MathUtils.lerp(anim.fromPos.x, anim.toPos.x, t);
      const z = THREE.MathUtils.lerp(anim.fromPos.z, anim.toPos.z, t);
      const baseY = THREE.MathUtils.lerp(anim.fromPos.y, anim.toPos.y, t);
      const liftY = Math.sin(rawT * Math.PI) * anim.arcHeight;

      anim.product.model.position.set(x, baseY + liftY, z);

      let deltaRot = anim.toRotY - anim.fromRotY;
      while (deltaRot > Math.PI) deltaRot -= Math.PI * 2;
      while (deltaRot < -Math.PI) deltaRot += Math.PI * 2;
      anim.product.model.rotation.y = anim.fromRotY + deltaRot * t;

      if (rawT >= 1) {
        anim.product.model.position.copy(anim.toPos);
        anim.product.model.rotation.y = anim.toRotY;
        setProductHighlight(anim.product, 'none');
      } else {
        remaining.push(anim);
      }
    }
    packingState.animations = remaining;
  }

  if (packingState.foamAnimation) {
    const foamAnim = packingState.foamAnimation;
    foamAnim.elapsed += dt;
    const rawT = clamp(foamAnim.elapsed / foamAnim.duration, 0, 1);
    const t = easeOutCubic(rawT);

    if (foamAnim.model) {
      const sy = THREE.MathUtils.lerp(foamAnim.fromScaleY, 1, t);
      foamAnim.model.scale.set(1, sy, 1);
    }

    if (rawT >= 1) {
      if (foamAnim.model) {
        foamAnim.model.scale.set(1, 1, 1);
      }
      packingState.foamAnimation = null;
    }
  }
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
    product.packingData.targetPosition = null;
    product.packingData.slotOffset = null;
    product.packingData.homePosition = {x: posX, y: posY, z: posZ};
  }
}

/**
 * Пересчитывает высоту оставшихся в коробке товаров, если под ними убрали другой товар.
 */
function reconcilePackedProductsSupport() {
  const {session} = packingState;
  if (!session.parcel) {
    return;
  }

  const bounds = getParcelWorldInnerBounds(session.parcel);
  const packed = session.products
    .filter((p) => p.packingData?.packed)
    .sort((a, b) => getLogicalProductPosition(a).y - getLogicalProductPosition(b).y);

  for (let i = 0; i < packed.length; i += 1) {
    const product = packed[i];
    const dims = getEffectiveProductDimensions(product);
    const pos = getLogicalProductPosition(product);
    const pMinX = pos.x - dims.width / 2 + 0.005;
    const pMaxX = pos.x + dims.width / 2 - 0.005;
    const pMinZ = pos.z - dims.depth / 2 + 0.005;
    const pMaxZ = pos.z + dims.depth / 2 - 0.005;

    let supportY = bounds.floorY;
    for (let j = 0; j < i; j += 1) {
      const below = packed[j];
      const bDims = getEffectiveProductDimensions(below);
      const bPos = getLogicalProductPosition(below);
      if (
        pMinX < bPos.x + bDims.width / 2 - 0.005 &&
        pMaxX > bPos.x - bDims.width / 2 + 0.005 &&
        pMinZ < bPos.z + bDims.depth / 2 - 0.005 &&
        pMaxZ > bPos.z - bDims.depth / 2 + 0.005
      ) {
        supportY = Math.max(supportY, bPos.y + bDims.height);
      }
    }

    const nextY = roundThree(supportY);
    if (Math.abs(pos.y - nextY) > 0.002) {
      const nextTarget = {x: pos.x, y: nextY, z: pos.z};
      product.packingData.targetPosition = nextTarget;
      product.packingData.slotOffset = {
        x: roundThree(nextTarget.x - session.parcel.model.position.x),
        y: roundThree(nextTarget.y - session.parcel.model.position.y),
        z: roundThree(nextTarget.z - session.parcel.model.position.z),
      };
      startProductMoveAnimation(product, nextTarget, product.packingData.rotationY || 0, 0.02, 0.2);
    }
  }
}

/**
 * Если в коробке уже насыпан белый поролон — перераспределяет кусочки вокруг новых позиций товаров.
 */
function refreshFoamIfActive() {
  const {session} = packingState;
  if (!session.parcel || session.fillers.length === 0 || !packingState.scene) {
    return;
  }

  const foam = distributeFoamInParcel({
    parcel: session.parcel,
    products: session.products,
    orderId: session.orderId,
    scene: packingState.scene,
  });

  session.fillers = foam ? [foam] : [];
  if (foam?.model) {
    foam.model.scale.set(1, 0.86, 1);
    packingState.foamAnimation = {
      model: foam.model,
      fromScaleY: 0.86,
      elapsed: 0,
      duration: 0.2,
    };
  }
}

/**
 * По нажатию на товар автоматически и плавно укладывает его в коробку (или возвращает на стол).
 * @param {object} product
 */
function toggleAutoPackProduct(product) {
  if (
    !product ||
    (packingState.phase !== PACKING_STATUSES.ACTIVE &&
      packingState.phase !== PACKING_STATUSES.ENTERING)
  ) {
    return false;
  }

  const {session} = packingState;
  if (!session.parcel) {
    return false;
  }

  if (isSealingLockedForItems()) {
    setPackingFeedback('Коробка уже закрывается — товары остаются внутри.', 'info');
    return false;
  }

  if (product.packingData?.packed) {
    const home = product.packingData.homePosition || {
      x: 4.34,
      y: PACKING_TABLE_SURFACE_Y,
      z: -0.45,
    };
    product.packingData.packed = false;
    product.packingData.parcelId = null;
    product.packingData.rotationStep = 0;
    product.packingData.rotationY = 0;
    product.packingData.targetPosition = null;
    product.packingData.slotOffset = null;

    reconcilePackedProductsSupport();
    refreshFoamIfActive();
    setProductHighlight(product, 'none');
    startProductMoveAnimation(product, home, 0, 0.12, 0.32);
    setPackingFeedback(`Товар «${product.name}» возвращён на стол.`, 'info');
    renderPackingUI();
    return true;
  }

  const slot = findAutoPlacementSlot(product);
  if (!slot.valid) {
    setProductHighlight(product, 'invalid');
    window.setTimeout(() => {
      if (!product.packingData?.packed) {
        setProductHighlight(product, 'none');
      }
    }, 350);
    setPackingFeedback(slot.reason, 'error');
    renderPackingUI();
    return false;
  }

  const targetPos = {
    x: slot.snappedX,
    y: slot.snappedY,
    z: slot.snappedZ,
  };

  product.packingData.packed = true;
  product.packingData.parcelId = session.parcel.id;
  product.packingData.rotationStep = slot.rotationStep;
  product.packingData.rotationY = slot.rotationY;
  product.packingData.targetPosition = targetPos;
  product.packingData.slotOffset = {
    x: roundThree(targetPos.x - session.parcel.model.position.x),
    y: roundThree(targetPos.y - session.parcel.model.position.y),
    z: roundThree(targetPos.z - session.parcel.model.position.z),
  };

  setProductHighlight(product, 'valid');
  startProductMoveAnimation(product, targetPos, slot.rotationY, 0.14, ITEM_MOVE_DURATION_S);
  refreshFoamIfActive();
  setPackingFeedback(`Товар «${product.name}» плавно укладывается в коробку.`, 'success');
  renderPackingUI();
  return true;
}

/**
 * По нажатию автоматически распределяет кусочки белого поролона по коробке (или убирает их).
 */
function toggleFoamFiller() {
  if (
    packingState.phase !== PACKING_STATUSES.ACTIVE &&
    packingState.phase !== PACKING_STATUSES.ENTERING
  ) {
    return false;
  }

  const {session} = packingState;
  if (!session.parcel || !packingState.scene) {
    return false;
  }

  if (isSealingLockedForItems()) {
    setPackingFeedback('Коробка уже закрывается — наполнитель остаётся внутри.', 'info');
    return false;
  }

  if (session.fillers.length > 0) {
    clearFillersForParcel(session.parcel.id);
    session.fillers = [];
    packingState.foamAnimation = null;
    setPackingFeedback('Белый поролон убран из коробки.', 'info');
    renderPackingUI();
    return true;
  }

  syncSessionMetrics();
  const projectedWeight = roundTwo(session.currentWeight + 0.04);
  if (projectedWeight > session.parcel.maxWeight + 0.001) {
    setPackingFeedback(
      `Превышен допустимый вес коробки (${projectedWeight} / ${session.parcel.maxWeight} кг)`,
      'error',
    );
    return false;
  }

  const foam = distributeFoamInParcel({
    parcel: session.parcel,
    products: session.products,
    orderId: session.orderId,
    scene: packingState.scene,
  });

  if (!foam) {
    return false;
  }

  session.fillers = [foam];
  if (foam.model) {
    foam.model.scale.set(1, 0.08, 1);
    packingState.foamAnimation = {
      model: foam.model,
      fromScaleY: 0.08,
      elapsed: 0,
      duration: FOAM_SETTLE_DURATION_S,
    };
  }

  setPackingFeedback('Кусочки белого поролона распределены по коробке.', 'success');
  renderPackingUI();
  return true;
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
      <div class="packing-feedback" data-tone="info">Нажмите на кнопку ниже или на товар, чтобы уложить его в коробку</div>
      <div class="packing-items-strip is-hidden" aria-label="Список товаров заказа"></div>
      <div class="packing-filler-strip is-hidden" aria-label="Защитный наполнитель"></div>
      <div class="packing-actions-row">
        <button type="button" class="packing-next-item-btn packing-rotate-btn is-hidden"></button>
        <button type="button" class="packing-finish-btn is-hidden" disabled>Завершить упаковку</button>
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
    actionsRowEl: root.querySelector('.packing-actions-row'),
    nextItemBtn: root.querySelector('.packing-next-item-btn'),
    finishBtn: root.querySelector('.packing-finish-btn'),
  };

  bindPackingUIEvents();
}

/**
 * Обновляет отображение заказа, пошаговых кнопок нижней панели (товары по очереди -> наполнитель -> закрытие/скотч -> завершение).
 */
function renderPackingUI() {
  const {session, uiRefs} = packingState;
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

  const weightValid = session.parcel ? session.currentWeight <= session.parcel.maxWeight + 0.001 : false;
  const allProductsPacked = totalCount > 0 && packedCount === totalCount;
  const nextProduct = allProductsPacked
    ? null
    : session.products.find((p) => !p.packingData?.packed) || null;
  packingState.currentNextProduct = nextProduct;

  const readyForClosing =
    allProductsPacked && weightValid && protection.valid && protection.hasFoam;
  setSealingReadyForClosing(readyForClosing);
  const sealing = getSealingState();
  const itemsLocked = isSealingLockedForItems();

  let uiStep = 'items';
  if (sealing.isSealed && readyForClosing) {
    uiStep = 'complete';
  } else if (readyForClosing) {
    uiStep = 'sealing';
  } else if (allProductsPacked && !protection.hasFoam) {
    uiStep = 'filler';
  }
  const prevStep = packingState.lastUiStep;
  packingState.lastUiStep = uiStep;

  if (uiRefs.orderTitleEl) {
    uiRefs.orderTitleEl.textContent = `Заказ ${session.order.orderNumber} • ${boxName}`;
  }
  if (uiRefs.orderMetaEl) {
    uiRefs.orderMetaEl.textContent =
      `Вес: ${session.currentWeight.toFixed(2)} / ${maxWeight} кг • ${protection.summaryText} • ${sealing.summaryText}`;
  }
  if (uiRefs.progressBadgeEl) {
    uiRefs.progressBadgeEl.textContent = `Товары: ${packedCount} / ${totalCount}`;
  }

  if (uiRefs.itemsStripEl) {
    uiRefs.itemsStripEl.replaceChildren();
    uiRefs.itemsStripEl.classList.add('is-hidden');
  }

  // Шаг 1: одна кнопка с названием очередного неуложенного товара
  if (uiRefs.nextItemBtn) {
    if (uiStep === 'items' && nextProduct) {
      const fragileTag = nextProduct.fragile ? ' [хруп.]' : '';
      uiRefs.nextItemBtn.textContent = `Уложить: ${nextProduct.name}${fragileTag}`;
      uiRefs.nextItemBtn.disabled = itemsLocked;
      uiRefs.nextItemBtn.classList.remove('is-hidden');
    } else {
      uiRefs.nextItemBtn.classList.add('is-hidden');
    }
  }

  // Шаг 2: после укладки всех товаров появляется кнопка наполнителя (и пропадает после наполнения)
  if (uiRefs.fillerStripEl) {
    uiRefs.fillerStripEl.replaceChildren();
    if (uiStep === 'filler') {
      const foamBtn = document.createElement('button');
      foamBtn.type = 'button';
      foamBtn.className = 'packing-filler-chip';
      foamBtn.disabled = itemsLocked;
      foamBtn.textContent = '+ Наполнитель: белый поролон';
      foamBtn.addEventListener('click', () => {
        toggleFoamFiller();
      });
      uiRefs.fillerStripEl.appendChild(foamBtn);
      uiRefs.fillerStripEl.classList.remove('is-hidden');
    } else {
      uiRefs.fillerStripEl.classList.add('is-hidden');
    }
  }

  // Шаг 4: после закрытия клапанов и заклеивания скотчем появляется кнопка «Завершить упаковку»
  const canComplete = uiStep === 'complete';
  if (uiRefs.finishBtn) {
    uiRefs.finishBtn.disabled = !canComplete;
    uiRefs.finishBtn.classList.toggle('is-hidden', !canComplete);
  }

  if (uiRefs.actionsRowEl) {
    const hasVisibleAction = (uiStep === 'items' && Boolean(nextProduct)) || canComplete;
    uiRefs.actionsRowEl.classList.toggle('is-hidden', !hasVisibleAction);
  }

  if (uiStep === 'filler' && prevStep !== 'filler') {
    setPackingFeedback(
      'Все товары уложены! Нажмите кнопку «Наполнитель: белый поролон».',
      'info',
    );
  } else if (allProductsPacked && weightValid && !protection.valid && protection.missingReason) {
    setPackingFeedback(protection.missingReason, 'error');
  }
}

/**
 * Оставлено для совместимости внешнего API (при автоукладке поворот выполняется автоматически).
 */
export function rotateSelectedProduct() {
  return false;
}

/**
 * Оставлено для совместимости внешнего API.
 */
export function deselectPackingProduct() {
  return false;
}

/**
 * Ищет 3D-товар по касанию экрана (Raycaster + допуск ближайшего центра на экране для Android).
 * @param {number} clientX
 * @param {number} clientY
 * @returns {object | null}
 */
function pickProductAtClientPos(clientX, clientY) {
  const {touchArea} = packingState.uiRefs;
  const {camera, raycaster, session, tempPointerNdc, tempProj} = packingState;
  if (!touchArea || !camera || session.products.length === 0) {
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

  const models = session.products.map((entry) => entry.model).filter(Boolean);
  const hits = raycaster.intersectObjects(models, true);

  if (hits.length > 0) {
    let curr = hits[0].object;
    while (curr) {
      const productId = curr.userData?.productId;
      if (productId) {
        const found = session.products.find((p) => p.id === productId);
        if (found) {
          return found;
        }
      }
      curr = curr.parent;
    }
  }

  let bestProduct = null;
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
      bestProduct = product;
    }
  }

  return bestProduct;
}

/**
 * Подключает сенсорные обработчики нажатий к интерфейсу упаковки.
 */
function bindPackingUIEvents() {
  const {touchArea, exitBtn, nextItemBtn, finishBtn} = packingState.uiRefs;

  if (packingState.unbindTouchEvents) {
    packingState.unbindTouchEvents();
    packingState.unbindTouchEvents = null;
  }

  const handleExit = () => cancelPacking();
  const handleNextItem = () => {
    if (packingState.currentNextProduct) {
      toggleAutoPackProduct(packingState.currentNextProduct);
    }
  };
  const handleFinish = () => completePacking();

  exitBtn?.addEventListener('click', handleExit);
  nextItemBtn?.addEventListener('click', handleNextItem);
  finishBtn?.addEventListener('click', handleFinish);

  const handlePointerDown = (event) => {
    if (
      (packingState.phase !== PACKING_STATUSES.ACTIVE &&
        packingState.phase !== PACKING_STATUSES.ENTERING) ||
      packingState.activePointerId !== null
    ) {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }

    event.preventDefault();
    packingState.activePointerId = event.pointerId;
    packingState.pointerStartX = event.clientX;
    packingState.pointerStartY = event.clientY;

    const rect = touchArea?.getBoundingClientRect();
    if (rect) {
      handleSealingPointerDown(event.clientX, event.clientY, packingState.camera, rect);
    }
  };

  const handlePointerMove = (event) => {
    if (event.pointerId !== packingState.activePointerId) {
      return;
    }
    const rect = touchArea?.getBoundingClientRect();
    if (rect && handleSealingPointerMove(event.clientX, event.clientY, packingState.camera, rect)) {
      event.preventDefault();
    }
  };

  const handlePointerUp = (event) => {
    if (event.pointerId !== packingState.activePointerId) {
      return;
    }
    packingState.activePointerId = null;

    const moveDist = Math.hypot(
      event.clientX - packingState.pointerStartX,
      event.clientY - packingState.pointerStartY,
    );
    const wasShortTap = moveDist <= TAP_MAX_MOVE_PX;
    const rect = touchArea?.getBoundingClientRect();
    if (
      rect &&
      handleSealingPointerUp(event.clientX, event.clientY, packingState.camera, rect, wasShortTap)
    ) {
      return;
    }

    if (!wasShortTap) {
      return;
    }

    const pickedProduct = pickProductAtClientPos(event.clientX, event.clientY);
    if (pickedProduct) {
      toggleAutoPackProduct(pickedProduct);
    }
  };

  const handlePointerCancel = (event) => {
    if (event.pointerId === packingState.activePointerId) {
      packingState.activePointerId = null;
      const rect = touchArea?.getBoundingClientRect();
      if (rect) {
        handleSealingPointerUp(event.clientX, event.clientY, packingState.camera, rect, false);
      }
    }
  };

  touchArea?.addEventListener('pointerdown', handlePointerDown);
  touchArea?.addEventListener('pointermove', handlePointerMove);
  touchArea?.addEventListener('pointerup', handlePointerUp);
  touchArea?.addEventListener('pointercancel', handlePointerCancel);

  packingState.unbindTouchEvents = () => {
    exitBtn?.removeEventListener('click', handleExit);
    nextItemBtn?.removeEventListener('click', handleNextItem);
    finishBtn?.removeEventListener('click', handleFinish);
    touchArea?.removeEventListener('pointerdown', handlePointerDown);
    touchArea?.removeEventListener('pointermove', handlePointerMove);
    touchArea?.removeEventListener('pointerup', handlePointerUp);
    touchArea?.removeEventListener('pointercancel', handlePointerCancel);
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
 * Освобождает созданные товары, поролон и коробку текущей сессии упаковки.
 */
function cleanupSessionObjects() {
  const {session} = packingState;

  disposeSealing();

  packingState.animations = [];
  packingState.foamAnimation = null;

  for (const product of session.products) {
    setProductHighlight(product, 'none');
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

  const canStartRaw =
    typeof packingState.canStartCallback === 'function'
      ? packingState.canStartCallback()
      : true;
  const canStartAllowed =
    typeof canStartRaw === 'object' ? Boolean(canStartRaw?.allowed) : Boolean(canStartRaw);

  if (packingState.phase !== PACKING_STATUSES.IDLE || !packingState.camera || !canStartAllowed) {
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
 * Запускает режим упаковки посылок у упаковочного стола.
 *
 * @param {object} [options]
 * @param {object | string | null} [options.order]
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

  if (typeof packingState.canStartCallback === 'function') {
    const check = packingState.canStartCallback();
    const allowed = typeof check === 'object' ? Boolean(check?.allowed) : Boolean(check);
    if (!allowed) {
      if (typeof check === 'object' && check?.reason) {
        const container = document.getElementById('notifications-container');
        if (container) {
          while (container.children.length >= 2) {
            container.removeChild(container.firstElementChild);
          }
          const toast = document.createElement('div');
          toast.textContent = check.reason;
          toast.style.borderLeftColor = '#ef4444';
          container.appendChild(toast);
          window.setTimeout(() => {
            if (toast.parentNode === container) {
              container.removeChild(toast);
            }
          }, 3000);
        }
      }
      return false;
    }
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

  const cam = packingState.camera;
  const camState = getCameraState();
  packingState.savedCameraPose.position.copy(cam.position);
  packingState.savedCameraPose.quaternion.copy(cam.quaternion);
  packingState.savedCameraPose.yaw = camState.yaw;
  packingState.savedCameraPose.pitch = camState.pitch;
  packingState.savedCameraPose.fov = cam.fov;
  packingState.savedCameraPose.aspect = cam.aspect > 0 ? cam.aspect : 1;

  setCameraEnabled(false);
  setPlayerEnabled(false);
  setInteractionEnabled(false);

  updateOrderStatus(order.id, ORDER_STATUSES.PACKING);
  const freshOrder = getOrderById(order.id) || order;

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
  packingState.activePointerId = null;
  packingState.currentNextProduct = null;
  packingState.lastUiStep = '';

  initSealingSession({
    scene: packingState.scene,
    parcel,
    onStateChange: () => renderPackingUI(),
    onFeedback: (msg, tone) => setPackingFeedback(msg, tone),
  });

  updatePackingTriggerButton();
  setPackingUIVisible(true);
  setPackingFeedback('Нажмите на кнопку ниже или на товар, чтобы уложить его в коробку.', 'info');
  renderPackingUI();

  return true;
}

/**
 * Завершает упаковку заказа (когда все товары уложены и добавлен белый поролон при необходимости).
 * @returns {object | null}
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
    setPackingFeedback('Нажмите на все товары, чтобы уложить их в коробку.', 'error');
    return null;
  }

  if (!protection.valid) {
    setPackingFeedback(
      protection.missingReason || 'Добавьте белый поролон для защиты товаров в коробке.',
      'error',
    );
    return null;
  }

  if (!isParcelSealed()) {
    setPackingFeedback(
      'Закройте все 4 клапана коробки и заклейте её скотчем перед завершением.',
      'error',
    );
    return null;
  }

  const sealingSnapshot = getSealingState();
  const materialCharge = chargePackingMaterials({
    order: session.order,
    parcel: session.parcel,
    fillerUsed: Boolean(protection.hasFoam),
    tapeStripsCount: sealingSnapshot?.appliedStripsCount || 0,
  });
  if (!materialCharge.success) {
    setPackingFeedback(
      materialCharge.reason || 'Недостаточно средств на упаковочные материалы.',
      'error',
    );
    return null;
  }

  updateOrderStatus(session.orderId, ORDER_STATUSES.READY_TO_SHIP);

  const completedParcel = session.parcel;
  const completedOrder = session.order;
  if (completedParcel) {
    completedParcel.weight = session.currentWeight;
    completedParcel.orderNumber = completedOrder?.orderNumber || '';
  }

  const summary = {
    orderId: session.orderId,
    order: completedOrder,
    parcelId: session.parcelId,
    parcel: completedParcel,
    parcelState: completedParcel?.state || null,
    sealing: sealingSnapshot,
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

  // Сохраняем наклеенный скотч на модели коробки и передаём саму коробку дальше в shipping.js
  disposeSealing({preserveAppliedTape: true});
  session.parcel = null;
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
 * Обновляет плавный переход камеры, анимации укладки товаров и поролона,
 * а также видимость кнопки «Начать упаковку».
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

  updatePackingAnimations(dt);
  updateSealing(dt);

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

      setCameraEnabled(true);
      setPlayerEnabled(true);
      setInteractionEnabled(true);
    }
  }
}

/**
 * Возвращает true, если игрок сейчас находится в режиме упаковки.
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
 * Возвращает текущее состояние упаковки.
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
    sealing: getSealingState(),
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
    fillers: [],
    protection: null,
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
    canStart = null,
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
  packingState.canStartCallback = typeof canStart === 'function' ? canStart : null;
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
