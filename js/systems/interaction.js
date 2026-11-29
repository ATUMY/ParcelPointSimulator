/**
 * Parcel Point Simulator — базовая система взаимодействия с объектами (js/systems/interaction.js).
 * Определяет объект в центре взгляда камеры через THREE.Raycaster с проверкой радиуса и препятствий,
 * отображает название и подсказку в HUD и вызывает обработчик взаимодействия по тапу.
 */

import * as THREE from 'three';

const DEFAULT_SELECTED_ELEMENT_ID = 'hud-selected-object';
const DEFAULT_HINT_ELEMENT_ID = 'hud-interaction-hint';
const DEFAULT_INTERACTION_DISTANCE = 2.6;
const MIN_RAYCAST_NEAR = 0.05;
const CENTER_SCREEN_NDC = new THREE.Vector2(0, 0);

/**
 * Карта сопоставления конкретных типов объектов с базовыми категориями механик.
 */
const TYPE_TO_CATEGORY = Object.freeze({
  service_counter: 'service_counter',
  work_surface: 'work_table',
  packing_table: 'work_table',
  computer: 'computer',
  monitor: 'computer',
  keyboard: 'computer',
  label_printer: 'printer',
  printer: 'printer',
  barcode_scanner: 'scanner',
  scanner: 'scanner',
  shelving: 'shelving',
  storage_locker: 'shelving',
  parcel: 'parcel',
  box: 'parcel',
  package: 'parcel',
  shipping_zone: 'shipping_zone',
  shipping_label: 'shipping_label',
});

/**
 * Подсказки взаимодействия по умолчанию для поддерживаемых типов объектов.
 */
const DEFAULT_HINTS_BY_TYPE = Object.freeze({
  service_counter: 'Нажмите на экран, чтобы работать за стойкой',
  work_surface: 'Нажмите на экран, чтобы использовать стол',
  packing_table: 'Нажмите на экран, чтобы использовать стол упаковки',
  computer: 'Нажмите на экран, чтобы открыть компьютер',
  monitor: 'Нажмите на экран, чтобы открыть компьютер',
  keyboard: 'Нажмите на экран, чтобы использовать компьютер',
  label_printer: 'Нажмите на экран, чтобы использовать принтер',
  printer: 'Нажмите на экран, чтобы использовать принтер',
  barcode_scanner: 'Нажмите на экран, чтобы использовать сканер',
  scanner: 'Нажмите на экран, чтобы использовать сканер',
  shelving: 'Нажмите на экран, чтобы осмотреть стеллаж',
  storage_locker: 'Нажмите на экран, чтобы открыть шкафчик',
  parcel: 'Нажмите на экран, чтобы взаимодействовать с посылкой',
  shipping_zone: 'Поставить посылку',
  shipping_label: 'Забрать этикетку',
  default: 'Нажмите на экран для взаимодействия',
});

/**
 * Состояние системы взаимодействия.
 */
const interactionState = {
  initialized: false,
  enabled: true,
  scene: null,
  camera: null,
  selectedElement: null,
  hintElement: null,
  raycaster: new THREE.Raycaster(),
  maxDistance: DEFAULT_INTERACTION_DISTANCE,
  registry: new Map(), // Map<THREE.Object3D, InteractiveEntry>
  entriesById: new Map(), // Map<string, InteractiveEntry>
  handlers: new Map(), // Map<string, (context: object) => void>
  onInteractCallback: null,
  selectedTarget: null, // { entry, hit, distance } | null
  lastRenderedLabel: '',
  lastRenderedHint: '',
};

/**
 * Разрешает DOM-элемент по ссылке или ID.
 * @param {HTMLElement | string | null | undefined} target
 * @param {string} fallbackId
 * @returns {HTMLElement | null}
 */
function resolveElement(target, fallbackId) {
  if (target instanceof HTMLElement) {
    return target;
  }
  if (typeof target === 'string' && target.trim().length > 0) {
    const cleanId = target.startsWith('#') ? target.slice(1) : target;
    const el = document.getElementById(cleanId);
    if (el) {
      return el;
    }
  }
  return document.getElementById(fallbackId);
}

/**
 * Определяет базовую категорию объекта для маршрутизации будущих игровых механик.
 * @param {string} type
 * @returns {string}
 */
