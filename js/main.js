/**
 * Parcel Point Simulator — главный входной модуль приложения (js/main.js).
 * Отвечает за инициализацию DOM-структуры, переключение экранов,
 * экран загрузки с последующим появлением кнопок меню на фоне фото,
 * настройки, паузу, скрытый до касания джойстик, тап по 3D-объектам и запуск 3D-сцены.
 */

import {setRendererQuality} from './core/renderer.js';
import {
  initScene,
  startSceneLoop,
  stopSceneLoop,
  setSceneRenderDistance,
  getSceneState,
} from './core/scene.js';
import {
  initCamera,
  updateCamera,
  setCameraSensitivity,
  setCameraEnabled,
  setCameraRenderDistance,
} from './core/camera.js';
import {
  initPlayer,
  updatePlayer,
  setPlayerMoveInput,
  setPlayerEnabled,
  addPlayerCollider,
  clearPlayerColliders,
} from './core/player.js';
import {
  addFurnitureToScene,
  getInteractiveFurnitureObjects,
  registerFurnitureColliders,
} from './world/furniture.js';
import {
  initInteraction,
  updateInteraction,
  interactWithSelectedObject,
  registerInteractiveObjects,
  registerInteractionHandler,
  getSelectedInteraction,
  setInteractionEnabled,
} from './systems/interaction.js';
import {initOrders} from './systems/orders.js';
import {
  initPacking,
  updatePacking,
  startPackingSession,
  isPackingActive,
  disposePacking,
} from './systems/packing.js';
import {
  initShipping,
  updateShipping,
  pickupSealedParcel,
  canStartNewPacking,
  disposeShipping,
} from './systems/shipping.js';
import {
  initCustomers,
  updateCustomers,
  isCustomerDialogOpen,
  disposeCustomers,
} from './systems/customers.js';
import {initEconomy} from './systems/economy.js';

const SCREEN_IDS = {
  loading: 'loading-screen',
  menu: 'main-menu',
  settings: 'settings-screen',
  gameWorld: 'game-world',
  gameUi: 'game-ui',
  touchControls: 'touch-controls',
  notifications: 'notifications-container',
  dialogs: 'dialogs-container',
};

const REQUIRED_CONTAINER_IDS = [
  'app',
  'game-world',
  'canvas-container',
  'game-ui',
  'touch-controls',
  'main-menu',
  'settings-screen',
  'loading-screen',
];

const MIN_LOADING_DISPLAY_MS = 1800;
const WORLD_TAP_MAX_DISTANCE_PX = 10;
const WORLD_TAP_MAX_DURATION_MS = 280;

/**
 * Состояние и ссылки на существующие DOM-элементы приложения.
 */
const appState = {
  initialized: false,
  currentScreen: 'loading',
  settingsReturnScreen: 'menu',
  paused: false,
  settings: {
    musicVolume: 70,
    sfxVolume: 80,
    cameraSensitivity: 1.0,
    graphicsQuality: 'medium',
    renderDistance: 60,
    fullscreen: false,
    touchSize: 'standard',
  },
  elements: {
    app: null,
    gameWorld: null,
    canvasContainer: null,
    gameUi: null,
    touchControls: null,
    notificationsContainer: null,
    dialogsContainer: null,
    mainMenu: null,
    settingsScreen: null,
    loadingScreen: null,
    loadingBackground: null,
    loadingTitle: null,
    loadingIndicator: null,
    loadingProgressFill: null,
    loadingPercent: null,
    loadingStage: null,
    menuNewGame: null,
    menuContinue: null,
    menuSettings: null,
    settingsBackBtn: null,
    settingsItems: {
      musicVolume: null,
      sfxVolume: null,
      cameraSensitivity: null,
      graphicsQuality: null,
      renderDistance: null,
      fullscreen: null,
      touchControls: null,
    },
    settingsInputs: {
      musicVolume: null,
      musicOutput: null,
      sfxVolume: null,
      sfxOutput: null,
      cameraSensitivity: null,
      cameraOutput: null,
      graphicsQuality: null,
      renderDistance: null,
      renderDistanceOutput: null,
      fullscreen: null,
      touchControls: null,
    },
    hud: {
      time: null,
      balance: null,
      tasks: null,
      selectedObject: null,
      interactionHint: null,
      crosshair: null,
      pauseMenu: null,
      pauseResumeBtn: null,
      pauseSettingsBtn: null,
      pauseExitBtn: null,
    },
    controls: {
      joystickZone: null,
      cameraZone: null,
      actionButtons: null,
      pauseBtn: null,
    },
  },
  threeModule: null,
  sceneController: null,
  cameraController: null,
  playerController: null,
  interactionController: null,
  ordersController: null,
  economyController: null,
  packingController: null,
  shippingController: null,
  customersController: null,
  furnitureGroup: null,
  playerLoopRafId: 0,
  playerLoopLastTime: 0,
  worldTapHandler: null,
};

