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
 * Создаёт детализированную экранную текстуру рабочего интерфейса монитора пункта выдачи.
 * @returns {THREE.CanvasTexture}
 */
function createMonitorScreenTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 320;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 512, 320);

    // Верхняя панель терминала ПВЗ
    ctx.fillStyle = '#1e3a8a';
    ctx.fillRect(0, 0, 512, 42);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(14, 12, 76, 18);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(104, 15, 130, 12);
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(456, 14, 38, 14);

    // Левая панель списка заказов
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(16, 56, 294, 246);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(30, 72, 160, 14);

    for (let row = 0; row < 4; row += 1) {
      const ry = 102 + row * 46;
      ctx.fillStyle = row === 0 ? '#26354d' : '#172133';
      ctx.fillRect(28, ry, 270, 36);
      ctx.fillStyle = row === 0 ? '#f59e0b' : '#38bdf8';
      ctx.fillRect(38, ry + 11, 56, 14);
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(108, ry + 13, 140, 10);
    }

    // Правая панель сканирования и выдачи
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(324, 56, 172, 246);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(340, 72, 140, 22);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(340, 108, 140, 68);
    // Штрихкод на экране
    ctx.fillStyle = '#e2e8f0';
    for (let bx = 354; bx < 466; bx += 8) {
      ctx.fillRect(bx, 118, (bx % 16 === 0 ? 4 : 2), 48);
    }
    ctx.fillStyle = '#2563eb';
    ctx.fillRect(340, 246, 140, 38);
  }

  const texture = trackTexture(new THREE.CanvasTexture(canvas));
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Создаёт текстуру клавиш реалистичной полноразмерной клавиатуры (основной блок + NumPad).
 * @returns {THREE.CanvasTexture}
 */
function createKeyboardKeysTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#182234';
    ctx.fillRect(0, 0, 512, 192);

    const drawKey = (x, y, w, h, fill = '#334155', legend = '#94a3b8') => {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = fill;
      ctx.fillRect(x + 2, y + 2, w - 4, h - 5);
      ctx.fillStyle = legend;
      ctx.fillRect(x + 6, y + 6, Math.min(10, w - 12), 4);
    };

    // Верхний ряд (ESC, F1..F12)
    drawKey(10, 10, 24, 22, '#475569', '#f59e0b');
    for (let i = 0; i < 12; i += 1) {
      const groupGap = Math.floor(i / 4) * 8;
      drawKey(46 + i * 24 + groupGap, 10, 21, 22);
    }

    // Основные ряды клавиш
    const rowY = [42, 71, 100, 129];
    const rowCounts = [14, 14, 13, 12];
    for (let r = 0; r < rowY.length; r += 1) {
      let curX = 10;
      const count = rowCounts[r];
      for (let c = 0; c < count; c += 1) {
        let keyW = 24;
        if (r === 1 && c === 0) keyW = 34;
        if (r === 2 && c === 0) keyW = 40;
        if (r === 2 && c === count - 1) keyW = 44;
        if (r === 3 && (c === 0 || c === count - 1)) keyW = 50;
        const fill = r === 2 && c === count - 1 ? '#2563eb' : '#334155';
        drawKey(curX, rowY[r], keyW, 25, fill);
        curX += keyW + 2;
      }
    }

    // Нижний ряд и пробел
    drawKey(10, 158, 34, 24);
    drawKey(46, 158, 28, 24);
    drawKey(76, 158, 28, 24);
    drawKey(106, 158, 136, 24, '#3b4a62');
    drawKey(244, 158, 28, 24);
    drawKey(274, 158, 28, 24);
    drawKey(304, 158, 42, 24);

    // Стрелки
    drawKey(382, 129, 22, 24);
    drawKey(358, 158, 22, 24);
    drawKey(382, 158, 22, 24);
    drawKey(406, 158, 22, 24);

    // Цифровой блок (NumPad)
    for (let nr = 0; nr < 4; nr += 1) {
      for (let nc = 0; nc < 3; nc += 1) {
        drawKey(438 + nc * 22, 42 + nr * 29, 20, 25);
      }
    }
    drawKey(438, 158, 42, 24);
    drawKey(482, 158, 20, 24);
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
  const keyboardKeysTexture = createKeyboardKeysTexture();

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
        emissiveIntensity: 0.5,
        roughness: 0.22,
        metalness: 0.05,
      }),
    ),
    keyboardKeys: trackMaterial(
      new THREE.MeshStandardMaterial({
        map: keyboardKeysTexture,
        roughness: 0.65,
        metalness: 0.08,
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
    statusLedBlue: trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 1.15,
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
  const depth = 0.96;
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

  // Внутренняя рабочая столешница сотрудника (y = 0.78, свободная глубина позади козырька ~66 см)
  group.add(makeBox(width - 0.12, 0.04, depth - 0.14, materials.lightOak, 0, worktopY - 0.02, 0.05));

  // Полка под столешницей и тумба с ящиками справа со стороны сотрудника
  group.add(makeBox(1.85, 0.03, depth - 0.26, materials.matteWhite, -0.45, 0.44, 0.07, false));
  group.add(makeBox(0.56, 0.66, depth - 0.28, materials.matteWhite, 1.08, 0.41, 0.08));
  for (const dy of [0.58, 0.38, 0.18]) {
    group.add(makeBox(0.5, 0.16, 0.02, materials.lightGrayMetal, 1.08, dy, depth / 2 - 0.05, false));
    group.add(makeBox(0.14, 0.015, 0.02, materials.darkSlateMetal, 1.08, dy + 0.02, depth / 2 - 0.035, false));
  }

  // Верхняя гостевая полка (y = 1.06) строго в передней зоне стойки (-Z), не перекрывает монитор
  group.add(makeBox(width + 0.06, 0.045, 0.3, materials.lightOak, 0, topLedgeY - 0.0225, -depth / 2 + 0.12));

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
 * 2. Компьютерный монитор (стоит на ровной столешнице y = worktopY без пересечения с полкой).
 */
function createComputerMonitor(materials, x, y, z) {
  const group = new THREE.Group();

  // Металлическая опора (плоская лапа + наклонная стойка + VESA-крепление)
  group.add(makeBox(0.24, 0.012, 0.16, materials.darkSlateMetal, 0, 0.006, 0.01, false));
  const column = makeBox(0.042, 0.25, 0.028, materials.brushedSteel, 0, 0.135, -0.045, false);
  column.rotation.x = 0.06;
  group.add(column);
  group.add(makeBox(0.08, 0.08, 0.026, materials.darkSlateMetal, 0, 0.24, -0.026, false));

  // Тонкий безрамочный корпус дисплея (центр экрана на высоте +0.29 над столом)
  const panelGroup = new THREE.Group();
  panelGroup.position.set(0, 0.29, -0.004);
  panelGroup.rotation.x = -0.05;

  // Задний технический кожух и тонкая рамка экрана
  panelGroup.add(makeBox(0.58, 0.34, 0.014, materials.charcoalPlastic, 0, 0, 0, true));
  panelGroup.add(makeBox(0.3, 0.17, 0.018, materials.darkSlateMetal, 0, -0.02, -0.014, false));
  // Нижняя чуть более широкая грань рамки и индикатор питания
  panelGroup.add(makeBox(0.58, 0.018, 0.016, materials.darkSlateMetal, 0, -0.161, 0.002, false));
  panelGroup.add(makeBox(0.012, 0.005, 0.004, materials.statusLedGreen, 0.24, -0.161, 0.01, false));
  // Рабочая матрица экрана
  panelGroup.add(makeBox(0.556, 0.306, 0.004, materials.monitorScreen, 0, 0.008, 0.008, false));

  group.add(panelGroup);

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
 * 2b. Системный блок рабочего компьютера на стойке.
 */
function createSystemUnit(materials, x, y, z) {
  const group = new THREE.Group();
  const width = 0.175;
  const height = 0.36;
  const depth = 0.34;

  // 4 резиновые ножки корпуса
  for (const fx of [-width / 2 + 0.025, width / 2 - 0.025]) {
    for (const fz of [-depth / 2 + 0.03, depth / 2 - 0.03]) {
      group.add(makeCylinder(0.012, 0.012, 0.01, 8, materials.rubberMat, fx, 0.005, fz, false));
    }
  }

  // Основной корпус системного блока
  group.add(makeBox(width, height - 0.01, depth, materials.charcoalPlastic, 0, 0.01 + (height - 0.01) / 2, 0, true));

  // Передняя панель с вентиляционной решёткой, кнопкой питания и USB-портами (обращена к +Z)
  group.add(makeBox(width - 0.016, height - 0.03, 0.012, materials.darkSlateMetal, 0, 0.01 + (height - 0.01) / 2, depth / 2 + 0.004, false));
  group.add(makeBox(width - 0.044, 0.18, 0.008, materials.rubberMat, 0, 0.13, depth / 2 + 0.009, false));
  // Декоративные горизонтальные рёбра вентиляции
  for (let i = 0; i < 6; i += 1) {
    group.add(makeBox(width - 0.056, 0.007, 0.006, materials.darkSlateMetal, 0, 0.065 + i * 0.026, depth / 2 + 0.012, false));
  }
  // Верхняя полоса интерфейсов с кнопкой питания и LED
  group.add(makeBox(0.006, 0.32, 0.01, materials.brushedSteel, -width / 2 + 0.014, 0.185, depth / 2 + 0.008, false));
  group.add(makeCylinder(0.011, 0.011, 0.006, 12, materials.statusLedBlue, 0.04, 0.315, depth / 2 + 0.011, false));
  group.children[group.children.length - 1].rotation.x = Math.PI / 2;
  group.add(makeBox(0.016, 0.006, 0.006, materials.brushedSteel, -0.02, 0.315, depth / 2 + 0.011, false));
  group.add(makeBox(0.016, 0.006, 0.006, materials.brushedSteel, 0.004, 0.315, depth / 2 + 0.011, false));

  // Боковая рамка сервисной крышки
  group.add(makeBox(0.006, height - 0.06, depth - 0.06, materials.lightGrayMetal, -width / 2 - 0.002, 0.185, 0, false));

  group.position.set(x, y, z);
  tagFurnitureHierarchy(group, {
    type: 'computer',
    id: 'SystemUnit',
    label: 'Системный блок',
    interactive: true,
  });
  return group;
}

/**
 * 3. Реалистичная клавиатура с раскладкой клавиш и эргономичная мышь на коврике.
 */
function createKeyboardAndMouse(materials, x, y, z) {
  const group = new THREE.Group();

  // Большой коврик под клавиатуру и мышь с тонкой окантовкой
  group.add(makeBox(0.72, 0.004, 0.25, materials.rubberMat, 0.08, 0.002, 0, false));
  group.add(makeBox(0.724, 0.002, 0.254, materials.darkSlateMetal, 0.08, 0.001, 0, false));

  // Полноразмерная клавиатура на алюминиевом основании с наклонными ножками
  const kbGroup = new THREE.Group();
  kbGroup.position.set(-0.04, 0.004, 0.005);
  kbGroup.rotation.x = 0.07;

  // Задние выдвижные ножки и нижняя алюминиевая рама
  kbGroup.add(makeBox(0.02, 0.01, 0.025, materials.charcoalPlastic, -0.18, 0.005, -0.055, false));
  kbGroup.add(makeBox(0.02, 0.01, 0.025, materials.charcoalPlastic, 0.18, 0.005, -0.055, false));
  kbGroup.add(makeBox(0.435, 0.012, 0.148, materials.brushedSteel, 0, 0.01, 0, false));
  // Углублённая ванночка и массив клавиш с детализированной текстурой
  kbGroup.add(makeBox(0.422, 0.006, 0.136, materials.charcoalPlastic, 0, 0.016, 0, false));
  kbGroup.add(makeBox(0.414, 0.006, 0.128, materials.keyboardKeys, 0, 0.02, 0, false));
  group.add(kbGroup);

  // Эргономичная мышь справа от клавиатуры
  const mouseGroup = new THREE.Group();
  mouseGroup.position.set(0.31, 0.004, 0.015);

  // Нижнее скользящее основание
  mouseGroup.add(makeBox(0.06, 0.008, 0.106, materials.darkSlateMetal, 0, 0.004, 0, false));
  // Основной изогнутый корпус и спинка под ладонь
  mouseGroup.add(makeBox(0.058, 0.016, 0.098, materials.charcoalPlastic, 0, 0.014, 0.002, false));
  mouseGroup.add(makeBox(0.05, 0.012, 0.054, materials.charcoalPlastic, 0, 0.025, 0.016, false));
  // Раздельные левая и правая кнопки мыши (вперёд к монитору -Z)
  mouseGroup.add(makeBox(0.025, 0.006, 0.044, materials.darkSlateMetal, -0.015, 0.023, -0.028, false));
  mouseGroup.add(makeBox(0.025, 0.006, 0.044, materials.darkSlateMetal, 0.015, 0.023, -0.028, false));
  // Колесо прокрутки с металлическим ободом и кнопка DPI
  const wheel = makeCylinder(0.009, 0.009, 0.007, 12, materials.brushedSteel, 0, 0.025, -0.028, false);
  wheel.rotation.z = Math.PI / 2;
  mouseGroup.add(wheel);
  mouseGroup.add(makeBox(0.007, 0.004, 0.01, materials.accentBlue, 0, 0.026, -0.01, false));
  // Боковая прорезиненная накладка под большой палец
  mouseGroup.add(makeBox(0.006, 0.012, 0.062, materials.rubberMat, -0.03, 0.013, 0.005, false));

  group.add(mouseGroup);

  group.position.set(x, y, z);
  tagFurnitureHierarchy(group, {
    type: 'keyboard',
    id: 'Keyboard',
    label: 'Клавиатура и мышь',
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
  gunGroup.name = 'BarcodeScannerGun';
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
  const {group: serviceCounter, worktopY} = createServiceCounter(materials, -1.6, -0.65);
  rootGroup.add(serviceCounter);

  // Оборудование на стойке обслуживания (полностью в свободной зоне столешницы без пересечения с полкой)
  rootGroup.add(createComputerMonitor(materials, -1.56, worktopY, -0.66));
  rootGroup.add(createSystemUnit(materials, -1.02, worktopY, -0.62));
  rootGroup.add(createKeyboardAndMouse(materials, -1.56, worktopY, -0.37));
  rootGroup.add(createLabelPrinter(materials, -2.42, worktopY, -0.58));
  rootGroup.add(createBarcodeScanner(materials, -0.68, worktopY, -0.52));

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
 * Разрешает столкновение окружности (игрок или будущий посетитель) со всей мебелью в плоскости XZ.
 * @param {{ x: number, z: number }} pos
 * @param {number} [radius=0.35]
 * @returns {boolean} true, если было столкновение и позиция скорректирована.
 */
export function resolvePointFurnitureCollision(pos, radius = 0.35) {
  let collided = false;

  for (let pass = 0; pass < 2; pass += 1) {
    for (const box of furnitureState.colliders) {
      const closestX = Math.min(box.maxX, Math.max(box.minX, pos.x));
      const closestZ = Math.min(box.maxZ, Math.max(box.minZ, pos.z));
      const dx = pos.x - closestX;
      const dz = pos.z - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq >= radius * radius) {
        continue;
      }

      collided = true;

      if (distSq > 1e-8) {
        const dist = Math.sqrt(distSq);
        const push = radius - dist;
        pos.x += (dx / dist) * push;
        pos.z += (dz / dist) * push;
      } else {
        const distLeft = Math.abs(pos.x - box.minX);
        const distRight = Math.abs(box.maxX - pos.x);
        const distTop = Math.abs(pos.z - box.minZ);
        const distBottom = Math.abs(box.maxZ - pos.z);
        const minDist = Math.min(distLeft, distRight, distTop, distBottom);

        if (minDist === distLeft) {
          pos.x = box.minX - radius;
        } else if (minDist === distRight) {
          pos.x = box.maxX + radius;
        } else if (minDist === distTop) {
          pos.z = box.minZ - radius;
        } else {
          pos.z = box.maxZ + radius;
        }
      }
    }
  }

  return collided;
}

/**
 * Проверяет, пересекает ли окружность заданного радиуса (игрок/посетитель) мебель.
 * @param {number} x
 * @param {number} z
 * @param {number} [radius=0.35]
 * @returns {boolean}
 */
export function isPointBlockedByFurniture(x, z, radius = 0.35) {
  for (const box of furnitureState.colliders) {
    const closestX = Math.min(box.maxX, Math.max(box.minX, x));
    const closestZ = Math.min(box.maxZ, Math.max(box.minZ, z));
    const dx = x - closestX;
    const dz = z - closestZ;
    if (dx * dx + dz * dz < radius * radius) {
      return true;
    }
  }
  return false;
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
