/**
 * Parcel Point Simulator — модуль инициализации и управления WebGLRenderer (js/core/renderer.js).
 * Адаптирован под мобильные устройства Android и использует Three.js 0.174.0 через importmap.
 */

import * as THREE from 'three';

const DEFAULT_CONTAINER_ID = 'canvas-container';

/**
 * Пресеты графики для мобильных устройств Android.
 * Совместимы со значениями #input-graphics-quality ('low' | 'medium' | 'high').
 */
export const GRAPHICS_QUALITY_PRESETS = Object.freeze({
  low: Object.freeze({
    maxPixelRatio: 1,
    antialias: false,
    shadows: false,
    shadowType: THREE.BasicShadowMap,
    powerPreference: 'default',
  }),
  medium: Object.freeze({
    maxPixelRatio: 1.5,
    antialias: true,
    shadows: true,
    shadowType: THREE.PCFShadowMap,
    powerPreference: 'high-performance',
  }),
  high: Object.freeze({
    maxPixelRatio: 2,
    antialias: true,
    shadows: true,
    shadowType: THREE.PCFSoftShadowMap,
    powerPreference: 'high-performance',
  }),
});

/**
 * Внутреннее состояние активного экземпляра рендерера.
 */
const rendererState = {
  renderer: null,
  container: null,
  quality: 'medium',
  maxPixelRatio: GRAPHICS_QUALITY_PRESETS.medium.maxPixelRatio,
  width: 0,
  height: 0,
  pixelRatio: 1,
  isContextLost: false,
  resizeObserver: null,
  resizeListenersCleanup: null,
  resizeRafId: 0,
  orientationTimeoutId: 0,
  resizeCallbacks: new Set(),
};

/**
 * Разрешает DOM-контейнер для рендерера.
 * @param {HTMLElement | string | null | undefined} target
 * @returns {HTMLElement}
 */
function resolveContainer(target) {
  if (target instanceof HTMLElement) {
    return target;
  }

  if (typeof target === 'string' && target.trim().length > 0) {
    const cleanSelector = target.startsWith('#') ? target.slice(1) : target;
    const byId = document.getElementById(cleanSelector);
    if (byId) {
      return byId;
    }

    const bySelector = document.querySelector(target);
    if (bySelector instanceof HTMLElement) {
      return bySelector;
    }
  }

  const defaultContainer = document.getElementById(DEFAULT_CONTAINER_ID);
  if (defaultContainer) {
    return defaultContainer;
  }

  throw new Error(
    `[ParcelPoint:Renderer] Контейнер #${DEFAULT_CONTAINER_ID} не найден в DOM.`,
  );
}

/**
 * Возвращает корректный пресет качества графики.
 * @param {string} quality
 * @returns {typeof GRAPHICS_QUALITY_PRESETS.medium}
 */
function resolveQualityPreset(quality) {
  if (quality && Object.prototype.hasOwnProperty.call(GRAPHICS_QUALITY_PRESETS, quality)) {
    return GRAPHICS_QUALITY_PRESETS[quality];
  }
  return GRAPHICS_QUALITY_PRESETS.medium;
}

/**
 * Вычисляет безопасные размеры контейнера (включая случай, когда #game-world временно скрыт).
 * @param {HTMLElement} container
 * @returns {{ width: number, height: number }}
 */
function measureContainer(container) {
  const rect = container.getBoundingClientRect();
  const measuredWidth = container.clientWidth || Math.round(rect.width);
  const measuredHeight = container.clientHeight || Math.round(rect.height);

  const fallbackWidth = window.visualViewport?.width || window.innerWidth || 1;
  const fallbackHeight = window.visualViewport?.height || window.innerHeight || 1;

  return {
    width: Math.max(1, Math.floor(measuredWidth > 0 ? measuredWidth : fallbackWidth)),
    height: Math.max(1, Math.floor(measuredHeight > 0 ? measuredHeight : fallbackHeight)),
  };
}

/**
 * Вычисляет ограниченный devicePixelRatio для сохранения стабильного FPS и снижения нагрева на Android.
 * @param {number} maxPixelRatio
 * @returns {number}
 */
function computePixelRatio(maxPixelRatio) {
  const nativeDpr = typeof window !== 'undefined' && window.devicePixelRatio > 0
    ? window.devicePixelRatio
    : 1;
  return Math.min(nativeDpr, Math.max(0.5, maxPixelRatio));
}

/**
 * Уведомляет подписчиков об изменении размеров области рендера.
 */