/**
 * Безопасный поиск элемента по ID с предупреждением при отсутствии.
 * @param {string} id
 * @param {boolean} required
 * @returns {HTMLElement | null}
 */
function getElementSafe(id, required = false) {
  const element = document.getElementById(id);
  if (!element) {
    const logFn = required ? console.error : console.warn;
    logFn(`[ParcelPoint] Элемент #${id} не найден в DOM.`);
  }
  return element;
}

/**
 * Проверяет наличие обязательных базовых контейнеров приложения.
 * @returns {boolean}
 */
function validateRequiredContainers() {
  let allPresent = true;

  for (const id of REQUIRED_CONTAINER_IDS) {
    if (!document.getElementById(id)) {
      console.error(`[ParcelPoint] Отсутствует обязательный контейнер #${id}.`);
      allPresent = false;
    }
  }

  return allPresent;
}

/**
 * Находит и сохраняет ссылки на существующие элементы из index.html.
 */
function collectDomElements() {
  const {elements} = appState;

  elements.app = getElementSafe('app', true);
  elements.gameWorld = getElementSafe(SCREEN_IDS.gameWorld, true);
  elements.canvasContainer = getElementSafe('canvas-container', true);
  elements.gameUi = getElementSafe(SCREEN_IDS.gameUi, true);
  elements.touchControls = getElementSafe(SCREEN_IDS.touchControls, true);
  elements.notificationsContainer = getElementSafe(SCREEN_IDS.notifications);
  elements.dialogsContainer = getElementSafe(SCREEN_IDS.dialogs);
  elements.mainMenu = getElementSafe(SCREEN_IDS.menu, true);
  elements.settingsScreen = getElementSafe(SCREEN_IDS.settings, true);
  elements.loadingScreen = getElementSafe(SCREEN_IDS.loading, true);

  elements.loadingBackground = getElementSafe('loading-background');
  elements.loadingTitle = getElementSafe('loading-title');
  elements.loadingIndicator = getElementSafe('loading-indicator');
  elements.loadingProgressFill = getElementSafe('loading-progress-fill');
  elements.loadingPercent = getElementSafe('loading-percent');
  elements.loadingStage = getElementSafe('loading-stage');

  elements.menuNewGame = getElementSafe('menu-new-game');
  elements.menuContinue = getElementSafe('menu-continue');
  elements.menuSettings = getElementSafe('menu-settings');

  elements.settingsBackBtn = getElementSafe('settings-back-btn');
  elements.settingsItems.musicVolume = getElementSafe('setting-music-volume');
  elements.settingsItems.sfxVolume = getElementSafe('setting-sfx-volume');
  elements.settingsItems.cameraSensitivity = getElementSafe('setting-camera-sensitivity');
  elements.settingsItems.graphicsQuality = getElementSafe('setting-graphics-quality');
  elements.settingsItems.renderDistance = getElementSafe('setting-render-distance');
  elements.settingsItems.fullscreen = getElementSafe('setting-fullscreen');
  elements.settingsItems.touchControls = getElementSafe('setting-touch-controls');

  elements.settingsInputs.musicVolume = getElementSafe('input-music-volume');
  elements.settingsInputs.musicOutput = getElementSafe('output-music-volume');
  elements.settingsInputs.sfxVolume = getElementSafe('input-sfx-volume');
  elements.settingsInputs.sfxOutput = getElementSafe('output-sfx-volume');
  elements.settingsInputs.cameraSensitivity = getElementSafe('input-camera-sensitivity');
  elements.settingsInputs.cameraOutput = getElementSafe('output-camera-sensitivity');
  elements.settingsInputs.graphicsQuality = getElementSafe('input-graphics-quality');
  elements.settingsInputs.renderDistance = getElementSafe('input-render-distance');
  elements.settingsInputs.renderDistanceOutput = getElementSafe('output-render-distance');
  elements.settingsInputs.fullscreen = getElementSafe('input-fullscreen');
  elements.settingsInputs.touchControls = getElementSafe('input-touch-controls');

  elements.hud.time = getElementSafe('hud-time');
  elements.hud.balance = getElementSafe('hud-balance');
  elements.hud.tasks = getElementSafe('hud-tasks');
  elements.hud.selectedObject = getElementSafe('hud-selected-object');
  elements.hud.interactionHint = getElementSafe('hud-interaction-hint');
  elements.hud.crosshair = document.getElementById('hud-crosshair');
  if (!elements.hud.crosshair && elements.gameUi) {
    const dot = document.createElement('div');
    dot.id = 'hud-crosshair';
    dot.className = 'is-hidden';
    dot.setAttribute('aria-hidden', 'true');
    elements.gameUi.appendChild(dot);
    elements.hud.crosshair = dot;
  }
  elements.hud.pauseMenu = getElementSafe('pause-menu');
  elements.hud.pauseResumeBtn = getElementSafe('pause-resume-btn');
  elements.hud.pauseSettingsBtn = getElementSafe('pause-settings-btn');
  elements.hud.pauseExitBtn = getElementSafe('pause-exit-btn');

  elements.controls.joystickZone = getElementSafe('touch-joystick-zone');
  elements.controls.cameraZone = getElementSafe('touch-camera-zone');
  elements.controls.actionButtons = getElementSafe('touch-action-buttons');
  elements.controls.pauseBtn = getElementSafe('touch-pause-btn');
}

