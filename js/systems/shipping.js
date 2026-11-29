/**
 * Parcel Point Simulator — система переноски, маркировки и отправки посылок (js/systems/shipping.js).
 * Реализует физический перенос упакованной коробки в руках от первого лица,
 * выкладку на рабочую зону стола с принтером наклеек, печать и наклеивание 3D-этикетки,
 * а также размещение готовой посылки на стеллажах с переводом заказа в статус "shipped".
 */

import * as THREE from 'three';
import {ORDER_STATUSES, getOrderById, updateOrderStatus} from './orders.js';
import {PARCEL_STATES, removeParcel, setParcelState} from './parcels.js';
import {chargeLabelPrint, rewardShippedOrder} from './economy.js';
import {
  clearSelectedInteraction,
  getInteractionState,
  interactWithSelectedObject,
  registerInteractionHandler,
  registerInteractiveObject,
  unregisterInteractiveObject,
  updateInteractiveObject,
} from './interaction.js';

// Координаты стола с принтером (ServiceCounter из js/world/furniture.js)
const SERVICE_COUNTER_WORKTOP_Y = 0.78;
const SHIPPING_DESK_POS = Object.freeze({
  x: -2.78,
  y: SERVICE_COUNTER_WORKTOP_Y,
  z: -0.52,
});
const SHIPPING_DESK_PARCEL_YAW = Math.PI / 2;

// Зона выдачи посылок рядом со сканером штрихкодов (-0.68, 0.78, -0.52)
const PICKUP_DESK_POS = Object.freeze({
  x: -0.35,
  y: SERVICE_COUNTER_WORKTOP_Y,
  z: -0.5,
});
const PICKUP_DESK_PARCEL_YAW = Math.PI / 2;

// Координаты щели выдачи этикеток у LabelPrinter (-2.42, 0.78, -0.58)
const PRINTER_SLOT_LOCAL = Object.freeze({x: 0, y: 0.076, z: 0.122});
const PRINTER_EXIT_LOCAL = Object.freeze({x: 0, y: 0.079, z: 0.215});

// Параметры полок стеллажей ShelvingUnit_1..3 из js/world/furniture.js
const SHELF_LEVELS_Y = Object.freeze([0.14, 0.64, 1.14, 1.64]);
const SHELF_BOARD_TOP_OFFSET = 0.031;
const SHELF_USABLE_HALF_WIDTH = 0.81; // Между стойками [-0.855, +0.855]
const SHELF_ITEM_GAP_M = 0.03;
const SHELF_ITEM_LOCAL_Z = -0.02;

const CARRY_FOLLOW_SPEED = 18;
const PLACE_SETTLE_DURATION_S = 0.2;
const LABEL_PRINT_DURATION_S = 1.05;
const BARCODE_SCAN_DURATION_S = 0.55;
const TOAST_LIFETIME_MS = 3200;
const MAX_ACTIVE_TOASTS = 2;

const EMISSIVE_SAVE_MAP = new WeakMap();

const shippingState = {
  initialized: false,
  scene: null,
  camera: null,
  tasksEl: null,
  notificationsEl: null,
  actionButtonsEl: null,
  actionBtnEl: null,

  // Мебель в сцене
  printerObj: null,
  printerBasePos: new THREE.Vector3(),
  printerHiddenDummyMesh: null,
  printerLedMesh: null,
  scannerObj: null,
  scannerGunObj: null,
  scannerGunHomeLocalPos: new THREE.Vector3(0, 0.025, 0),
  scannerGunHomeLocalQuat: new THREE.Quaternion(),
  scannerLaserMesh: null,
  scannerHitLineMesh: null,
  scannerDisposables: [],
  shelvingUnits: [], // Array<THREE.Object3D>

  // Рабочая зона выкладки посылки рядом с принтером
  deskZoneObj: null,
  deskZoneBorderMat: null,
  deskZonePadDisposables: [],

  // Зона выдачи посылок рядом со сканером штрихкодов
  pickupZoneObj: null,
  pickupZoneBorderMat: null,
  pickupZoneDisposables: [],

  // Состояние переноски и обработки
  heldParcel: null, // parcel object
  deskParcel: null, // parcel object placed on shipping desk
  pickupDeskParcel: null, // parcel object placed next to barcode scanner for pickup
  pickupTarget: null, // { orderNumber, trackingNumber, parcelId, customerName } | null
  heldScanner: false,
  isScanningBarcode: false,
  scanElapsed: 0,
  scanTargetParcel: null,
  printerLabel: null, // { group, mesh, orderId, orderNumber, parcelId, trackingNumber, disposables }
  heldLabel: null, // same structure when carried in hand
  shippedParcels: [], // parcels stored on shelves

  // Занятость полок: Map<`${unitId}:${levelIdx}`, Array<{ minX, maxX, parcelId }>>
  shelfOccupancy: new Map(),

  // Плавные анимации
  isPrinting: false,
  printElapsed: 0,
  settleAnimations: [], // Array<{ object, fromPos, toPos, fromQuat, toQuat, elapsed, duration, onDone }>
  pulseTime: 0,
  toastTimers: [],

  // Временные математические объекты
  tempPos: new THREE.Vector3(),
  tempQuat: new THREE.Quaternion(),
  tempLocalOffset: new THREE.Vector3(),
  tempLocalEuler: new THREE.Euler(),
  tempLocalQuat: new THREE.Quaternion(),
  walkPhase: 0,
  prevCamPos: new THREE.Vector3(),
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function easeOutCubic(t) {
  return 1 - (1 - t) ** 3;
}

function setRaycastIgnored(object, ignored) {
  if (!object) {
    return;
  }
  object.userData.ignoreRaycast = Boolean(ignored);
  object.traverse((child) => {
    child.userData.ignoreRaycast = Boolean(ignored);
  });
}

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

function showToast(message, tone = 'info') {
  const container = shippingState.notificationsEl || document.getElementById('notifications-container');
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
    toast.style.borderLeftColor = '#fbbf24';
  }
  container.appendChild(toast);

  const timerId = window.setTimeout(() => {
    if (toast.parentNode === container) {
      container.removeChild(toast);
    }
  }, TOAST_LIFETIME_MS);
  shippingState.toastTimers.push(timerId);
}

function isParcelMatchingPickupTarget(parcel, target = shippingState.pickupTarget) {
  if (!parcel || !target) {
    return false;
  }
  if (target.parcelId && parcel.id === target.parcelId) {
    return true;
  }
  if (target.orderNumber && parcel.orderNumber === target.orderNumber) {
    return true;
  }
  if (target.trackingNumber && parcel.trackingNumber === target.trackingNumber) {
    return true;
  }
  return false;
}

function updateHudTaskText() {
  const el = shippingState.tasksEl || document.getElementById('hud-tasks');
  if (!el) {
    return;
  }

  if (shippingState.heldParcel) {
    const num = shippingState.heldParcel.orderNumber || '';
    if (shippingState.heldParcel.isPickupHold) {
      el.textContent = `Поставьте посылку ${num} в синюю зону выдачи рядом со сканером`;
    } else if (shippingState.heldParcel.labelApplied) {
      el.textContent = `Отнесите посылку ${num} на свободный стеллаж и поставьте на полку`;
    } else {
      el.textContent = `Подойдите к стойке с принтером и поставьте посылку ${num} в зону отправки`;
    }
    return;
  }

  if (shippingState.heldScanner) {
    const num = shippingState.pickupDeskParcel?.orderNumber || '';
    if (shippingState.isScanningBarcode) {
      el.textContent = `Сканирование штрихкода посылки ${num}...`;
    } else if (shippingState.pickupDeskParcel && !shippingState.pickupDeskParcel.scannedForPickup) {
      el.textContent = `Наведите на посылку ${num} у сканера и отсканируйте штрихкод`;
    } else {
      el.textContent = 'Верните сканер штрихкодов на подставку';
    }
    return;
  }

  if (shippingState.pickupDeskParcel) {
    const num = shippingState.pickupDeskParcel.orderNumber || '';
    if (shippingState.pickupDeskParcel.scannedForPickup) {
      el.textContent = `Подойдите к клиенту и выдайте посылку ${num}`;
    } else {
      el.textContent = `Возьмите сканер штрихкодов и отсканируйте посылку ${num}`;
    }
    return;
  }

  if (shippingState.pickupTarget) {
    el.textContent = `Проверьте стеллажи: найдите посылку ${shippingState.pickupTarget.orderNumber || ''} или сообщите клиенту, если её нет`.trim();
    return;
  }

  if (shippingState.heldLabel) {
    el.textContent = 'Нажмите на посылку на столе, чтобы наклеить этикетку';
    return;
  }

  if (shippingState.printerLabel) {
    el.textContent = 'Заберите распечатанную этикетку из принтера';
    return;
  }

  if (shippingState.isPrinting) {
    el.textContent = 'Идёт печать транспортной этикетки...';
    return;
  }

  if (shippingState.deskParcel) {
    if (shippingState.deskParcel.labelApplied) {
      el.textContent = 'Возьмите промаркированную посылку со стола и отнесите на стеллаж';
    } else {
      el.textContent = 'Нажмите на принтер наклеек, чтобы распечатать этикетку';
    }
    return;
  }

  el.textContent = '';
}

function getBoxTopLocalY(parcel) {
  const wall = parcel?.wallThickness || 0.007;
  const flapThickness = Math.max(0.004, wall * 0.85);
  return (parcel?.height || 0.28) + flapThickness;
}

function createShippingZoneTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, 256, 256);

    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 8;
    ctx.setLineDash([22, 14]);
    ctx.strokeRect(14, 14, 228, 228);
    ctx.setLineDash([]);

    ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
    ctx.fillRect(26, 26, 204, 204);

    ctx.fillStyle = '#fde68a';
    ctx.font = 'bold 26px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('ЗОНА', 128, 108);
    ctx.fillText('ОТПРАВКИ', 128, 146);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createPickupZoneTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 256, 256);

    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 8;
    ctx.setLineDash([22, 14]);
    ctx.strokeRect(14, 14, 228, 228);
    ctx.setLineDash([]);

    ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.fillRect(26, 26, 204, 204);

    ctx.fillStyle = '#bae6fd';
    ctx.font = 'bold 26px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('ЗОНА', 128, 108);
    ctx.fillText('ВЫДАЧИ', 128, 146);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createShippingLabelTexture(orderNumber, trackingNumber, weightKg) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, 256, 192);

    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 4;
    ctx.strokeRect(6, 6, 244, 180);

    // Шапка этикетки
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(6, 6, 244, 34);
    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 17px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('PARCEL POINT', 16, 28);

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'right';
    ctx.font = 'bold 16px monospace';
    ctx.fillText(orderNumber || 'PP-1001', 240, 28);

    // Информация о посылке
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'left';
    ctx.font = 'bold 15px monospace';
    ctx.fillText(`ТРЕК: ${trackingNumber || 'RU-0001'}`, 16, 64);
    ctx.font = '600 14px sans-serif';
    ctx.fillText(`ВЕС: ${(Number(weightKg) || 0.5).toFixed(2)} кг`, 16, 88);
    ctx.fillStyle = '#15803d';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText('ОПЛАЧЕНО ✓', 152, 88);

    // Штрихкод
    ctx.fillStyle = '#0f172a';
    let bx = 18;
    const seedStr = String(trackingNumber || orderNumber || '1001');
    for (let i = 0; i < 38 && bx < 236; i += 1) {
      const code = seedStr.charCodeAt(i % seedStr.length);
      const barW = ((code + i) % 3) * 2 + 2;
      const gap = ((code * 3 + i) % 2) * 2 + 2;
      ctx.fillRect(bx, 108, barW, 56);
      bx += barW + gap;
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createPrintedLabelObject(parcel) {
  const orderNumber = parcel?.orderNumber || 'PP-1001';
  const suffix = String(parcel?.id || '').slice(-4).toUpperCase() || '001A';
  const trackingNumber = parcel?.trackingNumber || `PP-${orderNumber.replace(/[^0-9]/g, '') || '1001'}-${suffix}`;

  if (parcel) {
    parcel.trackingNumber = trackingNumber;
  }

  const labelTex = createShippingLabelTexture(orderNumber, trackingNumber, parcel?.weight || 0.6);
  const topMat = new THREE.MeshStandardMaterial({
    map: labelTex,
    roughness: 0.52,
    metalness: 0.02,
  });
  const paperSideMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
    roughness: 0.78,
    metalness: 0.0,
  });

  const geo = new THREE.BoxGeometry(0.11, 0.003, 0.08);
  const mesh = new THREE.Mesh(geo, [
    paperSideMat,
    paperSideMat,
    topMat,
    paperSideMat,
    paperSideMat,
    paperSideMat,
  ]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const group = new THREE.Group();
  group.name = `ShippingLabel_${trackingNumber}`;
  group.add(mesh);

  group.userData.type = 'shipping_label';
  group.userData.label = `Этикетка ${orderNumber}`;
  group.userData.hint = 'Забрать этикетку';
  group.userData.interactive = true;

  mesh.userData.type = 'shipping_label';
  mesh.userData.interactionRoot = group;
  mesh.userData.rootGroup = group;

  return {
    group,
    mesh,
    orderId: parcel?.orderId || null,
    orderNumber,
    parcelId: parcel?.id || null,
    trackingNumber,
    disposables: {
      geometries: [geo],
      materials: [topMat, paperSideMat],
      textures: [labelTex],
    },
  };
}

function disposeLabelObject(labelObj) {
  if (!labelObj) {
    return;
  }
  if (labelObj.group && labelObj.group.parent) {
    labelObj.group.parent.remove(labelObj.group);
  }
  for (const geo of labelObj.disposables?.geometries || []) {
    geo.dispose();
  }
  for (const mat of labelObj.disposables?.materials || []) {
    mat.dispose();
  }
  for (const tex of labelObj.disposables?.textures || []) {
    tex.dispose();
  }
}

function findSceneFurnitureObjects() {
  shippingState.printerObj = null;
  shippingState.printerHiddenDummyMesh = null;
  shippingState.printerLedMesh = null;
  shippingState.scannerObj = null;
  shippingState.scannerGunObj = null;
  shippingState.shelvingUnits = [];

  if (!shippingState.scene) {
    return;
  }

  shippingState.scene.traverse((obj) => {
    const fId = obj.userData?.furnitureId;
    if (!fId) {
      return;
    }

    if (fId === 'LabelPrinter' && obj.isGroup && !shippingState.printerObj) {
      shippingState.printerObj = obj;
      shippingState.printerBasePos.copy(obj.position);
      obj.traverse((child) => {
        if (!child.isMesh) {
          return;
        }
        // Скрываем декоративную заглушку выходящей бумаги, чтобы печатаемая 3D-этикетка выезжала чисто
        if (child.position.z > 0.135 && child.position.y < 0.08) {
          child.visible = false;
          shippingState.printerHiddenDummyMesh = child;
        }
        // Запоминаем зелёный светодиод принтера для мигания во время печати
        if (child.position.y > 0.15 && child.position.x > 0.05) {
          shippingState.printerLedMesh = child;
        }
      });
    } else if (fId === 'BarcodeScanner' && obj.isGroup && !shippingState.scannerObj) {
      shippingState.scannerObj = obj;
      const gun = obj.getObjectByName('BarcodeScannerGun');
      if (gun) {
        shippingState.scannerGunObj = gun;
        shippingState.scannerGunHomeLocalPos.copy(gun.position);
        shippingState.scannerGunHomeLocalQuat.copy(gun.quaternion);
        setupScannerLaserVisuals(gun);
      }
    } else if (fId.startsWith('ShelvingUnit_') && obj.isGroup) {
      if (!shippingState.shelvingUnits.includes(obj)) {
        shippingState.shelvingUnits.push(obj);
      }
    }
  });
}

function setupScannerLaserVisuals(gunObj) {
  if (!gunObj || shippingState.scannerLaserMesh) {
    return;
  }

  const beamLength = 0.42;
  const beamGeo = new THREE.CylinderGeometry(0.004, 0.016, beamLength, 10);
  beamGeo.rotateX(Math.PI / 2);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xff2244,
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const beamMesh = new THREE.Mesh(beamGeo, beamMat);
  beamMesh.name = 'ScannerLaserBeam';
  beamMesh.position.set(0, 0.152, 0.108 + beamLength / 2);
  beamMesh.visible = false;
  beamMesh.userData.ignoreRaycast = true;
  gunObj.add(beamMesh);

  const lineGeo = new THREE.BoxGeometry(0.115, 0.003, 0.008);
  const lineMat = new THREE.MeshBasicMaterial({
    color: 0xff3b5c,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const lineMesh = new THREE.Mesh(lineGeo, lineMat);
  lineMesh.name = 'ScannerLaserHitLine';
  lineMesh.visible = false;
  lineMesh.userData.ignoreRaycast = true;
  if (shippingState.scene) {
    shippingState.scene.add(lineMesh);
  }

  shippingState.scannerLaserMesh = beamMesh;
  shippingState.scannerHitLineMesh = lineMesh;
  shippingState.scannerDisposables = [beamGeo, beamMat, lineGeo, lineMat];
}

function createDeskDropZone() {
  if (shippingState.deskZoneObj || !shippingState.scene) {
    return;
  }

  const zoneGroup = new THREE.Group();
  zoneGroup.name = 'ShippingDeskZone';
  zoneGroup.position.set(SHIPPING_DESK_POS.x, SHIPPING_DESK_POS.y + 0.002, SHIPPING_DESK_POS.z);

  const tex = createShippingZoneTexture();
  const padMat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.72,
    metalness: 0.08,
  });
  const padGeo = new THREE.BoxGeometry(0.46, 0.004, 0.58);
  const padMesh = new THREE.Mesh(padGeo, padMat);
  padMesh.receiveShadow = true;
  zoneGroup.add(padMesh);

  const borderMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xd97706,
    emissiveIntensity: 0.18,
    roughness: 0.4,
  });
  const barFBGeo = new THREE.BoxGeometry(0.47, 0.005, 0.012);
  const barLRGeo = new THREE.BoxGeometry(0.012, 0.005, 0.59);

  for (const sz of [-0.29, 0.29]) {
    const bar = new THREE.Mesh(barFBGeo, borderMat);
    bar.position.set(0, 0.001, sz);
    zoneGroup.add(bar);
  }
  for (const sx of [-0.23, 0.23]) {
    const bar = new THREE.Mesh(barLRGeo, borderMat);
    bar.position.set(sx, 0.001, 0);
    zoneGroup.add(bar);
  }

  shippingState.deskZoneBorderMat = borderMat;
  shippingState.deskZonePadDisposables = [padGeo, barFBGeo, barLRGeo, padMat, borderMat, tex];
  shippingState.scene.add(zoneGroup);
  shippingState.deskZoneObj = zoneGroup;

  registerInteractiveObject(zoneGroup, {
    id: 'ShippingDeskZone',
    type: 'shipping_zone',
    label: 'Рабочая зона маркировки',
    hint: '',
    maxDistance: 2.6,
    enabled: true,
  });
}

