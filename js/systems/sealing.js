/**
 * Parcel Point Simulator — система закрытия и заклеивания посылок (js/systems/sealing.js).
 * Управляет поочерёдным складыванием 4 верхних клапанов коробки по линиям сгиба,
 * 3D-моделью диспенсера скотча, сенсорным нанесением полос скотча с проверкой по размеру коробки
 * и переводом коробки в состояния "closed" и "sealed" средствами Three.js 0.174.0.
 */

import * as THREE from 'three';
import {
  PARCEL_SIZES,
  PARCEL_STATES,
  setParcelState,
} from './parcels.js';

export const SEALING_STAGES = Object.freeze({
  WAITING_ITEMS: 'waiting_items',
  FOLDING_FLAPS: 'folding_flaps',
  BOX_CLOSED: 'box_closed',
  TAPE_READY: 'tape_ready',
  SEALED: 'sealed',
});

const FLAP_KEYS = ['front', 'back', 'left', 'right'];
const INNER_FLAP_KEYS = ['left', 'right'];
const OUTER_FLAP_KEYS = ['front', 'back'];
const FLAP_LABELS = Object.freeze({
  front: 'Нижний клапан',
  back: 'Верхний клапан',
  left: 'Боковой клапан',
  right: 'Боковой клапан',
});

const FLAP_FOLD_DURATION_S = 0.34;
const DISPENSER_MOVE_SPEED = 11.5;
const TAPE_WIDTH_M = 0.048;
const TAPE_THICKNESS_M = 0.0022;
const TAPE_WRAP_DOWN_M = 0.022;
const TAPE_MIN_COVERAGE = 0.62;
const TAPE_LANE_TOLERANCE_M = 0.095;
const TOUCH_PICK_TOLERANCE_PX = 48;

const DEFAULT_DISPENSER_POS = Object.freeze({x: 4.58, y: 0.86, z: -0.76});

const EMISSIVE_SAVE_MAP = new WeakMap();

const sealingState = {
  active: false,
  scene: null,
  parcel: null,
  readyForClosing: false,
  stage: SEALING_STAGES.WAITING_ITEMS,

  flaps: {},
  flapHighlightTime: 0,

  dispenser: null,
  dispenserHomePos: new THREE.Vector3(
    DEFAULT_DISPENSER_POS.x,
    DEFAULT_DISPENSER_POS.y,
    DEFAULT_DISPENSER_POS.z,
  ),
  dispenserTargetPos: new THREE.Vector3(
    DEFAULT_DISPENSER_POS.x,
    DEFAULT_DISPENSER_POS.y,
    DEFAULT_DISPENSER_POS.z,
  ),
  dispenserTargetRotY: 0,
  dispenserTargetRotX: 0,
  hasTapeEquipped: false,

  tapeGroup: null,
  lanes: [],
  requiredStripsCount: 1,
  appliedStripsCount: 0,

  isSwipingTape: false,
  activeSwipeLane: null,
  swipeMinT: 1,
  swipeMaxT: 0,
  swipePreviewMesh: null,
  swipePlane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -1.0),
  swipeIntersect: new THREE.Vector3(),

  raycaster: new THREE.Raycaster(),
  tempNdc: new THREE.Vector2(),
  tempVec3: new THREE.Vector3(),
  tempLocal3: new THREE.Vector3(),

  disposables: {
    geometries: [],
    materials: [],
    textures: [],
  },

  onStateChange: null,
  onFeedback: null,
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2;
}

function trackGeo(geo) {
  sealingState.disposables.geometries.push(geo);
  return geo;
}

function trackMat(mat) {
  sealingState.disposables.materials.push(mat);
  return mat;
}

function trackTex(tex) {
  sealingState.disposables.textures.push(tex);
  return tex;
}

function notifyFeedback(message, tone = 'info') {
  if (typeof sealingState.onFeedback === 'function' && message) {
    sealingState.onFeedback(message, tone);
  }
}

function notifyStateChange() {
  if (typeof sealingState.onStateChange === 'function') {
    sealingState.onStateChange(getSealingState());
  }
}

/**
 * Создаёт лёгкую процедурную текстуру пунктирной направляющей линии для скотча.
 */
function createGuideStripeTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 128, 32);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.25)';
    ctx.fillRect(0, 0, 128, 32);
    ctx.fillStyle = 'rgba(245, 158, 11, 0.92)';
    for (let x = 4; x < 128; x += 24) {
      ctx.fillRect(x, 6, 14, 20);
    }
  }
  const tex = trackTex(new THREE.CanvasTexture(canvas));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(3, 1);
  return tex;
}

/**
 * Применяет свечение к 3D-объекту (клапану или диспенсеру) без порчи его исходного материала.
 */
function setObjectEmissive(object, hex, intensity) {
  if (!object) {
    return;
  }
  object.traverse((child) => {
    if (!child.isMesh || !child.material || !('emissive' in child.material)) {
      return;
    }
    const mat = child.material;
    if (!EMISSIVE_SAVE_MAP.has(mat)) {
      EMISSIVE_SAVE_MAP.set(mat, {
        hex: mat.emissive.getHex(),
        intensity: mat.emissiveIntensity ?? 1,
      });
    }
    const saved = EMISSIVE_SAVE_MAP.get(mat);
    if (intensity <= 0) {
      mat.emissive.setHex(saved.hex);
      mat.emissiveIntensity = saved.intensity;
    } else {
      mat.emissive.setHex(hex);
      mat.emissiveIntensity = intensity;
    }
  });
}

/**
 * Создаёт 3D-модель ручного диспенсера упаковочного скотча (дно модели на y = 0).
 * @returns {THREE.Group}
 */