/**
 * Управляет видимостью отдельного контейнера через единый класс .is-hidden из base.css.
 * @param {HTMLElement | null} element
 * @param {boolean} visible
 */
function setElementVisible(element, visible) {
  if (!element) {
    return;
  }

  element.classList.toggle('is-hidden', !visible);
  element.setAttribute('aria-hidden', String(!visible));
}

function updateCrosshairDisplay() {
  const crosshair = appState.elements.hud.crosshair;
  if (!crosshair) {
    return;
  }

  const visible =
    appState.currentScreen === 'game' &&
    !appState.paused &&
    !isPackingActive() &&
    !isCustomerDialogOpen();

  setElementVisible(crosshair, visible);
  crosshair.classList.toggle('is-targeting', visible && Boolean(getSelectedInteraction()));
}

/**
 * Скрывает все основные экраны и игровые слои перед переключением.
 */
function hideAllScreens() {
  const {elements} = appState;

  setElementVisible(elements.loadingScreen, false);
  setElementVisible(elements.mainMenu, false);
  setElementVisible(elements.settingsScreen, false);
  setElementVisible(elements.gameWorld, false);
  setElementVisible(elements.gameUi, false);
  setElementVisible(elements.touchControls, false);
  setElementVisible(elements.notificationsContainer, false);
  setElementVisible(elements.dialogsContainer, false);
}

/**
 * Показывает экран загрузки с полосой прогресса (без кнопок меню).
 */
export function showLoadingScreen() {
  const {elements} = appState;

  hideAllScreens();
  setElementVisible(elements.loadingScreen, true);
  setElementVisible(elements.loadingIndicator, true);
  setElementVisible(elements.loadingPercent, true);
  setElementVisible(elements.loadingStage, true);
  setElementVisible(elements.mainMenu, false);
  appState.currentScreen = 'loading';
}

/**
 * Показывает кнопки главного меню прямо на экране загрузки поверх фонового фото.
 */
export function showMainMenu() {
  const {elements} = appState;

  setInteractionEnabled(false);
  setPlayerEnabled(false);
  setCameraEnabled(false);
  if (isPackingActive()) {
    disposePacking();
  }
  disposeCustomers();
  disposeShipping();
  stopPlayerLoop();
  stopSceneLoop();
  hideAllScreens();
  appState.paused = false;
  setElementVisible(elements.hud.pauseMenu, false);
  updateCrosshairDisplay();

  setElementVisible(elements.loadingScreen, true);
  setElementVisible(elements.loadingIndicator, false);
  setElementVisible(elements.loadingPercent, false);
  setElementVisible(elements.loadingStage, false);
  setElementVisible(elements.mainMenu, true);

  appState.currentScreen = 'menu';
}

/**
 * Открывает экран настроек.
 * @param {'menu' | 'game'} [returnTo]
 */
export function openSettings(returnTo = 'menu') {
  appState.settingsReturnScreen = returnTo;
  setInteractionEnabled(false);
  setPlayerEnabled(false);
  setCameraEnabled(false);
  stopPlayerLoop();
  stopSceneLoop();
  hideAllScreens();
  setElementVisible(appState.elements.settingsScreen, true);
  appState.currentScreen = 'settings';
  updateCrosshairDisplay();
}

/**
 * Возвращает из экрана настроек в предыдущий экран (главное меню или игру).
 */
export function closeSettingsToMenu() {
  if (appState.settingsReturnScreen === 'game') {
    const {elements} = appState;
    hideAllScreens();
    const packingActive = isPackingActive();
    const dialogOpen = isCustomerDialogOpen();
    const freePlay = !appState.paused && !packingActive && !dialogOpen;
    setElementVisible(elements.gameWorld, true);
    setElementVisible(elements.gameUi, true);
    setElementVisible(elements.touchControls, freePlay);
    setElementVisible(elements.dialogsContainer, dialogOpen);
    setElementVisible(elements.notificationsContainer, true);
    setElementVisible(elements.hud.pauseMenu, appState.paused);
    appState.currentScreen = 'game';
    setCameraEnabled(freePlay);
    setPlayerEnabled(freePlay);
    setInteractionEnabled(freePlay);
    updateCrosshairDisplay();
    startPlayerLoop();
    startSceneLoop();
    return;
  }

  showMainMenu();
}

