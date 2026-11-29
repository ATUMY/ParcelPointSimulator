/**
 * Parcel Point Simulator — система посетителей и очереди (js/systems/customers.js).
 * Управляет появлением NPC снаружи входа, плавным движением через дверь,
 * очередью у стойки обслуживания, низкополигональными моделями людей,
 * базовыми анимациями и диалогом обслуживания (принять / отказать).
 */

import * as THREE from 'three';
import {resolvePointFurnitureCollision} from '../world/furniture.js';
import {setCameraEnabled} from '../core/camera.js';
import {setPlayerEnabled} from '../core/player.js';
import {
  ORDER_STATUSES,
  createOrder,
  generateOrder,
  getAllOrders,
  getOrderById,
  updateOrderStatus,
} from './orders.js';
import {rewardCustomerService} from './economy.js';
import {
  completePickupHandover,
  getPickupWorkflowStatus,
  getShippedParcelsInfo,
  setActivePickupTarget,
} from './shipping.js';
import {
  clearSelectedInteraction,
  getInteractionState,
  interactWithSelectedObject,
  registerInteractionHandler,
  registerInteractiveObject,
  setInteractionEnabled,
  unregisterInteractiveObject,
  updateInteractiveObject,
} from './interaction.js';

export const CUSTOMER_REQUEST_TYPES = Object.freeze({
  SEND_PARCEL: 'send_parcel',
  RECEIVE_PARCEL: 'receive_parcel',
  DELIVERY_INFO: 'delivery_info',
  PICKUP_ORDER: 'pickup_order',
});

export const CUSTOMER_STATUSES = Object.freeze({
  SPAWNING: 'spawning',
  ENTERING: 'entering',
  WAITING_IN_QUEUE: 'waiting_in_queue',
  APPROACHING_COUNTER: 'approaching_counter',
  WAITING_AT_COUNTER: 'waiting_at_counter',
  BEING_SERVED: 'being_served',
  LEAVING: 'leaving',
  LEFT: 'left',
});

const REQUEST_LABELS = Object.freeze({
  [CUSTOMER_REQUEST_TYPES.SEND_PARCEL]: 'Отправка посылки',
  [CUSTOMER_REQUEST_TYPES.RECEIVE_PARCEL]: 'Получение посылки',
  [CUSTOMER_REQUEST_TYPES.DELIVERY_INFO]: 'Вопрос по доставке',
  [CUSTOMER_REQUEST_TYPES.PICKUP_ORDER]: 'Выдача заказа',
});

const DEFAULT_CONFIG = Object.freeze({
  minSpawnInterval: 2.2, // минимальная пауза после завершения предыдущего поручения (сек)
  maxSpawnInterval: 4.0, // максимальная пауза (сек)
  initialSpawnDelay: 1.8, // задержка первого посетителя после старта (сек)
  maxCustomersInside: 1, // один активный клиент до выполнения его поручения
  requirePreviousTaskCompletion: true, // ждать ухода клиента и доставки посылки на стеллаж
  walkSpeed: 1.32, // базовая скорость шага (м/с)
});

const DOOR_PLANE_Z = -4.03;
const DOOR_SWING_ANGLE_RAD = 1.48;

// Фактическая геометрия входа (js/core/scene.js) и стойки (js/world/furniture.js)
const DOOR_CENTER_X = 2.0;
const DOOR_CORRIDOR_MIN_X = 1.52;
const DOOR_CORRIDOR_MAX_X = 2.48;
const ROOM_INNER_MIN_X = -4.62;
const ROOM_INNER_MAX_X = 4.62;
const ROOM_INNER_MIN_Z = -3.65;
const ROOM_INNER_MAX_Z = 3.65;

const SPAWN_OUTSIDE_POS = Object.freeze({x: 2.0, z: -7.25});
const DOOR_OUTSIDE_POS = Object.freeze({x: 2.0, z: -4.75});
const DOOR_INSIDE_POS = Object.freeze({x: 2.0, z: -3.28});

const EXIT_TURN_POS = Object.freeze({x: 1.48, z: -3.12});
const EXIT_DOOR_INSIDE_POS = Object.freeze({x: 2.12, z: -3.38});
const EXIT_DOOR_OUTSIDE_POS = Object.freeze({x: 2.12, z: -4.85});
const DESPAWN_OUTSIDE_POS = Object.freeze({x: 2.15, z: -7.35});

// Слоты очереди перед ServiceCounter (-1.6, -0.65), коллайдер x ∈ [-3.13, -0.07], z ∈ [-1.16, -0.14]
const QUEUE_SLOTS = Object.freeze([
  Object.freeze({x: -1.56, z: -1.56}), // 0 — у самой стойки обслуживания
  Object.freeze({x: -0.66, z: -2.02}), // 1 — второй в очереди
  Object.freeze({x: 0.24, z: -2.44}), // 2 — третий
  Object.freeze({x: 1.12, z: -2.84}), // 3 — четвёртый
  Object.freeze({x: 1.92, z: -3.22}), // 4 — пятый у зоны ожидания
]);

// Точка взгляда клиента у стойки (смотрит на сотрудника за компьютером)
const COUNTER_LOOK_TARGET = Object.freeze({x: -1.56, z: -0.58});

const CUSTOMER_RADIUS = 0.32;
const MIN_CUSTOMER_SEPARATION = 0.84;
const WAYPOINT_REACH_DIST = 0.14;
const TOAST_LIFETIME_MS = 3400;
const MAX_ACTIVE_TOASTS = 2;

const FIRST_NAMES_FEMALE = [
  'Анна', 'Елена', 'Мария', 'Ольга', 'Наталья',
  'Дарья', 'Алина', 'Виктория', 'Ирина', 'Ксения',
];
const LAST_NAMES_FEMALE = [
  'Смирнова', 'Волкова', 'Кузнецова', 'Соколова', 'Морозова',
  'Орлова', 'Лебедева', 'Новикова', 'Белова', 'Зайцева',
];
const FIRST_NAMES_MALE = [
  'Дмитрий', 'Алексей', 'Максим', 'Андрей', 'Артём',
  'Сергей', 'Илья', 'Никита', 'Кирилл', 'Роман',
];
const LAST_NAMES_MALE = [
  'Ковалёв', 'Соколов', 'Петров', 'Иванов', 'Воронов',
  'Мельников', 'Фёдоров', 'Тихонов', 'Громов', 'Егоров',
];

const SKIN_TONES = [0xf6d2b8, 0xeec1a0, 0xdeb08c, 0xc8926d, 0xf2ccb0, 0xd4a17e];
const HAIR_COLORS = [0x1f1b18, 0x3b281c, 0x6b4423, 0xa8753c, 0xc79e54, 0x7c341d, 0x646b73];
const EYE_COLORS = ['#2f4f4f', '#3b5998', '#5c4033', '#2e6f40', '#4a3728'];
const TOP_COLORS = [
  0x2563eb, 0x0f766e, 0xb91c1c, 0xd97706, 0x4f46e5,
  0x334155, 0x15803d, 0x7c3aed, 0xbe185d, 0x475569,
];
const PANTS_COLORS = [0x1e293b, 0x334155, 0x1f2937, 0x3f3f46, 0x2b3a4f, 0x44403c];
const SHOE_COLORS = [0x111827, 0x3f3f46, 0xe2e8f0, 0x451a03];
const ACCESSORY_COLORS = [0x0f172a, 0x78350f, 0x1e3a8a, 0x365314, 0x831843, 0x334155];

