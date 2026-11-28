/**
 * Parcel Point Simulator — модуль 3D-мебели и оборудования пункта выдачи (js/world/furniture.js).
 * Создаёт стойку обслуживания, стеллажи, упаковочный стол, рабочие поверхности,
 * шкафчики хранения, монитор, клавиатуру, принтер наклеек и сканер штрихкодов.
 */

import * as THREE from 'three';

const FURNITURE_GROUP_NAME = 'ParcelPointFurniture';

/**
 * Внутреннее состояние созданной мебели для предотвращения дублирования и очистки памяти.
 */
const furnitureState = {
  group: null,
  colliders: [],
  interactiveObjects: [],
  disposables: {
    geometries: [],
    materials: [],
    textures: [],
  },
};

/**
 * Регистрирует геометрию для корректного освобождения памяти.
 * @template {THREE.BufferGeometry} T
 * @param {T} geometry
 * @returns {T}
 */
function trackGeometry(geometry) {
  furnitureState.disposables.geometries.push(geometry);
  return geometry;
}

/**
 * Регистрирует материал для корректного освобождения памяти.
 * @template {THREE.Material} T
 * @param {T} material
 * @returns {T}
 */
function trackMaterial(material) {
  furnitureState.disposables.materials.push(material);
  return material;
}

/**
 * Регистрирует текстуру для корректного освобождения памяти.
 * @template {THREE.Texture} T
 * @param {T} texture
 * @returns {T}
 */
function trackTexture(texture) {
  furnitureState.disposables.textures.push(texture);
  return texture;
}

/**
 * Назначает объекту и его дочерним мешам метаданные для будущего взаимодействия (Raycaster).
 * @param {THREE.Object3D} root
 * @param {{ type: string, id: string, label: string, interactive?: boolean }} meta
 */
function tagFurnitureHierarchy(root, meta) {
  root.name = meta.id;
  root.userData.type = meta.type;
  root.userData.furnitureId = meta.id;
  root.userData.label = meta.label;
  root.userData.interactive = Boolean(meta.interactive);

  root.traverse((child) => {
    if (child !== root && child.isMesh) {
      child.userData.type = meta.type;
      child.userData.furnitureId = meta.id;
      child.userData.label = meta.label;
      child.userData.interactive = Boolean(meta.interactive);
      child.userData.rootGroup = root;
    }
  });

  if (meta.interactive) {
    furnitureState.interactiveObjects.push(root);
  }
}

/**
 * Регистрирует лёгкий XZ-коллайдер мебели для последующей интеграции с player.js.
 * @param {string} id
 * @param {string} type
 * @param {number} centerX
 * @param {number} centerZ
 * @param {number} width
 * @param {number} depth
 */
function registerColliderData(id, type, centerX, centerZ, width, depth) {
  const halfW = width / 2;
  const halfD = depth / 2;
  furnitureState.colliders.push({
    id,
    type,
    minX: centerX - halfW,
    maxX: centerX + halfW,
    minZ: centerZ - halfD,
    maxZ: centerZ + halfD,
  });
}

/**
 * Создаёт экранную текстуру рабочего интерфейса монитора пункта выдачи.
 * @returns {THREE.CanvasTexture}
 */
function createMonitorScreenTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 256, 160);

    // Верхняя панель интерфейса
    ctx.fillStyle = '#1e3a8a';
    ctx.fillRect(0, 0, 256, 24);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(8, 7, 42, 10);

    // Карточки заказов и панель сканирования
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(10, 34, 148, 114);
    ctx.fillRect(166, 34, 80, 114);

    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(18, 44, 96, 8);
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(18, 60, 128, 6);
    ctx.fillRect(18, 74, 112, 6);
    ctx.fillRect(18, 88, 120, 6);

    // Кнопка выдачи на экране
    ctx.fillStyle = '#2563eb';
    ctx.fillRect(176, 118, 60, 20);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(176, 46, 60, 14);
  }

  const texture = trackTexture(new THREE.CanvasTexture(canvas));
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Создаёт общую палитру качественных материалов с учётом производительности Android.
 */