function createPickupDropZone() {
  if (shippingState.pickupZoneObj || !shippingState.scene) {
    return;
  }

  const zoneGroup = new THREE.Group();
  zoneGroup.name = 'PickupDeskZone';
  zoneGroup.position.set(PICKUP_DESK_POS.x, PICKUP_DESK_POS.y + 0.002, PICKUP_DESK_POS.z);

  const tex = createPickupZoneTexture();
  const padMat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.72,
    metalness: 0.08,
  });
  const padGeo = new THREE.BoxGeometry(0.38, 0.004, 0.5);
  const padMesh = new THREE.Mesh(padGeo, padMat);
  padMesh.receiveShadow = true;
  zoneGroup.add(padMesh);

  const borderMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0284c7,
    emissiveIntensity: 0.16,
    roughness: 0.4,
  });
  const barFBGeo = new THREE.BoxGeometry(0.39, 0.005, 0.012);
  const barLRGeo = new THREE.BoxGeometry(0.012, 0.005, 0.51);

  for (const sz of [-0.25, 0.25]) {
    const bar = new THREE.Mesh(barFBGeo, borderMat);
    bar.position.set(0, 0.001, sz);
    zoneGroup.add(bar);
  }
  for (const sx of [-0.19, 0.19]) {
    const bar = new THREE.Mesh(barLRGeo, borderMat);
    bar.position.set(sx, 0.001, 0);
    zoneGroup.add(bar);
  }

  shippingState.pickupZoneBorderMat = borderMat;
  shippingState.pickupZoneDisposables = [padGeo, barFBGeo, barLRGeo, padMat, borderMat, tex];
  shippingState.scene.add(zoneGroup);
  shippingState.pickupZoneObj = zoneGroup;

  registerInteractiveObject(zoneGroup, {
    id: 'PickupDeskZone',
    type: 'pickup_zone',
    label: 'Зона выдачи посылок',
    hint: '',
    maxDistance: 2.6,
    enabled: true,
  });
}

function syncInteractionHints() {
  const {
    heldParcel,
    deskParcel,
    pickupDeskParcel,
    pickupTarget,
    heldScanner,
    isScanningBarcode,
    printerLabel,
    heldLabel,
    isPrinting,
  } = shippingState;

  // 1. Зона выкладки на стойке рядом с принтером (подсказка только при переноске коробки на отправку)
  if (shippingState.deskZoneObj) {
    if (deskParcel) {
      setRaycastIgnored(shippingState.deskZoneObj, true);
      updateInteractiveObject('ShippingDeskZone', {enabled: false, hint: ''});
    } else {
      setRaycastIgnored(shippingState.deskZoneObj, false);
      updateInteractiveObject('ShippingDeskZone', {
        enabled: true,
        label: 'Рабочая зона маркировки',
        hint: heldParcel && !heldParcel.isPickupHold ? 'Поставить посылку' : '',
      });
    }
  }

  // 1b. Зона выдачи посылок рядом со сканером штрихкодов
  if (shippingState.pickupZoneObj) {
    if (pickupDeskParcel) {
      setRaycastIgnored(shippingState.pickupZoneObj, true);
      updateInteractiveObject('PickupDeskZone', {enabled: false, hint: ''});
    } else {
      setRaycastIgnored(shippingState.pickupZoneObj, false);
      updateInteractiveObject('PickupDeskZone', {
        enabled: true,
        label: 'Зона выдачи посылок',
        hint: heldParcel?.isPickupHold ? 'Поставить на выдачу' : '',
      });
    }
  }

  // 2. Принтер наклеек (подсказка только когда можно напечатать этикетку)
  if (shippingState.printerObj) {
    const canPrint =
      Boolean(deskParcel) &&
      !deskParcel.labelApplied &&
      !printerLabel &&
      !heldLabel &&
      !isPrinting;
    updateInteractiveObject('LabelPrinter', {
      hint: canPrint ? 'Распечатать этикетку' : '',
    });
  }

  // 2b. Сканер штрихкодов на стойке
  if (shippingState.scannerObj) {
    let scannerHint = '';
    if (heldScanner && !isScanningBarcode) {
      scannerHint = 'Вернуть сканер';
    } else if (
      !heldScanner &&
      !heldParcel &&
      !heldLabel &&
      pickupDeskParcel &&
      !pickupDeskParcel.scannedForPickup
    ) {
      scannerHint = 'Взять сканер штрихкодов';
    }
    updateInteractiveObject('BarcodeScanner', {
      label: heldScanner ? 'Подставка сканера' : 'Сканер штрихкодов',
      hint: scannerHint,
    });
  }

  // 3. Посылка, стоящая на рабочем столе у принтера
  if (deskParcel?.model) {
    let parcelHint = '';
    if (heldLabel) {
      parcelHint = 'Наклеить этикетку';
    } else if (deskParcel.labelApplied) {
      parcelHint = 'Взять посылку';
    }
    updateInteractiveObject(deskParcel.id, {
      label: `Посылка ${deskParcel.orderNumber || ''}`.trim(),
      hint: parcelHint,
    });
  }

  // 3b. Посылка, поставленная в зону выдачи рядом со сканером
  if (pickupDeskParcel?.model) {
    let pickupHint = '';
    if (heldScanner && !pickupDeskParcel.scannedForPickup && !isScanningBarcode) {
      pickupHint = 'Сканировать штрихкод';
    }
    const statusSuffix = pickupDeskParcel.scannedForPickup ? ' (отсканирована ✓)' : '';
    updateInteractiveObject(pickupDeskParcel.id, {
      label: `Выдача: ${pickupDeskParcel.orderNumber || 'Посылка'}${statusSuffix}`,
      hint: pickupHint,
    });
  }

  // 3c. Посылки, хранящиеся на стеллажах
  const canPickFromShelf =
    Boolean(pickupTarget) &&
    !heldParcel &&
    !heldLabel &&
    !heldScanner &&
    !pickupDeskParcel;
  for (const stored of shippingState.shippedParcels) {
    if (!stored?.model) {
      continue;
    }
    const isRequested = isParcelMatchingPickupTarget(stored, pickupTarget);
    updateInteractiveObject(stored.id, {
      label: isRequested
        ? `Посылка ${stored.orderNumber || ''} (требуется)`
        : `Отправлено: ${stored.orderNumber || 'Посылка'}`,
      hint: canPickFromShelf && isRequested ? 'Взять посылку' : '',
    });
  }

  // 4. Стеллажи хранения (подсказка только когда в руках посылка для отправки на склад)
  for (const shelf of shippingState.shelvingUnits) {
    const shelfId = shelf.userData?.furnitureId;
    if (!shelfId) {
      continue;
    }
    const shelfHint =
      heldParcel?.labelApplied && !heldParcel.isPickupHold
        ? 'Поставить посылку на стеллаж'
        : '';
    updateInteractiveObject(shelfId, {hint: shelfHint});
  }

  updateHudTaskText();
}

function getCameraHeldTransform(offsetX, offsetY, offsetZ, rotX, rotY, rotZ, outPos, outQuat) {
  const cam = shippingState.camera;
  if (!cam) {
    return;
  }
  cam.updateMatrixWorld();

  const swayX = Math.sin(shippingState.walkPhase) * 0.008;
  const swayY = Math.abs(Math.cos(shippingState.walkPhase)) * -0.006;

  shippingState.tempLocalOffset.set(offsetX + swayX, offsetY + swayY, -offsetZ);
  shippingState.tempLocalOffset.applyQuaternion(cam.quaternion);
  outPos.copy(cam.position).add(shippingState.tempLocalOffset);

  shippingState.tempLocalEuler.set(rotX, rotY, rotZ, 'YXZ');
  shippingState.tempLocalQuat.setFromEuler(shippingState.tempLocalEuler);
  outQuat.copy(cam.quaternion).multiply(shippingState.tempLocalQuat);
}

function computeHeldParcelOffsets(parcel) {
  const w = parcel?.width || 0.42;
  const h = parcel?.height || 0.28;
  const d = parcel?.depth || 0.34;
  return {
    right: 0.27 + w * 0.28,
    down: -(0.29 + h * 0.52),
    forward: 0.65 + d * 0.5,
  };
}

function startSettleAnimation(object, toPos, toQuat, duration = PLACE_SETTLE_DURATION_S, onDone = null) {
  shippingState.settleAnimations = shippingState.settleAnimations.filter(
    (anim) => anim.object !== object,
  );
  shippingState.settleAnimations.push({
    object,
    fromPos: object.position.clone(),
    toPos: toPos.clone(),
    fromQuat: object.quaternion.clone(),
    toQuat: toQuat.clone(),
    elapsed: 0,
    duration,
    onDone,
  });
}