const customersState = {
  initialized: false,
  scene: null,
  camera: null,
  rootGroup: null,
  dialogsEl: null,
  notificationsEl: null,
  touchControlsEl: null,
  actionButtonsEl: null,
  actionBtnEl: null,

  config: {...DEFAULT_CONFIG},
  customers: [],
  nextIdNum: 1,
  spawnTimer: DEFAULT_CONFIG.initialSpawnDelay,
  pendingSendOrderId: null,
  pendingSendBaselineShippedCount: 0,
  lastCustomerWasSend: false,
  lastPickupWasMissing: false,
  shelfPickupsCompleted: 0,
  doorPivot: null,
  doorOpenDirection: 0,
  activeDialogCustomerId: null,
  wasPackingOpen: false,
  toastTimers: [],
  onDialogStateChange: null,
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function pickRandom(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function randomRange(min, max) {
  return min + Math.random() * (max - min);
}

function normalizeAngle(angle) {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function lerpAngle(current, target, alpha) {
  const diff = normalizeAngle(target - current);
  return normalizeAngle(current + diff * clamp(alpha, 0, 1));
}

function hexToCss(hex) {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

function formatWaitDuration(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return mins > 0 ? `${mins} мин ${secs} сек` : `${secs} сек`;
}

function showNotification(message, tone = 'info') {
  const container =
    customersState.notificationsEl || document.getElementById('notifications-container');
  if (!container || !message) {
    return;
  }

  while (container.children.length >= MAX_ACTIVE_TOASTS) {
    container.removeChild(container.firstElementChild);
  }

  const toast = document.createElement('div');
  toast.textContent = message;
  if (tone === 'error') {
    toast.style.borderLeftColor = '#ef4444';
  } else if (tone === 'success') {
    toast.style.borderLeftColor = '#22c55e';
  } else {
    toast.style.borderLeftColor = '#38bdf8';
  }
  container.appendChild(toast);

  const timerId = window.setTimeout(() => {
    if (toast.parentNode === container) {
      container.removeChild(toast);
    }
  }, TOAST_LIFETIME_MS);
  customersState.toastTimers.push(timerId);
}

function createFaceCanvasTexture(appearance) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    // Тон кожи
    ctx.fillStyle = hexToCss(appearance.skinHex);
    ctx.fillRect(0, 0, 128, 128);

    // Лёгкий румянец на щеках
    ctx.fillStyle = 'rgba(218, 112, 106, 0.16)';
    ctx.beginPath();
    ctx.ellipse(28, 76, 13, 8, 0, 0, Math.PI * 2);
    ctx.ellipse(100, 76, 13, 8, 0, 0, Math.PI * 2);
    ctx.fill();

    // Брови
    ctx.strokeStyle = hexToCss(appearance.hairHex);
    ctx.lineWidth = appearance.genderStyle === 'male' ? 5.5 : 4;
    ctx.lineCap = 'round';
    const browY = 41;
    const tilt = appearance.browMood === 'serious' ? 2.5 : -1.5;
    ctx.beginPath();
    ctx.moveTo(27, browY + tilt);
    ctx.quadraticCurveTo(40, browY - 4, 52, browY);
    ctx.moveTo(76, browY);
    ctx.quadraticCurveTo(88, browY - 4, 101, browY + tilt);
    ctx.stroke();

    // Глаза (белок, радужка, зрачок, блик)
    for (const ex of [39, 89]) {
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.ellipse(ex, 55, 11, 7.5, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = appearance.eyeColor;
      ctx.beginPath();
      ctx.arc(ex, 55, 5.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(ex, 55, 2.7, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex - 1.8, 53.2, 1.4, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(30, 20, 16, 0.48)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(ex, 55, 11, 7.5, 0, Math.PI, Math.PI * 2);
      ctx.stroke();
    }

    // Лёгкая тень под носом
    ctx.fillStyle = 'rgba(110, 62, 42, 0.22)';
    ctx.beginPath();
    ctx.ellipse(64, 79, 8, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Щетина / борода (при наличии)
    if (appearance.facialHair) {
      ctx.fillStyle = 'rgba(38, 28, 22, 0.34)';
      ctx.beginPath();
      ctx.moveTo(22, 82);
      ctx.quadraticCurveTo(64, 125, 106, 82);
      ctx.lineTo(106, 128);
      ctx.lineTo(22, 128);
      ctx.closePath();
      ctx.fill();
    }

    // Рот (улыбка или спокойное выражение)
    ctx.strokeStyle = appearance.genderStyle === 'female' ? '#a64d59' : '#7c3f38';
    ctx.lineWidth = 3.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (appearance.smileMood) {
      ctx.moveTo(47, 94);
      ctx.quadraticCurveTo(64, 105, 81, 94);
    } else {
      ctx.moveTo(49, 97);
      ctx.quadraticCurveTo(64, 99, 79, 97);
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function generateAppearance() {
  const genderStyle = Math.random() < 0.5 ? 'female' : 'male';
  const heightScale =
    genderStyle === 'female' ? randomRange(0.93, 1.02) : randomRange(0.98, 1.08);
  const buildScale =
    genderStyle === 'female' ? randomRange(0.86, 1.02) : randomRange(0.94, 1.13);

  const femaleHair = ['bob', 'ponytail', 'side_part', 'curly'];
  const maleHair = ['short_crop', 'side_part', 'curly'];
  const hairStyle = pickRandom(genderStyle === 'female' ? femaleHair : maleHair);

  const topStyles = ['hoodie', 'jacket', 'shirt'];
  const accessories = ['none', 'backpack', 'shoulder_bag', 'cap', 'beanie'];
  const accessoryType = pickRandom(accessories);

  return {
    genderStyle,
    heightScale,
    buildScale,
    skinHex: pickRandom(SKIN_TONES),
    hairHex: pickRandom(HAIR_COLORS),
    eyeColor: pickRandom(EYE_COLORS),
    hairStyle,
    topStyle: pickRandom(topStyles),
    topHex: pickRandom(TOP_COLORS),
    accentHex: pickRandom(ACCESSORY_COLORS),
    pantsHex: pickRandom(PANTS_COLORS),
    shoeHex: pickRandom(SHOE_COLORS),
    accessoryType,
    hasGlasses: Math.random() < 0.24,
    facialHair: genderStyle === 'male' && Math.random() < 0.3,
    smileMood: Math.random() < 0.72,
    browMood: Math.random() < 0.75 ? 'neutral' : 'serious',
  };
}

function generateCustomerName(genderStyle) {
  if (genderStyle === 'female') {
    return `${pickRandom(FIRST_NAMES_FEMALE)} ${pickRandom(LAST_NAMES_FEMALE)}`;
  }
  return `${pickRandom(FIRST_NAMES_MALE)} ${pickRandom(LAST_NAMES_MALE)}`;
}

/**
 * Создаёт оптимизированную детализированную low-poly 3D-модель посетителя.
 * @param {object} appearance
 * @param {string} requestType
 */
function createCustomerModel(appearance, requestType) {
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

  const skinMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: appearance.skinHex,
      roughness: 0.78,
      metalness: 0.02,
    }),
  );
  const hairMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: appearance.hairHex,
      roughness: 0.85,
      metalness: 0.04,
    }),
  );
  const topMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: appearance.topHex,
      roughness: 0.82,
      metalness: 0.05,
    }),
  );
  const innerShirtMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.86,
      metalness: 0.02,
    }),
  );
  const pantsMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: appearance.pantsHex,
      roughness: 0.88,
      metalness: 0.03,
    }),
  );
  const shoeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: appearance.shoeHex,
      roughness: 0.7,
      metalness: 0.08,
    }),
  );
  const soleMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.78,
      metalness: 0.02,
    }),
  );
  const accessoryMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: appearance.accentHex,
      roughness: 0.74,
      metalness: 0.12,
    }),
  );
  const strapMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.75,
      metalness: 0.15,
    }),
  );

  const faceTexture = createFaceCanvasTexture(appearance);
  disposables.textures.push(faceTexture);
  const faceMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: faceTexture,
      roughness: 0.72,
      metalness: 0.02,
    }),
  );

  const root = new THREE.Group();
  root.name = 'CustomerModel';

  const bodyRoot = new THREE.Group();
  bodyRoot.scale.set(
    appearance.buildScale,
    appearance.heightScale,
    0.94 + (appearance.buildScale - 1) * 0.65,
  );
  root.add(bodyRoot);

  const hipsGroup = new THREE.Group();
  hipsGroup.position.set(0, 0.86, 0);
  bodyRoot.add(hipsGroup);

  // Таз и ремень
  const pelvisMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.28, 0.13, 0.17)),
    pantsMat,
  );
  pelvisMesh.position.y = -0.02;
  pelvisMesh.castShadow = true;
  pelvisMesh.receiveShadow = true;
  hipsGroup.add(pelvisMesh);

  const beltMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.29, 0.032, 0.18)),
    strapMat,
  );
  beltMesh.position.y = 0.04;
  hipsGroup.add(beltMesh);

  // Ноги с коленями и обувью
  const thighGeo = trackGeo(new THREE.CylinderGeometry(0.062, 0.052, 0.4, 8));
  const shinGeo = trackGeo(new THREE.CylinderGeometry(0.05, 0.04, 0.37, 8));
  const kneeGeo = trackGeo(new THREE.SphereGeometry(0.049, 8, 6));
  const shoeUpperGeo = trackGeo(new THREE.BoxGeometry(0.095, 0.065, 0.21));
  const shoeSoleGeo = trackGeo(new THREE.BoxGeometry(0.102, 0.024, 0.22));

  const buildLeg = (sideX) => {
    const legPivot = new THREE.Group();
    legPivot.position.set(sideX, -0.05, 0);

    const thigh = new THREE.Mesh(thighGeo, pantsMat);
    thigh.position.y = -0.19;
    thigh.castShadow = true;
    legPivot.add(thigh);

    const knee = new THREE.Mesh(kneeGeo, pantsMat);
    knee.position.y = -0.39;
    legPivot.add(knee);

    const shin = new THREE.Mesh(shinGeo, pantsMat);
    shin.position.y = -0.57;
    shin.castShadow = true;
    legPivot.add(shin);

    const shoeUpper = new THREE.Mesh(shoeUpperGeo, shoeMat);
    shoeUpper.position.set(0, -0.765, 0.035);
    shoeUpper.castShadow = true;
    legPivot.add(shoeUpper);

    const shoeSole = new THREE.Mesh(shoeSoleGeo, soleMat);
    shoeSole.position.set(0, -0.8, 0.035);
    legPivot.add(shoeSole);

    hipsGroup.add(legPivot);
    return legPivot;
  };

  const leftLegPivot = buildLeg(-0.082);
  const rightLegPivot = buildLeg(0.082);

  // Торс и одежда
  const torsoPivot = new THREE.Group();
  torsoPivot.position.set(0, 0.05, 0);
  hipsGroup.add(torsoPivot);

  const torsoChest = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.32, 0.45, 0.19)),
    topMat,
  );
  torsoChest.position.y = 0.23;
  torsoChest.castShadow = true;
  torsoChest.receiveShadow = true;
  torsoPivot.add(torsoChest);

  // Воротник / молния куртки или капюшон худи
  const collarMesh = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.085, 0.095, 0.05, 10)),
    topMat,
  );
  collarMesh.position.y = 0.46;
  torsoPivot.add(collarMesh);

  if (appearance.topStyle === 'jacket') {
    const innerFront = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.09, 0.4, 0.015)),
      innerShirtMat,
    );
    innerFront.position.set(0, 0.23, 0.093);
    torsoPivot.add(innerFront);
  } else if (appearance.topStyle === 'hoodie') {
    const hoodBack = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.22, 0.13, 0.09)),
      topMat,
    );
    hoodBack.position.set(0, 0.43, -0.1);
    hoodBack.rotation.x = 0.25;
    hoodBack.castShadow = true;
    torsoPivot.add(hoodBack);
  }

  // Плечи и руки
  const shoulderCapGeo = trackGeo(new THREE.SphereGeometry(0.056, 8, 6));
  const upperArmGeo = trackGeo(new THREE.CylinderGeometry(0.048, 0.042, 0.25, 8));
  const forearmGeo = trackGeo(new THREE.CylinderGeometry(0.04, 0.033, 0.23, 8));
  const handGeo = trackGeo(new THREE.SphereGeometry(0.038, 8, 6));

  const buildArm = (sideSign, holdsItem = false) => {
    const armPivot = new THREE.Group();
    armPivot.position.set(sideSign * 0.205, 0.42, 0);

    const shoulder = new THREE.Mesh(shoulderCapGeo, topMat);
    armPivot.add(shoulder);

    const upperArm = new THREE.Mesh(upperArmGeo, topMat);
    upperArm.position.y = -0.12;
    upperArm.castShadow = true;
    armPivot.add(upperArm);

    const forearmPivot = new THREE.Group();
    forearmPivot.position.set(0, -0.24, 0);
    armPivot.add(forearmPivot);

    const forearmMat = appearance.topStyle === 'shirt' ? skinMat : topMat;
    const forearm = new THREE.Mesh(forearmGeo, forearmMat);
    forearm.position.y = -0.11;
    forearm.castShadow = true;
    forearmPivot.add(forearm);

    const hand = new THREE.Mesh(handGeo, skinMat);
    hand.position.y = -0.24;
    hand.castShadow = true;
    forearmPivot.add(hand);

    if (holdsItem) {
      armPivot.rotation.x = -0.35;
      forearmPivot.rotation.x = -0.95;
    }

    torsoPivot.add(armPivot);
    return {armPivot, forearmPivot, hand};
  };

  const holdsSendBox = requestType === CUSTOMER_REQUEST_TYPES.SEND_PARCEL;
  const canHoldReturnBox =
    requestType === CUSTOMER_REQUEST_TYPES.PICKUP_ORDER ||
    requestType === CUSTOMER_REQUEST_TYPES.RECEIVE_PARCEL;
  const holdsPhone =
    !holdsSendBox && requestType === CUSTOMER_REQUEST_TYPES.DELIVERY_INFO;

  const leftArm = buildArm(-1, false);
  const rightArm = buildArm(1, holdsSendBox || holdsPhone);

  let heldPropGroup = null;
  if (holdsSendBox || canHoldReturnBox) {
    heldPropGroup = new THREE.Group();
    heldPropGroup.position.set(-0.07, -0.24, 0.09);
    const boxMat = trackMat(
      new THREE.MeshStandardMaterial({color: 0xc2935b, roughness: 0.84}),
    );
    const tapeMat = trackMat(
      new THREE.MeshStandardMaterial({color: 0xd9b982, roughness: 0.48}),
    );
    const boxMesh = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.22, 0.16, 0.2)),
      boxMat,
    );
    boxMesh.castShadow = true;
    heldPropGroup.add(boxMesh);

    const tapeStrip = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.224, 0.008, 0.04)),
      tapeMat,
    );
    tapeStrip.position.y = 0.082;
    heldPropGroup.add(tapeStrip);
    if (canHoldReturnBox) {
      heldPropGroup.visible = false;
    }
    rightArm.forearmPivot.add(heldPropGroup);
  } else if (holdsPhone) {
    heldPropGroup = new THREE.Group();
    heldPropGroup.position.set(0, -0.24, 0.05);
    const phoneMat = trackMat(
      new THREE.MeshStandardMaterial({color: 0x0f172a, roughness: 0.35}),
    );
    const screenMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.4,
      }),
    );
    const phone = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.068, 0.01, 0.125)),
      phoneMat,
    );
    const screen = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.058, 0.003, 0.11)),
      screenMat,
    );
    screen.position.y = 0.005;
    heldPropGroup.add(phone, screen);
    rightArm.forearmPivot.add(heldPropGroup);
  }

  // Аксессуары (рюкзак или сумка через плечо)
  if (appearance.accessoryType === 'backpack') {
    const pack = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.24, 0.31, 0.12)),
      accessoryMat,
    );
    pack.position.set(0, 0.25, -0.15);
    pack.castShadow = true;
    torsoPivot.add(pack);

    const pocket = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.18, 0.15, 0.04)),
      strapMat,
    );
    pocket.position.set(0, 0.18, -0.22);
    torsoPivot.add(pocket);
  } else if (appearance.accessoryType === 'shoulder_bag') {
    const bag = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.08, 0.22, 0.2)),
      accessoryMat,
    );
    bag.position.set(-0.2, 0.06, -0.01);
    bag.castShadow = true;
    torsoPivot.add(bag);

    const strap = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.35, 0.028, 0.2)),
      strapMat,
    );
    strap.position.set(0, 0.28, 0);
    strap.rotation.z = -0.68;
    torsoPivot.add(strap);
  }

  // Шея и голова с детализированным лицом и причёской
  const neckMesh = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.045, 0.052, 0.08, 8)),
    skinMat,
  );
  neckMesh.position.y = 0.49;
  torsoPivot.add(neckMesh);

  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.54, 0);
  torsoPivot.add(headPivot);

  const headGeo = trackGeo(new THREE.BoxGeometry(0.19, 0.22, 0.195));
  const headMats = [skinMat, skinMat, skinMat, skinMat, faceMat, skinMat];
  const headMesh = new THREE.Mesh(headGeo, headMats);
  headMesh.position.y = 0.11;
  headMesh.castShadow = true;
  headPivot.add(headMesh);

  // Нос и уши (объёмные детали лица)
  const noseMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.026, 0.042, 0.032)),
    skinMat,
  );
  noseMesh.position.set(0, 0.1, 0.105);
  headPivot.add(noseMesh);

  const earGeo = trackGeo(new THREE.BoxGeometry(0.022, 0.052, 0.034));
  for (const sideX of [-0.102, 0.102]) {
    const ear = new THREE.Mesh(earGeo, skinMat);
    ear.position.set(sideX, 0.11, -0.005);
    headPivot.add(ear);
  }

  // Очки (опционально)
  if (appearance.hasGlasses) {
    const frameMat = trackMat(
      new THREE.MeshStandardMaterial({color: 0x1e293b, roughness: 0.35, metalness: 0.5}),
    );
    const rimGeo = trackGeo(new THREE.BoxGeometry(0.058, 0.036, 0.01));
    for (const rx of [-0.042, 0.042]) {
      const rim = new THREE.Mesh(rimGeo, frameMat);
      rim.position.set(rx, 0.125, 0.102);
      headPivot.add(rim);
    }
    const bridge = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.03, 0.008, 0.01)),
      frameMat,
    );
    bridge.position.set(0, 0.128, 0.102);
    headPivot.add(bridge);
  }

  // Волосы (разные варианты причёсок)
  const topHair = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.206, 0.072, 0.21)),
    hairMat,
  );
  topHair.position.set(0, 0.215, -0.004);
  topHair.castShadow = true;
  headPivot.add(topHair);

  const backHairHeight =
    appearance.hairStyle === 'bob' ? 0.19 : appearance.hairStyle === 'ponytail' ? 0.16 : 0.13;
  const backHair = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.204, backHairHeight, 0.065)),
    hairMat,
  );
  backHair.position.set(0, 0.18 - backHairHeight / 2 + 0.02, -0.088);
  backHair.castShadow = true;
  headPivot.add(backHair);

  if (appearance.hairStyle === 'bob') {
    const sideLockGeo = trackGeo(new THREE.BoxGeometry(0.032, 0.17, 0.13));
    for (const sx of [-0.095, 0.095]) {
      const lock = new THREE.Mesh(sideLockGeo, hairMat);
      lock.position.set(sx, 0.115, -0.025);
      headPivot.add(lock);
    }
  } else if (appearance.hairStyle === 'ponytail') {
    const tail = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.036, 0.026, 0.16, 7)),
      hairMat,
    );
    tail.position.set(0, 0.13, -0.145);
    tail.rotation.x = 0.42;
    tail.castShadow = true;
    headPivot.add(tail);
  } else if (appearance.hairStyle === 'side_part') {
    const fringe = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.15, 0.042, 0.05)),
      hairMat,
    );
    fringe.position.set(0.02, 0.195, 0.086);
    fringe.rotation.z = -0.12;
    headPivot.add(fringe);
  } else if (appearance.hairStyle === 'curly') {
    const curlCrown = new THREE.Mesh(
      trackGeo(new THREE.DodecahedronGeometry(0.105, 0)),
      hairMat,
    );
    curlCrown.scale.set(1.12, 0.65, 1.08);
    curlCrown.position.set(0, 0.23, -0.01);
    headPivot.add(curlCrown);
  }

  // Головные уборы (кепка или шапка)
  if (appearance.accessoryType === 'cap') {
    const capDome = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.212, 0.068, 0.215)),
      accessoryMat,
    );
    capDome.position.set(0, 0.23, 0);
    headPivot.add(capDome);

    const visor = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.195, 0.016, 0.11)),
      accessoryMat,
    );
    visor.position.set(0, 0.205, 0.135);
    visor.rotation.x = 0.12;
    headPivot.add(visor);
  } else if (appearance.accessoryType === 'beanie') {
    const beanie = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.088, 0.112, 0.12, 10)),
      accessoryMat,
    );
    beanie.position.set(0, 0.235, -0.005);
    headPivot.add(beanie);
  }

  return {
    root,
    disposables,
    parts: {
      bodyRoot,
      hipsGroup,
      torsoPivot,
      headPivot,
      leftLegPivot,
      rightLegPivot,
      leftArmPivot: leftArm.armPivot,
      rightArmPivot: rightArm.armPivot,
      rightForearmPivot: rightArm.forearmPivot,
      heldPropGroup,
    },
  };
}

