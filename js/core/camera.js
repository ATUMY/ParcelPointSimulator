/**
 * Parcel Point Simulator — модуль сенсорной камеры от первого лица (js/core/camera.js).
 * Создаёт PerspectiveCamera на уровне глаз человека, обрабатывает свайпы по #touch-camera-zone
 * через Pointer Events, учитывает чувствительность из настроек и обновляет пропорции при повороте экрана.
 */

import * as THREE from 'three';
import {getRendererSize, onRendererResize} from './renderer.js';

const DEFAULT_TOUCH_ZONE_ID = 'touch-camera-zone';
const DEFAULT_EYE_POSITION = Object.freeze({x: 2.55, y: 1.65, z: 2.55});
const DEFAULT_LOOK_TARGET = Object.freeze({x: -0.45, y: 1.45, z: -2.3});

const DEFAULT_RENDER_DISTANCE = 60;
const BASE_YAW_RAD_PER_PX = 0.005;
const BASE_PITCH_RAD_PER_PX = 0.0042;
const DRAG_START_THRESHOLD_PX = 2;
const CAMERA_SMOOTHING = 24;
const MAX_CAMERA_DELTA_TIME = 0.05;
const MAX_PITCH_RAD = THREE.MathUtils.degToRad(80);
const MIN_PITCH_RAD = -THREE.MathUtils.degToRad(80);

const UI_BLOCKING_SELECTOR = [
  'button',
  'input',
  'select',
  'textarea',
  'a',
  'label',
  '#pause-menu',
  '#settings-screen',
  '#loading-screen',
  '#main-menu',
  '#touch-joystick-zone',
  '#touch-action-buttons',
  '#touch-pause-btn',
].join(', ');

/**
 * Состояние активной камеры и сенсорного ввода.
 */
const cameraState = {
  initialized: false,
  enabled: true,
  camera: null,
  touchZone: null,
  sensitivity: 1.0,
  yaw: 0,
  pitch: 0,
  targetYaw: 0,
  targetPitch: 0,
  activePointerId: null,
  startX: 0,
  startY: 0,
  lastX: 0,
  lastY: 0,
  isDragging: false,
  canRotatePredicate: null,
  unsubscribeResize: null,
  unbindPointerEvents: null,
};

/**
 * Ограничивает значение в заданных пределах.
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Находит DOM-элемент зоны управления камерой (#touch-camera-zone).
 * @param {HTMLElement | string | null | undefined} target
 * @returns {HTMLElement}
 */
function resolveTouchZone(target) {
  if (target instanceof HTMLElement) {
    return target;
  }

  if (typeof target === 'string' && target.trim().length > 0) {
    const cleanId = target.startsWith('#') ? target.slice(1) : target;
    const byId = document.getElementById(cleanId);
    if (byId) {
      return byId;
    }
  }

  const defaultZone = document.getElementById(DEFAULT_TOUCH_ZONE_ID);
  if (defaultZone) {
    return defaultZone;
  }

  throw new Error(
    `[ParcelPoint:Camera] Контейнер #${DEFAULT_TOUCH_ZONE_ID} не найден в DOM.`,
  );
}

/**
 * Вычисляет безопасный аспект области рендера.
 * @param {{ width?: number, height?: number, aspect?: number } | null} [size]
 * @returns {number}
 */
function resolveViewportAspect(size) {
  if (size && Number.isFinite(size.aspect) && size.aspect > 0) {
    return size.aspect;
  }

  const rendererSize = getRendererSize();
  if (rendererSize && rendererSize.aspect > 0) {
    return rendererSize.aspect;
  }

  const width = window.visualViewport?.width || window.innerWidth || 1;
  const height = window.visualViewport?.height || window.innerHeight || 1;
  return width / Math.max(1, height);
}

/**
 * Обновляет соотношение сторон и вертикальный угол обзора камеры под экран Android.
 * @param {{ width?: number, height?: number, aspect?: number }} [size]
 */
export function updateCameraAspect(size) {
  const {camera} = cameraState;
  if (!camera) {
    return;
  }

  const aspect = resolveViewportAspect(size);
  camera.aspect = aspect;
  camera.fov = aspect < 1 ? 72 : 60;
  camera.updateProjectionMatrix();
}

