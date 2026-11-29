/**
 * Parcel Point Simulator — модуль 3D-сцены помещения пункта выдачи (js/core/scene.js).
 * Создаёт просторный современный интерьер в стиле минимализма, камеру от первого лица,
 * естественное и искусственное освещение, а также управляет циклом рендеринга.
 */

import * as THREE from 'three';
import {
  initRenderer,
  onRendererResize,
  renderFrame,
  resizeRenderer,
  disposeRenderer,
} from './renderer.js';

const ROOM_DIMENSIONS = Object.freeze({
  width: 10,
  depth: 8,
  height: 3.4,
  wallThickness: 0.18,
});

const DEFAULT_RENDER_DISTANCE = 60;

/**
 * Состояние активной 3D-сцены и цикла рендеринга.
 */
const sceneState = {
  initialized: false,
  running: false,
  scene: null,
  camera: null,
  roomGroup: null,
  rendererController: null,
  unsubscribeResize: null,
  rafId: 0,
  disposables: {
    geometries: [],
    materials: [],
    textures: [],
  },
};

/**
 * Регистрирует геометрию для последующего освобождения памяти.
 * @template {THREE.BufferGeometry} T
 * @param {T} geometry
 * @returns {T}
 */
function trackGeometry(geometry) {
  sceneState.disposables.geometries.push(geometry);
  return geometry;
}

/**
 * Регистрирует материал для последующего освобождения памяти.
 * @template {THREE.Material} T
 * @param {T} material
 * @returns {T}
 */
function trackMaterial(material) {
  sceneState.disposables.materials.push(material);
  return material;
}

/**
 * Регистрирует текстуру для последующего освобождения памяти.
 * @template {THREE.Texture} T
 * @param {T} texture
 * @returns {T}
 */
function trackTexture(texture) {
  sceneState.disposables.textures.push(texture);
  return texture;
}

/**
 * Создаёт процедурную текстуру светлого матового керамогранита для пола.
 * @returns {THREE.CanvasTexture}
 */
function createMatteFloorTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;

  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#e7ebef';
    ctx.fillRect(0, 0, size, size);

    // Деликатная матовая вариация поверхности плитки
    ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.fillRect(3, 3, size - 6, size - 6);

    // Тонкие межплиточные швы
    ctx.strokeStyle = '#cfd6de';
    ctx.lineWidth = 3;
    ctx.strokeRect(0, 0, size, size);
  }

  const texture = trackTexture(new THREE.CanvasTexture(canvas));
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(12, 10);
  texture.anisotropy = 4;

  return texture;
}

/**
 * Создаёт прямоугольный блок с заданными размерами, позицией и параметрами теней.
 * @param {number} width
 * @param {number} height
 * @param {number} depth
 * @param {THREE.Material} material
 * @param {[number, number, number]} position
 * @param {{ castShadow?: boolean, receiveShadow?: boolean }} [shadowOptions]
 * @returns {THREE.Mesh}
 */
function createBoxMesh(
  width,
  height,
  depth,
  material,
  position,
  shadowOptions = {},
) {
  const geometry = trackGeometry(new THREE.BoxGeometry(width, height, depth));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(position[0], position[1], position[2]);
  mesh.castShadow = Boolean(shadowOptions.castShadow);
  mesh.receiveShadow = shadowOptions.receiveShadow !== false;
  return mesh;
}

/**
 * Создаёт большое современное окно с алюминиевой рамой и импостами в проёме стены.
 * @param {object} config
 * @param {'x' | 'z'} config.axis - Направление ширины окна.
 * @param {number} config.width - Ширина проёма.
 * @param {number} config.height - Высота проёма.
 * @param {[number, number, number]} config.center - Центр оконного проёма.
 * @param {number} [config.panels=3] - Количество стеклянных секций.
 * @param {THREE.Material} config.frameMaterial
 * @param {THREE.Material} config.glassMaterial
 * @returns {THREE.Group}
 */