export function createTapeDispenserModel() {
  const group = new THREE.Group();
  group.name = 'SealingTapeDispenser';

  const bodyMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x2563eb,
      roughness: 0.42,
      metalness: 0.16,
    }),
  );
  const gripMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.85,
      metalness: 0.05,
    }),
  );
  const metalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.3,
      metalness: 0.78,
    }),
  );
  const tapeRollMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe3a84f,
      roughness: 0.22,
      metalness: 0.06,
      transparent: true,
      opacity: 0.9,
    }),
  );
  const coreMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x996e40,
      roughness: 0.9,
      metalness: 0.0,
    }),
  );

  // Корпус-основание диспенсера
  const sidePlateGeo = trackGeo(new THREE.BoxGeometry(0.008, 0.068, 0.11));
  for (const sx of [-0.032, 0.032]) {
    const plate = new THREE.Mesh(sidePlateGeo, bodyMat);
    plate.position.set(sx, 0.048, 0.01);
    plate.castShadow = true;
    plate.receiveShadow = true;
    group.add(plate);
  }

  // Эргономичная ручка (обращена к -Z)
  const handle = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.042, 0.028, 0.095)),
    gripMat,
  );
  handle.position.set(0, 0.062, -0.075);
  handle.rotation.x = 0.18;
  handle.castShadow = true;
  group.add(handle);

  // Моток упаковочного скотча + картонная втулка
  const roll = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.042, 0.042, 0.048, 18)),
    tapeRollMat,
  );
  roll.rotation.z = Math.PI / 2;
  roll.position.set(0, 0.045, 0.004);
  roll.castShadow = true;
  group.add(roll);

  const core = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.052, 14)),
    coreMat,
  );
  core.rotation.z = Math.PI / 2;
  core.position.set(0, 0.045, 0.004);
  group.add(core);

  // Прижимной валик и зубчатое металлическое лезвие в передней части (+Z)
  const roller = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.012, 0.012, 0.052, 12)),
    gripMat,
  );
  roller.rotation.z = Math.PI / 2;
  roller.position.set(0, 0.014, 0.064);
  group.add(roller);

  const blade = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.052, 0.016, 0.004)),
    metalMat,
  );
  blade.position.set(0, 0.028, 0.068);
  blade.rotation.x = -0.35;
  group.add(blade);

  // Вытянутый кончик ленты от рулона к прижимному валику
  const tapeTail = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.046, 0.002, 0.046)),
    tapeRollMat,
  );
  tapeTail.position.set(0, 0.019, 0.042);
  tapeTail.rotation.x = 0.25;
  group.add(tapeTail);

  group.userData.sealingRole = 'dispenser';
  group.userData.label = 'Диспенсер со скотчем';
  group.traverse((child) => {
    if (child !== group && child.isMesh) {
      child.userData.sealingRole = 'dispenser';
      child.userData.rootGroup = group;
    }
  });

  return group;
}

function getFlapClosedTargetY(parcel) {
  return parcel?.height || 0.28;
}

function getBoxTopLocalY(parcel) {
  const wall = parcel?.wallThickness || 0.007;
  const flapThickness = Math.max(0.004, wall * 0.85);
  return (parcel?.height || 0.28) + flapThickness;
}

function getBoxTopWorldY(parcel) {
  const baseY = parcel?.model ? parcel.model.position.y : 0;
  return baseY + getBoxTopLocalY(parcel);
}

/**
 * Настраивает данные шарниров 4 клапанов коробки и помечает меши для raycast.
 */
function setupBoxFlaps(parcel) {
  sealingState.flaps = {};
  const pivots = parcel?.model?.userData?.flapPivots;
  if (!pivots) {
    return;
  }

  const h = parcel.height;
  const wall = parcel?.wallThickness || 0.007;
  const flapThickness = Math.max(0.004, wall * 0.85);
  const majorClosedY = getFlapClosedTargetY(parcel);
  const minorClosedY = h - flapThickness;

  const configs = {
    front: {
      pivot: pivots.front,
      axis: 'x',
      openRot: THREE.MathUtils.degToRad(122),
      closedRot: THREE.MathUtils.degToRad(360),
      startY: h,
      endY: majorClosedY,
    },
    back: {
      pivot: pivots.back,
      axis: 'x',
      openRot: THREE.MathUtils.degToRad(-122),
      closedRot: THREE.MathUtils.degToRad(-360),
      startY: h,
      endY: majorClosedY,
    },
    left: {
      pivot: pivots.left,
      axis: 'z',
      openRot: THREE.MathUtils.degToRad(-112),
      closedRot: THREE.MathUtils.degToRad(-360),
      startY: h,
      endY: minorClosedY,
    },
    right: {
      pivot: pivots.right,
      axis: 'z',
      openRot: THREE.MathUtils.degToRad(112),
      closedRot: THREE.MathUtils.degToRad(360),
      startY: h,
      endY: minorClosedY,
    },
  };

  for (const key of FLAP_KEYS) {
    const cfg = configs[key];
    if (!cfg.pivot) {
      continue;
    }

    cfg.pivot.rotation[cfg.axis] = cfg.openRot;
    cfg.pivot.position.y = cfg.startY;
    cfg.pivot.userData.sealingRole = 'flap';
    cfg.pivot.userData.flapKey = key;
    cfg.pivot.traverse((child) => {
      if (child.isMesh) {
        child.userData.sealingRole = 'flap';
        child.userData.flapKey = key;
      }
    });

    sealingState.flaps[key] = {
      key,
      label: FLAP_LABELS[key],
      pivot: cfg.pivot,
      axis: cfg.axis,
      openRot: cfg.openRot,
      closedRot: cfg.closedRot,
      startY: cfg.startY,
      endY: cfg.endY,
      isClosed: false,
      isAnimating: false,
      progress: 0,
    };
  }
}

/**
 * Создаёт линии-маркеры и геометрию полос скотча в зависимости от размера коробки.
 */