function disposeCustomerModel(customer) {
  if (!customer) {
    return;
  }
  unregisterInteractiveObject(customer.model);
  if (customer.model && customer.model.parent) {
    customer.model.parent.remove(customer.model);
  }
  for (const geo of customer.disposables?.geometries || []) {
    geo.dispose();
  }
  for (const mat of customer.disposables?.materials || []) {
    mat.dispose();
  }
  for (const tex of customer.disposables?.textures || []) {
    tex.dispose();
  }
}

/**
 * Формирует запрос и данные заказа для нового клиента.
 */
function buildCustomerRequestPayload(requestType) {
  if (requestType === CUSTOMER_REQUEST_TYPES.SEND_PARCEL) {
    const previewOrder = generateOrder({addToStore: false});
    const itemsSummary = previewOrder
      ? previewOrder.items
          .map((item) => `${item.name}${item.quantity > 1 ? ` ×${item.quantity}` : ''}`)
          .join(', ')
      : 'Посылка на отправку';
    return {
      orderData: {
        previewOrder,
        orderNumber: previewOrder?.orderNumber || null,
        itemsSummary,
        totalWeight: previewOrder?.totalWeight || 0.8,
        needsFiller: Boolean(previewOrder?.needsProtectiveFiller),
      },
      speechText: `Здравствуйте! Хочу отправить посылку: ${itemsSummary}. Примете к оформлению?`,
    };
  }

  if (
    requestType === CUSTOMER_REQUEST_TYPES.PICKUP_ORDER ||
    requestType === CUSTOMER_REQUEST_TYPES.RECEIVE_PARCEL
  ) {
    const shelfParcels = getShippedParcelsInfo();
    const forceShelfMatch =
      customersState.shelfPickupsCompleted === 0 || customersState.lastPickupWasMissing;
    const shouldMatchShelf =
      shelfParcels.length > 0 && (forceShelfMatch || Math.random() < 0.88);
    const matchedParcel = shouldMatchShelf ? pickRandom(shelfParcels) : null;
    customersState.lastPickupWasMissing = !matchedParcel;
    const linkedOrder = matchedParcel?.orderId
      ? getOrderById(matchedParcel.orderId)
      : null;

    let code = matchedParcel?.orderNumber || '';
    if (!code) {
      for (let attempt = 0; attempt < 15; attempt += 1) {
        const candidate = `PP-${1040 + Math.floor(Math.random() * 850)}`;
        if (!shelfParcels.some((p) => p.orderNumber === candidate)) {
          code = candidate;
          break;
        }
      }
      if (!code) {
        code = `PP-${1900 + Math.floor(Math.random() * 99)}`;
      }
    }

    const cellNum = Math.floor(1 + Math.random() * 24);
    const tracking =
      matchedParcel?.trackingNumber || `TRK-${Math.floor(100000 + Math.random() * 899999)}`;

    if (requestType === CUSTOMER_REQUEST_TYPES.PICKUP_ORDER) {
      return {
        orderData: {
          linkedOrderId: linkedOrder?.id || matchedParcel?.orderId || null,
          targetParcelId: matchedParcel?.id || null,
          orderNumber: code,
          trackingNumber: tracking,
          cellNumber: cellNum,
          itemsCount: linkedOrder?.totalItemsCount || Math.floor(1 + Math.random() * 3),
          expectedInStock: Boolean(matchedParcel),
        },
        speechText: `Добрый день! Я за заказом ${code} (трек ${tracking}). Проверьте, пожалуйста, есть ли посылка на складе?`,
      };
    }

    return {
      orderData: {
        linkedOrderId: linkedOrder?.id || matchedParcel?.orderId || null,
        targetParcelId: matchedParcel?.id || null,
        orderNumber: code,
        trackingNumber: tracking,
        itemsCount: linkedOrder?.totalItemsCount || 1,
        expectedInStock: Boolean(matchedParcel),
      },
      speechText: `Здравствуйте! Мне пришла посылка по трек-номеру ${tracking} (заказ ${code}). Можно получить?`,
    };
  }

  // CUSTOMER_REQUEST_TYPES.DELIVERY_INFO
  const track = `PP-${Math.floor(2000 + Math.random() * 7000)}`;
  const statuses = [
    'в сортировочном центре',
    'в пути в пункт выдачи',
    'готова к передаче курьеру',
  ];
  const deliveryStatus = pickRandom(statuses);
  return {
    orderData: {
      orderNumber: track,
      trackingNumber: track,
      deliveryStatus,
    },
    speechText: `Здравствуйте! Подскажите, пожалуйста, статус доставки посылки ${track}. Она скоро прибудет?`,
  };
}