function createWindowAssembly({
  axis,
  width,
  height,
  center,
  panels = 3,
  frameMaterial,
  glassMaterial,
}) {
  const group = new THREE.Group();
  const frameThickness = 0.06;
  const frameDepth = 0.12;
  const isAlongX = axis === 'x';

  const makePart = (spanW, partH, spanD, localAlong, localY, localNormal, castShadow = true) => {
    const w = isAlongX ? spanW : spanD;
    const d = isAlongX ? spanD : spanW;
    const x = center[0] + (isAlongX ? localAlong : localNormal);
    const y = center[1] + localY;
    const z = center[2] + (isAlongX ? localNormal : localAlong);

    return createBoxMesh(w, partH, d, frameMaterial, [x, y, z], {
      castShadow,
      receiveShadow: true,
    });
  };

  // Верхняя и нижняя рама + внутренний подоконник
  group.add(makePart(width, frameThickness, frameDepth, 0, height / 2 - frameThickness / 2, 0));
  group.add(makePart(width, frameThickness, frameDepth, 0, -height / 2 + frameThickness / 2, 0));
  group.add(makePart(width + 0.04, 0.035, 0.22, 0, -height / 2 + 0.0175, 0.04));

  // Боковые рамы и вертикальные импосты
  const innerHeight = height - frameThickness * 2;
  for (let i = 0; i <= panels; i += 1) {
    const offset = -width / 2 + (width / panels) * i;
    const mullionWidth = i === 0 || i === panels ? frameThickness : 0.045;
    group.add(makePart(mullionWidth, innerHeight, frameDepth * 0.9, offset, 0, 0));
  }

  // Стеклопакет
  const glassW = isAlongX ? width - frameThickness : 0.018;
  const glassD = isAlongX ? 0.018 : width - frameThickness;
  const glassMesh = createBoxMesh(
    glassW,
    innerHeight,
    glassD,
    glassMaterial,
    [center[0], center[1], center[2]],
    {castShadow: false, receiveShadow: false},
  );
  group.add(glassMesh);

  return group;
}

/**
 * Создаёт современную стеклянную входную дверь с фрамугой и ручкой.
 * @param {object} config
 * @param {number} config.centerX
 * @param {number} config.wallZ
 * @param {THREE.Material} config.frameMaterial
 * @param {THREE.Material} config.glassMaterial
 * @param {THREE.Material} config.metalMaterial
 * @returns {THREE.Group}
 */