/**
 * Открывает меню паузы во время игры.
 */
export function openPauseMenu() {
  if (appState.currentScreen !== 'game') {
    return;
  }

  const {hud, controls} = appState.elements;
  appState.paused = true;
  setInteractionEnabled(false);
  setPlayerEnabled(false);
  setCameraEnabled(false);

  if (controls.joystickZone) {
    controls.joystickZone.classList.remove('is-active');
    controls.joystickZone.style.setProperty('--joy-x', '0px');
    controls.joystickZone.style.setProperty('--joy-y', '0px');
  }

  setElementVisible(appState.elements.touchControls, false);
  setElementVisible(hud.pauseMenu, true);
  updateCrosshairDisplay();
}

/**
 * Закрывает меню паузы и возвращает к игровому экрану.
 */
export function closePauseMenu() {
  appState.paused = false;
  setElementVisible(appState.elements.hud.pauseMenu, false);
  if (appState.currentScreen === 'game') {
    const freePlay = !isPackingActive() && !isCustomerDialogOpen();
    setElementVisible(appState.elements.touchControls, freePlay);
    setCameraEnabled(freePlay);
    setPlayerEnabled(freePlay);
    setInteractionEnabled(freePlay);
    updateCrosshairDisplay();
  }
}

function stopPlayerLoop() {
  if (appState.playerLoopRafId) {
    cancelAnimationFrame(appState.playerLoopRafId);
    appState.playerLoopRafId = 0;
  }
  appState.playerLoopLastTime = 0;
}

function startPlayerLoop() {
  if (appState.playerLoopRafId || !appState.playerController) {
    return;
  }

  appState.playerLoopLastTime = performance.now();

  const tick = (now) => {
    if (appState.currentScreen !== 'game') {
      appState.playerLoopRafId = 0;
      appState.playerLoopLastTime = 0;
      return;
    }

    const deltaTime = (now - appState.playerLoopLastTime) / 1000;
    appState.playerLoopLastTime = now;

    if (!appState.paused) {
      const packingActive = isPackingActive();
      const dialogOpen = isCustomerDialogOpen();
      updatePacking(deltaTime);
      updateShipping(deltaTime);
      updateCustomers(deltaTime, packingActive);
      if (!packingActive && !dialogOpen) {
        updateCamera(deltaTime);
        updatePlayer(deltaTime);
        updateInteraction();
      }
      updateCrosshairDisplay();
    }

    appState.playerLoopRafId = requestAnimationFrame(tick);
  };

  appState.playerLoopRafId = requestAnimationFrame(tick);
}

/**
 * Подготавливает переход к игровому экрану и запускает 3D-сцену, камеру и управление игроком.
 * @param {{ continueSave?: boolean }} [options]
 */