function notifyResizeCallbacks() {
  const sizeInfo = {
    width: rendererState.width,
    height: rendererState.height,
    pixelRatio: rendererState.pixelRatio,
    aspect: rendererState.height > 0 ? rendererState.width / rendererState.height : 1,
  };

  for (const callback of rendererState.resizeCallbacks) {
    try {
      callback(sizeInfo);
    } catch (error) {
      console.error('[ParcelPoint:Renderer] Ошибка в обработчике resize:', error);
    }
  }
}

/**
 * Синхронно обновляет размеры WebGLRenderer под текущие размеры контейнера.
 * @returns {{ width: number, height: number, pixelRatio: number, aspect: number } | null}
 */
export function resizeRenderer() {
  const {renderer, container, maxPixelRatio} = rendererState;
  if (!renderer || !container) {
    return null;
  }

  const {width, height} = measureContainer(container);
  const nextPixelRatio = computePixelRatio(maxPixelRatio);

  const sizeChanged = width !== rendererState.width || height !== rendererState.height;
  const dprChanged = nextPixelRatio !== rendererState.pixelRatio;

  if (!sizeChanged && !dprChanged) {
    return {
      width: rendererState.width,
      height: rendererState.height,
      pixelRatio: rendererState.pixelRatio,
      aspect: rendererState.height > 0 ? rendererState.width / rendererState.height : 1,
    };
  }

  rendererState.width = width;
  rendererState.height = height;
  rendererState.pixelRatio = nextPixelRatio;

  // Передаём updateStyle = false, чтобы размеры canvas управлялись CSS (#canvas-container canvas)
  renderer.setPixelRatio(nextPixelRatio);
  renderer.setSize(width, height, false);

  notifyResizeCallbacks();

  return {
    width,
    height,
    pixelRatio: nextPixelRatio,
    aspect: width / height,
  };
}

/**
 * Планирует отложенное обновление размеров на следующий кадр анимации.
 */
function scheduleResize() {
  if (rendererState.resizeRafId) {
    cancelAnimationFrame(rendererState.resizeRafId);
  }

  rendererState.resizeRafId = requestAnimationFrame(() => {
    rendererState.resizeRafId = 0;
    resizeRenderer();
  });
}

/**
 * Подключает слушатели изменения размера окна, visualViewport, ориентации Android и ResizeObserver.
 */
function attachResizeTracking() {
  const {container} = rendererState;
  if (!container) {
    return;
  }

  const handleWindowResize = () => {
    scheduleResize();
  };

  const handleOrientationChange = () => {
    scheduleResize();
    if (rendererState.orientationTimeoutId) {
      window.clearTimeout(rendererState.orientationTimeoutId);
    }
    // В Android WebView/Chrome финальные размеры viewport могут обновиться через ~120 мс после поворота
    rendererState.orientationTimeoutId = window.setTimeout(() => {
      rendererState.orientationTimeoutId = 0;
      resizeRenderer();
    }, 120);
  };

  window.addEventListener('resize', handleWindowResize, {passive: true});
  window.addEventListener('orientationchange', handleOrientationChange, {passive: true});

  const visualViewport = window.visualViewport;
  if (visualViewport) {
    visualViewport.addEventListener('resize', handleWindowResize, {passive: true});
  }

  let resizeObserver = null;
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => {
      scheduleResize();
    });
    resizeObserver.observe(container);
  }

  rendererState.resizeObserver = resizeObserver;
  rendererState.resizeListenersCleanup = () => {
    window.removeEventListener('resize', handleWindowResize);
    window.removeEventListener('orientationchange', handleOrientationChange);

    if (visualViewport) {
      visualViewport.removeEventListener('resize', handleWindowResize);
    }

    if (rendererState.resizeObserver) {
      rendererState.resizeObserver.disconnect();
      rendererState.resizeObserver = null;
    }
  };
}

/**
 * Применяет уровень качества графики ('low' | 'medium' | 'high') к активному рендереру.
 * Примечание: параметр antialias задаётся только при создании WebGL-контекста.
 * @param {'low' | 'medium' | 'high'} quality
 */
export function setRendererQuality(quality) {
  const normalizedQuality = Object.prototype.hasOwnProperty.call(
    GRAPHICS_QUALITY_PRESETS,
    quality,
  )
    ? quality
    : 'medium';

  const preset = resolveQualityPreset(normalizedQuality);
  rendererState.quality = normalizedQuality;
  rendererState.maxPixelRatio = preset.maxPixelRatio;

  const {renderer} = rendererState;
  if (!renderer) {
    return;
  }

  renderer.shadowMap.enabled = preset.shadows;
  renderer.shadowMap.type = preset.shadowType;
  renderer.shadowMap.needsUpdate = preset.shadows;

  resizeRenderer();
}

