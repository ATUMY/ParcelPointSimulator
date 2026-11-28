/**
 * Parcel Point Simulator — главный входной модуль приложения (js/main.js).
 * Отвечает за инициализацию DOM-структуры, переключение экранов,
 * базовые обработчики меню и подготовку точки подключения Three.js.
 */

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

/**
 * Состояние и ссылки на существующие DOM-элементы приложения.
 */
const appState = {
  initialized: false,
  currentScreen: 'loading',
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
    loadingTitle: null,
    loadingIndicator: null,
    loadingProgressFill: null,
    loadingPercent: null,
    loadingStage: null,
    menuNewGame: null,
    menuContinue: null,
    menuSettings: null,
    settingsItems: {
      musicVolume: null,
      sfxVolume: null,
      cameraSensitivity: null,
      graphicsQuality: null,
      renderDistance: null,
      fullscreen: null,
      touchControls: null,
    },
    hud: {
      time: null,
      balance: null,
      tasks: null,
      selectedObject: null,
      interactionHint: null,
      pauseMenu: null,
    },
    controls: {
      joystickZone: null,
      cameraZone: null,
      interactBtn: null,
      actionButtons: null,
      pauseBtn: null,
    },
  },
  threeModule: null,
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

  elements.loadingTitle = getElementSafe('loading-title');
  elements.loadingIndicator = getElementSafe('loading-indicator');
  elements.loadingProgressFill = getElementSafe('loading-progress-fill');
  elements.loadingPercent = getElementSafe('loading-percent');
  elements.loadingStage = getElementSafe('loading-stage');

  elements.menuNewGame = getElementSafe('menu-new-game');
  elements.menuContinue = getElementSafe('menu-continue');
  elements.menuSettings = getElementSafe('menu-settings');

  elements.settingsItems.musicVolume = getElementSafe('setting-music-volume');
  elements.settingsItems.sfxVolume = getElementSafe('setting-sfx-volume');
  elements.settingsItems.cameraSensitivity = getElementSafe('setting-camera-sensitivity');
  elements.settingsItems.graphicsQuality = getElementSafe('setting-graphics-quality');
  elements.settingsItems.renderDistance = getElementSafe('setting-render-distance');
  elements.settingsItems.fullscreen = getElementSafe('setting-fullscreen');
  elements.settingsItems.touchControls = getElementSafe('setting-touch-controls');

  elements.hud.time = getElementSafe('hud-time');
  elements.hud.balance = getElementSafe('hud-balance');
  elements.hud.tasks = getElementSafe('hud-tasks');
  elements.hud.selectedObject = getElementSafe('hud-selected-object');
  elements.hud.interactionHint = getElementSafe('hud-interaction-hint');
  elements.hud.pauseMenu = getElementSafe('pause-menu');

  elements.controls.joystickZone = getElementSafe('touch-joystick-zone');
  elements.controls.cameraZone = getElementSafe('touch-camera-zone');
  elements.controls.interactBtn = getElementSafe('touch-interact-btn');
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
 * Показывает экран загрузки.
 */
export function showLoadingScreen() {
  hideAllScreens();
  setElementVisible(appState.elements.loadingScreen, true);
  appState.currentScreen = 'loading';
}

/**
 * Показывает главное меню.
 */
export function showMainMenu() {
  hideAllScreens();
  setElementVisible(appState.elements.mainMenu, true);
  appState.currentScreen = 'menu';
}

/**
 * Открывает экран настроек.
 */
export function openSettings() {
  hideAllScreens();
  setElementVisible(appState.elements.settingsScreen, true);
  appState.currentScreen = 'settings';
}

/**
 * Возвращает из экрана настроек в главное меню.
 */
export function closeSettingsToMenu() {
  showMainMenu();
}

/**
 * Подготавливает переход к игровому экрану (без запуска 3D-сцены и игровых систем).
 * @param {{ continueSave?: boolean }} [options]
 */
export function prepareGameScreen(options = {}) {
  const {elements} = appState;

  hideAllScreens();
  setElementVisible(elements.gameWorld, true);
  setElementVisible(elements.gameUi, true);
  setElementVisible(elements.touchControls, true);
  setElementVisible(elements.notificationsContainer, true);
  setElementVisible(elements.hud.pauseMenu, false);

  appState.currentScreen = 'game';

  console.info(
    '[ParcelPoint] Игровой экран подготовлен к будущему запуску модулей.',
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
}

/**
 * Подключает обработчики нажатий к существующим кнопкам главного меню.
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
      openSettings();
    });
  }
}

/**
 * Подключает однозначно определённые обработчики внутри экрана настроек,
 * если в HTML присутствуют соответствующие элементы управления.
 */
function bindSettingsHandlers() {
  const {settingsScreen, settingsItems} = appState.elements;
  if (!settingsScreen) {
    return;
  }

  const fullscreenContainer = settingsItems.fullscreen;
  if (fullscreenContainer) {
    const toggleControl = fullscreenContainer.querySelector(
      'input[type="checkbox"], button',
    );
    if (toggleControl) {
      toggleControl.addEventListener('click', () => {
        console.info(
          '[ParcelPoint] Элемент управления полноэкранным режимом подготовлен.',
        );
      });
    }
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
 * Центральная функция запуска приложения.
 */
export function initApp() {
  if (appState.initialized) {
    return;
  }

  try {
    const containersValid = validateRequiredContainers();
    collectDomElements();
    setupAndroidTouchEnvironment();
    bindMainMenuHandlers();
    bindSettingsHandlers();

    showLoadingScreen();
    updateLoadingUI(
      0,
      containersValid
        ? 'Подготовка приложения...'
        : 'Ошибка структуры контейнеров',
    );

    appState.initialized = true;
    console.info('[ParcelPoint] Базовая инициализация приложения завершена.');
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
  prepareGameScreen,
  updateLoadingUI,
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