export function prepareGameScreen(options = {}) {
  const {elements} = appState;

  stopPlayerLoop();
  hideAllScreens();
  appState.paused = false;
  setElementVisible(elements.gameWorld, true);
  setElementVisible(elements.gameUi, true);
  setElementVisible(elements.touchControls, true);
  setElementVisible(elements.notificationsContainer, true);
  setElementVisible(elements.hud.pauseMenu, false);

  if (elements.hud.time && !elements.hud.time.textContent) {
    elements.hud.time.textContent = '08:00';
  }
  if (elements.hud.balance && !elements.hud.balance.textContent) {
    elements.hud.balance.textContent = '0 ₽';
  }
  if (elements.hud.tasks) {
    elements.hud.tasks.textContent = '';
  }

  appState.currentScreen = 'game';

  appState.sceneController = initScene({
    container: elements.canvasContainer,
    graphicsQuality: appState.settings.graphicsQuality,
    renderDistance: appState.settings.renderDistance,
    autoStart: false,
    forceRecreate: !options.continueSave,
  });

  appState.furnitureGroup = addFurnitureToScene(appState.sceneController.scene, {
    forceRecreate: !options.continueSave,
  });

  appState.cameraController = initCamera({
    touchZone: elements.controls.cameraZone,
    sensitivity: appState.settings.cameraSensitivity,
    renderDistance: appState.settings.renderDistance,
    enabled: true,
    forceRecreate: !options.continueSave,
    canRotate: () =>
      appState.currentScreen === 'game' &&
      !appState.paused &&
      !isPackingActive() &&
      !isCustomerDialogOpen(),
  });

  const sceneState = getSceneState();
  sceneState.camera = appState.cameraController.camera;
  if (appState.sceneController) {
    appState.sceneController.camera = appState.cameraController.camera;
  }

  appState.playerController = initPlayer({
    camera: appState.cameraController.camera,
    enabled: true,
    forceRecreate: !options.continueSave,
  });

  clearPlayerColliders();
  registerFurnitureColliders(addPlayerCollider);

  appState.interactionController = initInteraction({
    scene: appState.sceneController.scene,
    camera: appState.cameraController.camera,
    selectedElement: elements.hud.selectedObject,
    hintElement: elements.hud.interactionHint,
    enabled: true,
    forceRecreate: !options.continueSave,
  });
  registerInteractiveObjects(getInteractiveFurnitureObjects());
  setWorldTapHandler((tapInfo) => {
    if (appState.paused || appState.currentScreen !== 'game') {
      return;
    }
    interactWithSelectedObject(tapInfo);
  });

  appState.ordersController = initOrders({
    forceRecreate: !options.continueSave,
  });

  appState.economyController = initEconomy({
    hudBalanceEl: elements.hud.balance,
    hudTimeEl: elements.hud.time,
    reset: !options.continueSave,
  });

  appState.shippingController = initShipping({
    scene: appState.sceneController.scene,
    camera: appState.cameraController.camera,
    tasksEl: elements.hud.tasks,
    notificationsEl: elements.notificationsContainer,
    actionButtonsEl: elements.controls.actionButtons,
    forceRecreate: !options.continueSave,
  });

  appState.packingController = initPacking({
    scene: appState.sceneController.scene,
    camera: appState.cameraController.camera,
    appContainer: elements.app,
    touchControlsEl: elements.touchControls,
    actionButtonsEl: elements.controls.actionButtons,
    canStart: () => canStartNewPacking(),
    onComplete: (summary) => {
      if (summary?.parcel) {
        pickupSealedParcel(summary.parcel, summary.order || null);
      }
    },
    forceRecreate: !options.continueSave,
  });

  registerInteractionHandler('packing_table', () => {
    if (!appState.paused && appState.currentScreen === 'game' && !isCustomerDialogOpen()) {
      startPackingSession();
    }
  });

  appState.customersController = initCustomers({
    scene: appState.sceneController.scene,
    camera: appState.cameraController.camera,
    dialogsEl: elements.dialogsContainer,
    notificationsEl: elements.notificationsContainer,
    touchControlsEl: elements.touchControls,
    actionButtonsEl: elements.controls.actionButtons,
    onDialogStateChange: (dialogOpen) => {
      const freePlay =
        appState.currentScreen === 'game' &&
        !appState.paused &&
        !isPackingActive() &&
        !dialogOpen;
      setCameraEnabled(freePlay);
      setPlayerEnabled(freePlay);
      setInteractionEnabled(freePlay);
      setElementVisible(elements.touchControls, freePlay);
      updateCrosshairDisplay();
    },
    forceRecreate: !options.continueSave,
  });

  updateCrosshairDisplay();
  startPlayerLoop();
  startSceneLoop();

  console.info(
    '[ParcelPoint] Игровой экран, 3D-сцена, камера и управление игроком запущены.',
    options,
  );
}

/**
 * Обновляет интерфейс экрана загрузки.
 * @param {number} percent - Прогресс от 0 до 100.
 * @param {string} [stageText] - Текст текущего этапа.
 */
export function updateLoadingUI(percent, stageText) {
  const {loadingPercent, loadingStage, loadingProgressFill} = appState.elements;

  const numericPercent = Number.isFinite(percent)
    ? Math.min(100, Math.max(0, Math.round(percent)))
    : 0;

  if (loadingPercent) {
    loadingPercent.textContent = `${numericPercent}%`;
  }

  if (loadingProgressFill) {
    loadingProgressFill.style.width = `${numericPercent}%`;
  }

  if (typeof stageText === 'string' && loadingStage) {
    loadingStage.textContent = stageText;
  }
}

/**
 * Скрывает сломанную иконку изображения фона загрузки, если файл ещё не добавлен.
 */
function setupLoadingBackgroundFallback() {
  const bg = appState.elements.loadingBackground;
  if (!bg) {
    return;
  }

  const hideIfBroken = () => {
    setElementVisible(bg, false);
  };

  bg.addEventListener('error', hideIfBroken, {once: true});
  if (bg.complete && bg.naturalWidth === 0) {
    hideIfBroken();
  }
}

/**
 * Проверяет наличие подключённой системы сохранений.
 * Пока система сохранений не реализована, возвращает false.
 * @returns {boolean}
 */
function hasAvailableSaveData() {
  return false;
}

/**
 * Обновляет состояние доступности кнопки «Продолжить».
 * @param {HTMLElement | null} buttonElement
 */
function syncContinueButtonState(buttonElement) {
  if (!buttonElement) {
    return;
  }

  const hasSave = hasAvailableSaveData();
  buttonElement.classList.toggle('is-disabled', !hasSave);
  buttonElement.setAttribute('aria-disabled', String(!hasSave));
  if ('disabled' in buttonElement) {
    buttonElement.disabled = !hasSave;
  }
}