/**
 * Ограничивает максимальный pixelRatio вручную (полезно для тонкой оптимизации на Android).
 * @param {number} maxPixelRatio
 */
export function setRendererPixelRatioLimit(maxPixelRatio) {
  if (!Number.isFinite(maxPixelRatio) || maxPixelRatio <= 0) {
    return;
  }

  rendererState.maxPixelRatio = maxPixelRatio;
  resizeRenderer();
}

/**
 * Подписывает обработчик на изменение размеров рендерера (например, для обновления aspect камеры).
 * @param {(size: { width: number, height: number, pixelRatio: number, aspect: number }) => void} callback
 * @returns {() => void} Функция отписки.
 */
export function onRendererResize(callback) {
  if (typeof callback !== 'function') {
    return () => {};
  }

  rendererState.resizeCallbacks.add(callback);

  if (rendererState.renderer && rendererState.width > 0 && rendererState.height > 0) {
    callback({
      width: rendererState.width,
      height: rendererState.height,
      pixelRatio: rendererState.pixelRatio,
      aspect: rendererState.width / rendererState.height,
    });
  }

  return () => {
    rendererState.resizeCallbacks.delete(callback);
  };
}

/**
 * Возвращает текущий экземпляр THREE.WebGLRenderer или null, если он ещё не создан.
 * @returns {THREE.WebGLRenderer | null}
 */
export function getRenderer() {
  return rendererState.renderer;
}

/**
 * Возвращает текущие размеры области рендеринга.
 * @returns {{ width: number, height: number, pixelRatio: number, aspect: number }}
 */
export function getRendererSize() {
  return {
    width: rendererState.width,
    height: rendererState.height,
    pixelRatio: rendererState.pixelRatio,
    aspect: rendererState.height > 0 ? rendererState.width / rendererState.height : 1,
  };
}

/**
 * Рендерит переданную сцену с помощью переданной камеры.
 * @param {THREE.Scene} scene
 * @param {THREE.Camera} camera
 * @returns {boolean}
 */
export function renderFrame(scene, camera) {
  const {renderer, isContextLost} = rendererState;
  if (!renderer || isContextLost || !scene || !camera) {
    return false;
  }

  renderer.render(scene, camera);
  return true;
}

/**
 * Корректно освобождает ресурсы WebGLRenderer, удаляет canvas и отключает все слушатели.
 */
export function disposeRenderer() {
  if (rendererState.resizeRafId) {
    cancelAnimationFrame(rendererState.resizeRafId);
    rendererState.resizeRafId = 0;
  }

  if (rendererState.orientationTimeoutId) {
    window.clearTimeout(rendererState.orientationTimeoutId);
    rendererState.orientationTimeoutId = 0;
  }

  if (rendererState.resizeListenersCleanup) {
    rendererState.resizeListenersCleanup();
    rendererState.resizeListenersCleanup = null;
  }

  const {renderer} = rendererState;
  if (renderer) {
    const canvas = renderer.domElement;

    if (canvas && canvas._parcelPointContextCleanup) {
      canvas._parcelPointContextCleanup();
      delete canvas._parcelPointContextCleanup;
    }

    renderer.renderLists?.dispose();
    renderer.dispose();

    if (canvas && canvas.parentNode) {
      canvas.parentNode.removeChild(canvas);
    }
  }

  rendererState.renderer = null;
  rendererState.container = null;
  rendererState.width = 0;
  rendererState.height = 0;
  rendererState.pixelRatio = 1;
  rendererState.isContextLost = false;
  rendererState.resizeCallbacks.clear();
}

/**
 * Инициализирует WebGLRenderer для Android-устройств в контейнере #canvas-container.
 * Если рендерер уже инициализирован, возвращает его текущий интерфейс (если не передан forceRecreate).
 *
 * @param {object} [options]
 * @param {HTMLElement | string} [options.container] - Элемент или селектор контейнера (по умолчанию #canvas-container).
 * @param {'low' | 'medium' | 'high'} [options.graphicsQuality='medium'] - Уровень качества графики.
 * @param {number} [options.maxPixelRatio] - Принудительное ограничение pixelRatio.
 * @param {boolean} [options.antialias] - Переопределение сглаживания.
 * @param {boolean} [options.shadows] - Переопределение теней.
 * @param {boolean} [options.alpha=false] - Прозрачность буфера рендеринга.
 * @param {number} [options.toneMappingExposure=1.0] - Экспозиция тональной компрессии.
 * @param {boolean} [options.forceRecreate=false] - Пересоздать рендерер с новыми параметрами WebGL-контекста.
 * @param {(event: Event) => void} [options.onContextLost] - Коллбэк потери WebGL-контекста.
 * @param {(event: Event) => void} [options.onContextRestored] - Коллбэк восстановления WebGL-контекста.
 * @returns {{
 *   renderer: THREE.WebGLRenderer,
 *   canvas: HTMLCanvasElement,
 *   container: HTMLElement,
 *   resize: typeof resizeRenderer,
 *   setQuality: typeof setRendererQuality,
 *   setPixelRatioLimit: typeof setRendererPixelRatioLimit,
 *   onResize: typeof onRendererResize,
 *   getSize: typeof getRendererSize,
 *   render: typeof renderFrame,
 *   dispose: typeof disposeRenderer,
 * }}
 */
