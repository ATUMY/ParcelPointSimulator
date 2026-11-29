/**
 * Parcel Point Simulator — система защитного наполнителя посылок (js/systems/filler.js).
 * Реализует наполнитель в виде кусочков белого поролона с автоматическим распределением
 * по внутреннему объёму открытой коробки средствами Three.js 0.174.0.
 */

import * as THREE from 'three';
import {PRODUCT_CATEGORIES} from './orders.js';
import {getParcelInnerDimensions} from './parcels.js';

export const FILLER_TYPES = Object.freeze({
  FOAM_PIECES: 'foam_pieces',
});

const FOAM_DEFINITION = Object.freeze({
  type: FILLER_TYPES.FOAM_PIECES,
  name: 'Белый поролон',
  shortName: 'Белый поролон',
  description: 'Кусочки белого поролона для защиты товаров со всех сторон',
  weight: 0.04,
  protectsFragile: true,
  protectsElectronics: true,
  fillsVoid: true,
  absorbsShock: true,
});

const FOAM_PALETTE = [0xffffff, 0xfafafa, 0xf4f6f8, 0xf1f5f9, 0xeef2f6];

const fillerState = {
  idCounter: 0,
  fillers: [],
  fillersById: new Map(),
};

function roundTwo(value) {
  return Math.round(value * 100) / 100;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function createUniqueFillerId() {
  fillerState.idCounter += 1;
  const suffix = Math.random().toString(36).slice(2, 6);
  return `filler_${Date.now().toString(36)}_${fillerState.idCounter}_${suffix}`;
}

/**
 * Детерминированный генератор псевдослучайных чисел для аккуратной укладки кусочков поролона.
 * @param {number} seed
 */
function createSeededRng(seed = 1337) {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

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

  return {disposables, trackGeo, trackMat};
}

function getEffectiveProductBoundsLocal(product, boxCenterX, boxFloorY, boxCenterZ) {
  const rotStep = ((product.packingData?.rotationStep || 0) % 4 + 4) % 4;
  const swapXZ = rotStep % 2 === 1;
  const w = swapXZ ? product.depth : product.width;
  const d = swapXZ ? product.width : product.depth;
  const pos = product.packingData?.targetPosition || product.model.position;
  const lx = pos.x - boxCenterX;
  const ly = pos.y - boxFloorY;
  const lz = pos.z - boxCenterZ;

  return {
    minX: lx - w / 2,
    maxX: lx + w / 2,
    minZ: lz - d / 2,
    maxZ: lz + d / 2,
    minY: ly,
    maxY: ly + product.height,
  };
}

function resolveParcelInnerBounds(parcel) {
  const inner = getParcelInnerDimensions(parcel);
  const yaw = parcel?.model ? parcel.model.rotation.y : 0;
  const swapXZ = Math.abs(Math.sin(yaw)) > 0.707;
  const spanX = swapXZ ? inner.depth : inner.width;
  const spanZ = swapXZ ? inner.width : inner.depth;
  const cx = parcel?.model ? parcel.model.position.x : 0;
  const cz = parcel?.model ? parcel.model.position.z : 0;
  const floorY = (parcel?.model ? parcel.model.position.y : 0) + inner.floorY;

  return {
    centerX: cx,
    centerZ: cz,
    spanX,
    spanZ,
    innerHeight: inner.height,
    floorY,
  };
}

/**
 * Рассчитывает позиции и ориентацию множества кусочков белого поролона внутри коробки,
 * заполняя свободное пространство вокруг уложенных товаров.
 */
function buildFoamPlacements({spanX, spanZ, innerHeight, productBounds}) {
  const rng = createSeededRng(Math.round((spanX + spanZ + innerHeight) * 10000) + productBounds.length * 97);
  const margin = 0.022;
  const halfX = Math.max(0.02, spanX / 2 - margin);
  const halfZ = Math.max(0.02, spanZ / 2 - margin);

  // Целевая высота заполнения поролоном (~68-74% высоты коробки, чтобы не торчал над краями)
  const fillTopY = clamp(innerHeight * 0.72, 0.075, Math.max(0.08, innerHeight - 0.024));
  const stepXZ = 0.044;
  const layerStepY = 0.028;

  const placements = [];

  for (let y = 0.015; y <= fillTopY; y += layerStepY) {
    for (let x = -halfX; x <= halfX + 0.004; x += stepXZ) {
      for (let z = -halfZ; z <= halfZ + 0.004; z += stepXZ) {
        const jx = clamp(x + (rng() - 0.5) * 0.022, -halfX, halfX);
        const jz = clamp(z + (rng() - 0.5) * 0.022, -halfZ, halfZ);
        const jy = Math.max(0.013, y + (rng() - 0.5) * 0.008);

        // Проверяем пересечение с уложенными товарами:
        // внутри габаритов товара поролон не рисуем, а вокруг и в зазорах плотно укладываем
        let insideProduct = false;
        let nearProductEdge = false;

        for (const p of productBounds) {
          const padXZ = 0.014;
          const padTop = 0.008;
          if (
            jx >= p.minX - padXZ &&
            jx <= p.maxX + padXZ &&
            jz >= p.minZ - padXZ &&
            jz <= p.maxZ + padXZ &&
            jy >= p.minY - 0.005 &&
            jy <= p.maxY + padTop
          ) {
            insideProduct = true;
            break;
          }

          const ringPad = 0.055;
          if (
            jx >= p.minX - ringPad &&
            jx <= p.maxX + ringPad &&
            jz >= p.minZ - ringPad &&
            jz <= p.maxZ + ringPad
          ) {
            nearProductEdge = true;
          }
        }

        if (insideProduct) {
          continue;
        }

        // На верхнем слое делаем лёгкую естественную волнистость насыпи
        const topProb = jy > fillTopY - layerStepY ? (nearProductEdge ? 0.92 : 0.82) : 0.96;
        if (rng() > topProb) {
          continue;
        }

        placements.push({
          kind: Math.floor(rng() * 3),
          x: jx,
          y: jy,
          z: jz,
          rx: (rng() - 0.5) * 1.4,
          ry: rng() * Math.PI * 2,
          rz: (rng() - 0.5) * 1.4,
          sx: 0.82 + rng() * 0.42,
          sy: 0.78 + rng() * 0.42,
          sz: 0.82 + rng() * 0.42,
          colorHex: FOAM_PALETTE[Math.floor(rng() * FOAM_PALETTE.length)],
        });
      }
    }
  }

  // Дополнительный слой мелких кусочков по углам и вдоль стенок для плотного эффекта наполненной коробки
  const perimeterCount = Math.max(18, Math.round((spanX + spanZ) * 44));
  for (let i = 0; i < perimeterCount; i += 1) {
    const side = i % 4;
    let px = 0;
    let pz = 0;
    if (side === 0) {
      px = -halfX + rng() * 0.018;
      pz = (rng() * 2 - 1) * halfZ;
    } else if (side === 1) {
      px = halfX - rng() * 0.018;
      pz = (rng() * 2 - 1) * halfZ;
    } else if (side === 2) {
      px = (rng() * 2 - 1) * halfX;
      pz = -halfZ + rng() * 0.018;
    } else {
      px = (rng() * 2 - 1) * halfX;
      pz = halfZ - rng() * 0.018;
    }
    const py = 0.016 + rng() * (fillTopY - 0.02);

    const hitsItem = productBounds.some(
      (p) =>
        px >= p.minX - 0.012 &&
        px <= p.maxX + 0.012 &&
        pz >= p.minZ - 0.012 &&
        pz <= p.maxZ + 0.012 &&
        py >= p.minY - 0.005 &&
        py <= p.maxY + 0.008,
    );
    if (hitsItem) {
      continue;
    }

    placements.push({
      kind: Math.floor(rng() * 3),
      x: px,
      y: py,
      z: pz,
      rx: (rng() - 0.5) * 1.6,
      ry: rng() * Math.PI * 2,
      rz: (rng() - 0.5) * 1.6,
      sx: 0.78 + rng() * 0.38,
      sy: 0.78 + rng() * 0.38,
      sz: 0.78 + rng() * 0.38,
      colorHex: FOAM_PALETTE[Math.floor(rng() * FOAM_PALETTE.length)],
    });
  }

  return placements;
}

/**
 * Создаёт 3D-модель распределённых по коробке кусочков белого поролона (на базе InstancedMesh).
 *
 * @param {object} [options]
 * @param {string} [options.id]
 * @param {object | null} [options.parcel]
 * @param {Array<object>} [options.products]
 * @returns {THREE.Group}
 */
export function createFillerModel(options = {}) {
  const specId = String(options.id || 'foam_preview');
  const bounds = options.parcel
    ? resolveParcelInnerBounds(options.parcel)
    : {
        centerX: 0,
        centerZ: 0,
        spanX: 0.32,
        spanZ: 0.4,
        innerHeight: 0.27,
        floorY: 0,
      };

  const products = Array.isArray(options.products) ? options.products : [];
  const productBounds = products
    .filter((p) => p?.packingData?.packed && p.model)
    .map((p) =>
      getEffectiveProductBoundsLocal(p, bounds.centerX, bounds.floorY, bounds.centerZ),
    );

  const placements = buildFoamPlacements({
    spanX: bounds.spanX,
    spanZ: bounds.spanZ,
    innerHeight: bounds.innerHeight,
    productBounds,
  });

  const tracker = createResourceTracker();
  const group = new THREE.Group();
  group.name = `FoamFiller_${specId}`;

  const foamMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.01,
      flatShading: true,
    }),
  );

  const geometries = [
    tracker.trackGeo(new THREE.BoxGeometry(0.036, 0.024, 0.032)),
    tracker.trackGeo(new THREE.DodecahedronGeometry(0.021, 0)),
    tracker.trackGeo(new THREE.BoxGeometry(0.044, 0.02, 0.024)),
  ];

  const buckets = [[], [], []];
  for (const item of placements) {
    buckets[item.kind % 3].push(item);
  }

  const dummy = new THREE.Object3D();
  const tempColor = new THREE.Color();

  for (let b = 0; b < buckets.length; b += 1) {
    const list = buckets[b];
    if (list.length === 0) {
      continue;
    }

    const instMesh = new THREE.InstancedMesh(geometries[b], foamMat, list.length);
    instMesh.castShadow = false;
    instMesh.receiveShadow = true;

    for (let i = 0; i < list.length; i += 1) {
      const p = list[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.rx, p.ry, p.rz);
      dummy.scale.set(p.sx, p.sy, p.sz);
      dummy.updateMatrix();
      instMesh.setMatrixAt(i, dummy.matrix);
      tempColor.setHex(p.colorHex);
      instMesh.setColorAt(i, tempColor);
    }

    instMesh.instanceMatrix.needsUpdate = true;
    if (instMesh.instanceColor) {
      instMesh.instanceColor.needsUpdate = true;
    }

    instMesh.userData.type = 'filler';
    instMesh.userData.fillerId = specId;
    instMesh.userData.fillerType = FILLER_TYPES.FOAM_PIECES;
    instMesh.userData.label = FOAM_DEFINITION.name;
    instMesh.userData.interactive = false;
    instMesh.userData.rootGroup = group;

    group.add(instMesh);
  }

  group.userData.type = 'filler';
  group.userData.fillerId = specId;
  group.userData.fillerType = FILLER_TYPES.FOAM_PIECES;
  group.userData.label = FOAM_DEFINITION.name;
  group.userData.interactive = false;
  group.userData.pieceCount = placements.length;
  group.userData._disposables = tracker.disposables;

  return group;
}