function setupTapeLanes(parcel) {
  if (!parcel?.model) {
    return;
  }

  const tapeGroup = new THREE.Group();
  tapeGroup.name = 'ParcelTapeOverlayGroup';
  parcel.model.add(tapeGroup);
  sealingState.tapeGroup = tapeGroup;

  const w = parcel.width;
  const d = parcel.depth;
  const topY = getBoxTopLocalY(parcel);

  const guideTex = createGuideStripeTexture();
  const guideMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: guideTex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const laneSpecs = [
    {
      id: 'center_seam',
      label: 'Центральный шов',
      axis: 'x',
      fixedCoord: 0,
      spanMin: -w / 2 + 0.004,
      spanMax: w / 2 - 0.004,
      required: true,
    },
  ];

  if (parcel.size === PARCEL_SIZES.SMALL) {
    laneSpecs.push({
      id: 'cross_optional',
      label: 'Дополнительная поперечная полоса',
      axis: 'z',
      fixedCoord: 0,
      spanMin: -d / 2 + 0.004,
      spanMax: d / 2 - 0.004,
      required: false,
    });
  } else if (parcel.size === PARCEL_SIZES.MEDIUM) {
    laneSpecs.push({
      id: 'cross_center',
      label: 'Поперечная полоса',
      axis: 'z',
      fixedCoord: 0,
      spanMin: -d / 2 + 0.004,
      spanMax: d / 2 - 0.004,
      required: true,
    });
  } else {
    laneSpecs.push(
      {
        id: 'cross_left',
        label: 'Левая поперечная полоса',
        axis: 'z',
        fixedCoord: -w * 0.28,
        spanMin: -d / 2 + 0.004,
        spanMax: d / 2 - 0.004,
        required: true,
      },
      {
        id: 'cross_right',
        label: 'Правая поперечная полоса',
        axis: 'z',
        fixedCoord: w * 0.28,
        spanMin: -d / 2 + 0.004,
        spanMax: d / 2 - 0.004,
        required: true,
      },
    );
  }

  sealingState.lanes = laneSpecs.map((spec) => {
    const length = spec.spanMax - spec.spanMin;
    const guideGeo = trackGeo(new THREE.PlaneGeometry(length, TAPE_WIDTH_M));
    const guideMesh = new THREE.Mesh(guideGeo, guideMat.clone());
    trackMat(guideMesh.material);
    guideMesh.rotation.x = -Math.PI / 2;
    if (spec.axis === 'z') {
      guideMesh.rotation.z = Math.PI / 2;
      guideMesh.position.set(spec.fixedCoord, topY + 0.0012, 0);
    } else {
      guideMesh.position.set(0, topY + 0.0012, spec.fixedCoord);
    }
    guideMesh.visible = false;
    tapeGroup.add(guideMesh);

    return {
      ...spec,
      length,
      topY,
      applied: false,
      guideMesh,
      tapeMeshGroup: null,
    };
  });

  sealingState.requiredStripsCount = sealingState.lanes.filter((l) => l.required).length;
  sealingState.appliedStripsCount = 0;
}

/**
 * Создаёт реалистичную 3D-полосу упаковочного скотча (с боковым загибом на стенки коробки при полной длине).
 */
function buildTapeStripGroup(lane, parcel, tStart = 0, tEnd = 1, withEdgeWrap = true) {
  const group = new THREE.Group();
  const tapeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe3a84f,
      roughness: 0.2,
      metalness: 0.06,
      transparent: true,
      opacity: 0.88,
    }),
  );

  const a = clamp(Math.min(tStart, tEnd), 0, 1);
  const b = clamp(Math.max(tStart, tEnd), 0, 1);
  const segLen = Math.max(0.012, (b - a) * lane.length);
  const centerAlong = lane.spanMin + ((a + b) * 0.5) * lane.length;
  const topY = lane.topY + TAPE_THICKNESS_M / 2 + 0.0016;

  const topGeo = trackGeo(
    lane.axis === 'x'
      ? new THREE.BoxGeometry(segLen, TAPE_THICKNESS_M, TAPE_WIDTH_M)
      : new THREE.BoxGeometry(TAPE_WIDTH_M, TAPE_THICKNESS_M, segLen),
  );
  const topMesh = new THREE.Mesh(topGeo, tapeMat);
  if (lane.axis === 'x') {
    topMesh.position.set(centerAlong, topY, lane.fixedCoord);
  } else {
    topMesh.position.set(lane.fixedCoord, topY, centerAlong);
  }
  topMesh.receiveShadow = true;
  group.add(topMesh);

  if (withEdgeWrap && parcel) {
    const wrapY = lane.topY - TAPE_WRAP_DOWN_M / 2 + 0.001;
    if (lane.axis === 'x') {
      const sideGeo = trackGeo(
        new THREE.BoxGeometry(TAPE_THICKNESS_M, TAPE_WRAP_DOWN_M, TAPE_WIDTH_M),
      );
      for (const sx of [-1, 1]) {
        const tab = new THREE.Mesh(sideGeo, tapeMat);
        tab.position.set(sx * (parcel.width / 2 + TAPE_THICKNESS_M / 2), wrapY, lane.fixedCoord);
        group.add(tab);
      }
    } else {
      const sideGeo = trackGeo(
        new THREE.BoxGeometry(TAPE_WIDTH_M, TAPE_WRAP_DOWN_M, TAPE_THICKNESS_M),
      );
      for (const sz of [-1, 1]) {
        const tab = new THREE.Mesh(sideGeo, tapeMat);
        tab.position.set(lane.fixedCoord, wrapY, sz * (parcel.depth / 2 + TAPE_THICKNESS_M / 2));
        group.add(tab);
      }
    }
  }

  return group;
}

function clearSwipePreview() {
  if (sealingState.swipePreviewMesh) {
    sealingState.swipePreviewMesh.visible = false;
  }
  sealingState.activeSwipeLane = null;
  sealingState.isSwipingTape = false;
  sealingState.swipeMinT = 1;
  sealingState.swipeMaxT = 0;
}

/**
 * Инициализирует систему закрытия и заклеивания для текущей коробки.
 */