function handleShippingZoneInteract() {
  if (shippingState.heldLabel) {
    showToast('Сначала наклейте этикетку на посылку на столе.', 'error');
    return;
  }

  if (shippingState.heldScanner) {
    showToast('Сначала верните сканер штрихкодов на подставку.', 'error');
    return;
  }

  if (shippingState.deskParcel) {
    showToast('На рабочей зоне уже стоит посылка.', 'error');
    return;
  }

  if (!shippingState.heldParcel) {
    showToast('У вас в руках нет упакованной посылки.', 'error');
    return;
  }

  if (shippingState.heldParcel.isPickupHold) {
    showToast('Эту посылку нужно поставить в синюю зону выдачи рядом со сканером!', 'error');
    return;
  }

  const parcel = shippingState.heldParcel;
  shippingState.heldParcel = null;
  shippingState.deskParcel = parcel;

  if (parcel.model.parent !== shippingState.scene) {
    shippingState.scene.add(parcel.model);
  }

  const targetPos = new THREE.Vector3(
    SHIPPING_DESK_POS.x,
    SHIPPING_DESK_POS.y + 0.004,
    SHIPPING_DESK_POS.z,
  );
  const targetQuat = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(0, SHIPPING_DESK_PARCEL_YAW, 0),
  );

  setRaycastIgnored(parcel.model, false);
  startSettleAnimation(parcel.model, targetPos, targetQuat, PLACE_SETTLE_DURATION_S);

  registerInteractiveObject(parcel.model, {
    id: parcel.id,
    type: 'parcel',
    label: `Посылка ${parcel.orderNumber || ''}`.trim(),
    hint: parcel.labelApplied ? 'Взять посылку' : '',
    maxDistance: 2.6,
    enabled: true,
  });

  syncInteractionHints();
}

function handleLabelPrinterInteract() {
  if (shippingState.isPrinting) {
    showToast('Этикетка уже печатается...', 'info');
    return;
  }

  if (shippingState.heldParcel) {
    showToast('Сначала поставьте посылку в зону маркировки рядом с принтером.', 'error');
    return;
  }

  if (!shippingState.deskParcel) {
    showToast('Сначала поставьте упакованную посылку на стол рядом с принтером.', 'error');
    return;
  }

  if (shippingState.deskParcel.labelApplied) {
    showToast('На эту посылку уже наклеена этикетка! Заберите её и отнесите на стеллаж.', 'info');
    return;
  }

  if (shippingState.printerLabel || shippingState.heldLabel) {
    showToast('Этикетка уже распечатана — заберите её и наклейте на посылку.', 'info');
    return;
  }

  const labelCharge = chargeLabelPrint(shippingState.deskParcel);
  if (!labelCharge.success) {
    showToast(labelCharge.reason || 'Недостаточно средств для печати этикетки.', 'error');
    return;
  }

  const labelObj = createPrintedLabelObject(shippingState.deskParcel);
  const printerPos = shippingState.printerObj
    ? shippingState.printerObj.position
    : new THREE.Vector3(-2.42, SERVICE_COUNTER_WORKTOP_Y, -0.58);

  labelObj.group.position.set(
    printerPos.x + PRINTER_SLOT_LOCAL.x,
    printerPos.y + PRINTER_SLOT_LOCAL.y,
    printerPos.z + PRINTER_SLOT_LOCAL.z,
  );
  labelObj.group.scale.set(1, 1, 0.08);
  setRaycastIgnored(labelObj.group, true);
  shippingState.scene.add(labelObj.group);

  shippingState.printerLabel = labelObj;
  shippingState.isPrinting = true;
  shippingState.printElapsed = 0;

  showToast(`Печать этикетки для заказа ${labelObj.orderNumber}...`, 'info');
  syncInteractionHints();
}

function handlePrintedLabelInteract() {
  if (shippingState.isPrinting || !shippingState.printerLabel) {
    return;
  }

  if (shippingState.heldParcel) {
    showToast('Освободите руки: сначала поставьте посылку на стол.', 'error');
    return;
  }

  if (shippingState.heldLabel) {
    return;
  }

  const labelObj = shippingState.printerLabel;
  shippingState.printerLabel = null;
  shippingState.heldLabel = labelObj;

  unregisterInteractiveObject(labelObj.group);
  setObjectEmissive(labelObj.group, 0x000000, 0);
  setRaycastIgnored(labelObj.group, true);
  labelObj.group.scale.set(1, 1, 1);

  showToast('Этикетка в руках! Нажмите на посылку на столе, чтобы наклеить её.', 'success');
  syncInteractionHints();
}

function applyHeldLabelToDeskParcel(parcel) {
  const labelObj = shippingState.heldLabel;
  if (!labelObj || !parcel || !parcel.model) {
    return;
  }

  if (parcel.labelApplied) {
    showToast('На этой посылке уже есть этикетка.', 'error');
    return;
  }

  shippingState.heldLabel = null;
  setRaycastIgnored(labelObj.group, false);

  // Крепим ту же 3D-этикетку прямо на верхнюю сторону коробки поверх скотча
  parcel.model.add(labelObj.group);
  const topY = getBoxTopLocalY(parcel);
  labelObj.group.position.set(0, topY + 0.0056, 0);
  labelObj.group.rotation.set(0, 0, 0);
  labelObj.group.scale.set(1, 1, 1);

  // Передаём ресурсы этикетки под жизненный цикл самой коробки
  const parcelDisposables = parcel.model.userData?._disposables;
  if (parcelDisposables && labelObj.disposables) {
    parcelDisposables.geometries.push(...labelObj.disposables.geometries);
    parcelDisposables.materials.push(...labelObj.disposables.materials);
    parcelDisposables.textures.push(...labelObj.disposables.textures);
  }
  labelObj.group.traverse((child) => {
    if (child.isMesh) {
      child.userData.type = 'parcel';
      child.userData.parcelId = parcel.id;
      child.userData.interactionRoot = parcel.model;
      child.userData.rootGroup = parcel.model;
    }
  });

  parcel.labelApplied = true;
  setParcelState(parcel, PARCEL_STATES.LABELED);

  showToast(
    `Этикетка ${labelObj.orderNumber} наклеена! Возьмите посылку со стола и отнесите на стеллаж.`,
    'success',
  );
  syncInteractionHints();
}

function pickupDeskParcel(parcel) {
  if (!parcel || shippingState.deskParcel !== parcel) {
    return;
  }

  if (shippingState.heldParcel || shippingState.heldLabel) {
    showToast('Сначала освободите руки.', 'error');
    return;
  }

  if (!parcel.labelApplied) {
    if (shippingState.printerLabel) {
      showToast('Сначала заберите распечатанную этикетку из принтера и наклейте её на посылку!', 'error');
    } else {
      showToast('Запрещено убирать коробку без этикетки! Нажмите на принтер наклеек.', 'error');
    }
    return;
  }

  shippingState.deskParcel = null;
  shippingState.heldParcel = parcel;

  unregisterInteractiveObject(parcel.model);
  setRaycastIgnored(parcel.model, true);
  shippingState.settleAnimations = shippingState.settleAnimations.filter(
    (anim) => anim.object !== parcel.model,
  );

  showToast(
    `Посылка ${parcel.orderNumber || ''} в руках. Отнесите её на один из стеллажей.`,
    'info',
  );
  syncInteractionHints();
}

function removeParcelFromShelfOccupancy(parcelId) {
  for (const [key, list] of shippingState.shelfOccupancy.entries()) {
    const next = list.filter((seg) => seg.parcelId !== parcelId);
    if (next.length !== list.length) {
      shippingState.shelfOccupancy.set(key, next);
    }
  }
}

function handlePickupZoneInteract() {
  if (shippingState.heldLabel) {
    showToast('Сначала завершите работу с этикеткой.', 'error');
    return;
  }
  if (shippingState.heldScanner) {
    showToast('Сначала верните сканер штрихкодов на подставку.', 'error');
    return;
  }
  if (shippingState.pickupDeskParcel) {
    showToast('В зоне выдачи уже стоит посылка.', 'error');
    return;
  }
  if (!shippingState.heldParcel) {
    showToast('Возьмите нужную посылку со стеллажа для выдачи.', 'info');
    return;
  }
  if (!shippingState.heldParcel.isPickupHold) {
    showToast('Новую посылку для отправки поставьте в жёлтую зону у принтера!', 'error');
    return;
  }

  const parcel = shippingState.heldParcel;
  shippingState.heldParcel = null;
  shippingState.pickupDeskParcel = parcel;

  if (parcel.model.parent !== shippingState.scene) {
    shippingState.scene.add(parcel.model);
  }

  const targetPos = new THREE.Vector3(
    PICKUP_DESK_POS.x,
    PICKUP_DESK_POS.y + 0.004,
    PICKUP_DESK_POS.z,
  );
  const targetQuat = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(0, PICKUP_DESK_PARCEL_YAW, 0),
  );

  setRaycastIgnored(parcel.model, false);
  startSettleAnimation(parcel.model, targetPos, targetQuat, PLACE_SETTLE_DURATION_S);

  registerInteractiveObject(parcel.model, {
    id: parcel.id,
    type: 'parcel',
    label: `Выдача: ${parcel.orderNumber || 'Посылка'}`.trim(),
    hint: '',
    maxDistance: 2.6,
    enabled: true,
  });

  showToast(
    `Посылка ${parcel.orderNumber || ''} на месте. Возьмите сканер штрихкодов и отсканируйте её.`,
    'info',
  );
  syncInteractionHints();
}

function returnScannerToCradle(showMessage = false) {
  const gun = shippingState.scannerGunObj;
  const cradle = shippingState.scannerObj;
  if (!gun || !cradle) {
    shippingState.heldScanner = false;
    return;
  }

  if (shippingState.scannerLaserMesh) {
    shippingState.scannerLaserMesh.visible = false;
  }
  if (shippingState.scannerHitLineMesh) {
    shippingState.scannerHitLineMesh.visible = false;
  }

  shippingState.heldScanner = false;
  shippingState.isScanningBarcode = false;
  shippingState.scanElapsed = 0;
  shippingState.scanTargetParcel = null;

  cradle.updateMatrixWorld();
  const targetWorldPos = shippingState.scannerGunHomeLocalPos
    .clone()
    .applyMatrix4(cradle.matrixWorld);
  const cradleWorldQuat = cradle.getWorldQuaternion(new THREE.Quaternion());
  const targetWorldQuat = cradleWorldQuat.multiply(shippingState.scannerGunHomeLocalQuat);

  startSettleAnimation(gun, targetWorldPos, targetWorldQuat, PLACE_SETTLE_DURATION_S, () => {
    cradle.add(gun);
    gun.position.copy(shippingState.scannerGunHomeLocalPos);
    gun.quaternion.copy(shippingState.scannerGunHomeLocalQuat);
    setRaycastIgnored(gun, false);
    syncInteractionHints();
  });

  if (showMessage) {
    showToast('Сканер штрихкодов возвращён на подставку.', 'info');
  }
  syncInteractionHints();
}