function createMaterialPalette() {
  const screenTexture = createMonitorScreenTexture();

  return {
    lightOak: trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xd9c2a3,
        roughness: 0.72,
        metalness: 0.04,
      }),
    ),
    warmBirch: trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xe6d7c3,
        roughness: 0.78,
        metalness: 0.02,
      }),
    ),
    matteWhite: trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xf1f5f9,
        roughness: 0.65,
        metalness: 0.05,
      }),
    ),
    lightGrayMetal: trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xcbd5e1,
        roughness: 0.45,
        metalness: 0.35,
      }),
    ),
    darkSlateMetal: trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x334155,
        roughness: 0.46,
        metalness: 0.55,
      }),
    ),
    charcoalPlastic: trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        roughness: 0.58,
        metalness: 0.15,
      }),
    ),
    brushedSteel: trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xdde3ea,
        roughness: 0.32,
        metalness: 0.82,
      }),
    ),
    rubberMat: trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x475569,
        roughness: 0.92,
        metalness: 0.02,
      }),
    ),
    accentBlue: trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x2563eb,
        roughness: 0.45,
        metalness: 0.15,
      }),
    ),
    accentAmber: trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        roughness: 0.48,
        metalness: 0.1,
      }),
    ),
    paperLabel: trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.88,
        metalness: 0.0,
      }),
    ),
    monitorScreen: trackMaterial(
      new THREE.MeshStandardMaterial({
        map: screenTexture,
        emissiveMap: screenTexture,
        emissive: 0xffffff,
        emissiveIntensity: 0.45,
        roughness: 0.25,
        metalness: 0.05,
      }),
    ),
    statusLedGreen: trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x22c55e,
        emissive: 0x22c55e,
        emissiveIntensity: 1.1,
        roughness: 0.3,
      }),
    ),
    scannerBeamWindow: trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xef4444,
        emissive: 0xdc2626,
        emissiveIntensity: 0.7,
        roughness: 0.2,
      }),
    ),
  };
}

/**
 * Создаёт Mesh-блок для сборки мебели.
 */