function chooseCustomerRequestType() {
  const shelfParcels = getShippedParcelsInfo();
  if (shelfParcels.length > 0) {
    if (customersState.shelfPickupsCompleted === 0) {
      return Math.random() < 0.5
        ? CUSTOMER_REQUEST_TYPES.PICKUP_ORDER
        : CUSTOMER_REQUEST_TYPES.RECEIVE_PARCEL;
    }

    const pool = customersState.lastCustomerWasSend
      ? [
          CUSTOMER_REQUEST_TYPES.PICKUP_ORDER,
          CUSTOMER_REQUEST_TYPES.RECEIVE_PARCEL,
          CUSTOMER_REQUEST_TYPES.PICKUP_ORDER,
          CUSTOMER_REQUEST_TYPES.RECEIVE_PARCEL,
          CUSTOMER_REQUEST_TYPES.PICKUP_ORDER,
          CUSTOMER_REQUEST_TYPES.RECEIVE_PARCEL,
          CUSTOMER_REQUEST_TYPES.PICKUP_ORDER,
          CUSTOMER_REQUEST_TYPES.RECEIVE_PARCEL,
          CUSTOMER_REQUEST_TYPES.DELIVERY_INFO,
        ]
      : [
          CUSTOMER_REQUEST_TYPES.PICKUP_ORDER,
          CUSTOMER_REQUEST_TYPES.RECEIVE_PARCEL,
          CUSTOMER_REQUEST_TYPES.PICKUP_ORDER,
          CUSTOMER_REQUEST_TYPES.RECEIVE_PARCEL,
          CUSTOMER_REQUEST_TYPES.PICKUP_ORDER,
          CUSTOMER_REQUEST_TYPES.RECEIVE_PARCEL,
          CUSTOMER_REQUEST_TYPES.SEND_PARCEL,
          CUSTOMER_REQUEST_TYPES.DELIVERY_INFO,
        ];
    return pickRandom(pool);
  }

  const emptyShelfPool = [
    CUSTOMER_REQUEST_TYPES.SEND_PARCEL,
    CUSTOMER_REQUEST_TYPES.SEND_PARCEL,
    CUSTOMER_REQUEST_TYPES.SEND_PARCEL,
    CUSTOMER_REQUEST_TYPES.RECEIVE_PARCEL,
    CUSTOMER_REQUEST_TYPES.PICKUP_ORDER,
    CUSTOMER_REQUEST_TYPES.DELIVERY_INFO,
  ];
  return pickRandom(emptyShelfPool);
}

function createCustomerEntity(slotIndex) {
  const appearance = generateAppearance();
  const name = generateCustomerName(appearance.genderStyle);

  const requestType = chooseCustomerRequestType();
  customersState.lastCustomerWasSend =
    requestType === CUSTOMER_REQUEST_TYPES.SEND_PARCEL;
  const payload = buildCustomerRequestPayload(requestType);
  const built = createCustomerModel(appearance, requestType);

  const id = `customer_${customersState.nextIdNum}`;
  customersState.nextIdNum += 1;

  const model = built.root;
  model.name = `Customer_${id}`;
  model.position.set(
    SPAWN_OUTSIDE_POS.x + randomRange(-0.18, 0.18),
    0,
    SPAWN_OUTSIDE_POS.z,
  );
  model.rotation.y = 0; // Лицом к +Z (входу в пункт выдачи)

  // Входная маршрутная цепочка снаружи до свободного места в очереди
  const targetSlot = QUEUE_SLOTS[slotIndex];
  const waypoints = [
    {x: DOOR_OUTSIDE_POS.x, z: DOOR_OUTSIDE_POS.z, phase: CUSTOMER_STATUSES.SPAWNING},
    {x: DOOR_INSIDE_POS.x, z: DOOR_INSIDE_POS.z, phase: CUSTOMER_STATUSES.ENTERING},
    {
      x: targetSlot.x,
      z: targetSlot.z,
      phase:
        slotIndex === 0
          ? CUSTOMER_STATUSES.APPROACHING_COUNTER
          : CUSTOMER_STATUSES.WAITING_IN_QUEUE,
    },
  ];

  const customer = {
    id,
    name,
    appearance,
    requestType,
    status: CUSTOMER_STATUSES.SPAWNING,
    waitTime: 0,
    orderData: payload.orderData,
    speechText: payload.speechText,

    model,
    parts: built.parts,
    disposables: built.disposables,
    queueIndex: slotIndex,
    waypoints,
    walkSpeed: customersState.config.walkSpeed * randomRange(0.92, 1.08),
    checkingStorage: false,
    notifiedAtCounter: false,
    nodTimer: 0,
    doorPushAmount: 0,
    anim: {
      walkPhase: Math.random() * Math.PI * 2,
      idlePhase: Math.random() * Math.PI * 2,
      glanceTimer: randomRange(1.2, 3.6),
      targetHeadYaw: 0,
      targetHeadPitch: 0,
      currentSpeed: 0,
    },
  };

  if (customersState.rootGroup) {
    customersState.rootGroup.add(model);
  } else if (customersState.scene) {
    customersState.scene.add(model);
  }

  registerInteractiveObject(model, {
    id,
    type: 'customer',
    label: `${name} (${REQUEST_LABELS[requestType]})`,
    hint: 'Обслужить клиента',
    maxDistance: 3.3,
    enabled: false,
  });

  return customer;
}

function getActiveInsideCustomers() {
  return customersState.customers.filter(
    (c) =>
      c.status !== CUSTOMER_STATUSES.LEAVING &&
      c.status !== CUSTOMER_STATUSES.LEFT,
  );
}