export function initRenderer(options = {}) {
  const {
    container: containerTarget = DEFAULT_CONTAINER_ID,
    graphicsQuality = 'medium',
    maxPixelRatio,
    antialias,
    shadows,
    alpha = false,
    toneMappingExposure = 1.0,
    forceRecreate = false,
    onContextLost,
    onContextRestored,
  } = options;

  if (rendererState.renderer && !forceRecreate) {
    if (options.graphicsQuality) {
      setRendererQuality(graphicsQuality);
    }
    if (typeof maxPixelRatio === 'number') {
      setRendererPixelRatioLimit(maxPixelRatio);
    }
    resizeRenderer();

    return {
      renderer: rendererState.renderer,
      canvas: rendererState.renderer.domElement,
      container: rendererState.container,
      resize: resizeRenderer,
      setQuality: setRendererQuality,
      setPixelRatioLimit: setRendererPixelRatioLimit,
      onResize: onRendererResize,
      getSize: getRendererSize,
      render: renderFrame,
      dispose: disposeRenderer,
    };
  }

  if (rendererState.renderer && forceRecreate) {
    disposeRenderer();
  }

  const container = resolveContainer(containerTarget);
  const preset = resolveQualityPreset(graphicsQuality);

  const resolvedAntialias = typeof antialias === 'boolean' ? antialias : preset.antialias;
  const resolvedShadows = typeof shadows === 'boolean' ? shadows : preset.shadows;
  const resolvedMaxDpr =
    typeof maxPixelRatio === 'number' && maxPixelRatio > 0
      ? maxPixelRatio
      : preset.maxPixelRatio;

  const renderer = new THREE.WebGLRenderer({
    antialias: resolvedAntialias,
    alpha,
    depth: true,
    stencil: false,
    powerPreference: preset.powerPreference,
    preserveDrawingBuffer: false,
    failIfMajorPerformanceCaveat: false,
  });

  // Современная цветопередача и тональная компрессия для Three.js 0.174.0
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = toneMappingExposure;

  // Настройка теней с учётом мобильной производительности
  renderer.shadowMap.enabled = resolvedShadows;
  renderer.shadowMap.type = preset.shadowType;
  renderer.shadowMap.autoUpdate = true;

  // Настройка canvas и защита от повторных элементов в контейнере
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label', '3D-сцена симулятора пункта выдачи');

  const handleContextLost = (event) => {
    event.preventDefault();
    rendererState.isContextLost = true;
    console.warn('[ParcelPoint:Renderer] WebGL-контекст потерян.');
    if (typeof onContextLost === 'function') {
      onContextLost(event);
    }
  };

  const handleContextRestored = (event) => {
    rendererState.isContextLost = false;
    console.info('[ParcelPoint:Renderer] WebGL-контекст восстановлен.');
    resizeRenderer();
    if (typeof onContextRestored === 'function') {
      onContextRestored(event);
    }
  };

  canvas.addEventListener('webglcontextlost', handleContextLost, false);
  canvas.addEventListener('webglcontextrestored', handleContextRestored, false);
  canvas._parcelPointContextCleanup = () => {
    canvas.removeEventListener('webglcontextlost', handleContextLost, false);
    canvas.removeEventListener('webglcontextrestored', handleContextRestored, false);
  };

  container.replaceChildren(canvas);

  rendererState.renderer = renderer;
  rendererState.container = container;
  rendererState.quality = graphicsQuality;
  rendererState.maxPixelRatio = resolvedMaxDpr;
  rendererState.isContextLost = false;

  attachResizeTracking();
  resizeRenderer();

  return {
    renderer,
    canvas,
    container,
    resize: resizeRenderer,
    setQuality: setRendererQuality,
    setPixelRatioLimit: setRendererPixelRatioLimit,
    onResize: onRendererResize,
    getSize: getRendererSize,
    render: renderFrame,
    dispose: disposeRenderer,
  };
}