function makeBox(w, h, d, material, x, y, z, castShadow = true) {
  const geo = trackGeometry(new THREE.BoxGeometry(w, h, d));
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Создаёт цилиндрическую деталь для сборки мебели и оборудования.
 */
function makeCylinder(radiusTop, radiusBottom, height, radialSegments, material, x, y, z, castShadow = false) {
  const geo = trackGeometry(
    new THREE.CylinderGeometry(radiusTop, radiusBottom, height, radialSegments),
  );
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * 1. Стойка обслуживания клиентов (лицевая сторона посетителя обращена к входу -Z).
 */
function createServiceCounter(materials, centerX, centerZ) {
  const group = new THREE.Group();
  const width = 3.0;
  const depth = 0.84;
  const worktopY = 0.78;
  const topLedgeY = 1.06;

  // Заглубление цоколя
  group.add(makeBox(width - 0.08, 0.08, depth - 0.1, materials.darkSlateMetal, 0, 0.04, 0));

  // Основная передняя (посетительская) стенка и боковые опоры
  group.add(makeBox(width, 0.96, 0.06, materials.matteWhite, 0, 0.56, -depth / 2 + 0.05));
  group.add(makeBox(0.06, 0.96, depth, materials.matteWhite, -width / 2 + 0.03, 0.56, 0));
  group.add(makeBox(0.06, 0.96, depth, materials.matteWhite, width / 2 - 0.03, 0.56, 0));

  // Декоративные вертикальные деревянные рейки и акцентная полоса на фасаде стойки
  const slatCount = 12;
  const slatSpan = 1.8;
  for (let i = 0; i < slatCount; i += 1) {
    const sx = -slatSpan / 2 + (slatSpan / (slatCount - 1)) * i;
    group.add(makeBox(0.06, 0.78, 0.025, materials.lightOak, sx, 0.52, -depth / 2 + 0.01, false));
  }
  group.add(makeBox(width - 0.04, 0.035, 0.02, materials.accentAmber, 0, 0.96, -depth / 2 + 0.01, false));
  group.add(makeBox(0.45, 0.12, 0.02, materials.accentBlue, 0, 0.72, -depth / 2 + 0.005, false));

  // Внутренняя рабочая столешница сотрудника (y = 0.78)
  group.add(makeBox(width - 0.12, 0.04, depth - 0.08, materials.lightOak, 0, worktopY - 0.02, 0.02));

  // Полка под столешницей и тумба с ящиками справа со стороны сотрудника
  group.add(makeBox(1.85, 0.03, depth - 0.2, materials.matteWhite, -0.45, 0.44, 0.04, false));
  group.add(makeBox(0.56, 0.66, depth - 0.18, materials.matteWhite, 1.08, 0.41, 0.05));
  for (const dy of [0.58, 0.38, 0.18]) {
    group.add(makeBox(0.5, 0.16, 0.02, materials.lightGrayMetal, 1.08, dy, depth / 2 - 0.04, false));
    group.add(makeBox(0.14, 0.015, 0.02, materials.darkSlateMetal, 1.08, dy + 0.02, depth / 2 - 0.025, false));
  }

  // Верхняя гостевая полка (y = 1.06) со стороны посетителя
  group.add(makeBox(width + 0.06, 0.045, 0.34, materials.lightOak, 0, topLedgeY - 0.0225, -depth / 2 + 0.14));

  group.position.set(centerX, 0, centerZ);
  tagFurnitureHierarchy(group, {
    type: 'service_counter',
    id: 'ServiceCounter',
    label: 'Стойка обслуживания',
    interactive: true,
  });
  registerColliderData('ServiceCounter', 'service_counter', centerX, centerZ, width + 0.06, depth + 0.06);

  return {group, worktopY};
}

/**
 * 2. Компьютерный монитор (устанавливается на стойку).
 */
function createComputerMonitor(materials, x, y, z) {
  const group = new THREE.Group();

  // Основание и стойка монитора
  group.add(makeBox(0.24, 0.014, 0.18, materials.darkSlateMetal, 0, 0.007, 0, false));
  group.add(makeBox(0.045, 0.16, 0.035, materials.brushedSteel, 0, 0.09, -0.04, false));

  // Корпус экрана (направлен к сотруднику +Z)
  const screenCenterY = 0.27;
  group.add(makeBox(0.56, 0.33, 0.026, materials.charcoalPlastic, 0, screenCenterY, -0.01, true));
  group.add(makeBox(0.52, 0.29, 0.006, materials.monitorScreen, 0, screenCenterY, 0.004, false));

  group.position.set(x, y, z);
  tagFurnitureHierarchy(group, {
    type: 'monitor',
    id: 'ComputerMonitor',
    label: 'Компьютерный монитор',
    interactive: true,
  });
  return group;
}

/**
 * 3. Клавиатура и беспроводная мышь (устанавливаются на стойку перед монитором).
 */
function createKeyboardAndMouse(materials, x, y, z) {
  const group = new THREE.Group();

  // Коврик под клавиатуру и мышь
  group.add(makeBox(0.66, 0.004, 0.24, materials.rubberMat, 0.08, 0.002, 0, false));

  // Корпус клавиатуры (лёгкий наклон к пользователю)
  const kbGroup = new THREE.Group();
  kbGroup.add(makeBox(0.42, 0.014, 0.14, materials.charcoalPlastic, 0, 0.011, 0, false));
  // Блоки клавиш для реалистичной детализации
  kbGroup.add(makeBox(0.26, 0.008, 0.09, materials.lightGrayMetal, -0.06, 0.02, 0, false));
  kbGroup.add(makeBox(0.08, 0.008, 0.09, materials.lightGrayMetal, 0.15, 0.02, 0, false));
  kbGroup.add(makeBox(0.11, 0.008, 0.02, materials.matteWhite, -0.06, 0.021, 0.036, false));
  kbGroup.rotation.x = 0.08;
  group.add(kbGroup);

  // Беспроводная мышь справа от клавиатуры
  group.add(makeBox(0.06, 0.024, 0.1, materials.charcoalPlastic, 0.3, 0.016, 0.01, false));
  group.add(makeBox(0.012, 0.006, 0.022, materials.lightGrayMetal, 0.3, 0.028, -0.015, false));

  group.position.set(x, y, z);
  tagFurnitureHierarchy(group, {
    type: 'keyboard',
    id: 'Keyboard',
    label: 'Клавиатура',
    interactive: true,
  });
  return group;
}

/**
 * 4. Принтер для печати наклеек / термоэтикеток.
 */
function createLabelPrinter(materials, x, y, z) {
  const group = new THREE.Group();

  // Нижнее основание и основной корпус термопринтера
  group.add(makeBox(0.22, 0.09, 0.25, materials.matteWhite, 0, 0.045, 0, true));
  // Откидная верхняя крышка отсека рулона
  group.add(makeBox(0.21, 0.075, 0.22, materials.charcoalPlastic, 0, 0.125, -0.01, true));
  // Окно индикации бумаги сверху и светодиод статуса
  group.add(makeBox(0.14, 0.01, 0.05, materials.lightGrayMetal, 0, 0.165, -0.02, false));
  group.add(makeBox(0.016, 0.008, 0.016, materials.statusLedGreen, 0.075, 0.165, 0.075, false));
  // Щель выдачи этикеток и выходящая наклейка спереди (+Z)
  group.add(makeBox(0.14, 0.014, 0.018, materials.darkSlateMetal, 0, 0.075, 0.122, false));
  group.add(makeBox(0.1, 0.004, 0.065, materials.paperLabel, 0, 0.072, 0.155, false));

  group.position.set(x, y, z);
  tagFurnitureHierarchy(group, {
    type: 'label_printer',
    id: 'LabelPrinter',
    label: 'Принтер наклеек',
    interactive: true,
  });
  return group;
}

/**
 * 5. Сканер штрихкодов на настольной подставке.
 */
function createBarcodeScanner(materials, x, y, z) {
  const group = new THREE.Group();

  // Устойчивая подставка-крэдл
  group.add(makeCylinder(0.055, 0.065, 0.016, 12, materials.darkSlateMetal, 0, 0.008, 0));
  const neck = makeBox(0.022, 0.13, 0.022, materials.darkSlateMetal, 0, 0.072, -0.02, false);
  neck.rotation.x = 0.2;
  group.add(neck);
  group.add(makeBox(0.06, 0.03, 0.065, materials.charcoalPlastic, 0, 0.13, -0.005, false));

  // Ручной сканер в держателе
  const gunGroup = new THREE.Group();
  const handle = makeBox(0.034, 0.14, 0.042, materials.charcoalPlastic, 0, 0.075, 0.015, false);
  handle.rotation.x = -0.22;
  gunGroup.add(handle);

  const head = makeBox(0.058, 0.055, 0.125, materials.charcoalPlastic, 0, 0.16, 0.042, false);
  head.rotation.x = 0.12;
  gunGroup.add(head);

  // Синий акцент корпуса и красное окно лазера
  gunGroup.add(makeBox(0.06, 0.018, 0.075, materials.accentBlue, 0, 0.184, 0.035, false));
  gunGroup.add(makeBox(0.046, 0.034, 0.008, materials.scannerBeamWindow, 0, 0.152, 0.105, false));
  gunGroup.add(makeBox(0.014, 0.028, 0.018, materials.accentAmber, 0, 0.122, 0.038, false));

  gunGroup.position.set(0, 0.025, 0);
  group.add(gunGroup);

  group.position.set(x, y, z);
  group.rotation.y = -0.35;
  tagFurnitureHierarchy(group, {
    type: 'barcode_scanner',
    id: 'BarcodeScanner',
    label: 'Сканер штрихкодов',
    interactive: true,
  });
  return group;
}

/**
 * 6. Стеллаж для хранения посылок (5 ярусов на металлическом каркасе).
 */
function createShelvingUnit(materials, id, label, centerX, centerZ) {
  const group = new THREE.Group();
  const width = 1.8;
  const depth = 0.62;
  const height = 2.22;
  const postSize = 0.045;
  const shelfLevels = [0.14, 0.64, 1.14, 1.64, 2.14];

  // 4 вертикальные стойки каркаса
  const postOffsetX = width / 2 - postSize / 2;
  const postOffsetZ = depth / 2 - postSize / 2;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      group.add(
        makeBox(
          postSize,
          height,
          postSize,
          materials.darkSlateMetal,
          sx * postOffsetX,
          height / 2,
          sz * postOffsetZ,
          true,
        ),
      );
    }
  }

  // Полки с несущими траверсами и светлой ламинированной поверхностью
  for (const levelY of shelfLevels) {
    group.add(makeBox(width - 0.02, 0.032, depth - 0.02, materials.darkSlateMetal, 0, levelY, 0, true));
    group.add(makeBox(width - 0.07, 0.018, depth - 0.07, materials.warmBirch, 0, levelY + 0.022, 0, false));
  }

  // Задняя ограничительная планка для верхних полок
  for (const levelY of shelfLevels.slice(1)) {
    group.add(makeBox(width - 0.08, 0.035, 0.016, materials.lightGrayMetal, 0, levelY + 0.055, depth / 2 - 0.02, false));
  }

  group.position.set(centerX, 0, centerZ);
  tagFurnitureHierarchy(group, {
    type: 'shelving',
    id,
    label,
    interactive: true,
  });
  registerColliderData(id, 'shelving', centerX, centerZ, width, depth);

  return group;
}