/**
 * Подключает обработчики нажатий к кнопкам главного меню.
 */
function bindMainMenuHandlers() {
  const {menuNewGame, menuContinue, menuSettings} = appState.elements;

  if (menuNewGame) {
    menuNewGame.addEventListener('click', () => {
      prepareGameScreen({continueSave: false});
    });
  }

  if (menuContinue) {
    syncContinueButtonState(menuContinue);
    menuContinue.addEventListener('click', () => {
      if (!hasAvailableSaveData()) {
        console.info(
          '[ParcelPoint] Продолжение недоступно: система сохранений ещё не подключена.',
        );
        return;
      }

      prepareGameScreen({continueSave: true});
    });
  }

  if (menuSettings) {
    menuSettings.addEventListener('click', () => {
      openSettings('menu');
    });
  }
}

/**
 * Подключает обработчики экрана настроек и синхронизирует отображение значений.
 */
function bindSettingsHandlers() {
  const {settingsBackBtn, settingsInputs, touchControls} = appState.elements;

  if (settingsBackBtn) {
    settingsBackBtn.addEventListener('click', closeSettingsToMenu);
  }

  if (settingsInputs.musicVolume) {
    settingsInputs.musicVolume.addEventListener('input', (event) => {
      const value = Number(event.target.value);
      appState.settings.musicVolume = value;
      if (settingsInputs.musicOutput) {
        settingsInputs.musicOutput.textContent = `${value}%`;
      }
    });
  }

  if (settingsInputs.sfxVolume) {
    settingsInputs.sfxVolume.addEventListener('input', (event) => {
      const value = Number(event.target.value);
      appState.settings.sfxVolume = value;
      if (settingsInputs.sfxOutput) {
        settingsInputs.sfxOutput.textContent = `${value}%`;
      }
    });
  }

  if (settingsInputs.cameraSensitivity) {
    settingsInputs.cameraSensitivity.addEventListener('input', (event) => {
      const value = Number(event.target.value);
      appState.settings.cameraSensitivity = value;
      setCameraSensitivity(value);
      if (settingsInputs.cameraOutput) {
        settingsInputs.cameraOutput.textContent = value.toFixed(1);
      }
    });
  }

  if (settingsInputs.graphicsQuality) {
    settingsInputs.graphicsQuality.addEventListener('change', (event) => {
      appState.settings.graphicsQuality = event.target.value;
      setRendererQuality(appState.settings.graphicsQuality);
    });
  }

  if (settingsInputs.renderDistance) {
    settingsInputs.renderDistance.addEventListener('input', (event) => {
      const value = Number(event.target.value);
      appState.settings.renderDistance = value;
      setSceneRenderDistance(value);
      setCameraRenderDistance(value);
      if (settingsInputs.renderDistanceOutput) {
        settingsInputs.renderDistanceOutput.textContent = `${value} м`;
      }
    });
  }

  if (settingsInputs.touchControls) {
    const applyTouchSize = (size) => {
      appState.settings.touchSize = size;
      if (touchControls) {
        touchControls.setAttribute('data-touch-size', size);
      }
    };

    applyTouchSize(settingsInputs.touchControls.value);
    settingsInputs.touchControls.addEventListener('change', (event) => {
      applyTouchSize(event.target.value);
    });
  }

  if (settingsInputs.fullscreen) {
    settingsInputs.fullscreen.addEventListener('change', async (event) => {
      const enabled = Boolean(event.target.checked);
      try {
        if (enabled && document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        } else if (!enabled && document.fullscreenElement && document.exitFullscreen) {
          await document.exitFullscreen();
        }
        appState.settings.fullscreen = Boolean(document.fullscreenElement);
      } catch (error) {
        console.warn(
          '[ParcelPoint] Полноэкранный режим недоступен в текущем контексте:',
          error,
        );
        event.target.checked = Boolean(document.fullscreenElement);
      }
    });

    document.addEventListener('fullscreenchange', () => {
      const isFs = Boolean(document.fullscreenElement);
      appState.settings.fullscreen = isFs;
      if (settingsInputs.fullscreen) {
        settingsInputs.fullscreen.checked = isFs;
      }
    });
  }
}

/**
 * Регистрирует обработчик нажатий по 3D-предметам в игровом мире (для Raycaster в Three.js).
 * @param {(tapInfo: { clientX: number, clientY: number, normalizedX: number, normalizedY: number }) => void} handler
 */
export function setWorldTapHandler(handler) {
  appState.worldTapHandler = typeof handler === 'function' ? handler : null;
}

/**
 * Обрабатывает короткое касание по области экрана для выбора/взаимодействия с предметом.
 * @param {number} clientX
 * @param {number} clientY
 */