function handleBarcodeScannerInteract() {
  if (!shippingState.scannerObj || !shippingState.scannerGunObj) {
    return;
  }
  if (shippingState.isScanningBarcode) {
    return;
  }

  if (shippingState.heldScanner) {
    returnScannerToCradle(true);
    return;
  }

  if (shippingState.heldParcel || shippingState.heldLabel) {
    showToast('Освободите руки, прежде чем брать сканер штрихкодов.', 'error');
    return;
  }

  const gun = shippingState.scannerGunObj;
  shippingState.scannerObj.updateMatrixWorld();
  const worldPos = gun.getWorldPosition(new THREE.Vector3());
  const worldQuat = gun.getWorldQuaternion(new THREE.Quaternion());

  shippingState.scene.add(gun);
  gun.position.copy(worldPos);
  gun.quaternion.copy(worldQuat);
  setRaycastIgnored(gun, true);
  shippingState.settleAnimations = shippingState.settleAnimations.filter(
    (anim) => anim.object !== gun,
  );

  shippingState.heldScanner = true;

  if (shippingState.pickupDeskParcel && !shippingState.pickupDeskParcel.scannedForPickup) {
    showToast('Сканер в руках! Наведите на посылку у сканера и отсканируйте штрихкод.', 'info');
  } else {
    showToast('Сканер штрихкодов в руках.', 'info');
  }
  syncInteractionHints();
}

function startBarcodeScan(parcel) {
  if (!parcel || !parcel.model || shippingState.isScanningBarcode) {
    return;
  }
  if (parcel.scannedForPickup) {
    showToast('Штрихкод этой посылки уже отсканирован — передайте её клиенту!', 'info');
    return;
  }

  shippingState.isScanningBarcode = true;
  shippingState.scanElapsed = 0;
  shippingState.scanTargetParcel = parcel;

  if (shippingState.scannerLaserMesh) {
    shippingState.scannerLaserMesh.visible = true;
  }
  if (shippingState.scannerHitLineMesh) {
    shippingState.scannerHitLineMesh.visible = true;
  }
  syncInteractionHints();
}

function pickupMatchingShelfParcel(stored) {
  if (!stored || !stored.model) {
    return;
  }

  if (shippingState.heldParcel || shippingState.heldLabel || shippingState.heldScanner) {
    showToast('Сначала освободите руки.', 'error');
    return;
  }
  if (shippingState.pickupDeskParcel) {
    showToast('В зоне выдачи уже стоит посылка — сначала завершите её выдачу.', 'error');
    return;
  }

  shippingState.shippedParcels = shippingState.shippedParcels.filter((p) => p.id !== stored.id);
  removeParcelFromShelfOccupancy(stored.id);

  stored.isPickupHold = true;
  stored.scannedForPickup = false;
  shippingState.heldParcel = stored;

  unregisterInteractiveObject(stored.model);
  setRaycastIgnored(stored.model, true);
  shippingState.settleAnimations = shippingState.settleAnimations.filter(
    (anim) => anim.object !== stored.model,
  );

  showToast(
    `Посылка ${stored.orderNumber || ''} взята со стеллажа. Отнесите её в зону выдачи рядом со сканером.`,
    'success',
  );
  syncInteractionHints();
}

function handleParcelInteract(context) {
  const parcelId = context?.object?.userData?.parcelId || context?.id;
  if (!parcelId) {
    return;
  }

  if (shippingState.deskParcel && shippingState.deskParcel.id === parcelId) {
    if (shippingState.heldLabel) {
      applyHeldLabelToDeskParcel(shippingState.deskParcel);
    } else {
      pickupDeskParcel(shippingState.deskParcel);
    }
    return;
  }

  if (shippingState.pickupDeskParcel && shippingState.pickupDeskParcel.id === parcelId) {
    if (shippingState.heldScanner) {
      startBarcodeScan(shippingState.pickupDeskParcel);
    } else if (shippingState.pickupDeskParcel.scannedForPickup) {
      showToast(
        `Посылка ${shippingState.pickupDeskParcel.orderNumber || ''} отсканирована! Подойдите к клиенту и выдайте её.`,
        'success',
      );
    } else {
      showToast('Возьмите сканер штрихкодов со стола и отсканируйте штрихкод на коробке.', 'info');
    }
    return;
  }

  const stored = shippingState.shippedParcels.find((p) => p.id === parcelId);
  if (stored) {
    if (shippingState.pickupTarget) {
      if (isParcelMatchingPickupTarget(stored, shippingState.pickupTarget)) {
        pickupMatchingShelfParcel(stored);
      } else {
        showToast(
          `Это посылка ${stored.orderNumber || ''}, а клиенту нужна ${shippingState.pickupTarget.orderNumber || ''}.`,
          'info',
        );
      }
      return;
    }

    showToast(
      `Посылка ${stored.orderNumber || ''} оформлена и отправлена (трек: ${stored.trackingNumber || '—'}).`,
      'info',
    );
  }
}

function findShelfSlotForParcel(unitObj, parcel, hitPoint = null) {
  const unitId = unitObj.userData?.furnitureId || unitObj.name;
  const boxW = parcel.width || 0.42;

  // Переводим точку взгляда на стеллаж в локальную X/Y для выбора ближайшей полки и стороны
  let preferredLevelIdx = 1;
  let preferredLocalX = 0;
  if (hitPoint) {
    const localHit = unitObj.worldToLocal(hitPoint.clone());
    preferredLocalX = localHit.x;
    let bestDistY = Infinity;
    for (let i = 0; i < SHELF_LEVELS_Y.length; i += 1) {
      const topY = SHELF_LEVELS_Y[i] + SHELF_BOARD_TOP_OFFSET;
      const dY = Math.abs(localHit.y - (topY + 0.18));
      if (dY < bestDistY) {
        bestDistY = dY;
        preferredLevelIdx = i;
      }
    }
  }

  // Порядок проверки ярусов: сначала ближайший ко взгляду, затем удобные средние и нижний
  const levelPriority = [preferredLevelIdx, 2, 1, 3, 0].filter(
    (idx, pos, arr) => arr.indexOf(idx) === pos,
  );

  for (const levelIdx of levelPriority) {
    const key = `${unitId}:${levelIdx}`;
    const occupied = [...(shippingState.shelfOccupancy.get(key) || [])].sort(
      (a, b) => a.minX - b.minX,
    );

    const minAllowedStart = -SHELF_USABLE_HALF_WIDTH;
    const maxAllowedStart = SHELF_USABLE_HALF_WIDTH - boxW;
    if (minAllowedStart > maxAllowedStart + 0.001) {
      continue;
    }

    // Формируем свободные промежутки по X
    const candidateXs = [];
    let cursor = minAllowedStart;

    for (const seg of occupied) {
      const availEnd = seg.minX - SHELF_ITEM_GAP_M - boxW;
      if (availEnd >= cursor - 0.001) {
        candidateXs.push(cursor);
        if (availEnd > cursor + 0.02) {
          candidateXs.push(availEnd);
        }
      }
      cursor = Math.max(cursor, seg.maxX + SHELF_ITEM_GAP_M);
    }
    if (cursor <= maxAllowedStart + 0.001) {
      candidateXs.push(cursor);
      if (maxAllowedStart > cursor + 0.02) {
        candidateXs.push(maxAllowedStart);
      }
      const centerCandidate = clamp(preferredLocalX - boxW / 2, cursor, maxAllowedStart);
      candidateXs.push(centerCandidate);
    }

    if (candidateXs.length > 0) {
      // Берём позицию, ближайшую к взгляду игрока
      let bestStartX = candidateXs[0];
      let bestDist = Infinity;
      for (const sx of candidateXs) {
        const cx = sx + boxW / 2;
        const dist = Math.abs(cx - preferredLocalX);
        if (dist < bestDist) {
          bestDist = dist;
          bestStartX = sx;
        }
      }

      const clampedStart = clamp(bestStartX, minAllowedStart, maxAllowedStart);
      const centerX = clampedStart + boxW / 2;
      const topY = SHELF_LEVELS_Y[levelIdx] + SHELF_BOARD_TOP_OFFSET;

      return {
        unitObj,
        unitId,
        levelIdx,
        occupancyKey: key,
        minX: clampedStart,
        maxX: clampedStart + boxW,
        worldPos: unitObj.localToWorld(
          new THREE.Vector3(centerX, topY + 0.001, SHELF_ITEM_LOCAL_Z),
        ),
        worldQuat: unitObj.getWorldQuaternion(new THREE.Quaternion()),
      };
    }
  }

  return null;
}