/**
 * 7. Шкафчик для хранения (двухсекционный металлический шкаф на 6 ячеек).
 */
function createStorageLocker(materials, id, label, centerX, centerZ) {
  const group = new THREE.Group();
  const width = 0.94;
  const depth = 0.5;
  const height = 1.94;

  // Цоколь и основной корпус шкафа
  group.add(makeBox(width - 0.04, 0.08, depth - 0.04, materials.darkSlateMetal, 0, 0.04, 0, false));
  group.add(makeBox(width, height - 0.08, depth - 0.03, materials.lightGrayMetal, 0, 0.08 + (height - 0.08) / 2, 0.015, true));

  // 2 колонки х 3 дверцы с зазорами, ручками и бирками (лицом в сторону -Z к залу)
  const colPositions = [-width / 4 + 0.005, width / 4 - 0.005];
  const rowCenters = [0.39, 0.99, 1.59];
  const doorW = width / 2 - 0.04;
  const doorH = 0.56;

  for (const cx of colPositions) {
    for (const ry of rowCenters) {
      group.add(makeBox(doorW, doorH, 0.022, materials.matteWhite, cx, ry, -depth / 2 + 0.012, false));
      // Врезная ручка
      group.add(makeBox(0.025, 0.11, 0.016, materials.darkSlateMetal, cx + doorW * 0.34, ry, -depth / 2 + 0.002, false));
      // Верхняя вентиляционная прорезь и акцентная бирка ячейки
      group.add(makeBox(doorW * 0.52, 0.018, 0.008, materials.darkSlateMetal, cx, ry + 0.2, -depth / 2 + 0.001, false));
      group.add(makeBox(0.06, 0.028, 0.008, materials.accentBlue, cx - doorW * 0.24, ry + 0.18, -depth / 2 + 0.001, false));
    }
  }

  group.position.set(centerX, 0, centerZ);
  tagFurnitureHierarchy(group, {
    type: 'storage_locker',
    id,
    label,
    interactive: true,
  });
  registerColliderData(id, 'storage_locker', centerX, centerZ, width, depth);

  return group;
}

