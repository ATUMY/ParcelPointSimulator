/**
 * Parcel Point Simulator — модуль управления игроком от первого лица (js/core/player.js).
 * Отвечает за перемещение по помещению с учётом горизонтального направления камеры,
 * deltaTime, плавной настраиваемой скорости, коллизий со стенами и будущих объектов.
 */

const DEFAULT_EYE_HEIGHT = 1.65;
const DEFAULT_MOVE_SPEED = 3.2; // метров в секунду
const DEFAULT_PLAYER_RADIUS = 0.35;
const JOYSTICK_DEADZONE = 0.08;
const MAX_DELTA_TIME = 0.05;
const MOVE_ACCEL_RATE = 14;
const MOVE_DECEL_RATE = 16;
const VELOCITY_EPSILON = 0.002;

/**
 * Границы помещения (соответствуют размерам комнаты в js/core/scene.js: 10 x 8 м).
 */
const DEFAULT_ROOM_BOUNDS = Object.freeze({
  minX: -5.0,
  maxX: 5.0,
  minZ: -4.0,
  maxZ: 4.0,
});

/**
 * Состояние игрока и системы коллизий.
 */
const playerState = {
  initialized: false,
  enabled: true,
  camera: null,
  moveSpeed: DEFAULT_MOVE_SPEED,
  eyeHeight: DEFAULT_EYE_HEIGHT,
  radius: DEFAULT_PLAYER_RADIUS,
  roomBounds: {...DEFAULT_ROOM_BOUNDS},
  input: {
    x: 0, // -1 (влево) .. +1 (вправо)
    y: 0, // -1 (вперёд вверх по джойстику) .. +1 (назад вниз по джойстику)
  },
  velocity: {
    x: 0,
    z: 0,
  },
  colliders: new Map(),
};

/**
 * Ограничивает число в заданном диапазоне.
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Разрешает столкновение окружности игрока с прямоугольным AABB-коллайдером в плоскости XZ.
 * Обеспечивает плавное скольжение вдоль препятствий без застревания.
 * @param {{ x: number, z: number }} pos
 * @param {{ minX: number, maxX: number, minZ: number, maxZ: number }} box
 * @param {number} radius
 */
function resolveCircleVsAABB(pos, box, radius) {
  const closestX = clamp(pos.x, box.minX, box.maxX);
  const closestZ = clamp(pos.z, box.minZ, box.maxZ);

  const dx = pos.x - closestX;
  const dz = pos.z - closestZ;
  const distSq = dx * dx + dz * dz;

  if (distSq >= radius * radius) {
    return;
  }

  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    const push = radius - dist;
    pos.x += (dx / dist) * push;
    pos.z += (dz / dist) * push;
    return;
  }

  // Запасной случай: центр игрока оказался внутри коллайдера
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

/**
 * Ограничивает положение окружности заданного радиуса внутренними стенами комнаты и активными объектами.
 * Два прохода исключают проскальзывание через углы смежной мебели.
 * @param {{ x: number, z: number }} pos
 * @param {number} [radius=playerState.radius]
 */
function resolveCollisions(pos, radius = playerState.radius) {
  const {roomBounds, colliders} = playerState;
  const minX = roomBounds.minX + radius;
  const maxX = roomBounds.maxX - radius;
  const minZ = roomBounds.minZ + radius;
  const maxZ = roomBounds.maxZ - radius;

  for (let pass = 0; pass < 2; pass += 1) {
    for (const collider of colliders.values()) {
      resolveCircleVsAABB(pos, collider, radius);
    }

    pos.x = clamp(pos.x, minX, maxX);
    pos.z = clamp(pos.z, minZ, maxZ);
  }
}

/**
 * Публичная функция проверки и разрешения столкновений со стенами и мебелью
 * (можно использовать также для будущих посетителей/NPC).
 * @param {{ x: number, z: number }} pos
 * @param {number} [radius=playerState.radius]
 * @returns {{ x: number, z: number }}
 */
export function resolvePositionCollisions(pos, radius = playerState.radius) {
  if (!pos) {
    return {x: 0, z: 0};
  }
  resolveCollisions(pos, Number.isFinite(radius) && radius > 0 ? radius : playerState.radius);
  return pos;
}

/**
 * Устанавливает вектор ввода с виртуального джойстика.
 * @param {number} x - Горизонтальное отклонение (-1 .. 1).
 * @param {number} y - Вертикальное отклонение (-1 .. 1, отрицательное значение = вперёд).
 */
export function setPlayerMoveInput(x, y) {
  const safeX = Number.isFinite(x) ? clamp(x, -1, 1) : 0;
  const safeY = Number.isFinite(y) ? clamp(y, -1, 1) : 0;

  playerState.input.x = safeX;
  playerState.input.y = safeY;
}

/**
 * Сбрасывает текущий вектор движения игрока в ноль.
 */
export function resetPlayerInput() {
  playerState.input.x = 0;
  playerState.input.y = 0;
}