function handleShelvingInteract(context) {
  const unitObj = context?.object;
  if (!unitObj) {
    return;
  }

  if (shippingState.heldLabel) {
    showToast('Сначала наклейте этикетку на посылку на рабочем столе!', 'error');
    return;
  }

  if (!shippingState.heldParcel) {
    showToast('Возьмите готовую посылку с этикеткой, чтобы поставить её на стеллаж.', 'info');
    return;
  }

  const parcel = shippingState.heldParcel;
  if (parcel.isPickupHold) {
    showToast('Поставьте эту посылку в синюю зону выдачи рядом со сканером штрихкодов!', 'error');
    return;
  }
  if (!parcel.labelApplied || parcel.state !== PARCEL_STATES.LABELED) {
    showToast(
      'Нельзя отправить посылку без этикетки! Поставьте её на стол у принтера и наклейте этикетку.',
      'error',
    );
    return;
  }

  const slot = findShelfSlotForParcel(unitObj, parcel, context.hit?.point || null);
  if (!slot) {
    showToast('На этом стеллаже нет свободного места — выберите другой стеллаж.', 'error');
    return;
  }

  shippingState.heldParcel = null;
  shippingState.shippedParcels.push(parcel);

  const occList = shippingState.shelfOccupancy.get(slot.occupancyKey) || [];
  occList.push({
    minX: slot.minX,
    maxX: slot.maxX,
    parcelId: parcel.id,
  });
  shippingState.shelfOccupancy.set(slot.occupancyKey, occList);

  if (parcel.model.parent !== shippingState.scene) {
    shippingState.scene.add(parcel.model);
  }
  setRaycastIgnored(parcel.model, false);
  startSettleAnimation(parcel.model, slot.worldPos, slot.worldQuat, PLACE_SETTLE_DURATION_S);

  parcel.shippedShelfId = slot.unitId;
  setParcelState(parcel, PARCEL_STATES.SHIPPED);

  if (parcel.orderId) {
    updateOrderStatus(parcel.orderId, ORDER_STATUSES.SHIPPED);
  }

  const orderData = parcel.orderId ? getOrderById(parcel.orderId) : null;
  const reward = rewardShippedOrder(orderData, parcel);
  const rewardTag = reward?.success ? ` (+${Math.round(reward.transaction.amount)} ₽)` : '';

  registerInteractiveObject(parcel.model, {
    id: parcel.id,
    type: 'parcel',
    label: `Отправлено: ${parcel.orderNumber || 'Посылка'}`.trim(),
    hint: '',
    maxDistance: 2.6,
    enabled: true,
  });

  showToast(
    `Посылка ${parcel.orderNumber || ''} размещена на стеллаже и отправлена!${rewardTag}`,
    'success',
  );
  syncInteractionHints();
}

function getActionButtonLabelForTarget(selected) {
  if (!selected?.entry) {
    return null;
  }
  const {id, type} = selected.entry;

  if (
    id === 'ShippingDeskZone' &&
    shippingState.heldParcel &&
    !shippingState.heldParcel.isPickupHold &&
    !shippingState.deskParcel
  ) {
    return 'Поставить посылку';
  }
  if (
    id === 'PickupDeskZone' &&
    shippingState.heldParcel?.isPickupHold &&
    !shippingState.pickupDeskParcel
  ) {
    return 'Поставить на выдачу';
  }
  if (type === 'barcode_scanner' && !shippingState.isScanningBarcode) {
    if (shippingState.heldScanner) {
      return 'Вернуть сканер';
    }
    if (
      !shippingState.heldParcel &&
      !shippingState.heldLabel &&
      shippingState.pickupDeskParcel &&
      !shippingState.pickupDeskParcel.scannedForPickup
    ) {
      return 'Взять сканер';
    }
  }
  if (
    type === 'label_printer' &&
    shippingState.deskParcel &&
    !shippingState.deskParcel.labelApplied &&
    !shippingState.printerLabel &&
    !shippingState.heldLabel &&
    !shippingState.isPrinting
  ) {
    return 'Распечатать этикетку';
  }
  if (type === 'shipping_label' && shippingState.printerLabel && !shippingState.heldLabel) {
    return 'Забрать этикетку';
  }
  if (type === 'parcel') {
    if (shippingState.deskParcel?.id === id) {
      if (shippingState.heldLabel) {
        return 'Наклеить этикетку';
      }
      if (shippingState.deskParcel.labelApplied && !shippingState.heldParcel) {
        return 'Взять посылку';
      }
    }
    if (
      shippingState.pickupDeskParcel?.id === id &&
      shippingState.heldScanner &&
      !shippingState.pickupDeskParcel.scannedForPickup &&
      !shippingState.isScanningBarcode
    ) {
      return 'Сканировать штрихкод';
    }
    const stored = shippingState.shippedParcels.find((p) => p.id === id);
    if (
      stored &&
      shippingState.pickupTarget &&
      !shippingState.heldParcel &&
      !shippingState.heldLabel &&
      !shippingState.heldScanner &&
      !shippingState.pickupDeskParcel &&
      isParcelMatchingPickupTarget(stored, shippingState.pickupTarget)
    ) {
      return 'Взять посылку';
    }
  }
  if (
    type === 'shelving' &&
    shippingState.heldParcel?.labelApplied &&
    !shippingState.heldParcel.isPickupHold
  ) {
    return 'Поставить на стеллаж';
  }
  return null;
}

function updateShippingActionButton() {
  const actionContainer =
    shippingState.actionButtonsEl || document.getElementById('touch-action-buttons');
  if (!actionContainer) {
    return;
  }

  const interactionState = getInteractionState();
  const selected = interactionState.enabled ? interactionState.selectedTarget : null;
  const labelText = getActionButtonLabelForTarget(selected);

  if (labelText) {
    if (!shippingState.actionBtnEl) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.shippingAction = 'true';
      btn.addEventListener('click', () => {
        interactWithSelectedObject();
      });
      shippingState.actionBtnEl = btn;
    }
    if (shippingState.actionBtnEl.textContent !== labelText) {
      shippingState.actionBtnEl.textContent = labelText;
    }
    if (shippingState.actionBtnEl.parentNode !== actionContainer) {
      actionContainer.appendChild(shippingState.actionBtnEl);
    }
  } else if (shippingState.actionBtnEl && shippingState.actionBtnEl.parentNode) {
    shippingState.actionBtnEl.parentNode.removeChild(shippingState.actionBtnEl);
  }
}

/**
 * Передаёт упакованную и заклеенную скотчем коробку из packing.js прямо в руки игрока.
 * Коробка немедленно убирается с упаковочного стола и следует перед камерой.
 *
 * @param {object} parcel
 * @param {object | null} [order]
 * @returns {boolean}
 */
export function pickupSealedParcel(parcel, order = null) {
  if (!shippingState.initialized || !parcel || !parcel.model) {
    return false;
  }

  if (shippingState.heldParcel || shippingState.heldLabel) {
    showToast('Нельзя взять ещё одну коробку, пока заняты руки!', 'error');
    return false;
  }

  if (order?.orderNumber) {
    parcel.orderNumber = order.orderNumber;
  }

  unregisterInteractiveObject(parcel.model);
  setRaycastIgnored(parcel.model, true);
  if (parcel.model.parent !== shippingState.scene) {
    shippingState.scene.add(parcel.model);
  }

  shippingState.heldParcel = parcel;
  showToast(
    `Вы забрали посылку ${parcel.orderNumber || ''}. Поставьте её на стол рядом с принтером наклеек.`,
    'info',
  );
  syncInteractionHints();
  return true;
}

/**
 * Проверяет, можно ли начинать новую упаковку на упаковочном столе.
 * Запрещает начинать новую коробку, пока игрок несёт текущую или не закончил её оформление.
 * @returns {{ allowed: boolean, reason: string }}
 */
export function canStartNewPacking() {
  if (!shippingState.initialized) {
    return {allowed: true, reason: ''};
  }
  if (shippingState.heldScanner || shippingState.isScanningBarcode) {
    return {
      allowed: false,
      reason: 'Сначала завершите сканирование посылки и верните сканер штрихкодов.',
    };
  }
  if (shippingState.pickupDeskParcel) {
    return {
      allowed: false,
      reason: 'Сначала выдайте подготовленную посылку ожидающему клиенту.',
    };
  }
  if (shippingState.heldParcel) {
    return {
      allowed: false,
      reason: shippingState.heldParcel.isPickupHold
        ? 'Сначала завершите выдачу посылки в руках.'
        : 'Сначала завершите отправку посылки в руках (наклейте этикетку и поставьте на стеллаж).',
    };
  }
  if (shippingState.heldLabel || shippingState.printerLabel || shippingState.isPrinting) {
    return {
      allowed: false,
      reason: 'Сначала наклейте распечатанную этикетку и поставьте посылку на стеллаж.',
    };
  }
  if (shippingState.deskParcel) {
    return {
      allowed: false,
      reason: 'Сначала завершите оформление посылки на столе у принтера и отнесите её на стеллаж.',
    };
  }
  return {allowed: true, reason: ''};
}

/**
 * Возвращает список всех посылок, размещённых на стеллажах хранения.
 * @returns {Array<{ id: string, orderId: string | null, orderNumber: string, trackingNumber: string, weight: number }>}
 */
export function getShippedParcelsInfo() {
  return shippingState.shippedParcels.map((parcel) => ({
    id: parcel.id,
    orderId: parcel.orderId || null,
    orderNumber: parcel.orderNumber || '',
    trackingNumber: parcel.trackingNumber || '',
    weight: Number(parcel.weight) || 0.6,
  }));
}

/**
 * Устанавливает текущую искомую посылку для клиента, ожидающего выдачи/получения.
 * @param {{ orderNumber?: string, trackingNumber?: string, parcelId?: string, customerName?: string } | null} target
 */