function createEntranceDoor({
  centerX,
  wallZ,
  frameMaterial,
  glassMaterial,
  metalMaterial,
}) {
  const group = new THREE.Group();
  const totalWidth = 1.4;
  const totalHeight = 2.95;
  const doorLeafHeight = 2.38;
  const frameSize = 0.065;
  const frameDepth = 0.14;

  // Левый, правый, верхний профиль дверного блока и горизонтальная перемычка фрамуги
  group.add(
    createBoxMesh(frameSize, totalHeight, frameDepth, frameMaterial, [
      centerX - totalWidth / 2 + frameSize / 2,
      totalHeight / 2,
      wallZ,
    ], {castShadow: true}),
  );
  group.add(
    createBoxMesh(frameSize, totalHeight, frameDepth, frameMaterial, [
      centerX + totalWidth / 2 - frameSize / 2,
      totalHeight / 2,
      wallZ,
    ], {castShadow: true}),
  );
  group.add(
    createBoxMesh(totalWidth, frameSize, frameDepth, frameMaterial, [
      centerX,
      totalHeight - frameSize / 2,
      wallZ,
    ], {castShadow: true}),
  );
  group.add(
    createBoxMesh(totalWidth - frameSize * 2, frameSize, frameDepth, frameMaterial, [
      centerX,
      doorLeafHeight + frameSize / 2,
      wallZ,
    ], {castShadow: true}),
  );

  // Металлический порог
  group.add(
    createBoxMesh(totalWidth, 0.02, 0.22, metalMaterial, [centerX, 0.01, wallZ], {
      castShadow: false,
      receiveShadow: true,
    }),
  );

  // Фрамуга над дверью
  const transomHeight = totalHeight - doorLeafHeight - frameSize * 2;
  group.add(
    createBoxMesh(
      totalWidth - frameSize * 2,
      transomHeight,
      0.018,
      glassMaterial,
      [centerX, doorLeafHeight + frameSize + transomHeight / 2, wallZ],
      {castShadow: false, receiveShadow: false},
    ),
  );

  // Стеклянное дверное полотно в алюминиевой обвязке на шарнире справа (EntranceDoorLeafPivot)
  const leafWidth = totalWidth - frameSize * 2 - 0.02;
  const leafZ = wallZ + 0.01;
  const stileWidth = 0.06;
  const topRailHeight = 0.07;
  const bottomRailHeight = 0.12;
  const hingeX = centerX + leafWidth / 2;

  const doorLeafPivot = new THREE.Group();
  doorLeafPivot.name = 'EntranceDoorLeafPivot';
  doorLeafPivot.position.set(hingeX, 0, leafZ);
  doorLeafPivot.userData.defaultAngle = 0;

  doorLeafPivot.add(
    createBoxMesh(stileWidth, doorLeafHeight - 0.02, 0.05, frameMaterial, [
      -leafWidth + stileWidth / 2,
      doorLeafHeight / 2 + 0.01,
      0,
    ], {castShadow: true}),
  );
  doorLeafPivot.add(
    createBoxMesh(stileWidth, doorLeafHeight - 0.02, 0.05, frameMaterial, [
      -stileWidth / 2,
      doorLeafHeight / 2 + 0.01,
      0,
    ], {castShadow: true}),
  );
  doorLeafPivot.add(
    createBoxMesh(leafWidth - stileWidth * 2, topRailHeight, 0.05, frameMaterial, [
      -leafWidth / 2,
      doorLeafHeight - topRailHeight / 2,
      0,
    ], {castShadow: true}),
  );
  doorLeafPivot.add(
    createBoxMesh(leafWidth - stileWidth * 2, bottomRailHeight, 0.05, frameMaterial, [
      -leafWidth / 2,
      bottomRailHeight / 2 + 0.01,
      0,
    ], {castShadow: true}),
  );

  const leafGlassHeight = doorLeafHeight - topRailHeight - bottomRailHeight - 0.01;
  doorLeafPivot.add(
    createBoxMesh(
      leafWidth - stileWidth * 2,
      leafGlassHeight,
      0.016,
      glassMaterial,
      [-leafWidth / 2, bottomRailHeight + 0.01 + leafGlassHeight / 2, 0],
      {castShadow: false, receiveShadow: false},
    ),
  );

  // Вертикальная ручка из матовой нержавеющей стали (с внутренней и внешней стороны)
  const handleLocalX = -leafWidth + 0.14;
  for (const side of [-1, 1]) {
    const barZ = side * 0.075;
    doorLeafPivot.add(
      createBoxMesh(0.024, 0.65, 0.024, metalMaterial, [handleLocalX, 1.12, barZ], {
        castShadow: true,
      }),
    );
    doorLeafPivot.add(
      createBoxMesh(0.02, 0.02, 0.055, metalMaterial, [handleLocalX, 1.38, side * 0.045], {
        castShadow: false,
      }),
    );
    doorLeafPivot.add(
      createBoxMesh(0.02, 0.02, 0.055, metalMaterial, [handleLocalX, 0.86, side * 0.045], {
        castShadow: false,
      }),
    );
  }

  group.add(doorLeafPivot);

  return group;
}

/**
 * Создаёт архитектуру помещения пункта выдачи (пол, стены, потолок, окна, входную дверь, светильники).
 * @returns {THREE.Group}
 */