function dispatchWorldTap(clientX, clientY) {
  const container = appState.elements.canvasContainer;
  if (!container) {
    return;
  }

  const rect = container.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return;
  }

  const normalizedX = ((clientX - rect.left) / rect.width) * 2 - 1;
  const normalizedY = -((clientY - rect.top) / rect.height) * 2 + 1;
  const tapPayload = {clientX, clientY, normalizedX, normalizedY};

  if (appState.worldTapHandler) {
    appState.worldTapHandler(tapPayload);
  }

  container.dispatchEvent(
    new CustomEvent('parcelpoint:world-tap', {detail: tapPayload}),
  );
}

/**
 * Подключает паузу, появление скрытого джойстика при касании и определение тапа по предметам.
 */
function bindGameAndTouchHandlers() {
  const {hud, controls} = appState.elements;

  if (controls.pauseBtn) {
    controls.pauseBtn.addEventListener('click', openPauseMenu);
  }

  if (hud.pauseResumeBtn) {
    hud.pauseResumeBtn.addEventListener('click', closePauseMenu);
  }

  if (hud.pauseSettingsBtn) {
    hud.pauseSettingsBtn.addEventListener('click', () => {
      openSettings('game');
    });
  }

  if (hud.pauseExitBtn) {
    hud.pauseExitBtn.addEventListener('click', showMainMenu);
  }

  if (controls.joystickZone) {
    const zone = controls.joystickZone;
    let activePointerId = null;
    let originX = 0;
    let originY = 0;

    const getTouchScale = () => {
      switch (appState.settings.touchSize) {
        case 'compact':
          return 0.88;
        case 'large':
          return 1.12;
        default:
          return 1;
      }
    };

    const resetJoystick = () => {
      activePointerId = null;
      zone.classList.remove('is-active');
      zone.style.setProperty('--joy-x', '0px');
      zone.style.setProperty('--joy-y', '0px');
      setPlayerMoveInput(0, 0);
    };

    const updateJoystickOffset = (clientX, clientY) => {
      const rect = zone.getBoundingClientRect();
      const maxRadius = 42 * getTouchScale();
      let dx = clientX - (rect.left + originX);
      let dy = clientY - (rect.top + originY);
      const dist = Math.hypot(dx, dy);

      if (dist > maxRadius && dist > 0) {
        const scale = maxRadius / dist;
        dx *= scale;
        dy *= scale;
      }

      zone.style.setProperty('--joy-x', `${dx.toFixed(1)}px`);
      zone.style.setProperty('--joy-y', `${dy.toFixed(1)}px`);

      if (maxRadius > 0) {
        setPlayerMoveInput(dx / maxRadius, dy / maxRadius);
      } else {
        setPlayerMoveInput(0, 0);
      }
    };

    zone.addEventListener('pointerdown', (event) => {
      if (activePointerId !== null && !zone.classList.contains('is-active')) {
        activePointerId = null;
      }
      if (activePointerId !== null || appState.paused || appState.currentScreen !== 'game') {
        return;
      }
      event.preventDefault();
      const rect = zone.getBoundingClientRect();
      originX = Math.min(Math.max(event.clientX - rect.left, 0), rect.width);
      originY = Math.min(Math.max(event.clientY - rect.top, 0), rect.height);
      zone.style.setProperty('--joy-origin-x', `${originX.toFixed(1)}px`);
      zone.style.setProperty('--joy-origin-y', `${originY.toFixed(1)}px`);
      zone.style.setProperty('--joy-x', '0px');
      zone.style.setProperty('--joy-y', '0px');

      activePointerId = event.pointerId;
      zone.setPointerCapture?.(event.pointerId);
      zone.classList.add('is-active');
      updateJoystickOffset(event.clientX, event.clientY);
    });

    zone.addEventListener('pointermove', (event) => {
      if (event.pointerId !== activePointerId) {
        return;
      }
      event.preventDefault();
      updateJoystickOffset(event.clientX, event.clientY);
    });

    zone.addEventListener('pointerup', (event) => {
      if (event.pointerId === activePointerId) {
        resetJoystick();
      }
    });

    zone.addEventListener('pointercancel', (event) => {
      if (event.pointerId === activePointerId) {
        resetJoystick();
      }
    });

    window.addEventListener('blur', () => {
      if (activePointerId !== null) {
        resetJoystick();
      }
    });
  }

  if (controls.cameraZone) {
    const cameraZone = controls.cameraZone;
    let tapPointerId = null;
    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let movedTooFar = false;

    cameraZone.addEventListener('pointerdown', (event) => {
      if (
        tapPointerId !== null ||
        appState.paused ||
        appState.currentScreen !== 'game' ||
        event.target !== cameraZone
      ) {
        return;
      }
      tapPointerId = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
      startTime = performance.now();
      movedTooFar = false;
    });

    cameraZone.addEventListener('pointermove', (event) => {
      if (event.pointerId !== tapPointerId || movedTooFar) {
        return;
      }
      const dist = Math.hypot(event.clientX - startX, event.clientY - startY);
      if (dist > WORLD_TAP_MAX_DISTANCE_PX) {
        movedTooFar = true;
      }
    });

    cameraZone.addEventListener('pointerup', (event) => {
      if (event.pointerId !== tapPointerId) {
        return;
      }
      const elapsed = performance.now() - startTime;
      const dist = Math.hypot(event.clientX - startX, event.clientY - startY);
      tapPointerId = null;

      if (
        !appState.paused &&
        appState.currentScreen === 'game' &&
        !movedTooFar &&
        dist <= WORLD_TAP_MAX_DISTANCE_PX &&
        elapsed <= WORLD_TAP_MAX_DURATION_MS
      ) {
        dispatchWorldTap(event.clientX, event.clientY);
      }
    });

    cameraZone.addEventListener('pointercancel', (event) => {
      if (event.pointerId === tapPointerId) {
        tapPointerId = null;
        movedTooFar = false;
      }
    });
  }
}