/**
 * Применяет текущие углы поворота (yaw/pitch) к камере без крена (roll = 0).
 */
function applyCameraRotation() {
  const {camera} = cameraState;
  if (!camera) {
    return;
  }

  cameraState.pitch = clamp(cameraState.pitch, MIN_PITCH_RAD, MAX_PITCH_RAD);
  camera.rotation.order = 'YXZ';
  camera.rotation.set(cameraState.pitch, cameraState.yaw, 0);
}

/**
 * Сбрасывает активный указатель касания (например, при паузе или потере фокуса).
 */
export function resetCameraTouch() {
  const {touchZone, activePointerId} = cameraState;

  if (touchZone && activePointerId !== null) {
    try {
      if (touchZone.hasPointerCapture?.(activePointerId)) {
        touchZone.releasePointerCapture(activePointerId);
      }
    } catch {
      // Игнорируем ошибку освобождения, если указатель уже завершён браузером
    }
  }

  cameraState.activePointerId = null;
  cameraState.isDragging = false;
}

/**
 * Проверяет, разрешено ли сейчас вращать камеру.
 * @param {PointerEvent} [event]
 * @returns {boolean}
 */
function canProcessCameraTouch(event) {
  if (!cameraState.initialized || !cameraState.camera || !cameraState.enabled) {
    return false;
  }

  if (
    typeof cameraState.canRotatePredicate === 'function' &&
    !cameraState.canRotatePredicate()
  ) {
    return false;
  }

  if (event && event.target instanceof Element) {
    if (event.target !== cameraState.touchZone) {
      return false;
    }

    if (event.target.closest(UI_BLOCKING_SELECTOR)) {
      return false;
    }
  }

  return true;
}

/**
 * Подключает Pointer Events к зоне управления камерой (#touch-camera-zone).
 */
function bindPointerControls() {
  const {touchZone} = cameraState;
  if (!touchZone) {
    return;
  }

  const handlePointerDown = (event) => {
    if (cameraState.activePointerId !== null) {
      return;
    }

    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }

    if (!canProcessCameraTouch(event)) {
      return;
    }

    event.preventDefault();

    cameraState.activePointerId = event.pointerId;
    cameraState.startX = event.clientX;
    cameraState.startY = event.clientY;
    cameraState.lastX = event.clientX;
    cameraState.lastY = event.clientY;
    cameraState.isDragging = false;

    try {
      touchZone.setPointerCapture?.(event.pointerId);
    } catch {
      // В некоторых окружениях захват указателя может быть недоступен
    }
  };

  const handlePointerMove = (event) => {
    if (event.pointerId !== cameraState.activePointerId) {
      return;
    }

    if (!cameraState.enabled || (cameraState.canRotatePredicate && !cameraState.canRotatePredicate())) {
      resetCameraTouch();
      return;
    }

    event.preventDefault();

    if (!cameraState.isDragging) {
      const totalDist = Math.hypot(
        event.clientX - cameraState.startX,
        event.clientY - cameraState.startY,
      );
      if (totalDist < DRAG_START_THRESHOLD_PX) {
        return;
      }
      cameraState.isDragging = true;
      cameraState.lastX = event.clientX;
      cameraState.lastY = event.clientY;
      return;
    }

    const deltaX = event.clientX - cameraState.lastX;
    const deltaY = event.clientY - cameraState.lastY;
    cameraState.lastX = event.clientX;
    cameraState.lastY = event.clientY;

    const sensitivity = cameraState.sensitivity;
    cameraState.targetYaw -= deltaX * BASE_YAW_RAD_PER_PX * sensitivity;
    cameraState.targetPitch = clamp(
      cameraState.targetPitch - deltaY * BASE_PITCH_RAD_PER_PX * sensitivity,
      MIN_PITCH_RAD,
      MAX_PITCH_RAD,
    );
  };

  const handlePointerEnd = (event) => {
    if (event.pointerId !== cameraState.activePointerId) {
      return;
    }

    resetCameraTouch();
  };

  const handleWindowBlur = () => {
    resetCameraTouch();
  };

  const handleVisibilityChange = () => {
    if (document.hidden) {
      resetCameraTouch();
    }
  };

  touchZone.addEventListener('pointerdown', handlePointerDown);
  touchZone.addEventListener('pointermove', handlePointerMove);
  touchZone.addEventListener('pointerup', handlePointerEnd);
  touchZone.addEventListener('pointercancel', handlePointerEnd);
  window.addEventListener('blur', handleWindowBlur);
  document.addEventListener('visibilitychange', handleVisibilityChange);

  cameraState.unbindPointerEvents = () => {
    touchZone.removeEventListener('pointerdown', handlePointerDown);
    touchZone.removeEventListener('pointermove', handlePointerMove);
    touchZone.removeEventListener('pointerup', handlePointerEnd);
    touchZone.removeEventListener('pointercancel', handlePointerEnd);
    window.removeEventListener('blur', handleWindowBlur);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
  };
}