export function createParcelPointRoom() {
  const {width, depth, height, wallThickness} = ROOM_DIMENSIONS;
  const halfW = width / 2;
  const halfD = depth / 2;
  const roomGroup = new THREE.Group();
  roomGroup.name = 'ParcelPointRoom';

  // Материалы интерьера (современный светлый минимализм)
  const floorTexture = createMatteFloorTexture();
  const floorMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({
      map: floorTexture,
      color: 0xf8fafc,
      roughness: 0.88,
      metalness: 0.04,
    }),
  );

  const wallMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xf3f5f8,
      roughness: 0.92,
      metalness: 0.02,
    }),
  );

  const ceilingMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.94,
      metalness: 0.0,
    }),
  );

  const baseboardMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.72,
      metalness: 0.08,
    }),
  );

  const windowFrameMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.42,
      metalness: 0.55,
    }),
  );

  const brushedMetalMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xd1d5db,
      roughness: 0.3,
      metalness: 0.85,
    }),
  );

  const glassMaterial = trackMaterial(
    new THREE.MeshPhysicalMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.24,
      roughness: 0.08,
      metalness: 0.05,
      reflectivity: 0.65,
      depthWrite: false,
    }),
  );

  const fixtureFrameMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.45,
      metalness: 0.45,
    }),
  );

  const ledPanelMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xf8fafc,
      emissiveIntensity: 0.95,
      roughness: 0.35,
      metalness: 0.0,
    }),
  );

  const exteriorGroundMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xd8dee6,
      roughness: 0.95,
      metalness: 0.0,
    }),
  );

  // 1. Светлый матовый пол
  const floorGeo = trackGeometry(new THREE.PlaneGeometry(width, depth));
  const floorMesh = new THREE.Mesh(floorGeo, floorMaterial);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.receiveShadow = true;
  roomGroup.add(floorMesh);

  // Наружная площадка перед витринами и входом (чтобы за окнами была дневная перспектива)
  const exteriorGroundGeo = trackGeometry(new THREE.PlaneGeometry(28, 20));
  const exteriorGround = new THREE.Mesh(exteriorGroundGeo, exteriorGroundMaterial);
  exteriorGround.rotation.x = -Math.PI / 2;
  exteriorGround.position.set(-2, -0.015, -10);
  exteriorGround.receiveShadow = true;
  roomGroup.add(exteriorGround);

  // 2. Потолок
  const ceilingGeo = trackGeometry(new THREE.PlaneGeometry(width, depth));
  const ceilingMesh = new THREE.Mesh(ceilingGeo, ceilingMaterial);
  ceilingMesh.rotation.x = Math.PI / 2;
  ceilingMesh.position.y = height;
  ceilingMesh.receiveShadow = true;
  roomGroup.add(ceilingMesh);

  // 3. Задняя и правая глухие стены
  roomGroup.add(
    createBoxMesh(width + wallThickness * 2, height, wallThickness, wallMaterial, [
      0,
      height / 2,
      halfD + wallThickness / 2,
    ]),
  );
  roomGroup.add(
    createBoxMesh(wallThickness, height, depth, wallMaterial, [
      halfW + wallThickness / 2,
      height / 2,
      0,
    ]),
  );

  // 4. Левая стена с большим панорамным окном (z от -2.6 до +1.0, y от 0.55 до 2.95)
  const leftWallX = -halfW - wallThickness / 2;
  roomGroup.add(
    createBoxMesh(wallThickness, height, 3.0, wallMaterial, [leftWallX, height / 2, 2.5]),
  );
  roomGroup.add(
    createBoxMesh(wallThickness, height, 1.4, wallMaterial, [leftWallX, height / 2, -3.3]),
  );
  roomGroup.add(
    createBoxMesh(wallThickness, 0.55, 3.6, wallMaterial, [leftWallX, 0.275, -0.8]),
  );
  roomGroup.add(
    createBoxMesh(wallThickness, height - 2.95, 3.6, wallMaterial, [
      leftWallX,
      2.95 + (height - 2.95) / 2,
      -0.8,
    ]),
  );
  roomGroup.add(
    createWindowAssembly({
      axis: 'z',
      width: 3.6,
      height: 2.4,
      center: [-halfW - 0.04, 1.75, -0.8],
      panels: 2,
      frameMaterial: windowFrameMaterial,
      glassMaterial,
    }),
  );

  // 5. Передняя фасадная стена (z = -4.0) с большим витринным окном и стеклянной входной дверью
  const frontWallZ = -halfD - wallThickness / 2;
  // Левый простенок (-5.0 .. -4.4)
  roomGroup.add(
    createBoxMesh(0.6 + wallThickness, height, wallThickness, wallMaterial, [
      -4.7 - wallThickness / 2,
      height / 2,
      frontWallZ,
    ]),
  );
  // Проём витринного окна (-4.4 .. +0.8, ширина 5.2, y: 0.45 .. 2.95)
  roomGroup.add(
    createBoxMesh(5.2, 0.45, wallThickness, wallMaterial, [-1.8, 0.225, frontWallZ]),
  );
  roomGroup.add(
    createBoxMesh(5.2, height - 2.95, wallThickness, wallMaterial, [
      -1.8,
      2.95 + (height - 2.95) / 2,
      frontWallZ,
    ]),
  );
  roomGroup.add(
    createWindowAssembly({
      axis: 'x',
      width: 5.2,
      height: 2.5,
      center: [-1.8, 1.7, -halfD - 0.04],
      panels: 3,
      frameMaterial: windowFrameMaterial,
      glassMaterial,
    }),
  );

  // Межоконный/междверной простенок (+0.8 .. +1.3)
  roomGroup.add(
    createBoxMesh(0.5, height, wallThickness, wallMaterial, [1.05, height / 2, frontWallZ]),
  );

  // Проём входной двери (+1.3 .. +2.7, ширина 1.4, высота 2.95)
  roomGroup.add(
    createBoxMesh(1.4, height - 2.95, wallThickness, wallMaterial, [
      2.0,
      2.95 + (height - 2.95) / 2,
      frontWallZ,
    ]),
  );
  roomGroup.add(
    createEntranceDoor({
      centerX: 2.0,
      wallZ: -halfD - 0.04,
      frameMaterial: windowFrameMaterial,
      glassMaterial,
      metalMaterial: brushedMetalMaterial,
    }),
  );

  // Правый фасадный простенок (+2.7 .. +5.0)
  roomGroup.add(
    createBoxMesh(2.3 + wallThickness, height, wallThickness, wallMaterial, [
      3.85 + wallThickness / 2,
      height / 2,
      frontWallZ,
    ]),
  );

  // 6. Плинтусы по периметру помещения (с разрывом на входную дверь)
  const baseboardH = 0.09;
  const baseboardT = 0.025;
  const baseboardY = baseboardH / 2;

  roomGroup.add(
    createBoxMesh(width, baseboardH, baseboardT, baseboardMaterial, [
      0,
      baseboardY,
      halfD - baseboardT / 2,
    ], {castShadow: false}),
  );
  roomGroup.add(
    createBoxMesh(baseboardT, baseboardH, depth, baseboardMaterial, [
      halfW - baseboardT / 2,
      baseboardY,
      0,
    ], {castShadow: false}),
  );
  roomGroup.add(
    createBoxMesh(baseboardT, baseboardH, depth, baseboardMaterial, [
      -halfW + baseboardT / 2,
      baseboardY,
      0,
    ], {castShadow: false}),
  );
  roomGroup.add(
    createBoxMesh(6.3, baseboardH, baseboardT, baseboardMaterial, [
      -1.85,
      baseboardY,
      -halfD + baseboardT / 2,
    ], {castShadow: false}),
  );
  roomGroup.add(
    createBoxMesh(2.3, baseboardH, baseboardT, baseboardMaterial, [
      3.85,
      baseboardY,
      -halfD + baseboardT / 2,
    ], {castShadow: false}),
  );

  // 7. Потолочные светодиодные светильники (искусственное освещение)
  const fixtureXPositions = [-2.4, 2.4];
  const fixtureZPositions = [-2.1, 0.2, 2.5];

  for (const fx of fixtureXPositions) {
    for (const fz of fixtureZPositions) {
      roomGroup.add(
        createBoxMesh(1.5, 0.03, 0.42, fixtureFrameMaterial, [fx, height - 0.015, fz], {
          castShadow: false,
          receiveShadow: false,
        }),
      );
      roomGroup.add(
        createBoxMesh(1.42, 0.018, 0.34, ledPanelMaterial, [fx, height - 0.025, fz], {
          castShadow: false,
          receiveShadow: false,
        }),
      );
    }
  }

  return roomGroup;
}