export function setActivePickupTarget(target) {
  shippingState.pickupTarget = target
    ? {
        orderNumber: target.orderNumber || '',
        trackingNumber: target.trackingNumber || '',
        parcelId: target.parcelId || null,
        customerName: target.customerName || '',
      }
    : null;
  syncInteractionHints();
}

/**
 * Возвращает текущий прогресс поиска, сканирования и подготовки посылки к выдаче.
 */
export function getPickupWorkflowStatus() {
  const target = shippingState.pickupTarget;
  const hasHeldTargetParcel = Boolean(
    shippingState.heldParcel?.isPickupHold &&
      (!target || isParcelMatchingPickupTarget(shippingState.heldParcel, target)),
  );
  const hasDeskParcel = Boolean(shippingState.pickupDeskParcel);
  const deskParcelMatchesTarget = Boolean(
    shippingState.pickupDeskParcel &&
      (!target || isParcelMatchingPickupTarget(shippingState.pickupDeskParcel, target)),
  );
  const isScanned = Boolean(
    deskParcelMatchesTarget && shippingState.pickupDeskParcel?.scannedForPickup,
  );
  const onShelfMatch = Boolean(
    target && shippingState.shippedParcels.some((p) => isParcelMatchingPickupTarget(p, target)),
  );

  return {
    targetOrderNumber: target?.orderNumber || '',
    hasHeldTargetParcel,
    hasDeskParcel,
    deskParcelMatchesTarget,
    isScanned,
    heldScanner: shippingState.heldScanner,
    isScanningBarcode: shippingState.isScanningBarcode,
    matchingShelfParcelExists: onShelfMatch || hasHeldTargetParcel || deskParcelMatchesTarget,
  };
}

/**
 * Завершает выдачу отсканированной посылки клиенту (удаляет 3D-коробку со стойки выдачи).
 * @returns {{ success: boolean, parcel: object | null }}
 */
export function completePickupHandover() {
  const parcel = shippingState.pickupDeskParcel;
  if (!parcel || !parcel.scannedForPickup) {
    return {success: false, parcel: null};
  }

  shippingState.pickupDeskParcel = null;
  shippingState.pickupTarget = null;

  if (shippingState.heldScanner && !shippingState.isScanningBarcode) {
    returnScannerToCradle(false);
  }

  if (parcel.model) {
    unregisterInteractiveObject(parcel.model);
  }
  removeParcel(parcel.id);
  syncInteractionHints();
  return {success: true, parcel};
}

/**
 * Обновляет анимации переноски коробки/этикетки в руках, печати этикетки и установки на стол/стеллаж.
 * @param {number} deltaTime
 */
export function updateShipping(deltaTime) {
  if (!shippingState.initialized || !shippingState.camera) {
    return;
  }

  const dt = Number.isFinite(deltaTime) && deltaTime > 0 ? Math.min(deltaTime, 0.05) : 0.016;
  shippingState.pulseTime += dt;

  // Покачивание при ходьбе от перемещения камеры
  const movedDist = shippingState.camera.position.distanceTo(shippingState.prevCamPos);
  shippingState.prevCamPos.copy(shippingState.camera.position);
  if (movedDist > 0.001 && movedDist < 0.5) {
    shippingState.walkPhase += movedDist * 9.5;
  }

  // 1. Позиционирование посылки в руках перед камерой (без перекрытия центра прицела)
  if (shippingState.heldParcel?.model) {
    const offsets = computeHeldParcelOffsets(shippingState.heldParcel);
    getCameraHeldTransform(
      offsets.right,
      offsets.down,
      offsets.forward,
      0.14,
      -0.38,
      0.06,
      shippingState.tempPos,
      shippingState.tempQuat,
    );
    const followAlpha = 1 - Math.exp(-CARRY_FOLLOW_SPEED * dt);
    shippingState.heldParcel.model.position.lerp(shippingState.tempPos, followAlpha);
    shippingState.heldParcel.model.quaternion.slerp(shippingState.tempQuat, followAlpha);
  }

  // 2. Позиционирование распечатанной 3D-этикетки в руках перед камерой
  if (shippingState.heldLabel?.group) {
    getCameraHeldTransform(
      0.19,
      -0.18,
      0.44,
      -0.65,
      -0.25,
      0.08,
      shippingState.tempPos,
      shippingState.tempQuat,
    );
    const followAlpha = 1 - Math.exp(-CARRY_FOLLOW_SPEED * dt);
    shippingState.heldLabel.group.position.lerp(shippingState.tempPos, followAlpha);
    shippingState.heldLabel.group.quaternion.slerp(shippingState.tempQuat, followAlpha);
  }

  // 2b. Позиционирование ручного сканера штрихкодов в руке и анимация лазерного сканирования
  if (shippingState.heldScanner && shippingState.scannerGunObj) {
    let aimPitch = 0.18;
    let aimYaw = Math.PI + 0.16;
    let aimForward = 0.44;
    if (shippingState.isScanningBarcode) {
      shippingState.scanElapsed += dt;
      const scanRatio = clamp(shippingState.scanElapsed / BARCODE_SCAN_DURATION_S, 0, 1);
      const sweep = Math.sin(scanRatio * Math.PI * 3.0);
      aimPitch = 0.36 + sweep * 0.06;
      aimYaw = Math.PI + 0.12 + sweep * 0.14;
      aimForward = 0.48;

      const targetParcel = shippingState.scanTargetParcel;
      if (shippingState.scannerHitLineMesh && targetParcel?.model) {
        const boxTopY = getBoxTopLocalY(targetParcel) + 0.011;
        shippingState.scannerHitLineMesh.visible = true;
        shippingState.scannerHitLineMesh.position.set(
          targetParcel.model.position.x + sweep * 0.045,
          targetParcel.model.position.y + boxTopY,
          targetParcel.model.position.z + sweep * 0.02,
        );
        shippingState.scannerHitLineMesh.rotation.y = PICKUP_DESK_PARCEL_YAW;
      }

      if (scanRatio >= 1) {
        shippingState.isScanningBarcode = false;
        if (shippingState.scannerLaserMesh) {
          shippingState.scannerLaserMesh.visible = false;
        }
        if (shippingState.scannerHitLineMesh) {
          shippingState.scannerHitLineMesh.visible = false;
        }
        if (targetParcel) {
          targetParcel.scannedForPickup = true;
          showToast(
            `Штрихкод ${targetParcel.trackingNumber || targetParcel.orderNumber} подтверждён! Выдайте посылку клиенту.`,
            'success',
          );
        }
        shippingState.scanTargetParcel = null;
        returnScannerToCradle(false);
      }
    }

    if (shippingState.heldScanner) {
      getCameraHeldTransform(
        0.22,
        -0.25,
        aimForward,
        aimPitch,
        aimYaw,
        0.04,
        shippingState.tempPos,
        shippingState.tempQuat,
      );
      const followAlpha = 1 - Math.exp(-CARRY_FOLLOW_SPEED * dt);
      shippingState.scannerGunObj.position.lerp(shippingState.tempPos, followAlpha);
      shippingState.scannerGunObj.quaternion.slerp(shippingState.tempQuat, followAlpha);
    }
  }

  // 3. Анимация печати на принтере и выезда 3D-этикетки
  if (shippingState.isPrinting && shippingState.printerLabel) {
    shippingState.printElapsed += dt;
    const rawT = clamp(shippingState.printElapsed / LABEL_PRINT_DURATION_S, 0, 1);
    const t = easeOutCubic(rawT);

    const printerPos = shippingState.printerObj
      ? shippingState.printerObj.position
      : new THREE.Vector3(-2.42, SERVICE_COUNTER_WORKTOP_Y, -0.58);

    if (shippingState.printerObj) {
      const vib = Math.sin(shippingState.pulseTime * 55) * 0.0022 * (1 - rawT * 0.4);
      shippingState.printerObj.position.set(
        shippingState.printerBasePos.x + vib,
        shippingState.printerBasePos.y + Math.abs(vib) * 0.5,
        shippingState.printerBasePos.z,
      );
    }
    if (shippingState.printerLedMesh) {
      setObjectEmissive(
        shippingState.printerLedMesh,
        0x38bdf8,
        0.5 + 0.5 * Math.sin(shippingState.pulseTime * 18),
      );
    }

    const label = shippingState.printerLabel;
    const startZ = printerPos.z + PRINTER_SLOT_LOCAL.z;
    const endZ = printerPos.z + PRINTER_EXIT_LOCAL.z;
    const scaleZ = THREE.MathUtils.lerp(0.08, 1, t);
    label.group.scale.set(1, 1, scaleZ);
    label.group.position.set(
      printerPos.x + PRINTER_EXIT_LOCAL.x,
      THREE.MathUtils.lerp(
        printerPos.y + PRINTER_SLOT_LOCAL.y,
        printerPos.y + PRINTER_EXIT_LOCAL.y,
        t,
      ),
      THREE.MathUtils.lerp(startZ, endZ, t),
    );

    if (rawT >= 1) {
      shippingState.isPrinting = false;
      label.group.scale.set(1, 1, 1);
      if (shippingState.printerObj) {
        shippingState.printerObj.position.copy(shippingState.printerBasePos);
      }
      if (shippingState.printerLedMesh) {
        setObjectEmissive(shippingState.printerLedMesh, 0x000000, 0);
      }
      setRaycastIgnored(label.group, false);
      registerInteractiveObject(label.group, {
        id: 'PrintedShippingLabel',
        type: 'shipping_label',
        label: `Этикетка ${label.orderNumber}`,
        hint: 'Забрать этикетку',
        maxDistance: 2.6,
        enabled: true,
      });

      showToast(
        `Этикетка ${label.orderNumber} готова! Возьмите её из принтера и наклейте на посылку.`,
        'success',
      );
      syncInteractionHints();
    }
  } else if (shippingState.printerLabel?.group) {
    const glow = 0.14 + 0.14 * Math.sin(shippingState.pulseTime * 4.5);
    setObjectEmissive(shippingState.printerLabel.group, 0xfbbf24, glow);
  }

  // 4. Мягкая подсветка зон выкладки на стойке
  if (shippingState.deskZoneBorderMat) {
    if (
      shippingState.heldParcel &&
      !shippingState.heldParcel.isPickupHold &&
      !shippingState.deskParcel &&
      !shippingState.heldParcel.labelApplied
    ) {
      shippingState.deskZoneBorderMat.emissiveIntensity =
        0.38 + 0.28 * Math.sin(shippingState.pulseTime * 4.2);
    } else {
      shippingState.deskZoneBorderMat.emissiveIntensity = 0.14;
    }
  }

  if (shippingState.pickupZoneBorderMat) {
    if (shippingState.heldParcel?.isPickupHold && !shippingState.pickupDeskParcel) {
      shippingState.pickupZoneBorderMat.emissiveIntensity =
        0.42 + 0.3 * Math.sin(shippingState.pulseTime * 4.5);
    } else {
      shippingState.pickupZoneBorderMat.emissiveIntensity = 0.14;
    }
  }

  // 5. Плавная укладка на стол, полку стеллажа или возврат сканера
  if (shippingState.settleAnimations.length > 0) {
    const remaining = [];
    for (const anim of shippingState.settleAnimations) {
      anim.elapsed += dt;
      const rawT = clamp(anim.elapsed / anim.duration, 0, 1);
      const t = easeOutCubic(rawT);
      anim.object.position.lerpVectors(anim.fromPos, anim.toPos, t);
      anim.object.quaternion.slerpQuaternions(anim.fromQuat, anim.toQuat, t);
      if (rawT >= 1) {
        anim.object.position.copy(anim.toPos);
        anim.object.quaternion.copy(anim.toQuat);
        if (typeof anim.onDone === 'function') {
          anim.onDone();
        }
      } else {
        remaining.push(anim);
      }
    }
    shippingState.settleAnimations = remaining;
  }

  updateShippingActionButton();
}