export function initSealingSession({
  scene,
  parcel,
  dispenserPosition = DEFAULT_DISPENSER_POS,
  onStateChange = null,
  onFeedback = null,
}) {
  disposeSealing();

  if (!scene || !parcel) {
    return;
  }

  sealingState.active = true;
  sealingState.scene = scene;
  sealingState.parcel = parcel;
  sealingState.readyForClosing = false;
  sealingState.stage = SEALING_STAGES.WAITING_ITEMS;
  sealingState.onStateChange = typeof onStateChange === 'function' ? onStateChange : null;
  sealingState.onFeedback = typeof onFeedback === 'function' ? onFeedback : null;

  setupBoxFlaps(parcel);
  setupTapeLanes(parcel);

  const dispenser = createTapeDispenserModel();
  sealingState.dispenserHomePos.set(
    Number(dispenserPosition.x) || DEFAULT_DISPENSER_POS.x,
    Number(dispenserPosition.y) || DEFAULT_DISPENSER_POS.y,
    Number(dispenserPosition.z) || DEFAULT_DISPENSER_POS.z,
  );
  sealingState.dispenserTargetPos.copy(sealingState.dispenserHomePos);
  sealingState.dispenserTargetRotY = 0;
  sealingState.dispenserTargetRotX = 0;
  dispenser.position.copy(sealingState.dispenserHomePos);
  scene.add(dispenser);
  sealingState.dispenser = dispenser;
  sealingState.hasTapeEquipped = false;
}

/**
 * Сообщает системе заклеивания, что все товары и наполнитель уже внутри коробки.
 */
export function setSealingReadyForClosing(ready) {
  if (!sealingState.active) {
    return;
  }
  const prev = sealingState.readyForClosing;
  sealingState.readyForClosing = Boolean(ready);

  if (
    sealingState.readyForClosing &&
    sealingState.stage === SEALING_STAGES.WAITING_ITEMS
  ) {
    sealingState.stage = SEALING_STAGES.FOLDING_FLAPS;
    if (!prev) {
      notifyFeedback(
        'Наполнитель добавлен! Сначала закройте боковые клапаны справа и слева.',
        'info',
      );
      notifyStateChange();
    }
  } else if (
    !sealingState.readyForClosing &&
    sealingState.stage === SEALING_STAGES.FOLDING_FLAPS &&
    getClosedFlapsCount() === 0
  ) {
    sealingState.stage = SEALING_STAGES.WAITING_ITEMS;
    for (const key of FLAP_KEYS) {
      setObjectEmissive(sealingState.flaps[key]?.pivot, 0x000000, 0);
    }
    notifyStateChange();
  }
}

function areInnerFlapsClosed() {
  return INNER_FLAP_KEYS.every((key) => sealingState.flaps[key]?.isClosed);
}

function isFlapCurrentlyAllowed(flapKey) {
  if (INNER_FLAP_KEYS.includes(flapKey)) {
    return true;
  }
  if (OUTER_FLAP_KEYS.includes(flapKey)) {
    return areInnerFlapsClosed();
  }
  return false;
}

export function getClosedFlapsCount() {
  let count = 0;
  for (const key of FLAP_KEYS) {
    if (sealingState.flaps[key]?.isClosed) {
      count += 1;
    }
  }
  return count;
}

export function isSealingLockedForItems() {
  if (!sealingState.active) {
    return false;
  }
  for (const key of FLAP_KEYS) {
    const f = sealingState.flaps[key];
    if (f && (f.isClosed || f.isAnimating)) {
      return true;
    }
  }
  return false;
}

export function isParcelSealed() {
  return Boolean(
    sealingState.active &&
      sealingState.parcel &&
      sealingState.parcel.state === PARCEL_STATES.SEALED &&
      sealingState.stage === SEALING_STAGES.SEALED,
  );
}

/**
 * Складывает указанный клапан коробки ('front' | 'back' | 'left' | 'right').
 */
export function foldFlap(flapKey) {
  if (!sealingState.active) {
    return false;
  }

  const flap = sealingState.flaps[flapKey];
  if (!flap) {
    return false;
  }

  if (!sealingState.readyForClosing && getClosedFlapsCount() === 0) {
    notifyFeedback(
      'Сначала уложите все товары и добавьте наполнитель, затем закройте клапаны.',
      'error',
    );
    return false;
  }

  if (!isFlapCurrentlyAllowed(flapKey)) {
    notifyFeedback(
      'Сначала закройте боковые клапаны справа и слева, а затем верхний и нижний.',
      'error',
    );
    return false;
  }

  if (flap.isClosed || flap.isAnimating) {
    return false;
  }

  flap.isAnimating = true;
  flap.progress = 0;
  setObjectEmissive(flap.pivot, 0x000000, 0);
  notifyFeedback(`${flap.label} складывается...`, 'info');
  notifyStateChange();
  return true;
}

/**
 * Позволяет взять или убрать обратно 3D-диспенсер со скотчем (только после закрытия 4 клапанов).
 */
export function toggleTapeDispenser() {
  if (!sealingState.active || !sealingState.parcel) {
    return false;
  }

  if (getClosedFlapsCount() < 4 || sealingState.parcel.state === PARCEL_STATES.OPEN) {
    notifyFeedback(
      'Запрещено клеить скотч: сначала закройте все 4 клапана коробки!',
      'error',
    );
    return false;
  }

  if (sealingState.hasTapeEquipped) {
    sealingState.hasTapeEquipped = false;
    sealingState.dispenserTargetPos.copy(sealingState.dispenserHomePos);
    sealingState.dispenserTargetRotX = 0;
    sealingState.dispenserTargetRotY = 0;
    clearSwipePreview();
    notifyFeedback('Диспенсер возвращён на стол. Нажмите на него, чтобы снова взять скотч.', 'info');
    notifyStateChange();
    return true;
  }

  sealingState.hasTapeEquipped = true;
  if (sealingState.stage === SEALING_STAGES.BOX_CLOSED) {
    sealingState.stage = SEALING_STAGES.TAPE_READY;
  }

  const parcelPos = sealingState.parcel.model.position;
  const topY = getBoxTopWorldY(sealingState.parcel);
  sealingState.dispenserTargetPos.set(parcelPos.x - 0.16, topY + 0.085, parcelPos.z - 0.22);
  sealingState.dispenserTargetRotX = 0.28;
  sealingState.dispenserTargetRotY = Math.PI / 2;

  const remainingRequired = Math.max(
    0,
    sealingState.requiredStripsCount - sealingState.appliedStripsCount,
  );
  if (remainingRequired > 0) {
    notifyFeedback(
      `Скотч в руке! Проведите пальцем по выделенной линии на коробке (осталось: ${remainingRequired}).`,
      'info',
    );
  } else {
    notifyFeedback(
      'Коробка уже заклеена. Можете провести дополнительную полосу или завершить упаковку.',
      'success',
    );
  }
  notifyStateChange();
  return true;
}