/**
 * Создаёт естественное (из окон) и искусственное (от потолочных панелей) освещение помещения.
 * @returns {THREE.Group}
 */
function createRoomLighting() {
  const lightingGroup = new THREE.Group();
  lightingGroup.name = 'ParcelPointLighting';

  // Естественное рассеянное освещение (небо + отражение от светлого пола)
  const hemiLight = new THREE.HemisphereLight(0xf0f7ff, 0xdbe2ea, 0.95);
  hemiLight.position.set(0, ROOM_DIMENSIONS.height, 0);
  lightingGroup.add(hemiLight);

  // Естественный дневной свет через большие окна и входную стеклянную дверь
  const sunLight = new THREE.DirectionalLight(0xfff8eb, 1.35);
  sunLight.position.set(-8.5, 8.2, -10.5);
  sunLight.target.position.set(0.8, 0.0, 0.6);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 28;
  sunLight.shadow.camera.left = -8;
  sunLight.shadow.camera.right = 8;
  sunLight.shadow.camera.top = 7;
  sunLight.shadow.camera.bottom = -7;
  sunLight.shadow.bias = -0.0006;
  lightingGroup.add(sunLight);
  lightingGroup.add(sunLight.target);

  // Мягкое искусственное потолочное освещение (оптимально по производительности для Android)
  const ceilingLightPositions = [
    [-2.4, 3.05, 0.2],
    [2.4, 3.05, 0.2],
  ];

  for (const [lx, ly, lz] of ceilingLightPositions) {
    const pointLight = new THREE.PointLight(0xfffdf7, 7.5, 14, 2);
    pointLight.position.set(lx, ly, lz);
    pointLight.castShadow = false;
    lightingGroup.add(pointLight);
  }

  return lightingGroup;
}