export function getShippingState() {
  return {
    initialized: shippingState.initialized,
    hasHeldParcel: Boolean(shippingState.heldParcel),
    hasDeskParcel: Boolean(shippingState.deskParcel),
    hasPickupDeskParcel: Boolean(shippingState.pickupDeskParcel),
    hasHeldScanner: shippingState.heldScanner,
    isScanningBarcode: shippingState.isScanningBarcode,
    hasPrinterLabel: Boolean(shippingState.printerLabel),
    hasHeldLabel: Boolean(shippingState.heldLabel),
    isPrinting: shippingState.isPrinting,
    shippedCount: shippingState.shippedParcels.length,
  };
}

/**
 * Полностью освобождает ресурсы модуля отправки и очищает состояние.
 */
export function disposeShipping() {
  for (const timerId of shippingState.toastTimers) {
    window.clearTimeout(timerId);
  }
  shippingState.toastTimers = [];

  if (shippingState.actionBtnEl && shippingState.actionBtnEl.parentNode) {
    shippingState.actionBtnEl.parentNode.removeChild(shippingState.actionBtnEl);
  }
  shippingState.actionBtnEl = null;

  if (shippingState.deskZoneObj) {
    unregisterInteractiveObject(shippingState.deskZoneObj);
    if (shippingState.deskZoneObj.parent) {
      shippingState.deskZoneObj.parent.remove(shippingState.deskZoneObj);
    }
    shippingState.deskZoneObj = null;
  }

  for (const res of shippingState.deskZonePadDisposables) {
    res?.dispose?.();
  }
  shippingState.deskZonePadDisposables = [];
  shippingState.deskZoneBorderMat = null;

  if (shippingState.pickupZoneObj) {
    unregisterInteractiveObject(shippingState.pickupZoneObj);
    if (shippingState.pickupZoneObj.parent) {
      shippingState.pickupZoneObj.parent.remove(shippingState.pickupZoneObj);
    }
    shippingState.pickupZoneObj = null;
  }

  for (const res of shippingState.pickupZoneDisposables) {
    res?.dispose?.();
  }
  shippingState.pickupZoneDisposables = [];
  shippingState.pickupZoneBorderMat = null;

  if (shippingState.scannerLaserMesh?.parent) {
    shippingState.scannerLaserMesh.parent.remove(shippingState.scannerLaserMesh);
  }
  if (shippingState.scannerHitLineMesh?.parent) {
    shippingState.scannerHitLineMesh.parent.remove(shippingState.scannerHitLineMesh);
  }
  for (const res of shippingState.scannerDisposables) {
    res?.dispose?.();
  }
  shippingState.scannerDisposables = [];
  shippingState.scannerLaserMesh = null;
  shippingState.scannerHitLineMesh = null;

  if (shippingState.scannerGunObj && shippingState.scannerObj) {
    shippingState.scannerObj.add(shippingState.scannerGunObj);
    shippingState.scannerGunObj.position.copy(shippingState.scannerGunHomeLocalPos);
    shippingState.scannerGunObj.quaternion.copy(shippingState.scannerGunHomeLocalQuat);
    setRaycastIgnored(shippingState.scannerGunObj, false);
  }

  if (shippingState.printerLedMesh) {
    setObjectEmissive(shippingState.printerLedMesh, 0x000000, 0);
  }
  if (shippingState.printerObj) {
    shippingState.printerObj.position.copy(shippingState.printerBasePos);
  }
  if (shippingState.printerHiddenDummyMesh) {
    shippingState.printerHiddenDummyMesh.visible = true;
  }

  if (shippingState.printerLabel) {
    unregisterInteractiveObject(shippingState.printerLabel.group);
    disposeLabelObject(shippingState.printerLabel);
    shippingState.printerLabel = null;
  }
  if (shippingState.heldLabel) {
    disposeLabelObject(shippingState.heldLabel);
    shippingState.heldLabel = null;
  }

  const parcelsToRemove = [
    shippingState.heldParcel,
    shippingState.deskParcel,
    shippingState.pickupDeskParcel,
    ...shippingState.shippedParcels,
  ].filter(Boolean);
  for (const parcel of parcelsToRemove) {
    unregisterInteractiveObject(parcel.model);
    removeParcel(parcel.id);
  }

  shippingState.heldParcel = null;
  shippingState.deskParcel = null;
  shippingState.pickupDeskParcel = null;
  shippingState.pickupTarget = null;
  shippingState.heldScanner = false;
  shippingState.isScanningBarcode = false;
  shippingState.scanElapsed = 0;
  shippingState.scanTargetParcel = null;
  shippingState.shippedParcels = [];
  shippingState.shelfOccupancy.clear();
  shippingState.settleAnimations = [];
  shippingState.isPrinting = false;
  shippingState.printElapsed = 0;
  shippingState.printerObj = null;
  shippingState.printerHiddenDummyMesh = null;
  shippingState.printerLedMesh = null;
  shippingState.scannerObj = null;
  shippingState.scannerGunObj = null;
  shippingState.shelvingUnits = [];
  shippingState.scene = null;
  shippingState.camera = null;
  shippingState.initialized = false;
  clearSelectedInteraction();
}

/**
 * Инициализирует систему переноски, маркировки и размещения посылок на стеллажах.
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {THREE.Camera} options.camera
 * @param {HTMLElement | null} [options.tasksEl]
 * @param {HTMLElement | null} [options.notificationsEl]
 * @param {HTMLElement | null} [options.actionButtonsEl]
 * @param {boolean} [options.forceRecreate=false]
 */
export function initShipping(options = {}) {
  const {
    scene,
    camera,
    tasksEl = document.getElementById('hud-tasks'),
    notificationsEl = document.getElementById('notifications-container'),
    actionButtonsEl = document.getElementById('touch-action-buttons'),
    forceRecreate = false,
  } = options;

  if (!scene || !scene.isScene || !camera || !camera.isCamera) {
    throw new Error('[ParcelPoint:Shipping] Для инициализации требуются 3D-сцена и камера.');
  }

  if (shippingState.initialized && forceRecreate) {
    disposeShipping();
  }

  shippingState.scene = scene;
  shippingState.camera = camera;
  shippingState.tasksEl = tasksEl;
  shippingState.notificationsEl = notificationsEl;
  shippingState.actionButtonsEl = actionButtonsEl;
  shippingState.prevCamPos.copy(camera.position);
  shippingState.initialized = true;

  findSceneFurnitureObjects();
  createDeskDropZone();
  createPickupDropZone();

  registerInteractionHandler('shipping_zone', handleShippingZoneInteract);
  registerInteractionHandler('pickup_zone', handlePickupZoneInteract);
  registerInteractionHandler('barcode_scanner', handleBarcodeScannerInteract);
  registerInteractionHandler('label_printer', handleLabelPrinterInteract);
  registerInteractionHandler('shipping_label', handlePrintedLabelInteract);
  registerInteractionHandler('parcel', handleParcelInteract);
  registerInteractionHandler('shelving', handleShelvingInteract);

  syncInteractionHints();

  return {
    pickupParcel: pickupSealedParcel,
    canStartNewPacking,
    getShippedParcelsInfo,
    setActivePickupTarget,
    getPickupWorkflowStatus,
    completePickupHandover,
    update: updateShipping,
    getState: getShippingState,
    dispose: disposeShipping,
  };
}