export function resolveObjectCategory(type) {
  if (typeof type !== 'string' || !type) {
    return 'generic';
  }
  return TYPE_TO_CATEGORY[type] || type;
}

/**
 * Возвращает текст подсказки по типу объекта.
 * @param {string} type
 * @param {string} [customHint]
 * @returns {string}
 */
function resolveHintText(type, customHint) {
  if (typeof customHint === 'string' && customHint.trim().length > 0) {
    return customHint.trim();
  }
  return DEFAULT_HINTS_BY_TYPE[type] || DEFAULT_HINTS_BY_TYPE.default;
}

/**
 * Проверяет видимость объекта и всех его родителей в иерархии сцены.
 * @param {THREE.Object3D | null} object
 * @returns {boolean}
 */
function isVisibleInHierarchy(object) {
  let current = object;
  while (current) {
    if (current.visible === false) {
      return false;
    }
    current = current.parent;
  }
  return true;
}

/**
 * Проверяет, исключён ли объект (например, переносимый в руках предмет) из проверки взгляда.
 * @param {THREE.Object3D | null} object
 * @returns {boolean}
 */
function isIgnoredInRaycast(object) {
  let current = object;
  while (current) {
    if (current.userData?.ignoreRaycast === true) {
      return true;
    }
    current = current.parent;
  }
  return false;
}

/**
 * Ищет зарегистрированную интерактивную запись вверх по иерархии от попавшего меша.
 * @param {THREE.Object3D | null} hitObject
 * @returns {object | null}
 */
function findInteractiveEntry(hitObject) {
  let current = hitObject;
  while (current) {
    if (interactionState.registry.has(current)) {
      return interactionState.registry.get(current);
    }

    const linkedRoot = current.userData?.interactionRoot || current.userData?.rootGroup;
    if (linkedRoot && interactionState.registry.has(linkedRoot)) {
      return interactionState.registry.get(linkedRoot);
    }

    current = current.parent;
  }

  return null;
}

/**
 * Обновляет текст в #hud-selected-object и #hud-interaction-hint только при реальном изменении.
 * @param {string} label
 * @param {string} hint
 */
function renderInteractionHud(label, hint) {
  const {selectedElement, hintElement} = interactionState;

  if (interactionState.lastRenderedLabel !== label) {
    interactionState.lastRenderedLabel = label;
    if (selectedElement) {
      selectedElement.textContent = label;
    }
  }

  if (interactionState.lastRenderedHint !== hint) {
    interactionState.lastRenderedHint = hint;
    if (hintElement) {
      hintElement.textContent = hint;
    }
  }
}

/**
 * Очищает выбранный объект и скрывает текстовые подсказки в HUD.
 */
export function clearSelectedInteraction() {
  interactionState.selectedTarget = null;
  renderInteractionHud('', '');
}

/**
 * Регистрирует базовые заготовки обработчиков для поддерживаемых категорий объектов.
 */
function registerDefaultCategoryHandlers() {
  const defaultStub = (context) => {
    console.info(
      `[ParcelPoint:Interaction] Взаимодействие: "${context.label}" (тип: ${context.type}, категория: ${context.category}, дистанция: ${context.distance.toFixed(2)} м).`,
    );
  };

  const baseCategories = [
    'service_counter',
    'work_table',
    'computer',
    'printer',
    'scanner',
    'shelving',
    'parcel',
  ];

  for (const category of baseCategories) {
    if (!interactionState.handlers.has(category)) {
      interactionState.handlers.set(category, defaultStub);
    }
  }
}

/**
 * Регистрирует обработчик взаимодействия для конкретного типа или категории объекта.
 * @param {string} typeOrCategory
 * @param {(context: object) => void} handler
 */
export function registerInteractionHandler(typeOrCategory, handler) {
  if (typeof typeOrCategory !== 'string' || !typeOrCategory.trim() || typeof handler !== 'function') {
    return;
  }
  interactionState.handlers.set(typeOrCategory.trim(), handler);
}

/**
 * Удаляет обработчик взаимодействия по типу или категории.
 * @param {string} typeOrCategory
 */
export function unregisterInteractionHandler(typeOrCategory) {
  if (typeof typeOrCategory !== 'string') {
    return;
  }
  interactionState.handlers.delete(typeOrCategory);
}