function hasUnfinishedSendOrder() {
  if (!customersState.pendingSendOrderId) {
    return false;
  }
  if (getShippedParcelsInfo().length > customersState.pendingSendBaselineShippedCount) {
    customersState.pendingSendOrderId = null;
    return false;
  }
  const order = getOrderById(customersState.pendingSendOrderId);
  if (
    !order ||
    order.status === ORDER_STATUSES.SHIPPED ||
    order.status === ORDER_STATUSES.CANCELLED
  ) {
    customersState.pendingSendOrderId = null;
    return false;
  }
  return true;
}

function getNextFreeQueueSlotIndex() {
  if (customersState.config.requirePreviousTaskCompletion) {
    if (customersState.customers.length > 0 || hasUnfinishedSendOrder()) {
      return -1;
    }
  }
  const active = getActiveInsideCustomers();
  if (active.length >= customersState.config.maxCustomersInside) {
    return -1;
  }
  const taken = new Set(active.map((c) => c.queueIndex));
  for (let i = 0; i < Math.min(customersState.config.maxCustomersInside, QUEUE_SLOTS.length); i += 1) {
    if (!taken.has(i)) {
      return i;
    }
  }
  return -1;
}

function advanceQueueSlots() {
  const queued = getActiveInsideCustomers().sort((a, b) => a.queueIndex - b.queueIndex);

  queued.forEach((customer, newIdx) => {
    if (customer.queueIndex === newIdx) {
      return;
    }
    customer.queueIndex = newIdx;
    const slot = QUEUE_SLOTS[newIdx];
    const nextPhase =
      newIdx === 0
        ? CUSTOMER_STATUSES.APPROACHING_COUNTER
        : CUSTOMER_STATUSES.WAITING_IN_QUEUE;

    // Если клиент ещё идёт через входную дверь — обновляем финальную точку маршрута
    if (
      customer.status === CUSTOMER_STATUSES.SPAWNING ||
      customer.status === CUSTOMER_STATUSES.ENTERING
    ) {
      if (customer.waypoints.length > 0) {
        customer.waypoints[customer.waypoints.length - 1] = {
          x: slot.x,
          z: slot.z,
          phase: nextPhase,
        };
      }
      return;
    }

    customer.waypoints = [{x: slot.x, z: slot.z, phase: nextPhase}];
    customer.status = nextPhase;
    updateInteractiveObject(customer.id, {enabled: false});
  });
}

function sendCustomerToExit(customer, accepted) {
  if (!customer) {
    return;
  }

  if (accepted && customer.parts.heldPropGroup) {
    if (customer.requestType === CUSTOMER_REQUEST_TYPES.SEND_PARCEL) {
      customer.parts.heldPropGroup.visible = false;
      if (customer.parts.rightArmPivot && customer.parts.rightForearmPivot) {
        customer.parts.rightArmPivot.rotation.x = 0;
        customer.parts.rightForearmPivot.rotation.x = 0;
      }
    } else if (
      customer.requestType === CUSTOMER_REQUEST_TYPES.PICKUP_ORDER ||
      customer.requestType === CUSTOMER_REQUEST_TYPES.RECEIVE_PARCEL
    ) {
      customer.parts.heldPropGroup.visible = true;
      if (customer.parts.rightArmPivot && customer.parts.rightForearmPivot) {
        customer.parts.rightArmPivot.rotation.x = -0.35;
        customer.parts.rightForearmPivot.rotation.x = -0.95;
      }
    }
  }

  customer.status = CUSTOMER_STATUSES.LEAVING;
  customer.queueIndex = -1;
  customer.nodTimer = 0.35;
  updateInteractiveObject(customer.id, {enabled: false});

  customer.waypoints = [
    {x: EXIT_TURN_POS.x, z: EXIT_TURN_POS.z, phase: CUSTOMER_STATUSES.LEAVING},
    {x: EXIT_DOOR_INSIDE_POS.x, z: EXIT_DOOR_INSIDE_POS.z, phase: CUSTOMER_STATUSES.LEAVING},
    {x: EXIT_DOOR_OUTSIDE_POS.x, z: EXIT_DOOR_OUTSIDE_POS.z, phase: CUSTOMER_STATUSES.LEAVING},
    {x: DESPAWN_OUTSIDE_POS.x, z: DESPAWN_OUTSIDE_POS.z, phase: CUSTOMER_STATUSES.LEFT},
  ];

  advanceQueueSlots();
}

function setUiContainerVisible(el, visible) {
  if (!el) {
    return;
  }
  el.classList.toggle('is-hidden', !visible);
  el.setAttribute('aria-hidden', String(!visible));
}

function restoreControlStateAfterDialog() {
  if (typeof customersState.onDialogStateChange === 'function') {
    customersState.onDialogStateChange(false);
    return;
  }
  setUiContainerVisible(customersState.touchControlsEl, true);
  setCameraEnabled(true);
  setPlayerEnabled(true);
  setInteractionEnabled(true);
}

export function closeCustomerDialog(resumeControls = true) {
  const dialogsEl = customersState.dialogsEl || document.getElementById('dialogs-container');
  if (dialogsEl) {
    dialogsEl.innerHTML = '';
    setUiContainerVisible(dialogsEl, false);
  }

  const prevId = customersState.activeDialogCustomerId;
  customersState.activeDialogCustomerId = null;

  if (prevId) {
    const cust = customersState.customers.find((c) => c.id === prevId);
    if (cust && cust.status === CUSTOMER_STATUSES.BEING_SERVED) {
      cust.status = CUSTOMER_STATUSES.WAITING_AT_COUNTER;
      updateInteractiveObject(cust.id, {enabled: true});
    }
  }

  if (resumeControls) {
    restoreControlStateAfterDialog();
  }
}

function handleStartStorageCheck(customer) {
  if (!customer) {
    closeCustomerDialog(true);
    return;
  }

  customer.checkingStorage = true;
  setActivePickupTarget({
    orderNumber: customer.orderData?.orderNumber || '',
    trackingNumber: customer.orderData?.trackingNumber || '',
    parcelId: customer.orderData?.targetParcelId || null,
    customerName: customer.name,
  });

  closeCustomerDialog(true);
  showNotification(
    `Проверьте стеллажи: найдите посылку ${customer.orderData?.orderNumber || ''}, отсканируйте её на стойке и выдайте клиенту.`,
    'info',
  );
}

function handleMissingParcelReport(customer) {
  if (!customer) {
    closeCustomerDialog(true);
    return;
  }

  const wf = getPickupWorkflowStatus();
  if (wf.hasHeldTargetParcel || wf.hasDeskParcel) {
    showNotification(
      'Эта посылка уже у вас! Поставьте её в синюю зону у сканера, отсканируйте и выдайте клиенту.',
      'info',
    );
    return;
  }

  setActivePickupTarget(null);
  showNotification(
    `Вы сообщили клиенту ${customer.name}, что посылки ${customer.orderData?.orderNumber || ''} нет на складе.`,
    'info',
  );
  closeCustomerDialog(true);
  sendCustomerToExit(customer, false);
}

function handlePickupHandoverDecision(customer) {
  if (!customer) {
    closeCustomerDialog(true);
    return;
  }

  const handover = completePickupHandover();
  if (!handover.success) {
    showNotification(
      'Сначала поставьте посылку в зону выдачи и отсканируйте её штрихкод!',
      'info',
    );
    return;
  }

  customersState.shelfPickupsCompleted += 1;
  setActivePickupTarget(null);
  handleCustomerDecision(customer, true);
}

function handleCustomerDecision(customer, accepted) {
  if (!customer) {
    closeCustomerDialog(true);
    return;
  }

  if (accepted) {
    if (customer.requestType === CUSTOMER_REQUEST_TYPES.SEND_PARCEL) {
      const preview = customer.orderData?.previewOrder;
      let created = null;
      if (preview) {
        created = createOrder({
          orderNumber: preview.orderNumber,
          items: preview.items,
          difficulty: preview.difficulty,
          requiredBoxSize: preview.requiredBoxSize,
          needsProtectiveFiller: preview.needsProtectiveFiller,
          packingRequirements: preview.packingRequirements,
          status: ORDER_STATUSES.WAITING_FOR_PACKING,
        });
      } else {
        created = generateOrder({status: ORDER_STATUSES.WAITING_FOR_PACKING});
      }
      const orderNum = created?.orderNumber || customer.orderData?.orderNumber || '';
      customersState.pendingSendOrderId = created?.id || null;
      customersState.pendingSendBaselineShippedCount = getShippedParcelsInfo().length;
      showNotification(
        `Посылка ${orderNum} принята! Упакуйте её, наклейте этикетку и поставьте на стеллаж.`,
        'success',
      );
    } else if (
      customer.requestType === CUSTOMER_REQUEST_TYPES.PICKUP_ORDER ||
      customer.requestType === CUSTOMER_REQUEST_TYPES.RECEIVE_PARCEL
    ) {
      if (customer.orderData?.linkedOrderId) {
        updateOrderStatus(customer.orderData.linkedOrderId, ORDER_STATUSES.SHIPPED);
      }
      const reward = rewardCustomerService({
        requestType: customer.requestType,
        orderData: customer.orderData,
        customerName: customer.name,
      });
      const bonusText = reward?.success ? ` (+${Math.round(reward.transaction.amount)} ₽)` : '';
      showNotification(
        `Посылка ${customer.orderData?.orderNumber || ''} выдана клиенту ${customer.name}${bonusText}.`,
        'success',
      );
    } else {
      const reward = rewardCustomerService({
        requestType: customer.requestType,
        orderData: customer.orderData,
        customerName: customer.name,
      });
      const bonusText = reward?.success ? ` (+${Math.round(reward.transaction.amount)} ₽)` : '';
      showNotification(
        `Клиенту ${customer.name} предоставлена информация по доставке${bonusText}.`,
        'success',
      );
    }
  } else {
    showNotification(`Вы отказали клиенту ${customer.name}.`, 'info');
  }

  closeCustomerDialog(true);
  sendCustomerToExit(customer, accepted);
}