/**
 * 8. Рабочий стол для упаковки посылок (вдоль правой стены, ориентирован вдоль оси Z).
 */
function createPackingTable(materials, centerX, centerZ) {
  const group = new THREE.Group();
  const width = 0.94;
  const depth = 1.95;
  const tableHeight = 0.86;
  const legSize = 0.05;

  // 4 стальные ножки каркаса
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      group.add(
        makeBox(
          legSize,
          tableHeight - 0.04,
          legSize,
          materials.darkSlateMetal,
          sx * (width / 2 - 0.05),
          (tableHeight - 0.04) / 2,
          sz * (depth / 2 - 0.06),
          true,
        ),
      );
    }
  }

  // Нижняя полка для упаковочных материалов
  group.add(makeBox(width - 0.08, 0.028, depth - 0.12, materials.lightGrayMetal, 0, 0.22, 0, false));

  // Массивная столешница + защитный резиновый коврик для резки/упаковки
  group.add(makeBox(width, 0.045, depth, materials.lightOak, 0, tableHeight - 0.0225, 0, true));
  group.add(makeBox(width - 0.22, 0.008, 1.15, materials.rubberMat, -0.05, tableHeight + 0.004, 0, false));

  // Стойки и перекладина держателя упаковочной плёнки/ленты у заднего края стола (+X ближе к стене)
  const railX = width / 2 - 0.06;
  group.add(makeBox(0.035, 0.48, 0.035, materials.darkSlateMetal, railX, tableHeight + 0.24, -0.62, false));
  group.add(makeBox(0.035, 0.48, 0.035, materials.darkSlateMetal, railX, tableHeight + 0.24, 0.62, false));
  group.add(makeBox(0.03, 0.03, 1.32, materials.brushedSteel, railX, tableHeight + 0.46, 0, false));

  // Держатель рулона упаковочной ленты на верхней штанге
  const roll = makeCylinder(0.055, 0.055, 0.42, 14, materials.warmBirch, railX, tableHeight + 0.46, -0.22, false);
  roll.rotation.x = Math.PI / 2;
  group.add(roll);

  // Настольный диспенсер скотча у края стола
  group.add(makeBox(0.09, 0.09, 0.18, materials.accentBlue, -0.22, tableHeight + 0.045, -0.72, false));

  group.position.set(centerX, 0, centerZ);
  tagFurnitureHierarchy(group, {
    type: 'packing_table',
    id: 'PackingTable',
    label: 'Стол для упаковки посылок',
    interactive: true,
  });
  registerColliderData('PackingTable', 'packing_table', centerX, centerZ, width, depth);

  return group;
}