/**
 * Настраивает скорость передвижения игрока (в метрах в секунду).
 * @param {number} speed
 */
export function setPlayerMoveSpeed(speed) {
  if (!Number.isFinite(speed) || speed <= 0) {
    return;
  }
  playerState.moveSpeed = speed;
}

/**
 * Возвращает текущую скорость передвижения игрока.
 * @returns {number}
 */
export function getPlayerMoveSpeed() {
  return playerState.moveSpeed;
}

/**
 * Включает или отключает перемещение игрока (например, на паузе или в меню).
 * @param {boolean} enabled
 */
export function setPlayerEnabled(enabled) {
  playerState.enabled = Boolean(enabled);
  if (!playerState.enabled) {
    resetPlayerInput();
    playerState.velocity.x = 0;
    playerState.velocity.z = 0;
  }
}

/**
 * Задаёт границы помещения для стенных коллизий.
 * @param {{ minX: number, maxX: number, minZ: number, maxZ: number }} bounds
 */
export function setRoomBounds(bounds) {
  if (!bounds) {
    return;
  }

  if (
    Number.isFinite(bounds.minX) &&
    Number.isFinite(bounds.maxX) &&
    Number.isFinite(bounds.minZ) &&
    Number.isFinite(bounds.maxZ)
  ) {
    playerState.roomBounds = {
      minX: bounds.minX,
      maxX: bounds.maxX,
      minZ: bounds.minZ,
      maxZ: bounds.maxZ,
    };
  }
}

/**
 * Регистрирует коллайдер объекта/мебели (AABB в плоскости XZ) для будущих этапов игры.
 * Поддерживает формат { minX, maxX, minZ, maxZ } или { x, z, width, depth }.
 * @param {string} id
 * @param {{ minX?: number, maxX?: number, minZ?: number, maxZ?: number, x?: number, z?: number, width?: number, depth?: number }} bounds
 */
export function addPlayerCollider(id, bounds) {
  if (!id || !bounds) {
    return;
  }

  let normalized = null;

  if (
    Number.isFinite(bounds.minX) &&
    Number.isFinite(bounds.maxX) &&
    Number.isFinite(bounds.minZ) &&
    Number.isFinite(bounds.maxZ)
  ) {
    normalized = {
      minX: Math.min(bounds.minX, bounds.maxX),
      maxX: Math.max(bounds.minX, bounds.maxX),
      minZ: Math.min(bounds.minZ, bounds.maxZ),
      maxZ: Math.max(bounds.minZ, bounds.maxZ),
    };
  } else if (
    Number.isFinite(bounds.x) &&
    Number.isFinite(bounds.z) &&
    Number.isFinite(bounds.width) &&
    Number.isFinite(bounds.depth)
  ) {
    const halfW = Math.abs(bounds.width) / 2;
    const halfD = Math.abs(bounds.depth) / 2;
    normalized = {
      minX: bounds.x - halfW,
      maxX: bounds.x + halfW,
      minZ: bounds.z - halfD,
      maxZ: bounds.z + halfD,
    };
  }

  if (normalized) {
    playerState.colliders.set(id, normalized);
  }
}

/**
 * Удаляет коллайдер объекта по идентификатору.
 * @param {string} id
 */
export function removePlayerCollider(id) {
  playerState.colliders.delete(id);
}

/**
 * Очищает все объектные коллайдеры (границы стен помещения сохраняются).
 */
export function clearPlayerColliders() {
  playerState.colliders.clear();
}

/**
 * Обновляет перемещение игрока за кадр с учётом deltaTime и направления взгляда камеры.
 * @param {number} deltaTime - Прошедшее время кадра в секундах.
 */
export function updatePlayer(deltaTime) {
  const {initialized, enabled, camera, input, velocity, moveSpeed, eyeHeight} = playerState;
  if (!initialized || !enabled || !camera) {
    return;
  }

  // Сохраняем высоту камеры строго на уровне глаз человека
  camera.position.y = eyeHeight;

  const dt = Number.isFinite(deltaTime) && deltaTime > 0
    ? Math.min(deltaTime, MAX_DELTA_TIME)
    : 0;
  if (dt <= 0) {
    return;
  }

  const strafeRaw = input.x;
  const forwardRaw = -input.y;
  const magnitude = Math.hypot(strafeRaw, forwardRaw);

  let targetVelX = 0;
  let targetVelZ = 0;

  if (magnitude > JOYSTICK_DEADZONE) {
    // Нормализация направления и мягкая нелинейная кривая отклика джойстика
    const dirStrafe = strafeRaw / magnitude;
    const dirForward = forwardRaw / magnitude;
    const rawFactor = magnitude >= 1 ? 1 : clamp((magnitude - JOYSTICK_DEADZONE) / (1 - JOYSTICK_DEADZONE), 0, 1);
    const speedFactor = rawFactor * (0.45 + 0.55 * rawFactor);

    const yaw = camera.rotation.y;
    const forwardX = -Math.sin(yaw);
    const forwardZ = -Math.cos(yaw);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);

    targetVelX = (forwardX * dirForward + rightX * dirStrafe) * moveSpeed * speedFactor;
    targetVelZ = (forwardZ * dirForward + rightZ * dirStrafe) * moveSpeed * speedFactor;
  }

  const isAccelerating = targetVelX !== 0 || targetVelZ !== 0;
  const blend = 1 - Math.exp(-(isAccelerating ? MOVE_ACCEL_RATE : MOVE_DECEL_RATE) * dt);

  velocity.x += (targetVelX - velocity.x) * blend;
  velocity.z += (targetVelZ - velocity.z) * blend;

  if (!isAccelerating && Math.hypot(velocity.x, velocity.z) < VELOCITY_EPSILON) {
    velocity.x = 0;
    velocity.z = 0;
    return;
  }

  const nextPos = {
    x: camera.position.x + velocity.x * dt,
    z: camera.position.z + velocity.z * dt,
  };

  resolveCollisions(nextPos);

  camera.position.x = nextPos.x;
  camera.position.z = nextPos.z;
  camera.position.y = eyeHeight;
}