/**
 * Регистрирует новый интерактивный 3D-объект в системе взаимодействия.
 * Подходит для мебели, оборудования и будущих посылок.
 *
 * @param {THREE.Object3D} object
 * @param {object} [options]
 * @param {string} [options.id]
 * @param {string} [options.type]
 * @param {string} [options.label]
 * @param {string} [options.hint]
 * @param {number} [options.maxDistance]
 * @param {boolean} [options.enabled=true]
 * @param {(context: object) => void} [options.onInteract]
 * @returns {object | null}
 */
export function registerInteractiveObject(object, options = {}) {
  if (!object || !object.isObject3D) {
    console.warn('[ParcelPoint:Interaction] Попытка зарегистрировать некорректный 3D-объект.');
    return null;
  }

  const existing = interactionState.registry.get(object);
  const id = String(
    options.id ||
      object.userData?.interactionId ||
      object.userData?.furnitureId ||
      object.name ||
      `interactive_${interactionState.registry.size + 1}`,
  );
  const type = String(options.type || object.userData?.type || 'generic');
  const category = resolveObjectCategory(type);
  const label = String(options.label || object.userData?.label || object.name || 'Объект');
  const hint = resolveHintText(type, options.hint ?? object.userData?.hint);
  const maxDistance = Number.isFinite(options.maxDistance) && options.maxDistance > 0
    ? options.maxDistance
    : null;
  const enabled = options.enabled !== undefined ? Boolean(options.enabled) : true;
  const onInteract = typeof options.onInteract === 'function'
    ? options.onInteract
    : existing?.onInteract || null;

  const entry = {
    id,
    type,
    category,
    label,
    hint,
    maxDistance,
    enabled,
    object,
    onInteract,
  };

  object.userData.interactive = true;
  object.userData.interactionId = id;
  object.userData.type = type;
  object.userData.label = label;
  object.userData.hint = hint;

  object.traverse((child) => {
    if (child.isMesh) {
      child.userData.interactionRoot = object;
    }
  });

  if (existing && existing.id !== id) {
    interactionState.entriesById.delete(existing.id);
  }

  interactionState.registry.set(object, entry);
  interactionState.entriesById.set(id, entry);

  return entry;
}

/**
 * Массово регистрирует список интерактивных 3D-объектов (например, мебель из furniture.js).
 * @param {THREE.Object3D[]} objects
 * @param {object} [defaultOptions]
 * @returns {number} Количество зарегистрированных объектов.
 */