/**
 * 9. Дополнительная рабочая поверхность / вспомогательный стол.
 */
function createWorkSurface(materials, id, label, centerX, centerZ, width, depth, pedestalSide = 1) {
  const group = new THREE.Group();
  const height = 0.82;
  const legSize = 0.045;

  // Ножки металлического подстолья
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      group.add(
        makeBox(
          legSize,
          height - 0.035,
          legSize,
          materials.darkSlateMetal,
          sx * (width / 2 - 0.045),
          (height - 0.035) / 2,
          sz * (depth / 2 - 0.05),
          true,
        ),
      );
    }
  }

  // Продольная траверса жёсткости
  group.add(makeBox(0.035, 0.04, depth - 0.12, materials.darkSlateMetal, 0, height - 0.07, 0, false));

  // Светлая матовая столешница
  group.add(makeBox(width, 0.038, depth, materials.matteWhite, 0, height - 0.019, 0, true));
  group.add(makeBox(width - 0.04, 0.01, depth - 0.04, materials.lightOak, 0, height - 0.038, 0, false));

  // Компактный подвесной модуль с ящиками
  group.add(
    makeBox(
      width - 0.12,
      0.34,
      0.46,
      materials.lightGrayMetal,
      0,
      height - 0.22,
      pedestalSide * (depth / 2 - 0.29),
      true,
    ),
  );

  group.position.set(centerX, 0, centerZ);
  tagFurnitureHierarchy(group, {
    type: 'work_surface',
    id,
    label,
    interactive: true,
  });
  registerColliderData(id, 'work_surface', centerX, centerZ, width, depth);

  return group;
}

/**
 * Создаёт полную группу мебели и оборудования, вписанную в размеры помещения (10 x 8 м).
 * @returns {THREE.Group}
 */
export function createFurnitureGroup() {
  const rootGroup = new THREE.Group();
  rootGroup.name = FURNITURE_GROUP_NAME;

  const materials = createMaterialPalette();

  // 1. Стойка обслуживания клиентов (центр-слева; проходы открыты спереди, сзади и по бокам)
  const {group: serviceCounter, worktopY} = createServiceCounter(materials, -1.6, -0.7);
  rootGroup.add(serviceCounter);

  // Оборудование на стойке обслуживания (монитор, клавиатура, принтер наклеек, сканер штрихкодов)
  rootGroup.add(createComputerMonitor(materials, -1.45, worktopY, -0.82));
  rootGroup.add(createKeyboardAndMouse(materials, -1.53, worktopY, -0.54));
  rootGroup.add(createLabelPrinter(materials, -2.42, worktopY, -0.68));
  rootGroup.add(createBarcodeScanner(materials, -0.78, worktopY, -0.64));

  // 2. Стеллажи для хранения посылок вдоль задней складской стены (z = 3.66)
  rootGroup.add(createShelvingUnit(materials, 'ShelvingUnit_1', 'Стеллаж хранения №1', -3.85, 3.66));
  rootGroup.add(createShelvingUnit(materials, 'ShelvingUnit_2', 'Стеллаж хранения №2', -1.95, 3.66));
  rootGroup.add(createShelvingUnit(materials, 'ShelvingUnit_3', 'Стеллаж хранения №3', -0.05, 3.66));

  // 3. Шкафчики для хранения в правой части задней стены (z = 3.70)
  rootGroup.add(createStorageLocker(materials, 'StorageLocker_1', 'Шкафчики хранения №1', 1.72, 3.7));
  rootGroup.add(createStorageLocker(materials, 'StorageLocker_2', 'Шкафчики хранения №2', 2.76, 3.7));
  rootGroup.add(createStorageLocker(materials, 'StorageLocker_3', 'Шкафчики хранения №3', 3.8, 3.7));

  // 4. Рабочий стол для упаковки посылок вдоль правой стены
  rootGroup.add(createPackingTable(materials, 4.46, -0.25));

  // 5. Дополнительные рабочие поверхности (не перекрывают окна и входную дверь)
  rootGroup.add(
    createWorkSurface(
      materials,
      'WorkSurface_1',
      'Рабочая поверхность (приёмка)',
      4.52,
      -2.45,
      0.82,
      1.45,
      -1,
    ),
  );
  rootGroup.add(
    createWorkSurface(
      materials,
      'WorkSurface_2',
      'Дополнительный рабочий стол',
      -4.56,
      1.95,
      0.78,
      1.45,
      1,
    ),
  );

  return rootGroup;
}