/**
 * Обновляет параметры камеры от первого лица под актуальные пропорции экрана Android.
 * @param {THREE.PerspectiveCamera} camera
 * @param {{ width: number, height: number, aspect: number }} size
 */
function updateCameraViewport(camera, size) {
  const aspect = size.aspect > 0 ? size.aspect : 1;
  camera.aspect = aspect;
  // На вертикальных смартфонах увеличиваем вертикальный FOV, чтобы интерьер оставался просторным
  camera.fov = aspect < 1 ? 72 : 60;
  camera.updateProjectionMatrix();
}

/**
 * Останавливает цикл рендеринга requestAnimationFrame.
 */
export function stopSceneLoop() {
  sceneState.running = false;
  if (sceneState.rafId) {
    cancelAnimationFrame(sceneState.rafId);
    sceneState.rafId = 0;
  }
}

/**
 * Запускает цикл рендеринга через requestAnimationFrame.
 */
export function startSceneLoop() {
  if (!sceneState.initialized || !sceneState.scene || !sceneState.camera) {
    return;
  }

  if (sceneState.running) {
    return;
  }

  resizeRenderer();
  sceneState.running = true;

  const tick = () => {
    if (!sceneState.running) {
      return;
    }

    renderFrame(sceneState.scene, sceneState.camera);
    sceneState.rafId = requestAnimationFrame(tick);
  };

  sceneState.rafId = requestAnimationFrame(tick);
}

/**
 * Обновляет дальность прорисовки камеры (синхронизация с настройкой #input-render-distance).
 * @param {number} renderDistance
 */
export function setSceneRenderDistance(renderDistance) {
  if (!sceneState.camera || !Number.isFinite(renderDistance) || renderDistance <= 0) {
    return;
  }

  sceneState.camera.far = Math.max(20, renderDistance);
  sceneState.camera.updateProjectionMatrix();
}

/**
 * Освобождает ресурсы 3D-сцены, геометрию, материалы, текстуры и останавливает цикл рендеринга.
 * @param {{ disposeWebGL?: boolean }} [options]
 */