function getRaycasterHit(clientX, clientY, camera, touchRect, targets) {
  if (!camera || !touchRect || touchRect.width <= 0 || touchRect.height <= 0) {
    return null;
  }

  sealingState.tempNdc.set(
    ((clientX - touchRect.left) / touchRect.width) * 2 - 1,
    -((clientY - touchRect.top) / touchRect.height) * 2 + 1,
  );

  camera.updateMatrixWorld();
  sealingState.raycaster.near = 0.05;
  sealingState.raycaster.far = 10;
  sealingState.raycaster.setFromCamera(sealingState.tempNdc, camera);

  const hits = sealingState.raycaster.intersectObjects(targets, true);
  return hits.length > 0 ? hits[0] : null;
}

function projectToBoxTopPlane(clientX, clientY, camera, touchRect) {
  if (!camera || !touchRect || !sealingState.parcel?.model) {
    return null;
  }
  const topWorldY = getBoxTopWorldY(sealingState.parcel);
  sealingState.swipePlane.set(new THREE.Vector3(0, 1, 0), -topWorldY);

  sealingState.tempNdc.set(
    ((clientX - touchRect.left) / touchRect.width) * 2 - 1,
    -((clientY - touchRect.top) / touchRect.height) * 2 + 1,
  );
  camera.updateMatrixWorld();
  sealingState.raycaster.setFromCamera(sealingState.tempNdc, camera);
  const hit = sealingState.raycaster.ray.intersectPlane(
    sealingState.swipePlane,
    sealingState.swipeIntersect,
  );
  if (!hit) {
    return null;
  }

  sealingState.tempLocal3.copy(sealingState.swipeIntersect);
  sealingState.parcel.model.updateMatrixWorld(true);
  sealingState.parcel.model.worldToLocal(sealingState.tempLocal3);
  return {
    world: sealingState.swipeIntersect,
    local: sealingState.tempLocal3,
    topWorldY,
  };
}

function isLocalPointOverBoxTop(lx, lz, parcel, margin = 0.075) {
  const halfW = (parcel?.width || 0.4) / 2 + margin;
  const halfD = (parcel?.depth || 0.34) / 2 + margin;
  return Math.abs(lx) <= halfW && Math.abs(lz) <= halfD;
}

function findMatchingLane(lx, lz) {
  let bestLane = null;
  let bestDist = TAPE_LANE_TOLERANCE_M;

  for (const lane of sealingState.lanes) {
    if (lane.applied) {
      continue;
    }
    const perpDist =
      lane.axis === 'x' ? Math.abs(lz - lane.fixedCoord) : Math.abs(lx - lane.fixedCoord);
    const alongCoord = lane.axis === 'x' ? lx : lz;
    if (
      perpDist <= bestDist &&
      alongCoord >= lane.spanMin - 0.08 &&
      alongCoord <= lane.spanMax + 0.08
    ) {
      bestDist = perpDist;
      bestLane = lane;
    }
  }
  return bestLane;
}

function getLaneProgressT(lane, lx, lz) {
  const alongCoord = lane.axis === 'x' ? lx : lz;
  return clamp((alongCoord - lane.spanMin) / lane.length, 0, 1);
}

function updateSwipePreviewMesh() {
  const lane = sealingState.activeSwipeLane;
  if (!lane || !sealingState.tapeGroup) {
    return;
  }

  if (!sealingState.swipePreviewMesh) {
    const previewMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe3a84f,
        roughness: 0.2,
        metalness: 0.06,
        transparent: true,
        opacity: 0.86,
      }),
    );
    const previewMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1, 1, 1)), previewMat);
    sealingState.tapeGroup.add(previewMesh);
    sealingState.swipePreviewMesh = previewMesh;
  }

  const a = clamp(Math.min(sealingState.swipeMinT, sealingState.swipeMaxT), 0, 1);
  const b = clamp(Math.max(sealingState.swipeMinT, sealingState.swipeMaxT), 0, 1);
  const segLen = Math.max(0.014, (b - a) * lane.length);
  const centerAlong = lane.spanMin + ((a + b) * 0.5) * lane.length;
  const topY = lane.topY + TAPE_THICKNESS_M / 2 + 0.0016;

  const mesh = sealingState.swipePreviewMesh;
  mesh.visible = true;
  if (lane.axis === 'x') {
    mesh.scale.set(segLen, TAPE_THICKNESS_M, TAPE_WIDTH_M);
    mesh.position.set(centerAlong, topY, lane.fixedCoord);
  } else {
    mesh.scale.set(TAPE_WIDTH_M, TAPE_THICKNESS_M, segLen);
    mesh.position.set(lane.fixedCoord, topY, centerAlong);
  }
}

/**
 * Обработка начала касания для заклеивания скотчем или выбора клапана/диспенсера.
 * @returns {boolean} true, если событие перехвачено жестом нанесения скотча.
 */