/**
 * Создаёт и автоматически распределяет наполнитель из кусочков белого поролона внутри коробки.
 *
 * @param {object} [options]
 * @param {object | null} [options.parcel]
 * @param {Array<object>} [options.products]
 * @param {string | null} [options.orderId]
 * @param {THREE.Object3D | null} [options.scene]
 * @returns {object}
 */
export function createFiller(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const id =
    typeof opts.id === 'string' && opts.id.trim().length > 0 && !fillerState.fillersById.has(opts.id.trim())
      ? opts.id.trim()
      : createUniqueFillerId();

  const parcel = opts.parcel || null;
  const products = Array.isArray(opts.products) ? opts.products : [];
  const bounds = parcel
    ? resolveParcelInnerBounds(parcel)
    : {centerX: 0, floorY: 0, centerZ: 0};

  const model = createFillerModel({
    id,
    parcel,
    products,
  });

  model.position.set(bounds.centerX, bounds.floorY, bounds.centerZ);

  const targetContainer = opts.scene || opts.parent || null;
  if (targetContainer && targetContainer.isObject3D) {
    targetContainer.add(model);
  }

  const filler = {
    id,
    type: FILLER_TYPES.FOAM_PIECES,
    name: FOAM_DEFINITION.name,
    shortName: FOAM_DEFINITION.shortName,
    description: FOAM_DEFINITION.description,
    weight: FOAM_DEFINITION.weight,
    pieceCount: model.userData.pieceCount || 0,
    protectsFragile: true,
    protectsElectronics: true,
    fillsVoid: true,
    absorbsShock: true,
    orderId: typeof opts.orderId === 'string' ? opts.orderId : parcel?.orderId || null,
    parcelId: parcel ? parcel.id : typeof opts.parcelId === 'string' ? opts.parcelId : null,
    placed: Boolean(opts.placed !== false),
    placementZone: 'distributed',
    model,
  };

  fillerState.fillers.push(filler);
  fillerState.fillersById.set(filler.id, filler);

  return filler;
}