function openCustomerDialog(customer) {
  if (!customer || customer.status !== CUSTOMER_STATUSES.WAITING_AT_COUNTER) {
    return;
  }

  const dialogsEl = customersState.dialogsEl || document.getElementById('dialogs-container');
  if (!dialogsEl) {
    return;
  }

  customer.status = CUSTOMER_STATUSES.BEING_SERVED;
  customersState.activeDialogCustomerId = customer.id;
  updateInteractiveObject(customer.id, {enabled: false});
  clearSelectedInteraction();

  // Блокируем движение и камеру игрока на время диалога
  if (typeof customersState.onDialogStateChange === 'function') {
    customersState.onDialogStateChange(true);
  } else {
    setCameraEnabled(false);
    setPlayerEnabled(false);
    setInteractionEnabled(false);
    setUiContainerVisible(customersState.touchControlsEl, false);
  }

  dialogsEl.innerHTML = '';

  const card = document.createElement('div');
  card.className = 'customer-dialog';

  const header = document.createElement('div');
  header.className = 'customer-dialog-header';

  const nameEl = document.createElement('h3');
  nameEl.className = 'customer-dialog-name';
  nameEl.textContent = customer.name;

  const badgeEl = document.createElement('span');
  badgeEl.className = 'customer-dialog-badge';
  badgeEl.textContent = REQUEST_LABELS[customer.requestType] || 'Обращение';

  header.append(nameEl, badgeEl);

  const isPickupRequest =
    customer.requestType === CUSTOMER_REQUEST_TYPES.PICKUP_ORDER ||
    customer.requestType === CUSTOMER_REQUEST_TYPES.RECEIVE_PARCEL;
  const pickupWf = isPickupRequest && customer.checkingStorage ? getPickupWorkflowStatus() : null;

  const speechEl = document.createElement('p');
  speechEl.className = 'customer-dialog-speech';
  if (isPickupRequest && customer.checkingStorage && pickupWf) {
    if (pickupWf.isScanned) {
      speechEl.textContent =
        'Отлично, это моя посылка! Штрихкод подтверждён, готов забрать.';
    } else if (pickupWf.hasDeskParcel) {
      speechEl.textContent =
        'Посылка уже на стойке. Осталось отсканировать штрихкод сканером.';
    } else if (pickupWf.hasHeldTargetParcel) {
      speechEl.textContent =
        'Вижу посылку у вас в руках! Поставьте её рядом со сканером и отсканируйте, пожалуйста.';
    } else {
      speechEl.textContent =
        'Ну как, удалось найти мою посылку на стеллажах?';
    }
  } else {
    speechEl.textContent = customer.speechText;
  }

  const detailsEl = document.createElement('div');
  detailsEl.className = 'customer-dialog-details';

  const addDetail = (label, value) => {
    const row = document.createElement('div');
    row.textContent = `${label}: `;
    const strong = document.createElement('strong');
    strong.textContent = value;
    row.appendChild(strong);
    detailsEl.appendChild(row);
  };

  if (customer.requestType === CUSTOMER_REQUEST_TYPES.SEND_PARCEL) {
    addDetail('Заказ', customer.orderData?.orderNumber || 'Новый');
    addDetail('Содержимое', customer.orderData?.itemsSummary || 'Товар');
    addDetail('Примерный вес', `${Number(customer.orderData?.totalWeight || 0.8).toFixed(2)} кг`);
  } else if (isPickupRequest) {
    addDetail('Заказ', customer.orderData?.orderNumber || 'PP-1040');
    addDetail('Трек-номер', customer.orderData?.trackingNumber || 'TRK-100000');
    if (customer.checkingStorage && pickupWf) {
      let checkStatusText = 'Проверьте стеллажи на наличие посылки';
      if (pickupWf.isScanned) {
        checkStatusText = 'Отсканирована ✓ (готова к выдаче)';
      } else if (pickupWf.hasDeskParcel) {
        checkStatusText = 'В зоне выдачи — отсканируйте штрихкод';
      } else if (pickupWf.hasHeldTargetParcel) {
        checkStatusText = 'В руках — поставьте в синюю зону у сканера';
      }
      addDetail('Статус проверки', checkStatusText);
    }
  } else {
    addDetail('Отправление', customer.orderData?.trackingNumber || 'PP-2000');
    addDetail('Статус', customer.orderData?.deliveryStatus || 'в пути');
  }
  addDetail('Ожидание в очереди', formatWaitDuration(customer.waitTime));

  const actions = document.createElement('div');
  actions.className = 'customer-dialog-actions';

  if (isPickupRequest) {
    if (!customer.checkingStorage) {
      actions.classList.add('customer-dialog-actions--single');
      const checkBtn = document.createElement('button');
      checkBtn.type = 'button';
      checkBtn.className = 'customer-dialog-btn customer-dialog-btn--check';
      checkBtn.textContent = 'Ожидайте, проверяю';
      checkBtn.addEventListener('click', () => handleStartStorageCheck(customer));
      actions.appendChild(checkBtn);
    } else if (pickupWf?.isScanned) {
      actions.classList.add('customer-dialog-actions--single');
      const issueBtn = document.createElement('button');
      issueBtn.type = 'button';
      issueBtn.className = 'customer-dialog-btn customer-dialog-btn--accept';
      issueBtn.textContent = 'Выдать посылку';
      issueBtn.addEventListener('click', () => handlePickupHandoverDecision(customer));
      actions.appendChild(issueBtn);
    } else {
      const continueBtn = document.createElement('button');
      continueBtn.type = 'button';
      continueBtn.className = 'customer-dialog-btn customer-dialog-btn--check';
      continueBtn.textContent = 'Продолжить проверку';
      continueBtn.addEventListener('click', () => closeCustomerDialog(true));

      const missingBtn = document.createElement('button');
      missingBtn.type = 'button';
      missingBtn.className = 'customer-dialog-btn customer-dialog-btn--missing';
      missingBtn.textContent = 'Посылки нет на складе';
      missingBtn.addEventListener('click', () => handleMissingParcelReport(customer));

      actions.append(continueBtn, missingBtn);
    }
  } else {
    const acceptBtn = document.createElement('button');
    acceptBtn.type = 'button';
    acceptBtn.className = 'customer-dialog-btn customer-dialog-btn--accept';
    acceptBtn.textContent = 'Принять';
    acceptBtn.addEventListener('click', () => handleCustomerDecision(customer, true));

    const declineBtn = document.createElement('button');
    declineBtn.type = 'button';
    declineBtn.className = 'customer-dialog-btn customer-dialog-btn--decline';
    declineBtn.textContent = 'Отказать';
    declineBtn.addEventListener('click', () => handleCustomerDecision(customer, false));

    actions.append(acceptBtn, declineBtn);
  }

  card.append(header, speechEl, detailsEl, actions);
  dialogsEl.appendChild(card);

  setUiContainerVisible(dialogsEl, true);
}

function handleCustomerInteract(context) {
  const customerId = context?.id;
  if (!customerId || customersState.activeDialogCustomerId) {
    return;
  }
  const customer = customersState.customers.find((c) => c.id === customerId);
  if (!customer || customer.status !== CUSTOMER_STATUSES.WAITING_AT_COUNTER) {
    return;
  }
  openCustomerDialog(customer);
}

function updateCustomerActionButton() {
  const container =
    customersState.actionButtonsEl || document.getElementById('touch-action-buttons');
  if (!container) {
    return;
  }

  const interactionState = getInteractionState();
  const selected = interactionState.enabled ? interactionState.selectedTarget : null;
  const isTargetingCustomer =
    Boolean(selected?.entry?.type === 'customer') &&
    !customersState.activeDialogCustomerId;

  if (isTargetingCustomer) {
    if (!customersState.actionBtnEl) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.customerAction = 'true';
      btn.textContent = 'Обслужить';
      btn.addEventListener('click', () => {
        interactWithSelectedObject();
      });
      customersState.actionBtnEl = btn;
    }
    if (customersState.actionBtnEl.parentNode !== container) {
      container.appendChild(customersState.actionBtnEl);
    }
  } else if (customersState.actionBtnEl && customersState.actionBtnEl.parentNode) {
    customersState.actionBtnEl.parentNode.removeChild(customersState.actionBtnEl);
  }
}

function applyCustomerBoundsAndCollisions(customer, pos) {
  const inDoorway =
    pos.z < -3.45 &&
    pos.x >= DOOR_CORRIDOR_MIN_X - 0.12 &&
    pos.x <= DOOR_CORRIDOR_MAX_X + 0.12;

  if (
    customer.status === CUSTOMER_STATUSES.SPAWNING ||
    customer.status === CUSTOMER_STATUSES.LEAVING ||
    inDoorway
  ) {
    // На улице или в дверном проёме — выравниваем по проёму при проходе линии фасада
    if (pos.z > -4.35 && pos.z < -3.65) {
      pos.x = clamp(pos.x, DOOR_CORRIDOR_MIN_X, DOOR_CORRIDOR_MAX_X);
    }
  } else {
    pos.x = clamp(pos.x, ROOM_INNER_MIN_X, ROOM_INNER_MAX_X);
    pos.z = clamp(pos.z, ROOM_INNER_MIN_Z, ROOM_INNER_MAX_Z);
  }

  resolvePointFurnitureCollision(pos, CUSTOMER_RADIUS);

  // Мягкое разведение с другими посетителями, чтобы не было наложений
  for (const other of customersState.customers) {
    if (other === customer || other.status === CUSTOMER_STATUSES.LEFT) {
      continue;
    }
    const dx = pos.x - other.model.position.x;
    const dz = pos.z - other.model.position.z;
    const distSq = dx * dx + dz * dz;
    if (distSq > 1e-6 && distSq < MIN_CUSTOMER_SEPARATION * MIN_CUSTOMER_SEPARATION) {
      const dist = Math.sqrt(distSq);
      const push = (MIN_CUSTOMER_SEPARATION - dist) * 0.45;
      pos.x += (dx / dist) * push;
      pos.z += (dz / dist) * push;
    }
  }

  // Не даём NPC заходить в игрока, если игрок вышел в зал ожидания
  if (customersState.camera && !customersState.wasPackingOpen) {
    const dxP = pos.x - customersState.camera.position.x;
    const dzP = pos.z - customersState.camera.position.z;
    const minPlayerDist = CUSTOMER_RADIUS + 0.38;
    const distPSq = dxP * dxP + dzP * dzP;
    if (distPSq > 1e-6 && distPSq < minPlayerDist * minPlayerDist) {
      const distP = Math.sqrt(distPSq);
      const pushP = minPlayerDist - distP;
      pos.x += (dxP / distP) * pushP;
      pos.z += (dzP / distP) * pushP;
    }
  }
}