export function handleSealingPointerDown(clientX, clientY, camera, touchRect) {
  if (!sealingState.active || !sealingState.parcel) {
    return false;
  }

  if (sealingState.hasTapeEquipped) {
    const projected = projectToBoxTopPlane(clientX, clientY, camera, touchRect);
    if (
      projected &&
      isLocalPointOverBoxTop(projected.local.x, projected.local.z, sealingState.parcel, 0.08)
    ) {
      sealingState.isSwipingTape = true;
      const lane = findMatchingLane(projected.local.x, projected.local.z);
      if (lane) {
        sealingState.activeSwipeLane = lane;
        const t = getLaneProgressT(lane, projected.local.x, projected.local.z);
        sealingState.swipeMinT = t;
        sealingState.swipeMaxT = t;
        updateSwipePreviewMesh();
      } else {
        sealingState.activeSwipeLane = null;
      }

      sealingState.dispenserTargetPos.set(
        projected.world.x,
        projected.topWorldY + 0.036,
        projected.world.z,
      );
      return true;
    }
  }

  return false;
}

/**
 * Обработка движения пальца при проведении полосы скотча по верху коробки.
 * @returns {boolean}
 */
export function handleSealingPointerMove(clientX, clientY, camera, touchRect) {
  if (!sealingState.active || !sealingState.isSwipingTape || !sealingState.parcel) {
    return false;
  }

  const projected = projectToBoxTopPlane(clientX, clientY, camera, touchRect);
  if (!projected) {
    return true;
  }

  sealingState.dispenserTargetPos.set(
    projected.world.x,
    projected.topWorldY + 0.036,
    projected.world.z,
  );

  if (!sealingState.activeSwipeLane) {
    const lane = findMatchingLane(projected.local.x, projected.local.z);
    if (lane) {
      sealingState.activeSwipeLane = lane;
      const t = getLaneProgressT(lane, projected.local.x, projected.local.z);
      sealingState.swipeMinT = t;
      sealingState.swipeMaxT = t;
    }
  }

  const lane = sealingState.activeSwipeLane;
  if (lane) {
    const perpDist =
      lane.axis === 'x'
        ? Math.abs(projected.local.z - lane.fixedCoord)
        : Math.abs(projected.local.x - lane.fixedCoord);
    if (perpDist <= TAPE_LANE_TOLERANCE_M * 1.4) {
      const t = getLaneProgressT(lane, projected.local.x, projected.local.z);
      sealingState.swipeMinT = Math.min(sealingState.swipeMinT, t);
      sealingState.swipeMaxT = Math.max(sealingState.swipeMaxT, t);
      sealingState.dispenserTargetRotY =
        lane.axis === 'x' ? 0 : Math.PI / 2;
      updateSwipePreviewMesh();
    }
  }

  return true;
}

/**
 * Обработка отпускания пальца: завершает полосу скотча либо распознаёт тап по диспенсеру/клапану.
 * @returns {boolean} true, если касание обработано модулем заклеивания.
 */
export function handleSealingPointerUp(clientX, clientY, camera, touchRect, wasShortTap = true) {
  if (!sealingState.active || !sealingState.parcel) {
    return false;
  }

  if (sealingState.isSwipingTape) {
    const lane = sealingState.activeSwipeLane;
    const coverage = sealingState.swipeMaxT - sealingState.swipeMinT;
    clearSwipePreview();

    if (!lane) {
      notifyFeedback(
        'Проведите пальцем прямо по подсвеченной линии стыка на верхней части коробки.',
        'error',
      );
      return true;
    }

    if (coverage < TAPE_MIN_COVERAGE) {
      notifyFeedback(
        'Полоса слишком короткая — проведите скотчем от одного края коробки до другого.',
        'error',
      );
      return true;
    }

    lane.applied = true;
    lane.guideMesh.visible = false;
    lane.tapeMeshGroup = buildTapeStripGroup(lane, sealingState.parcel, 0, 1, true);
    sealingState.tapeGroup?.add(lane.tapeMeshGroup);
    sealingState.appliedStripsCount += 1;

    const requiredDone = sealingState.lanes
      .filter((l) => l.required)
      .every((l) => l.applied);
    const hasOptionalRemaining = sealingState.lanes.some((l) => !l.applied);

    if (requiredDone) {
      setParcelState(sealingState.parcel, PARCEL_STATES.SEALED);
      sealingState.stage = SEALING_STAGES.SEALED;
      if (!hasOptionalRemaining) {
        sealingState.hasTapeEquipped = false;
        sealingState.dispenserTargetPos.copy(sealingState.dispenserHomePos);
        sealingState.dispenserTargetRotX = 0;
        sealingState.dispenserTargetRotY = 0;
      } else {
        const parcelPos = sealingState.parcel.model.position;
        const topY = getBoxTopWorldY(sealingState.parcel);
        sealingState.dispenserTargetPos.set(parcelPos.x - 0.16, topY + 0.085, parcelPos.z - 0.22);
      }
      notifyFeedback(
        hasOptionalRemaining
          ? 'Коробка заклеена! Можно нанести доп. полосу или нажать «Завершить упаковку».'
          : 'Коробка надёжно заклеена! Нажмите «Завершить упаковку».',
        'success',
      );
    } else {
      const remaining = sealingState.lanes.filter((l) => l.required && !l.applied).length;
      const parcelPos = sealingState.parcel.model.position;
      const topY = getBoxTopWorldY(sealingState.parcel);
      sealingState.dispenserTargetPos.set(parcelPos.x - 0.16, topY + 0.085, parcelPos.z - 0.22);
      notifyFeedback(
        `Полоса скотча наклеена! Проведите по следующей линии (осталось: ${remaining}).`,
        'info',
      );
    }

    notifyStateChange();
    return true;
  }

  if (!wasShortTap) {
    return false;
  }

  // 1. Проверяем тап по 3D-диспенсеру скотча
  if (sealingState.dispenser) {
    const hitDisp = getRaycasterHit(clientX, clientY, camera, touchRect, [sealingState.dispenser]);
    if (hitDisp) {
      toggleTapeDispenser();
      return true;
    }

    // Мягкий сенсорный допуск по экранным координатам диспенсера
    sealingState.tempVec3.copy(sealingState.dispenser.position);
    sealingState.tempVec3.y += 0.04;
    sealingState.tempVec3.project(camera);
    const sx = touchRect.left + ((sealingState.tempVec3.x + 1) * 0.5) * touchRect.width;
    const sy = touchRect.top + ((-sealingState.tempVec3.y + 1) * 0.5) * touchRect.height;
    if (Math.hypot(clientX - sx, clientY - sy) <= TOUCH_PICK_TOLERANCE_PX) {
      toggleTapeDispenser();
      return true;
    }
  }

  // 2. Проверяем тап по одному из 4 открытых клапанов коробки
  const openFlaps = FLAP_KEYS.map((k) => sealingState.flaps[k]).filter(
    (f) => f && !f.isClosed && !f.isAnimating,
  );
  if (openFlaps.length > 0) {
    const hitFlap = getRaycasterHit(
      clientX,
      clientY,
      camera,
      touchRect,
      openFlaps.map((f) => f.pivot),
    );
    if (hitFlap) {
      let curr = hitFlap.object;
      while (curr) {
        if (curr.userData?.flapKey) {
          foldFlap(curr.userData.flapKey);
          return true;
        }
        curr = curr.parent;
      }
    }

    // Мягкий сенсорный допуск по центру доступных к закрытию клапанов для Android
    const allowedFlaps = openFlaps.filter((f) => isFlapCurrentlyAllowed(f.key));
    let bestFlapKey = null;
    let bestDist = TOUCH_PICK_TOLERANCE_PX;
    for (const flap of allowedFlaps) {
      const mesh = flap.pivot.children[0];
      if (!mesh) {
        continue;
      }
      mesh.getWorldPosition(sealingState.tempVec3);
      sealingState.tempVec3.project(camera);
      const sx = touchRect.left + ((sealingState.tempVec3.x + 1) * 0.5) * touchRect.width;
      const sy = touchRect.top + ((-sealingState.tempVec3.y + 1) * 0.5) * touchRect.height;
      const dist = Math.hypot(clientX - sx, clientY - sy);
      if (dist < bestDist) {
        bestDist = dist;
        bestFlapKey = flap.key;
      }
    }
    if (bestFlapKey) {
      foldFlap(bestFlapKey);
      return true;
    }
  }

  return false;
}