/**
 * Устанавливает чувствительность вращения камеры (синхронизация с настройками).
 * @param {number} value
 */
export function setCameraSensitivity(value) {
  if (!Number.isFinite(value)) {
    return;
  }

  cameraState.sensitivity = clamp(value, 0.1, 5.0);
}

/**
 * Включает или отключает сенсорное управление камерой (например, при паузе или открытии настроек).
 * @param {boolean} enabled
 */
export function setCameraEnabled(enabled) {
  cameraState.enabled = Boolean(enabled);
  if (!cameraState.enabled) {
    resetCameraTouch();
    cameraState.targetYaw = cameraState.yaw;
    cameraState.targetPitch = cameraState.pitch;
  }
}

/**
 * Плавно интерполирует углы поворота камеры к целевым углам в кадре.
 * @param {number} deltaTime - Прошедшее время кадра в секундах.
 */
export function updateCamera(deltaTime) {
  if (!cameraState.initialized || !cameraState.camera) {
    return;
  }

  const dt = Number.isFinite(deltaTime) && deltaTime > 0
    ? Math.min(deltaTime, MAX_CAMERA_DELTA_TIME)
    : 0;
  if (dt <= 0) {
    return;
  }

  const yawDiff = cameraState.targetYaw - cameraState.yaw;
  const pitchDiff = cameraState.targetPitch - cameraState.pitch;
  if (Math.abs(yawDiff) < 1e-5 && Math.abs(pitchDiff) < 1e-5) {
    if (yawDiff !== 0 || pitchDiff !== 0) {
      cameraState.yaw = cameraState.targetYaw;
      cameraState.pitch = cameraState.targetPitch;
      applyCameraRotation();
    }
    return;
  }

  const alpha = 1 - Math.exp(-CAMERA_SMOOTHING * dt);
  cameraState.yaw += yawDiff * alpha;
  cameraState.pitch += pitchDiff * alpha;
  applyCameraRotation();
}

/**
 * Обновляет дальность прорисовки камеры.
 * @param {number} renderDistance
 */
export function setCameraRenderDistance(renderDistance) {
  if (!cameraState.camera || !Number.isFinite(renderDistance) || renderDistance <= 0) {
    return;
  }

  cameraState.camera.far = Math.max(20, renderDistance);
  cameraState.camera.updateProjectionMatrix();
}

/**
 * Устанавливает начальную позицию и направление взгляда камеры внутри помещения.
 * @param {{ x: number, y: number, z: number }} [position]
 * @param {{ x: number, y: number, z: number }} [lookTarget]
 */
export function resetCameraView(
  position = DEFAULT_EYE_POSITION,
  lookTarget = DEFAULT_LOOK_TARGET,
) {
  const {camera} = cameraState;
  if (!camera) {
    return;
  }

  camera.rotation.order = 'YXZ';
  camera.position.set(position.x, position.y, position.z);
  camera.lookAt(lookTarget.x, lookTarget.y, lookTarget.z);

  cameraState.yaw = camera.rotation.y;
  cameraState.pitch = clamp(camera.rotation.x, MIN_PITCH_RAD, MAX_PITCH_RAD);
  cameraState.targetYaw = cameraState.yaw;
  cameraState.targetPitch = cameraState.pitch;
  applyCameraRotation();
}