function updateCustomerMotion(customer, dt) {
  const pos = {
    x: customer.model.position.x,
    z: customer.model.position.z,
  };

  if (customer.waypoints.length === 0) {
    customer.anim.currentSpeed = 0;

    if (customer.status === CUSTOMER_STATUSES.WAITING_AT_COUNTER || customer.status === CUSTOMER_STATUSES.BEING_SERVED) {
      const targetYaw = Math.atan2(
        COUNTER_LOOK_TARGET.x - pos.x,
        COUNTER_LOOK_TARGET.z - pos.z,
      );
      customer.model.rotation.y = lerpAngle(customer.model.rotation.y, targetYaw, dt * 7);
    } else if (customer.status === CUSTOMER_STATUSES.WAITING_IN_QUEUE) {
      const nextSlot = QUEUE_SLOTS[Math.max(0, customer.queueIndex - 1)];
      const targetYaw = Math.atan2(nextSlot.x - pos.x, nextSlot.z - pos.z);
      customer.model.rotation.y = lerpAngle(customer.model.rotation.y, targetYaw, dt * 6);
    }
    return;
  }

  const wp = customer.waypoints[0];
  let dx = wp.x - pos.x;
  let dz = wp.z - pos.z;
  const distToWp = Math.hypot(dx, dz);

  if (distToWp <= WAYPOINT_REACH_DIST) {
    pos.x = wp.x;
    pos.z = wp.z;
    customer.waypoints.shift();

    if (customer.waypoints.length === 0) {
      if (customer.status === CUSTOMER_STATUSES.APPROACHING_COUNTER || wp.phase === CUSTOMER_STATUSES.APPROACHING_COUNTER) {
        customer.status = CUSTOMER_STATUSES.WAITING_AT_COUNTER;
        updateInteractiveObject(customer.id, {enabled: true});
        if (!customer.notifiedAtCounter) {
          customer.notifiedAtCounter = true;
          showNotification(
            `Клиент ${customer.name} подошёл к стойке (${REQUEST_LABELS[customer.requestType]})`,
            'info',
          );
        }
      } else if (wp.phase === CUSTOMER_STATUSES.LEFT) {
        customer.status = CUSTOMER_STATUSES.LEFT;
      } else {
        customer.status = wp.phase;
      }
      customer.anim.currentSpeed = 0;
    } else {
      customer.status = wp.phase;
    }
    customer.model.position.set(pos.x, 0, pos.z);
    return;
  }

  let dirX = dx / distToWp;
  let dirZ = dz / distToWp;

  // Замедляемся или придерживаем дистанцию, если впереди в очереди стоит другой клиент
  let speedScale = 1;
  for (const other of customersState.customers) {
    if (other === customer || other.status === CUSTOMER_STATUSES.LEFT) {
      continue;
    }
    const ox = other.model.position.x - pos.x;
    const oz = other.model.position.z - pos.z;
    const oDist = Math.hypot(ox, oz);
    if (oDist > 1e-4 && oDist < 1.15) {
      const forwardDot = (ox / oDist) * dirX + (oz / oDist) * dirZ;
      if (forwardDot > 0.45 && oDist < 0.92) {
        speedScale = Math.min(speedScale, oDist < 0.76 ? 0.15 : 0.5);
        // Лёгкий обход в сторону при встречном потоке
        if (customer.status === CUSTOMER_STATUSES.LEAVING || other.status === CUSTOMER_STATUSES.LEAVING) {
          dirX += -(oz / oDist) * 0.45;
          dirZ += (ox / oDist) * 0.45;
        }
      }
    }
  }

  const normLen = Math.hypot(dirX, dirZ) || 1;
  dirX /= normLen;
  dirZ /= normLen;

  // Перед дверью клиент притормаживает и протягивает руку, пока створка открывается
  const distToDoorZ = Math.abs(pos.z - DOOR_PLANE_Z);
  const nearDoorX = Math.abs(pos.x - DOOR_CENTER_X) < 1.1;
  const movingThroughDoor =
    nearDoorX &&
    ((customer.status !== CUSTOMER_STATUSES.LEAVING && pos.z < -3.8 && dirZ > 0.2) ||
      (customer.status === CUSTOMER_STATUSES.LEAVING && pos.z > -4.3 && dirZ < -0.2));

  if (nearDoorX && distToDoorZ < 1.0) {
    customer.doorPushAmount = Math.min(1, customer.doorPushAmount + dt * 5);
    const doorAngle = customersState.doorPivot ? Math.abs(customersState.doorPivot.rotation.y) : DOOR_SWING_ANGLE_RAD;
    if (movingThroughDoor && distToDoorZ < 0.72 && doorAngle < 0.78) {
      speedScale = Math.min(speedScale, 0.12);
    }
  } else {
    customer.doorPushAmount = Math.max(0, customer.doorPushAmount - dt * 4);
  }

  const stepDist = Math.min(distToWp, customer.walkSpeed * speedScale * dt);
  pos.x += dirX * stepDist;
  pos.z += dirZ * stepDist;

  applyCustomerBoundsAndCollisions(customer, pos);
  customer.model.position.set(pos.x, 0, pos.z);

  const actualMoved = Math.hypot(stepDist, 0);
  customer.anim.currentSpeed = actualMoved / Math.max(dt, 0.001);

  const moveYaw = Math.atan2(dirX, dirZ);
  customer.model.rotation.y = lerpAngle(customer.model.rotation.y, moveYaw, dt * 9);
}

function updateCustomerAnimation(customer, dt) {
  const {parts, anim} = customer;
  const speedRatio = clamp(anim.currentSpeed / Math.max(customer.walkSpeed, 0.2), 0, 1.15);
  const isWalking = speedRatio > 0.08;

  if (isWalking) {
    anim.walkPhase += dt * (5.8 + speedRatio * 2.4);
    const legSwing = Math.sin(anim.walkPhase) * 0.56 * speedRatio;
    const armSwing = Math.sin(anim.walkPhase) * 0.42 * speedRatio;
    const bob = Math.abs(Math.sin(anim.walkPhase)) * 0.026 * speedRatio;

    parts.leftLegPivot.rotation.x = legSwing;
    parts.rightLegPivot.rotation.x = -legSwing;
    parts.leftArmPivot.rotation.x = lerpAngle(
      parts.leftArmPivot.rotation.x,
      customer.doorPushAmount > 0.1 ? -0.92 * customer.doorPushAmount : -armSwing,
      clamp(dt * 12, 0, 1),
    );

    const holdsProp = Boolean(parts.heldPropGroup && parts.heldPropGroup.visible);
    parts.rightArmPivot.rotation.x = holdsProp
      ? -0.35 + armSwing * 0.16
      : customer.doorPushAmount > 0.1 && Math.abs(customer.model.position.z - DOOR_PLANE_Z) < 0.85
        ? -0.65 * customer.doorPushAmount
        : armSwing;

    parts.hipsGroup.position.y = 0.86 + bob;
    parts.torsoPivot.rotation.x = 0.045 * speedRatio;
    parts.torsoPivot.rotation.z = Math.cos(anim.walkPhase) * 0.025 * speedRatio;
    parts.headPivot.rotation.y = lerpAngle(parts.headPivot.rotation.y, 0, dt * 6);
    parts.headPivot.rotation.x = lerpAngle(parts.headPivot.rotation.x, 0, dt * 6);
    return;
  }

  // Плавный возврат ног и рук в стойку ожидания
  const damp = clamp(dt * 9, 0, 1);
  parts.leftLegPivot.rotation.x += (0 - parts.leftLegPivot.rotation.x) * damp;
  parts.rightLegPivot.rotation.x += (0 - parts.rightLegPivot.rotation.x) * damp;
  parts.leftArmPivot.rotation.x += (0 - parts.leftArmPivot.rotation.x) * damp;

  const holdsProp = Boolean(parts.heldPropGroup && parts.heldPropGroup.visible);
  const targetRightArmX = holdsProp ? -0.35 : 0;
  parts.rightArmPivot.rotation.x += (targetRightArmX - parts.rightArmPivot.rotation.x) * damp;

  // Дыхание, перенос веса и повороты головы в ожидании
  anim.idlePhase += dt * 1.9;
  const breath = Math.sin(anim.idlePhase) * 0.008;
  const weightShift = Math.sin(anim.idlePhase * 0.45) * 0.014;

  parts.hipsGroup.position.y = 0.86 + breath * 0.4;
  parts.hipsGroup.position.x = weightShift;
  parts.torsoPivot.rotation.z = -weightShift * 1.2;
  parts.torsoPivot.rotation.x = 0.015 + Math.sin(anim.idlePhase) * 0.01;

  // Кивок после ответа игрока
  if (customer.nodTimer > 0) {
    customer.nodTimer = Math.max(0, customer.nodTimer - dt);
    anim.targetHeadPitch = 0.22 * Math.sin((customer.nodTimer / 0.35) * Math.PI);
  } else {
    anim.glanceTimer -= dt;
    if (anim.glanceTimer <= 0) {
      anim.glanceTimer = randomRange(1.8, 4.2);
      anim.targetHeadYaw =
        customer.status === CUSTOMER_STATUSES.WAITING_AT_COUNTER
          ? randomRange(-0.24, 0.24)
          : randomRange(-0.42, 0.42);
      anim.targetHeadPitch = randomRange(-0.06, 0.08);
    }
  }

  parts.headPivot.rotation.y += (anim.targetHeadYaw - parts.headPivot.rotation.y) * clamp(dt * 4, 0, 1);
  parts.headPivot.rotation.x += (anim.targetHeadPitch - parts.headPivot.rotation.x) * clamp(dt * 5, 0, 1);
}