export function disposeScene(options = {}) {
  stopSceneLoop();

  if (sceneState.unsubscribeResize) {
    sceneState.unsubscribeResize();
    sceneState.unsubscribeResize = null;
  }

  for (const geometry of sceneState.disposables.geometries) {
    geometry.dispose();
  }
  for (const material of sceneState.disposables.materials) {
    material.dispose();
  }
  for (const texture of sceneState.disposables.textures) {
    texture.dispose();
  }

  sceneState.disposables.geometries.length = 0;
  sceneState.disposables.materials.length = 0;
  sceneState.disposables.textures.length = 0;

  if (sceneState.scene) {
    sceneState.scene.clear();
  }

  if (options.disposeWebGL) {
    disposeRenderer();
    sceneState.rendererController = null;
  }

  sceneState.scene = null;
  sceneState.camera = null;
  sceneState.roomGroup = null;
  sceneState.initialized = false;
}

/**
 * Возвращает текущее состояние 3D-сцены для интеграции с другими модулями.
 */
export function getSceneState() {
  return sceneState;
}

/**
 * Инициализирует 3D-сцену помещения пункта выдачи, камеру от первого лица и подключает renderer.js.
 *
 * @param {object} [options]
 * @param {HTMLElement | string} [options.container='canvas-container']
 * @param {'low' | 'medium' | 'high'} [options.graphicsQuality='medium']
 * @param {number} [options.renderDistance=60]
 * @param {boolean} [options.autoStart=true]
 * @param {boolean} [options.forceRecreate=false]
 * @returns {{
 *   scene: THREE.Scene,
 *   camera: THREE.PerspectiveCamera,
 *   room: THREE.Group,
 *   rendererController: ReturnType<typeof initRenderer>,
 *   start: typeof startSceneLoop,
 *   stop: typeof stopSceneLoop,
 *   setRenderDistance: typeof setSceneRenderDistance,
 *   dispose: typeof disposeScene,
 * }}
 */
export function initScene(options = {}) {
  const {
    container = 'canvas-container',
    graphicsQuality = 'medium',
    renderDistance = DEFAULT_RENDER_DISTANCE,
    autoStart = true,
    forceRecreate = false,
  } = options;

  if (sceneState.initialized && !forceRecreate) {
    setSceneRenderDistance(renderDistance);
    sceneState.rendererController?.setQuality(graphicsQuality);
    resizeRenderer();

    if (autoStart) {
      startSceneLoop();
    }

    return {
      scene: sceneState.scene,
      camera: sceneState.camera,
      room: sceneState.roomGroup,
      rendererController: sceneState.rendererController,
      start: startSceneLoop,
      stop: stopSceneLoop,
      setRenderDistance: setSceneRenderDistance,
      dispose: disposeScene,
    };
  }

  if (sceneState.initialized && forceRecreate) {
    disposeScene({disposeWebGL: false});
  }

  const rendererController = initRenderer({
    container,
    graphicsQuality,
  });

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xdbeafe);

  const initialSize = rendererController.getSize();
  const initialAspect = initialSize.aspect > 0 ? initialSize.aspect : 1;
  const camera = new THREE.PerspectiveCamera(
    initialAspect < 1 ? 72 : 60,
    initialAspect,
    0.1,
    Math.max(20, renderDistance),
  );

  // Начальная позиция от первого лица внутри помещения с обзором интерьера, окон и входа
  camera.position.set(2.55, 1.65, 2.55);
  camera.lookAt(-0.45, 1.45, -2.3);

  const roomGroup = createParcelPointRoom();
  const lightingGroup = createRoomLighting();

  scene.add(roomGroup);
  scene.add(lightingGroup);

  sceneState.scene = scene;
  sceneState.camera = camera;
  sceneState.roomGroup = roomGroup;
  sceneState.rendererController = rendererController;
  sceneState.initialized = true;

  sceneState.unsubscribeResize = onRendererResize((size) => {
    updateCameraViewport(camera, size);
  });

  if (autoStart) {
    startSceneLoop();
  }

  return {
    scene,
    camera,
    room: roomGroup,
    rendererController,
    start: startSceneLoop,
    stop: stopSceneLoop,
    setRenderDistance: setSceneRenderDistance,
    dispose: disposeScene,
  };
}