/**
 * Обновляет анимации складывания клапанов, движения диспенсера и визуальных подсказок.
 */
export function updateSealing(deltaTime) {
  if (!sealingState.active || !sealingState.parcel) {
    return;
  }

  const dt = Number.isFinite(deltaTime) && deltaTime > 0 ? Math.min(deltaTime, 0.05) : 0.016;
  sealingState.flapHighlightTime += dt;

  // 1. Плавное складывание клапанов по линиям сгиба
  let justClosedAll = false;
  const innerWasDone = areInnerFlapsClosed();
  for (const key of FLAP_KEYS) {
    const flap = sealingState.flaps[key];
    if (!flap) {
      continue;
    }

    if (flap.isAnimating) {
      flap.progress = Math.min(1, flap.progress + dt / FLAP_FOLD_DURATION_S);
      const t = easeInOutCubic(flap.progress);
      flap.pivot.rotation[flap.axis] = THREE.MathUtils.lerp(flap.openRot, flap.closedRot, t);
      const yT = Math.max(0, (t - 0.55) / 0.45);
      flap.pivot.position.y = THREE.MathUtils.lerp(flap.startY, flap.endY, yT);

      if (flap.progress >= 1) {
        flap.isAnimating = false;
        flap.isClosed = true;
        flap.pivot.rotation[flap.axis] = flap.closedRot;
        flap.pivot.position.y = flap.endY;

        if (getClosedFlapsCount() === 4) {
          justClosedAll = true;
        } else if (!innerWasDone && areInnerFlapsClosed()) {
          notifyFeedback(
            'Боковые клапаны сложены! Теперь закройте верхний и нижний клапаны.',
            'info',
          );
          notifyStateChange();
        } else {
          const leftCount = 4 - getClosedFlapsCount();
          notifyFeedback(
            `${flap.label} закрыт. Осталось сложить клапанов: ${leftCount}.`,
            'info',
          );
          notifyStateChange();
        }
      }
    } else if (
      !flap.isClosed &&
      sealingState.readyForClosing &&
      isFlapCurrentlyAllowed(flap.key)
    ) {
      const pulse = 0.14 + 0.14 * Math.sin(sealingState.flapHighlightTime * 4.2);
      setObjectEmissive(flap.pivot, 0xf59e0b, pulse);
    } else {
      setObjectEmissive(flap.pivot, 0x000000, 0);
    }
  }

  if (justClosedAll && sealingState.parcel.state !== PARCEL_STATES.SEALED) {
    setParcelState(sealingState.parcel, PARCEL_STATES.CLOSED);
    sealingState.stage = SEALING_STAGES.BOX_CLOSED;
    notifyFeedback(
      'Все 4 клапана закрыты! Коснитесь синего диспенсера скотча, чтобы взять его.',
      'success',
    );
    notifyStateChange();
  }

  // 2. Видимость направляющих линий для скотча на верхней крышке
  const showGuides =
    sealingState.stage === SEALING_STAGES.BOX_CLOSED ||
    sealingState.stage === SEALING_STAGES.TAPE_READY ||
    (sealingState.stage === SEALING_STAGES.SEALED && sealingState.hasTapeEquipped);

  const guidePulse = sealingState.hasTapeEquipped
    ? 0.55 + 0.3 * Math.sin(sealingState.flapHighlightTime * 5.0)
    : 0.25;

  for (const lane of sealingState.lanes) {
    if (lane.applied) {
      lane.guideMesh.visible = false;
    } else {
      lane.guideMesh.visible = showGuides;
      lane.guideMesh.material.opacity = guidePulse;
    }
  }

  // 3. Подсветка и плавное перемещение 3D-диспенсера скотча
  if (sealingState.dispenser) {
    const moveAlpha = 1 - Math.exp(-DISPENSER_MOVE_SPEED * dt);
    sealingState.dispenser.position.lerp(sealingState.dispenserTargetPos, moveAlpha);
    sealingState.dispenser.rotation.x +=
      (sealingState.dispenserTargetRotX - sealingState.dispenser.rotation.x) * moveAlpha;
    sealingState.dispenser.rotation.y +=
      (sealingState.dispenserTargetRotY - sealingState.dispenser.rotation.y) * moveAlpha;

    if (
      sealingState.stage === SEALING_STAGES.BOX_CLOSED &&
      !sealingState.hasTapeEquipped
    ) {
      const dispPulse = 0.22 + 0.22 * Math.sin(sealingState.flapHighlightTime * 4.5);
      setObjectEmissive(sealingState.dispenser, 0x38bdf8, dispPulse);
    } else if (sealingState.hasTapeEquipped) {
      setObjectEmissive(sealingState.dispenser, 0x22c55e, 0.22);
    } else {
      setObjectEmissive(sealingState.dispenser, 0x000000, 0);
    }
  }
}