/**
 * Возвращает список XZ-коллайдеров мебели для интеграции с контроллером игрока.
 * @returns {Array<{ id: string, type: string, minX: number, maxX: number, minZ: number, maxZ: number }>}
 */
export function getFurnitureColliders() {
  return furnitureState.colliders.map((box) => ({...box}));
}

/**
 * Регистрирует коллайдеры мебели во внешней функции (например, addPlayerCollider из player.js).
 * @param {(id: string, bounds: { minX: number, maxX: number, minZ: number, maxZ: number }) => void} registerFn
 */
export function registerFurnitureColliders(registerFn) {
  if (typeof registerFn !== 'function') {
    return;
  }

  for (const box of furnitureState.colliders) {
    registerFn(box.id, {
      minX: box.minX,
      maxX: box.maxX,
      minZ: box.minZ,
      maxZ: box.maxZ,
    });
  }
}

/**
 * Возвращает список интерактивных 3D-объектов мебели (для будущего Raycaster).
 * @returns {THREE.Object3D[]}
 */
export function getInteractiveFurnitureObjects() {
  return [...furnitureState.interactiveObjects];
}

/**
 * Удаляет группу мебели из сцены и освобождает геометрию, материалы и текстуры.
 * @param {THREE.Scene | null} [scene]
 */
export function disposeFurniture(scene = null) {
  const targetScene = scene || furnitureState.group?.parent || null;

  if (targetScene) {
    const existing = targetScene.getObjectByName(FURNITURE_GROUP_NAME);
    if (existing) {
      targetScene.remove(existing);
    }
  }

  if (furnitureState.group && furnitureState.group.parent) {
    furnitureState.group.parent.remove(furnitureState.group);
  }

  for (const geometry of furnitureState.disposables.geometries) {
    geometry.dispose();
  }
  for (const material of furnitureState.disposables.materials) {
    material.dispose();
  }
  for (const texture of furnitureState.disposables.textures) {
    texture.dispose();
  }

  furnitureState.disposables.geometries.length = 0;
  furnitureState.disposables.materials.length = 0;
  furnitureState.disposables.textures.length = 0;
  furnitureState.colliders.length = 0;
  furnitureState.interactiveObjects.length = 0;
  furnitureState.group = null;
}

/**
 * Добавляет мебель пункта выдачи в существующую Three.js сцену.
 * Защищает от повторного создания дубликатов при повторном открытии игры.
 *
 * @param {THREE.Scene} scene - Существующая сцена из scene.js.
 * @param {{ forceRecreate?: boolean }} [options]
 * @returns {THREE.Group}
 */
export function addFurnitureToScene(scene, options = {}) {
  if (!scene || !scene.isScene) {
    throw new Error('[ParcelPoint:Furniture] Передана некорректная Three.js сцена.');
  }

  const {forceRecreate = false} = options;
  const existingInScene = scene.getObjectByName(FURNITURE_GROUP_NAME);

  if (existingInScene && !forceRecreate) {
    return existingInScene;
  }

  disposeFurniture(scene);

  const group = createFurnitureGroup();
  scene.add(group);
  furnitureState.group = group;

  return group;
}