/**
 * Отключает нежелательное контекстное меню на сенсорном экране Android.
 */
function setupAndroidTouchEnvironment() {
  const {app} = appState.elements;
  if (!app) {
    return;
  }

  app.addEventListener('contextmenu', (event) => {
    event.preventDefault();
  });
}

/**
 * Подготовленная точка импорта Three.js через importmap из index.html.
 * 3D-сцена и рендерер на текущем этапе не создаются.
 * @returns {Promise<typeof import('three')>}
 */
export async function loadThreeModule() {
  if (appState.threeModule) {
    return appState.threeModule;
  }

  try {
    appState.threeModule = await import('three');
    return appState.threeModule;
  } catch (error) {
    console.error('[ParcelPoint] Не удалось загрузить модуль Three.js:', error);
    throw error;
  }
}

/**
 * Ожидает загрузку фонового изображения экрана загрузки (или ошибку/таймаут).
 * @param {number} [timeoutMs]
 * @returns {Promise<void>}
 */
function waitForLoadingBackground(timeoutMs = 1500) {
  const bg = appState.elements.loadingBackground;
  if (!bg || bg.complete) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      resolve();
    };

    bg.addEventListener('load', finish, {once: true});
    bg.addEventListener('error', finish, {once: true});
    window.setTimeout(finish, timeoutMs);
  });
}

/**
 * Ожидает полной загрузки ресурсов страницы (CSS и изображения).
 * @returns {Promise<void>}
 */
function waitForWindowLoad() {
  if (document.readyState === 'complete') {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    window.addEventListener('load', () => resolve(), {once: true});
  });
}

/**
 * Пауза на указанное количество миллисекунд.
 * @param {number} ms
 * @returns {Promise<void>}
 */
function delay(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/**
 * Центральная функция запуска приложения из index.html.
 */
export async function initApp() {
  if (appState.initialized) {
    return;
  }

  const startTime = performance.now();

  try {
    const containersValid = validateRequiredContainers();
    collectDomElements();
    setupLoadingBackgroundFallback();
    setupAndroidTouchEnvironment();

    showLoadingScreen();
    updateLoadingUI(15, 'Проверка структуры приложения...');

    if (!containersValid) {
      updateLoadingUI(0, 'Ошибка структуры контейнеров');
      return;
    }

    updateLoadingUI(40, 'Инициализация интерфейса...');
    bindMainMenuHandlers();
    bindSettingsHandlers();
    bindGameAndTouchHandlers();

    await waitForLoadingBackground();
    updateLoadingUI(65, 'Загрузка оформления...');

    await waitForWindowLoad();
    updateLoadingUI(85, 'Подготовка игры...');

    const elapsed = performance.now() - startTime;
    if (elapsed < MIN_LOADING_DISPLAY_MS) {
      await delay(MIN_LOADING_DISPLAY_MS - elapsed);
    }

    updateLoadingUI(100, 'Готово');
    await delay(250);

    appState.initialized = true;
    console.info('[ParcelPoint] Приложение инициализировано.');

    if (appState.currentScreen === 'loading') {
      showMainMenu();
    }
  } catch (error) {
    console.error(
      '[ParcelPoint] Критическая ошибка при инициализации приложения:',
      error,
    );
  }
}

export const appAPI = {
  initApp,
  showLoadingScreen,
  showMainMenu,
  openSettings,
  closeSettingsToMenu,
  openPauseMenu,
  closePauseMenu,
  prepareGameScreen,
  updateLoadingUI,
  setWorldTapHandler,
  loadThreeModule,
  getState: () => appState,
};

if (typeof window !== 'undefined') {
  window.ParcelPointApp = appAPI;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp, {once: true});
} else {
  initApp();
}