/**
 * Возвращает текущее состояние закрытия и заклеивания коробки.
 */
export function getSealingState() {
  const closedFlapsCount = getClosedFlapsCount();
  const isClosed =
    Boolean(sealingState.parcel) &&
    (sealingState.parcel.state === PARCEL_STATES.CLOSED ||
      sealingState.parcel.state === PARCEL_STATES.SEALED);
  const sealed = isParcelSealed();

  let summaryText = `Клапаны: ${closedFlapsCount}/4`;
  if (sealed) {
    summaryText = 'Запечатана скотчем ✓';
  } else if (isClosed) {
    summaryText = `Скотч: ${sealingState.appliedStripsCount}/${sealingState.requiredStripsCount}`;
  }

  return {
    active: sealingState.active,
    stage: sealingState.stage,
    closedFlapsCount,
    totalFlaps: 4,
    hasTapeEquipped: sealingState.hasTapeEquipped,
    appliedStripsCount: sealingState.appliedStripsCount,
    requiredStripsCount: sealingState.requiredStripsCount,
    isClosed,
    isSealed: sealed,
    summaryText,
  };
}

/**
 * Освобождает созданные 3D-модели скотча, диспенсера и очищает состояние.
 * При preserveAppliedTape = true уже наклеенные полосы скотча сохраняются на коробке
 * и передаются под управление жизненным циклом самой коробки (removeParcel).
 * @param {{ preserveAppliedTape?: boolean }} [options]
 */
export function disposeSealing(options = {}) {
  const preserveAppliedTape = Boolean(options && options.preserveAppliedTape);

  clearSwipePreview();
  if (sealingState.swipePreviewMesh && sealingState.swipePreviewMesh.parent) {
    sealingState.swipePreviewMesh.parent.remove(sealingState.swipePreviewMesh);
  }
  sealingState.swipePreviewMesh = null;

  for (const key of FLAP_KEYS) {
    if (sealingState.flaps[key]?.pivot) {
      setObjectEmissive(sealingState.flaps[key].pivot, 0x000000, 0);
    }
  }
  sealingState.flaps = {};

  const preservedGeos = new Set();
  const preservedMats = new Set();

  if (
    preserveAppliedTape &&
    sealingState.tapeGroup &&
    sealingState.parcel?.model
  ) {
    const parcelModel = sealingState.parcel.model;
    const parcelDisposables = parcelModel.userData?._disposables;

    for (const lane of sealingState.lanes) {
      if (lane.guideMesh && lane.guideMesh.parent) {
        lane.guideMesh.parent.remove(lane.guideMesh);
      }
      if (lane.applied && lane.tapeMeshGroup) {
        lane.tapeMeshGroup.traverse((child) => {
          if (child.isMesh) {
            child.userData.type = 'parcel';
            child.userData.parcelId = sealingState.parcel.id;
            child.userData.interactionRoot = parcelModel;
            child.userData.rootGroup = parcelModel;
            if (child.geometry) {
              preservedGeos.add(child.geometry);
            }
            if (child.material) {
              preservedMats.add(child.material);
            }
          }
        });
      }
    }

    if (parcelDisposables) {
      for (const geo of preservedGeos) {
        parcelDisposables.geometries.push(geo);
      }
      for (const mat of preservedMats) {
        parcelDisposables.materials.push(mat);
      }
    }
  } else if (sealingState.tapeGroup && sealingState.tapeGroup.parent) {
    sealingState.tapeGroup.parent.remove(sealingState.tapeGroup);
  }

  sealingState.tapeGroup = null;
  sealingState.lanes = [];

  if (sealingState.dispenser && sealingState.dispenser.parent) {
    sealingState.dispenser.parent.remove(sealingState.dispenser);
  }
  sealingState.dispenser = null;

  for (const geo of sealingState.disposables.geometries) {
    if (!preservedGeos.has(geo)) {
      geo.dispose();
    }
  }
  for (const mat of sealingState.disposables.materials) {
    if (!preservedMats.has(mat)) {
      mat.dispose();
    }
  }
  for (const tex of sealingState.disposables.textures) {
    tex.dispose();
  }
  sealingState.disposables.geometries.length = 0;
  sealingState.disposables.materials.length = 0;
  sealingState.disposables.textures.length = 0;

  sealingState.active = false;
  sealingState.scene = null;
  sealingState.parcel = null;
  sealingState.readyForClosing = false;
  sealingState.stage = SEALING_STAGES.WAITING_ITEMS;
  sealingState.hasTapeEquipped = false;
  sealingState.requiredStripsCount = 1;
  sealingState.appliedStripsCount = 0;
  sealingState.onStateChange = null;
  sealingState.onFeedback = null;
}