function resolveDoorPivot() {
  if (customersState.doorPivot && customersState.doorPivot.parent) {
    return customersState.doorPivot;
  }
  if (customersState.scene) {
    customersState.doorPivot = customersState.scene.getObjectByName('EntranceDoorLeafPivot') || null;
  }
  return customersState.doorPivot;
}

function updateEntranceDoor(dt) {
  const doorPivot = resolveDoorPivot();
  if (!doorPivot) {
    return;
  }

  let targetDir = 0;

  for (const customer of customersState.customers) {
    if (customer.status === CUSTOMER_STATUSES.LEFT) {
      continue;
    }
    const cx = customer.model.position.x;
    const cz = customer.model.position.z;
    if (Math.abs(cx - DOOR_CENTER_X) <= 1.25 && cz >= -5.35 && cz <= -2.95) {
      targetDir = customer.status === CUSTOMER_STATUSES.LEAVING ? -1 : 1;
      break;
    }
  }

  // Также приоткрываем дверь, если к ней подходит сам игрок
  if (targetDir === 0 && customersState.camera && !customersState.wasPackingOpen) {
    const px = customersState.camera.position.x;
    const pz = customersState.camera.position.z;
    if (Math.abs(px - DOOR_CENTER_X) <= 1.15 && pz >= -5.1 && pz <= -3.05) {
      targetDir = pz > DOOR_PLANE_Z ? -1 : 1;
    }
  }

  if (targetDir !== 0 && Math.abs(doorPivot.rotation.y) < 0.08) {
    customersState.doorOpenDirection = targetDir;
  } else if (targetDir === 0 && Math.abs(doorPivot.rotation.y) < 0.04) {
    customersState.doorOpenDirection = 0;
  } else if (targetDir !== 0) {
    customersState.doorOpenDirection = targetDir;
  }

  const targetAngle =
    targetDir !== 0 ? customersState.doorOpenDirection * DOOR_SWING_ANGLE_RAD : 0;
  const speedLambda = targetDir !== 0 ? 7.5 : 4.2;
  doorPivot.rotation.y = THREE.MathUtils.damp(doorPivot.rotation.y, targetAngle, speedLambda, dt);
}

export function configureCustomers(options = {}) {
  if (Number.isFinite(options.minSpawnInterval) && options.minSpawnInterval >= 1) {
    customersState.config.minSpawnInterval = options.minSpawnInterval;
  }
  if (Number.isFinite(options.maxSpawnInterval) && options.maxSpawnInterval >= customersState.config.minSpawnInterval) {
    customersState.config.maxSpawnInterval = options.maxSpawnInterval;
  }
  if (Number.isFinite(options.maxCustomersInside)) {
    customersState.config.maxCustomersInside = clamp(
      Math.floor(options.maxCustomersInside),
      1,
      QUEUE_SLOTS.length,
    );
  }
  if (typeof options.requirePreviousTaskCompletion === 'boolean') {
    customersState.config.requirePreviousTaskCompletion = options.requirePreviousTaskCompletion;
  }
  if (Number.isFinite(options.walkSpeed) && options.walkSpeed > 0.3) {
    customersState.config.walkSpeed = options.walkSpeed;
  }
}

export function isCustomerDialogOpen() {
  return Boolean(customersState.activeDialogCustomerId);
}

export function getCustomersState() {
  return {
    initialized: customersState.initialized,
    config: {...customersState.config},
    dialogOpen: isCustomerDialogOpen(),
    pendingSendOrderId: customersState.pendingSendOrderId,
    activeCount: customersState.customers.length,
    insideCount: getActiveInsideCustomers().length,
    customers: customersState.customers.map((c) => ({
      id: c.id,
      name: c.name,
      appearance: {...c.appearance},
      requestType: c.requestType,
      status: c.status,
      waitTime: Math.round(c.waitTime * 10) / 10,
      orderData: c.orderData,
      queueIndex: c.queueIndex,
    })),
  };
}

export function updateCustomers(deltaTime, packingActive = false) {
  if (!customersState.initialized) {
    return;
  }

  customersState.wasPackingOpen = Boolean(packingActive);
  const dt = Number.isFinite(deltaTime) && deltaTime > 0 ? Math.min(deltaTime, 0.05) : 0.016;

  // 1. Таймер появления нового посетителя снаружи (только после завершения прошлого поручения и ухода клиента)
  const freeSlot = getNextFreeQueueSlotIndex();
  if (freeSlot !== -1) {
    customersState.spawnTimer -= dt;
    if (customersState.spawnTimer <= 0) {
      const npc = createCustomerEntity(freeSlot);
      customersState.customers.push(npc);
      customersState.spawnTimer = randomRange(
        customersState.config.minSpawnInterval,
        Math.max(customersState.config.minSpawnInterval + 1, customersState.config.maxSpawnInterval),
      );
    }
  } else {
    customersState.spawnTimer = Math.max(customersState.spawnTimer, 1.4);
  }

  // 2. Обновление движения, времени ожидания, анимаций и удаления вышедших NPC
  const remaining = [];
  for (const customer of customersState.customers) {
    if (
      customer.status === CUSTOMER_STATUSES.WAITING_IN_QUEUE ||
      customer.status === CUSTOMER_STATUSES.WAITING_AT_COUNTER ||
      customer.status === CUSTOMER_STATUSES.APPROACHING_COUNTER
    ) {
      customer.waitTime += dt;
    }

    updateCustomerMotion(customer, dt);
    updateCustomerAnimation(customer, dt);

    if (customer.status === CUSTOMER_STATUSES.LEFT) {
      disposeCustomerModel(customer);
    } else {
      remaining.push(customer);
    }
  }
  customersState.customers = remaining;

  updateEntranceDoor(dt);
  updateCustomerActionButton();
}

export function disposeCustomers() {
  for (const timerId of customersState.toastTimers) {
    window.clearTimeout(timerId);
  }
  customersState.toastTimers = [];

  closeCustomerDialog(false);

  if (customersState.actionBtnEl && customersState.actionBtnEl.parentNode) {
    customersState.actionBtnEl.parentNode.removeChild(customersState.actionBtnEl);
  }
  customersState.actionBtnEl = null;

  for (const customer of customersState.customers) {
    disposeCustomerModel(customer);
  }
  customersState.customers = [];

  if (customersState.doorPivot) {
    customersState.doorPivot.rotation.y = 0;
  }
  customersState.doorPivot = null;
  customersState.doorOpenDirection = 0;
  customersState.pendingSendOrderId = null;
  customersState.pendingSendBaselineShippedCount = 0;
  customersState.lastCustomerWasSend = false;
  customersState.lastPickupWasMissing = false;
  customersState.shelfPickupsCompleted = 0;
  setActivePickupTarget(null);

  if (customersState.rootGroup && customersState.rootGroup.parent) {
    customersState.rootGroup.parent.remove(customersState.rootGroup);
  }
  customersState.rootGroup = null;
  customersState.scene = null;
  customersState.camera = null;
  customersState.nextIdNum = 1;
  customersState.spawnTimer = customersState.config.initialSpawnDelay;
  customersState.initialized = false;
}

export function initCustomers(options = {}) {
  const {
    scene,
    camera,
    dialogsEl = document.getElementById('dialogs-container'),
    notificationsEl = document.getElementById('notifications-container'),
    touchControlsEl = document.getElementById('touch-controls'),
    actionButtonsEl = document.getElementById('touch-action-buttons'),
    onDialogStateChange = null,
    forceRecreate = false,
    ...configOverrides
  } = options;

  if (!scene || !scene.isScene) {
    throw new Error('[ParcelPoint:Customers] Для инициализации требуется 3D-сцена.');
  }

  if (customersState.initialized && forceRecreate) {
    disposeCustomers();
  }

  configureCustomers(configOverrides);

  customersState.scene = scene;
  customersState.camera = camera || null;
  customersState.dialogsEl = dialogsEl;
  customersState.notificationsEl = notificationsEl;
  customersState.touchControlsEl = touchControlsEl;
  customersState.actionButtonsEl = actionButtonsEl;
  customersState.onDialogStateChange =
    typeof onDialogStateChange === 'function' ? onDialogStateChange : null;

  if (!customersState.rootGroup) {
    const group = new THREE.Group();
    group.name = 'CustomersGroup';
    scene.add(group);
    customersState.rootGroup = group;
  }

  customersState.spawnTimer = customersState.config.initialSpawnDelay;
  customersState.initialized = true;

  registerInteractionHandler('customer', handleCustomerInteract);

  return {
    update: updateCustomers,
    configure: configureCustomers,
    isDialogOpen: isCustomerDialogOpen,
    closeDialog: closeCustomerDialog,
    getState: getCustomersState,
    dispose: disposeCustomers,
  };
}