/**
 * Возвращает состояние игрока.
 */
export function getPlayerState() {
  return playerState;
}

/**
 * Сбрасывает и освобождает ссылки игрока.
 */
export function disposePlayer() {
  resetPlayerInput();
  playerState.velocity.x = 0;
  playerState.velocity.z = 0;
  clearPlayerColliders();
  playerState.camera = null;
  playerState.initialized = false;
}

/**
 * Инициализирует контроллер перемещения игрока поверх существующей камеры от первого лица.
 *
 * @param {object} options
 * @param {import('three').PerspectiveCamera} options.camera - Существующая камера из camera.js.
 * @param {number} [options.moveSpeed=3.2] - Скорость передвижения (м/с).
 * @param {number} [options.eyeHeight=1.65] - Высота глаз камеры (м).
 * @param {number} [options.radius=0.35] - Радиус коллизии игрока (м).
 * @param {{ minX: number, maxX: number, minZ: number, maxZ: number }} [options.roomBounds]
 * @param {boolean} [options.enabled=true]
 * @param {boolean} [options.forceRecreate=false]
 * @returns {{
 *   update: typeof updatePlayer,
 *   setMoveInput: typeof setPlayerMoveInput,
 *   resetInput: typeof resetPlayerInput,
 *   setMoveSpeed: typeof setPlayerMoveSpeed,
 *   getMoveSpeed: typeof getPlayerMoveSpeed,
 *   setEnabled: typeof setPlayerEnabled,
 *   setRoomBounds: typeof setRoomBounds,
 *   addCollider: typeof addPlayerCollider,
 *   removeCollider: typeof removePlayerCollider,
 *   clearColliders: typeof clearPlayerColliders,
 *   dispose: typeof disposePlayer,
 * }}
 */
export function initPlayer(options = {}) {
  const {
    camera,
    moveSpeed = DEFAULT_MOVE_SPEED,
    eyeHeight = DEFAULT_EYE_HEIGHT,
    radius = DEFAULT_PLAYER_RADIUS,
    roomBounds = DEFAULT_ROOM_BOUNDS,
    enabled = true,
    forceRecreate = false,
  } = options;

  if (!camera) {
    throw new Error('[ParcelPoint:Player] Для инициализации игрока требуется существующая камера.');
  }

  if (forceRecreate) {
    clearPlayerColliders();
  }

  playerState.camera = camera;
  playerState.eyeHeight = Number.isFinite(eyeHeight) && eyeHeight > 0 ? eyeHeight : DEFAULT_EYE_HEIGHT;
  playerState.radius = Number.isFinite(radius) && radius > 0 ? radius : DEFAULT_PLAYER_RADIUS;
  setPlayerMoveSpeed(moveSpeed);
  setRoomBounds(roomBounds);
  setPlayerEnabled(enabled);
  resetPlayerInput();
  playerState.velocity.x = 0;
  playerState.velocity.z = 0;

  // Выравниваем стартовую позицию по границам и высоте глаз
  const startPos = {
    x: camera.position.x,
    z: camera.position.z,
  };
  resolveCollisions(startPos);
  camera.position.set(startPos.x, playerState.eyeHeight, startPos.z);

  playerState.initialized = true;

  return {
    update: updatePlayer,
    setMoveInput: setPlayerMoveInput,
    resetInput: resetPlayerInput,
    setMoveSpeed: setPlayerMoveSpeed,
    getMoveSpeed: getPlayerMoveSpeed,
    setEnabled: setPlayerEnabled,
    setRoomBounds,
    addCollider: addPlayerCollider,
    removeCollider: removePlayerCollider,
    clearColliders: clearPlayerColliders,
    dispose: disposePlayer,
  };
}