/**
 * Перераспределяет кусочки белого поролона в коробке (например, при добавлении или снятии товаров).
 * @param {object} params
 * @param {object | null} params.parcel
 * @param {Array<object>} [params.products]
 * @param {string | null} [params.orderId]
 * @param {THREE.Object3D | null} [params.scene]
 * @returns {object | null}
 */
export function distributeFoamInParcel({
  parcel,
  products = [],
  orderId = null,
  scene = null,
}) {
  if (!parcel) {
    return null;
  }

  clearFillersForParcel(parcel.id);

  return createFiller({
    parcel,
    products,
    orderId: orderId || parcel.orderId || null,
    scene,
    placed: true,
  });
}

export function getFillerById(fillerId) {
  if (typeof fillerId !== 'string' || !fillerId.trim()) {
    return null;
  }
  return fillerState.fillersById.get(fillerId.trim()) || null;
}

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

export function clearAllFillers() {
  const ids = fillerState.fillers.map((f) => f.id);
  for (const id of ids) {
    removeFiller(id);
  }
}

export function getFillerDefinitions() {
  return [{...FOAM_DEFINITION}];
}

/**
 * Проверяет достаточность защитного наполнителя (белого поролона) по данным заказа и товаров.
 */
export function evaluateOrderProtection({
  order,
  products = [],
  parcel = null,
  fillers = [],
}) {
  const placedFillers = fillers.filter(
    (f) => f && f.placed && f.type === FILLER_TYPES.FOAM_PIECES,
  );
  const hasFoam = placedFillers.length > 0;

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

  const requiresFragileProtection = fragileProducts.length > 0;
  let valid = true;
  let missingReason = '';

  if (orderRequiresFiller && !hasFoam) {
    valid = false;
    missingReason = requiresFragileProtection
      ? 'Хрупкие товары требуют защиту — нажмите «Белый поролон»'
      : 'Нажмите «Белый поролон», чтобы наполнить коробку защитой';
  }

  let summaryText = hasFoam ? 'Поролон: добавлен ✓' : 'Поролон: не добавлен';
  if (!orderRequiresFiller && !hasFoam) {
    summaryText = 'Поролон: по желанию';
  }

  return {
    requiresProtection: orderRequiresFiller,
    requiresFragileProtection,
    valid,
    hasFoam,
    placedFillerCount: placedFillers.length,
    countsByType: {
      [FILLER_TYPES.FOAM_PIECES]: placedFillers.length,
    },
    missingReason,
    summaryText,
    parcelId: parcel ? parcel.id : null,
  };
}