/**
 * Возвращает экземпляр активной камеры.
 * @returns {THREE.PerspectiveCamera | null}
 */
export function getCamera() {
  return cameraState.camera;
}

/**
 * Возвращает текущее состояние камеры для интеграции с другими модулями (например, движением игрока).
 */
export function getCameraState() {
  return cameraState;
}

/**
 * Освобождает обработчики событий и подписки камеры.
 */
export function disposeCamera() {
  resetCameraTouch();

  if (cameraState.unbindPointerEvents) {
    cameraState.unbindPointerEvents();
    cameraState.unbindPointerEvents = null;
  }

  if (cameraState.unsubscribeResize) {
    cameraState.unsubscribeResize();
    cameraState.unsubscribeResize = null;
  }

  cameraState.camera = null;
  cameraState.touchZone = null;
  cameraState.canRotatePredicate = null;
  cameraState.initialized = false;
}

/**
 * Инициализирует камеру от первого лица и сенсорное управление обзором на #touch-camera-zone.
 *
 * @param {object} [options]
 * @param {HTMLElement | string} [options.touchZone='touch-camera-zone']
 * @param {number} [options.sensitivity=1.0]
 * @param {number} [options.renderDistance=60]
 * @param {{ x: number, y: number, z: number }} [options.position]
 * @param {{ x: number, y: number, z: number }} [options.lookTarget]
 * @param {boolean} [options.enabled=true]
 * @param {() => boolean} [options.canRotate]
 * @param {boolean} [options.forceRecreate=false]
 * @returns {{
 *   camera: THREE.PerspectiveCamera,
 *   setSensitivity: typeof setCameraSensitivity,
 *   setEnabled: typeof setCameraEnabled,
 *   setRenderDistance: typeof setCameraRenderDistance,
 *   updateAspect: typeof updateCameraAspect,
 *   resetView: typeof resetCameraView,
 *   dispose: typeof disposeCamera,
 * }}
 */
export function initCamera(options = {}) {
  const {
    touchZone: touchZoneTarget = DEFAULT_TOUCH_ZONE_ID,
    sensitivity = 1.0,
    renderDistance = DEFAULT_RENDER_DISTANCE,
    position = DEFAULT_EYE_POSITION,
    lookTarget = DEFAULT_LOOK_TARGET,
    enabled = true,
    canRotate = null,
    forceRecreate = false,
  } = options;

  if (cameraState.initialized && !forceRecreate) {
    setCameraSensitivity(sensitivity);
    setCameraRenderDistance(renderDistance);
    setCameraEnabled(enabled);
    if (typeof canRotate === 'function') {
      cameraState.canRotatePredicate = canRotate;
    }
    updateCameraAspect();

    return {
      camera: cameraState.camera,
      update: updateCamera,
      setSensitivity: setCameraSensitivity,
      setEnabled: setCameraEnabled,
      setRenderDistance: setCameraRenderDistance,
      updateAspect: updateCameraAspect,
      resetView: resetCameraView,
      dispose: disposeCamera,
    };
  }

  if (cameraState.initialized && forceRecreate) {
    disposeCamera();
  }

  const touchZone = resolveTouchZone(touchZoneTarget);
  const initialAspect = resolveViewportAspect();
  const camera = new THREE.PerspectiveCamera(
    initialAspect < 1 ? 72 : 60,
    initialAspect,
    0.1,
    Math.max(20, renderDistance),
  );

  cameraState.camera = camera;
  cameraState.touchZone = touchZone;
  cameraState.enabled = Boolean(enabled);
  cameraState.canRotatePredicate = typeof canRotate === 'function' ? canRotate : null;
  cameraState.initialized = true;

  setCameraSensitivity(sensitivity);
  resetCameraView(position, lookTarget);
  bindPointerControls();

  cameraState.unsubscribeResize = onRendererResize((size) => {
    updateCameraAspect(size);
  });

  return {
    camera,
    update: updateCamera,
    setSensitivity: setCameraSensitivity,
    setEnabled: setCameraEnabled,
    setRenderDistance: setCameraRenderDistance,
    updateAspect: updateCameraAspect,
    resetView: resetCameraView,
    dispose: disposeCamera,
  };
}