export function registerInteractiveObjects(objects, defaultOptions = {}) {
  if (!Array.isArray(objects)) {
    return 0;
  }

  let count = 0;
  for (const obj of objects) {
    if (registerInteractiveObject(obj, defaultOptions)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Удаляет интерактивный объект из реестра по ссылке на Object3D или по ID.
 * @param {THREE.Object3D | string} objectOrId
 * @returns {boolean}
 */
export function unregisterInteractiveObject(objectOrId) {
  let entry = null;

  if (typeof objectOrId === 'string') {
    entry = interactionState.entriesById.get(objectOrId) || null;
  } else if (objectOrId && objectOrId.isObject3D) {
    entry = interactionState.registry.get(objectOrId) || null;
  }

  if (!entry) {
    return false;
  }

  interactionState.registry.delete(entry.object);
  interactionState.entriesById.delete(entry.id);

  if (interactionState.selectedTarget?.entry === entry) {
    clearSelectedInteraction();
  }

  return true;
}

/**
 * Обновляет текст, подсказку или активность уже зарегистрированного объекта.
 * @param {THREE.Object3D | string} objectOrId
 * @param {{ label?: string, hint?: string, enabled?: boolean }} [updates]
 * @returns {boolean}
 */
export function updateInteractiveObject(objectOrId, updates = {}) {
  let entry = null;

  if (typeof objectOrId === 'string') {
    entry = interactionState.entriesById.get(objectOrId) || null;
  } else if (objectOrId && objectOrId.isObject3D) {
    entry = interactionState.registry.get(objectOrId) || null;
  }

  if (!entry || !updates || typeof updates !== 'object') {
    return false;
  }

  if (typeof updates.label === 'string') {
    entry.label = updates.label;
    entry.object.userData.label = updates.label;
  }
  if (typeof updates.hint === 'string') {
    entry.hint = updates.hint;
    entry.object.userData.hint = updates.hint;
  }
  if (typeof updates.enabled === 'boolean') {
    entry.enabled = updates.enabled;
  }

  if (interactionState.selectedTarget?.entry === entry) {
    if (!entry.enabled) {
      clearSelectedInteraction();
    } else {
      renderInteractionHud(entry.label, entry.hint);
    }
  }

  return true;
}

/**
 * Очищает все зарегистрированные интерактивные объекты.
 */
export function clearInteractiveObjects() {
  interactionState.registry.clear();
  interactionState.entriesById.clear();
  clearSelectedInteraction();
}

/**
 * Задаёт максимальный радиус взаимодействия в метрах.
 * @param {number} distance
 */
export function setInteractionDistance(distance) {
  if (!Number.isFinite(distance) || distance <= 0) {
    return;
  }
  interactionState.maxDistance = Math.max(0.5, distance);
}

/**
 * Включает или отключает систему взаимодействия (например, на паузе или в меню).
 * @param {boolean} enabled
 */
export function setInteractionEnabled(enabled) {
  interactionState.enabled = Boolean(enabled);
  if (!interactionState.enabled) {
    clearSelectedInteraction();
  }
}

/**
 * Выполняет Raycast из центра взгляда камеры и определяет первый видимый объект без прохождения сквозь стены и препятствия.
 * @returns {{ entry: object, hit: THREE.Intersection, distance: number } | null}
 */
function detectLookTarget() {
  const {scene, camera, raycaster, maxDistance, registry} = interactionState;
  if (!scene || !camera || registry.size === 0) {
    return null;
  }

  camera.updateMatrixWorld();
  raycaster.near = MIN_RAYCAST_NEAR;
  raycaster.far = maxDistance;
  raycaster.setFromCamera(CENTER_SCREEN_NDC, camera);

  // Проверяем всю сцену, чтобы стены, закрытые двери, стёкла и мебель корректно перекрывали луч
  const hits = raycaster.intersectObjects(scene.children, true);

  for (const hit of hits) {
    if (!hit || !hit.object || !hit.object.isMesh) {
      continue;
    }

    if (!isVisibleInHierarchy(hit.object) || isIgnoredInRaycast(hit.object)) {
      continue;
    }

    if (hit.distance > maxDistance) {
      return null;
    }

    const entry = findInteractiveEntry(hit.object);
    if (!entry) {
      // Первое видимое препятствие (стена, пол, потолок, окно или неинтерактивный предмет) блокирует взгляд
      return null;
    }

    if (!entry.enabled) {
      return null;
    }

    if (entry.maxDistance !== null && hit.distance > entry.maxDistance) {
      return null;
    }

    return {
      entry,
      hit,
      distance: hit.distance,
    };
  }

  return null;
}

/**
 * Обновляет выбранный объект под взглядом игрока и текст в HUD.
 * Вызывается в игровом цикле.
 * @returns {object | null}
 */
export function updateInteraction() {
  if (!interactionState.initialized || !interactionState.enabled) {
    clearSelectedInteraction();
    return null;
  }

  const target = detectLookTarget();
  interactionState.selectedTarget = target;

  if (!target) {
    renderInteractionHud('', '');
    return null;
  }

  renderInteractionHud(target.entry.label, target.entry.hint);
  return target;
}

/**
 * Выполняет взаимодействие с текущим выбранным объектом (вызывается по короткому тапу в #touch-camera-zone).
 * @param {object | null} [tapInfo]
 * @returns {object | null} Контекст выполненного взаимодействия или null.
 */
export function interactWithSelectedObject(tapInfo = null) {
  if (!interactionState.initialized || !interactionState.enabled) {
    return null;
  }

  // Актуализируем луч на момент нажатия, чтобы учитывать последнее положение камеры
  const target = updateInteraction();
  if (!target) {
    return null;
  }

  const {entry, hit, distance} = target;
  const context = {
    id: entry.id,
    type: entry.type,
    category: entry.category,
    label: entry.label,
    hint: entry.hint,
    object: entry.object,
    hit,
    distance,
    tapInfo,
  };

  if (typeof entry.onInteract === 'function') {
    entry.onInteract(context);
  }

  const specificHandler = interactionState.handlers.get(entry.type);
  const categoryHandler = interactionState.handlers.get(entry.category);

  if (typeof specificHandler === 'function') {
    specificHandler(context);
  } else if (typeof categoryHandler === 'function') {
    categoryHandler(context);
  }

  if (typeof interactionState.onInteractCallback === 'function') {
    interactionState.onInteractCallback(context);
  }

  if (typeof document !== 'undefined') {
    document.dispatchEvent(
      new CustomEvent('parcelpoint:interaction', {detail: context}),
    );
  }

  return context;
}

/**
 * Возвращает текущий выбранный объект (если есть).
 * @returns {object | null}
 */
export function getSelectedInteraction() {
  return interactionState.selectedTarget;
}

/**
 * Возвращает состояние системы взаимодействия для отладки и интеграции.
 */
export function getInteractionState() {
  return interactionState;
}

/**
 * Полностью освобождает ресурсы и очищает ссылки системы взаимодействия.
 */
export function disposeInteraction() {
  clearSelectedInteraction();
  interactionState.registry.clear();
  interactionState.entriesById.clear();
  interactionState.onInteractCallback = null;
  interactionState.scene = null;
  interactionState.camera = null;
  interactionState.selectedElement = null;
  interactionState.hintElement = null;
  interactionState.initialized = false;
}

/**
 * Инициализирует систему взаимодействия с объектами на базе существующей сцены, камеры и HUD.
 *
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {THREE.Camera} options.camera
 * @param {HTMLElement | string} [options.selectedElement='hud-selected-object']
 * @param {HTMLElement | string} [options.hintElement='hud-interaction-hint']
 * @param {number} [options.maxDistance=2.6]
 * @param {boolean} [options.enabled=true]
 * @param {(context: object) => void} [options.onInteract]
 * @param {boolean} [options.forceRecreate=false]
 * @returns {{
 *   update: typeof updateInteraction,
 *   interact: typeof interactWithSelectedObject,
 *   registerObject: typeof registerInteractiveObject,
 *   registerObjects: typeof registerInteractiveObjects,
 *   unregisterObject: typeof unregisterInteractiveObject,
 *   clearObjects: typeof clearInteractiveObjects,
 *   registerHandler: typeof registerInteractionHandler,
 *   unregisterHandler: typeof unregisterInteractionHandler,
 *   setEnabled: typeof setInteractionEnabled,
 *   setDistance: typeof setInteractionDistance,
 *   getSelected: typeof getSelectedInteraction,
 *   dispose: typeof disposeInteraction,
 * }}
 */
export function initInteraction(options = {}) {
  const {
    scene,
    camera,
    selectedElement = DEFAULT_SELECTED_ELEMENT_ID,
    hintElement = DEFAULT_HINT_ELEMENT_ID,
    maxDistance = DEFAULT_INTERACTION_DISTANCE,
    enabled = true,
    onInteract = null,
    forceRecreate = false,
  } = options;

  if (!scene || !scene.isScene) {
    throw new Error('[ParcelPoint:Interaction] Для инициализации требуется корректная 3D-сцена.');
  }
  if (!camera || !camera.isCamera) {
    throw new Error('[ParcelPoint:Interaction] Для инициализации требуется активная камера.');
  }

  if (interactionState.initialized && forceRecreate) {
    disposeInteraction();
  }

  interactionState.scene = scene;
  interactionState.camera = camera;
  interactionState.selectedElement = resolveElement(selectedElement, DEFAULT_SELECTED_ELEMENT_ID);
  interactionState.hintElement = resolveElement(hintElement, DEFAULT_HINT_ELEMENT_ID);
  interactionState.onInteractCallback = typeof onInteract === 'function' ? onInteract : null;
  interactionState.initialized = true;

  registerDefaultCategoryHandlers();
  setInteractionDistance(maxDistance);
  setInteractionEnabled(enabled);

  return {
    update: updateInteraction,
    interact: interactWithSelectedObject,
    registerObject: registerInteractiveObject,
    registerObjects: registerInteractiveObjects,
    unregisterObject: unregisterInteractiveObject,
    clearObjects: clearInteractiveObjects,
    registerHandler: registerInteractionHandler,
    unregisterHandler: unregisterInteractionHandler,
    setEnabled: setInteractionEnabled,
    setDistance: setInteractionDistance,
    getSelected: getSelectedInteraction,
    dispose: disposeInteraction,
  };
}
