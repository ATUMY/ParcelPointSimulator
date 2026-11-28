/**
 * Parcel Point Simulator — система игровых заказов (js/systems/orders.js).
 * Управляет созданием, генерацией, хранением, очередью и статусами заказов,
 * а также расчётом веса, требуемого размера коробки и требований к упаковке.
 * Совместима с будущими модулями products.js, parcels.js, packing.js, shipping.js и save.js.
 */

export const ORDER_STATUSES = Object.freeze({
  NEW: 'new',
  WAITING_FOR_PACKING: 'waiting_for_packing',
  PACKING: 'packing',
  READY_TO_SHIP: 'ready_to_ship',
  SHIPPED: 'shipped',
  CANCELLED: 'cancelled',
});

const VALID_ORDER_STATUS_SET = new Set(Object.values(ORDER_STATUSES));

export const ORDER_DIFFICULTIES = Object.freeze({
  SIMPLE: 'simple',
  NORMAL: 'normal',
  COMPLEX: 'complex',
});

const VALID_DIFFICULTY_SET = new Set(Object.values(ORDER_DIFFICULTIES));

export const PRODUCT_CATEGORIES = Object.freeze({
  ELECTRONICS: 'electronics',
  CLOTHING: 'clothing',
  SHOES: 'shoes',
  HOUSEHOLD: 'household',
  ACCESSORIES: 'accessories',
  FRAGILE: 'fragile',
});

const VALID_CATEGORY_SET = new Set(Object.values(PRODUCT_CATEGORIES));

export const BOX_SIZES = Object.freeze({
  SMALL: 'small',
  MEDIUM: 'medium',
  LARGE: 'large',
  EXTRA_LARGE: 'extra_large',
});

const BOX_DIMENSIONS_M = Object.freeze({
  [BOX_SIZES.SMALL]: Object.freeze({width: 0.28, height: 0.18, depth: 0.24, maxWeight: 4}),
  [BOX_SIZES.MEDIUM]: Object.freeze({width: 0.42, height: 0.28, depth: 0.34, maxWeight: 10}),
  [BOX_SIZES.LARGE]: Object.freeze({width: 0.58, height: 0.4, depth: 0.46, maxWeight: 20}),
  [BOX_SIZES.EXTRA_LARGE]: Object.freeze({width: 0.76, height: 0.54, depth: 0.6, maxWeight: 35}),
});

/**
 * Базовый каталог шаблонов товаров для генерации заказов (размеры указаны в метрах, вес в кг).
 * Используется до подключения полноценного модуля products.js и остаётся с ним совместимым.
 */
const PRODUCT_CATALOG = Object.freeze([
  // Электроника
  {
    templateId: 'elec_headphones',
    name: 'Беспроводные наушники',
    category: PRODUCT_CATEGORIES.ELECTRONICS,
    weight: 0.35,
    dimensions: {width: 0.2, height: 0.09, depth: 0.18},
    fragile: true,
  },
  {
    templateId: 'elec_smartwatch',
    name: 'Умные часы',
    category: PRODUCT_CATEGORIES.ELECTRONICS,
    weight: 0.18,
    dimensions: {width: 0.12, height: 0.07, depth: 0.1},
    fragile: true,
  },
  {
    templateId: 'elec_powerbank',
    name: 'Портативный аккумулятор',
    category: PRODUCT_CATEGORIES.ELECTRONICS,
    weight: 0.42,
    dimensions: {width: 0.16, height: 0.04, depth: 0.09},
    fragile: false,
  },
  {
    templateId: 'elec_keyboard',
    name: 'Беспроводная клавиатура',
    category: PRODUCT_CATEGORIES.ELECTRONICS,
    weight: 0.78,
    dimensions: {width: 0.38, height: 0.05, depth: 0.15},
    fragile: false,
  },
  {
    templateId: 'elec_speaker',
    name: 'Портативная колонка',
    category: PRODUCT_CATEGORIES.ELECTRONICS,
    weight: 0.95,
    dimensions: {width: 0.22, height: 0.11, depth: 0.11},
    fragile: true,
  },

  // Одежда
  {
    templateId: 'cloth_hoodie',
    name: 'Тёплое худи',
    category: PRODUCT_CATEGORIES.CLOTHING,
    weight: 0.62,
    dimensions: {width: 0.32, height: 0.09, depth: 0.25},
    fragile: false,
  },
  {
    templateId: 'cloth_jacket',
    name: 'Демисезонная куртка',
    category: PRODUCT_CATEGORIES.CLOTHING,
    weight: 1.15,
    dimensions: {width: 0.42, height: 0.14, depth: 0.32},
    fragile: false,
  },
  {
    templateId: 'cloth_tshirts',
    name: 'Набор футболок (2 шт.)',
    category: PRODUCT_CATEGORIES.CLOTHING,
    weight: 0.45,
    dimensions: {width: 0.26, height: 0.06, depth: 0.22},
    fragile: false,
  },
  {
    templateId: 'cloth_sweater',
    name: 'Вязаный свитер',
    category: PRODUCT_CATEGORIES.CLOTHING,
    weight: 0.58,
    dimensions: {width: 0.3, height: 0.08, depth: 0.24},
    fragile: false,
  },

  // Обувь
  {
    templateId: 'shoe_sneakers',
    name: 'Кроссовки повседневные',
    category: PRODUCT_CATEGORIES.SHOES,
    weight: 0.92,
    dimensions: {width: 0.33, height: 0.13, depth: 0.22},
    fragile: false,
  },
  {
    templateId: 'shoe_boots',
    name: 'Кожаные ботинки',
    category: PRODUCT_CATEGORIES.SHOES,
    weight: 1.45,
    dimensions: {width: 0.36, height: 0.16, depth: 0.25},
    fragile: false,
  },
  {
    templateId: 'shoe_slippers',
    name: 'Домашние тапочки',
    category: PRODUCT_CATEGORIES.SHOES,
    weight: 0.38,
    dimensions: {width: 0.28, height: 0.09, depth: 0.18},
    fragile: false,
  },
  {
    templateId: 'shoe_trainers',
    name: 'Беговые кеды',
    category: PRODUCT_CATEGORIES.SHOES,
    weight: 0.78,
    dimensions: {width: 0.32, height: 0.12, depth: 0.21},
    fragile: false,
  },

  // Бытовые товары
  {
    templateId: 'house_kettle',
    name: 'Электрический чайник',
    category: PRODUCT_CATEGORIES.HOUSEHOLD,
    weight: 1.35,
    dimensions: {width: 0.24, height: 0.25, depth: 0.21},
    fragile: true,
  },
  {
    templateId: 'house_thermos',
    name: 'Термос из стали',
    category: PRODUCT_CATEGORIES.HOUSEHOLD,
    weight: 0.55,
    dimensions: {width: 0.1, height: 0.28, depth: 0.1},
    fragile: false,
  },
  {
    templateId: 'house_organizer',
    name: 'Настольный органайзер',
    category: PRODUCT_CATEGORIES.HOUSEHOLD,
    weight: 0.68,
    dimensions: {width: 0.26, height: 0.14, depth: 0.18},
    fragile: false,
  },
  {
    templateId: 'house_iron',
    name: 'Паровой утюг',
    category: PRODUCT_CATEGORIES.HOUSEHOLD,
    weight: 1.5,
    dimensions: {width: 0.31, height: 0.16, depth: 0.15},
    fragile: false,
  },
  {
    templateId: 'house_lamp',
    name: 'Светодиодная лампа',
    category: PRODUCT_CATEGORIES.HOUSEHOLD,
    weight: 0.85,
    dimensions: {width: 0.18, height: 0.34, depth: 0.18},
    fragile: true,
  },

  // Аксессуары
  {
    templateId: 'acc_backpack',
    name: 'Городской рюкзак',
    category: PRODUCT_CATEGORIES.ACCESSORIES,
    weight: 0.75,
    dimensions: {width: 0.36, height: 0.14, depth: 0.28},
    fragile: false,
  },
  {
    templateId: 'acc_sunglasses',
    name: 'Солнцезащитные очки',
    category: PRODUCT_CATEGORIES.ACCESSORIES,
    weight: 0.14,
    dimensions: {width: 0.17, height: 0.06, depth: 0.07},
    fragile: true,
  },
  {
    templateId: 'acc_belt',
    name: 'Кожаный ремень',
    category: PRODUCT_CATEGORIES.ACCESSORIES,
    weight: 0.26,
    dimensions: {width: 0.15, height: 0.06, depth: 0.15},
    fragile: false,
  },
  {
    templateId: 'acc_umbrella',
    name: 'Складной зонт',
    category: PRODUCT_CATEGORIES.ACCESSORIES,
    weight: 0.36,
    dimensions: {width: 0.3, height: 0.06, depth: 0.07},
    fragile: false,
  },

  // Хрупкие предметы
  {
    templateId: 'frag_mug',
    name: 'Керамическая кружка',
    category: PRODUCT_CATEGORIES.FRAGILE,
    weight: 0.4,
    dimensions: {width: 0.12, height: 0.12, depth: 0.11},
    fragile: true,
  },
  {
    templateId: 'frag_vase',
    name: 'Стеклянная ваза',
    category: PRODUCT_CATEGORIES.FRAGILE,
    weight: 1.1,
    dimensions: {width: 0.16, height: 0.29, depth: 0.16},
    fragile: true,
  },
  {
    templateId: 'frag_glasses',
    name: 'Набор бокалов (2 шт.)',
    category: PRODUCT_CATEGORIES.FRAGILE,
    weight: 0.72,
    dimensions: {width: 0.22, height: 0.24, depth: 0.14},
    fragile: true,
  },
  {
    templateId: 'frag_plates',
    name: 'Фарфоровая тарелка',
    category: PRODUCT_CATEGORIES.FRAGILE,
    weight: 0.65,
    dimensions: {width: 0.26, height: 0.05, depth: 0.26},
    fragile: true,
  },
  {
    templateId: 'frag_figurine',
    name: 'Декоративная статуэтка',
    category: PRODUCT_CATEGORIES.FRAGILE,
    weight: 0.58,
    dimensions: {width: 0.15, height: 0.22, depth: 0.14},
    fragile: true,
  },
]);

/**
 * Внутреннее состояние системы заказов.
 */
const ordersState = {
  initialized: false,
  nextSequence: 1001,
  idCounter: 0,
  lastGeneratedSignature: '',
  orders: [], // Array<Order>
  ordersById: new Map(), // Map<string, Order>
};

/**
 * Округляет число до 2 знаков после запятой.
 * @param {number} value
 * @returns {number}
 */
function roundTwo(value) {
  return Math.round(value * 100) / 100;
}

/**
 * Генерирует уникальный строковый ID.
 * @param {string} prefix
 * @returns {string}
 */
function createUniqueId(prefix) {
  ordersState.idCounter += 1;
  const randomPart = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${Date.now().toString(36)}_${ordersState.idCounter}_${randomPart}`;
}

/**
 * Форматирует номер заказа и увеличивает счётчик.
 * @param {string | number | null | undefined} [explicitNumber]
 * @returns {string}
 */
function resolveOrderNumber(explicitNumber) {
  if (typeof explicitNumber === 'string' && explicitNumber.trim().length > 0) {
    return explicitNumber.trim();
  }
  if (Number.isFinite(explicitNumber) && explicitNumber > 0) {
    return `PP-${Math.floor(explicitNumber)}`;
  }

  const seq = ordersState.nextSequence;
  ordersState.nextSequence += 1;
  return `PP-${seq}`;
}

/**
 * Проверяет и нормализует размеры товара { width, height, depth }.
 * @param {object | null | undefined} dimensions
 * @returns {{ width: number, height: number, depth: number }}
 */
function normalizeDimensions(dimensions) {
  const width = Number(dimensions?.width);
  const height = Number(dimensions?.height);
  const depth = Number(dimensions?.depth);

  return {
    width: Number.isFinite(width) && width > 0 ? roundTwo(width) : 0.15,
    height: Number.isFinite(height) && height > 0 ? roundTwo(height) : 0.1,
    depth: Number.isFinite(depth) && depth > 0 ? roundTwo(depth) : 0.15,
  };
}

/**
 * Нормализует и валидирует один товар заказа.
 * @param {object} rawItem
 * @returns {object | null}
 */
function normalizeOrderItem(rawItem) {
  if (!rawItem || typeof rawItem !== 'object') {
    return null;
  }

  const name = typeof rawItem.name === 'string' ? rawItem.name.trim() : '';
  if (!name) {
    return null;
  }

  const category = VALID_CATEGORY_SET.has(rawItem.category)
    ? rawItem.category
    : PRODUCT_CATEGORIES.HOUSEHOLD;

  const weight = Number(rawItem.weight);
  const quantity = Math.floor(Number(rawItem.quantity ?? 1));

  if (!Number.isFinite(weight) || weight <= 0 || !Number.isFinite(quantity) || quantity < 1) {
    return null;
  }

  const id =
    typeof rawItem.id === 'string' && rawItem.id.trim().length > 0
      ? rawItem.id.trim()
      : createUniqueId('item');

  const templateId =
    typeof rawItem.templateId === 'string' && rawItem.templateId.trim().length > 0
      ? rawItem.templateId.trim()
      : id;

  const fragile =
    Boolean(rawItem.fragile) || category === PRODUCT_CATEGORIES.FRAGILE;

  return {
    id,
    templateId,
    name,
    category,
    weight: roundTwo(weight),
    dimensions: normalizeDimensions(rawItem.dimensions),
    fragile,
    quantity,
  };
}

/**
 * Рассчитывает суммарный вес, требуемый размер коробки, наполнитель и требования к упаковке.
 * @param {Array<object>} items
 * @param {object} [overrides]
 */
function calculateOrderLogistics(items, overrides = {}) {
  let totalWeight = 0;
  let totalVolume = 0;
  let maxW = 0;
  let maxH = 0;
  let maxD = 0;
  let totalUnits = 0;
  let hasFragileItem = false;
  let hasElectronics = false;

  for (const item of items) {
    const qty = item.quantity;
    totalUnits += qty;
    totalWeight += item.weight * qty;

    const {width, height, depth} = item.dimensions;
    totalVolume += width * height * depth * qty;
    maxW = Math.max(maxW, width);
    maxH = Math.max(maxH, height);
    maxD = Math.max(maxD, depth);

    if (item.fragile || item.category === PRODUCT_CATEGORIES.FRAGILE) {
      hasFragileItem = true;
    }
    if (item.category === PRODUCT_CATEGORIES.ELECTRONICS) {
      hasElectronics = true;
    }
  }

  const needsProtectiveFiller =
    overrides.needsProtectiveFiller !== undefined
      ? Boolean(overrides.needsProtectiveFiller)
      : hasFragileItem || hasElectronics;

  // Учитываем запас объёма под наполнитель и укладку нескольких единиц
  const packingFactor = needsProtectiveFiller ? 1.55 : 1.3;
  const requiredVolume = totalVolume * packingFactor;
  const clearance = needsProtectiveFiller ? 0.04 : 0.02;

  let computedBoxSize = BOX_SIZES.EXTRA_LARGE;
  const boxOrder = [
    BOX_SIZES.SMALL,
    BOX_SIZES.MEDIUM,
    BOX_SIZES.LARGE,
    BOX_SIZES.EXTRA_LARGE,
  ];

  for (const sizeKey of boxOrder) {
    const box = BOX_DIMENSIONS_M[sizeKey];
    const boxVolume = box.width * box.height * box.depth;
    const fitsDimensions =
      maxW + clearance <= box.width &&
      maxH + clearance <= box.height &&
      maxD + clearance <= box.depth;
    const fitsWeight = totalWeight <= box.maxWeight;
    const fitsVolume = requiredVolume <= boxVolume * 0.85;

    if (fitsDimensions && fitsWeight && fitsVolume) {
      computedBoxSize = sizeKey;
      break;
    }
  }

  const explicitBoxSize = overrides.requiredBoxSize || overrides.packingRequirements?.boxSize;
  const requiredBoxSize = Object.values(BOX_SIZES).includes(explicitBoxSize)
    ? explicitBoxSize
    : computedBoxSize;

  const requiresFragileLabel =
    overrides.packingRequirements?.requiresFragileLabel !== undefined
      ? Boolean(overrides.packingRequirements.requiresFragileLabel)
      : hasFragileItem;

  const keepUpright =
    overrides.packingRequirements?.keepUpright !== undefined
      ? Boolean(overrides.packingRequirements.keepUpright)
      : hasFragileItem && maxH >= 0.2;

  const separateFragileItems =
    overrides.packingRequirements?.separateFragileItems !== undefined
      ? Boolean(overrides.packingRequirements.separateFragileItems)
      : hasFragileItem && totalUnits > 1;

  const requiresTapeSeal =
    overrides.packingRequirements?.requiresTapeSeal !== undefined
      ? Boolean(overrides.packingRequirements.requiresTapeSeal)
      : true;

  const notes = Array.isArray(overrides.packingRequirements?.notes)
    ? overrides.packingRequirements.notes.filter((n) => typeof n === 'string' && n.trim().length > 0)
    : [];

  if (notes.length === 0) {
    if (needsProtectiveFiller) {
      notes.push('Добавить защитный наполнитель');
    }
    if (requiresFragileLabel) {
      notes.push('Наклеить маркировку «Хрупкое»');
    }
    if (separateFragileItems) {
      notes.push('Разделить хрупкие товары при укладке');
    }
    if (keepUpright) {
      notes.push('Не переворачивать коробку');
    }
    if (notes.length === 0) {
      notes.push('Стандартная упаковка и заклейка скотчем');
    }
  }

  return {
    totalWeight: roundTwo(totalWeight),
    totalItemsCount: totalUnits,
    requiredBoxSize,
    needsProtectiveFiller,
    packingRequirements: {
      boxSize: requiredBoxSize,
      requiresFiller: needsProtectiveFiller,
      requiresFragileLabel,
      requiresTapeSeal,
      keepUpright,
      separateFragileItems,
      notes,
    },
  };
}

/**
 * Создаёт безопасную JSON-совместимую копию заказа (подходит для localStorage).
 * @param {object} order
 * @returns {object}
 */
function cloneOrder(order) {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    difficulty: order.difficulty,
    status: order.status,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    totalWeight: order.totalWeight,
    totalItemsCount: order.totalItemsCount,
    requiredBoxSize: order.requiredBoxSize,
    needsProtectiveFiller: order.needsProtectiveFiller,
    packingRequirements: {
      ...order.packingRequirements,
      notes: [...order.packingRequirements.notes],
    },
    items: order.items.map((item) => ({
      ...item,
      dimensions: {...item.dimensions},
    })),
  };
}

/**
 * Возвращает случайное целое число в диапазоне [min, max].
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Перемешивает копию массива (алгоритм Фишера — Йетса).
 * @template T
 * @param {readonly T[]} list
 * @returns {T[]}
 */
function shuffleArray(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Создаёт и регистрирует заказ из переданных данных.
 *
 * @param {object} [orderData]
 * @param {string} [orderData.id]
 * @param {string | number} [orderData.orderNumber]
 * @param {Array<object>} orderData.items
 * @param {'simple' | 'normal' | 'complex'} [orderData.difficulty]
 * @param {'new' | 'waiting_for_packing' | 'packing' | 'ready_to_ship' | 'shipped' | 'cancelled'} [orderData.status='new']
 * @param {string} [orderData.requiredBoxSize]
 * @param {boolean} [orderData.needsProtectiveFiller]
 * @param {object} [orderData.packingRequirements]
 * @param {number} [orderData.createdAt]
 * @param {boolean} [orderData.addToStore=true]
 * @returns {object | null} Созданный заказ или null при некорректных данных.
 */
export function createOrder(orderData = {}) {
  if (!orderData || typeof orderData !== 'object') {
    console.warn('[ParcelPoint:Orders] Некорректные данные при создании заказа.');
    return null;
  }

  if (!Array.isArray(orderData.items) || orderData.items.length === 0) {
    console.warn('[ParcelPoint:Orders] Невозможно создать заказ без списка товаров.');
    return null;
  }

  const normalizedItems = [];
  for (const rawItem of orderData.items) {
    const item = normalizeOrderItem(rawItem);
    if (!item) {
      console.warn('[ParcelPoint:Orders] Обнаружен некорректный товар в заказе — создание отменено.', rawItem);
      return null;
    }
    normalizedItems.push(item);
  }

  const requestedStatus = orderData.status ?? ORDER_STATUSES.NEW;
  if (!VALID_ORDER_STATUS_SET.has(requestedStatus)) {
    console.warn(`[ParcelPoint:Orders] Неизвестный статус заказа: "${requestedStatus}".`);
    return null;
  }

  let id =
    typeof orderData.id === 'string' && orderData.id.trim().length > 0
      ? orderData.id.trim()
      : createUniqueId('ord');

  if (ordersState.ordersById.has(id)) {
    id = createUniqueId('ord');
  }

  const createdAt =
    Number.isFinite(orderData.createdAt) && orderData.createdAt > 0
      ? orderData.createdAt
      : Date.now();
  const updatedAt =
    Number.isFinite(orderData.updatedAt) && orderData.updatedAt >= createdAt
      ? orderData.updatedAt
      : createdAt;

  const logistics = calculateOrderLogistics(normalizedItems, orderData);

  let difficulty = orderData.difficulty;
  if (!VALID_DIFFICULTY_SET.has(difficulty)) {
    if (normalizedItems.length === 1 && !logistics.needsProtectiveFiller) {
      difficulty = ORDER_DIFFICULTIES.SIMPLE;
    } else if (normalizedItems.length >= 3 || (logistics.needsProtectiveFiller && normalizedItems.length >= 2)) {
      difficulty = ORDER_DIFFICULTIES.COMPLEX;
    } else {
      difficulty = ORDER_DIFFICULTIES.NORMAL;
    }
  }

  const order = {
    id,
    orderNumber: resolveOrderNumber(orderData.orderNumber),
    items: normalizedItems,
    totalItemsCount: logistics.totalItemsCount,
    totalWeight: logistics.totalWeight,
    requiredBoxSize: logistics.requiredBoxSize,
    needsProtectiveFiller: logistics.needsProtectiveFiller,
    packingRequirements: logistics.packingRequirements,
    difficulty,
    status: requestedStatus,
    createdAt,
    updatedAt,
  };

  if (orderData.addToStore !== false) {
    ordersState.orders.push(order);
    ordersState.ordersById.set(order.id, order);
  }

  return cloneOrder(order);
}

/**
 * Генерирует новый случайный заказ с учётом уровня сложности и защиты от повторений.
 *
 * @param {object | 'simple' | 'normal' | 'complex'} [options]
 * @param {'simple' | 'normal' | 'complex'} [options.difficulty]
 * @param {string} [options.status='new']
 * @param {boolean} [options.addToStore=true]
 * @returns {object | null}
 */
export function generateOrder(options = {}) {
  const opts = typeof options === 'string' ? {difficulty: options} : (options || {});
  const difficulties = [
    ORDER_DIFFICULTIES.SIMPLE,
    ORDER_DIFFICULTIES.NORMAL,
    ORDER_DIFFICULTIES.COMPLEX,
  ];

  const difficulty = VALID_DIFFICULTY_SET.has(opts.difficulty)
    ? opts.difficulty
    : difficulties[Math.floor(Math.random() * difficulties.length)];

  const status = VALID_ORDER_STATUS_SET.has(opts.status)
    ? opts.status
    : ORDER_STATUSES.NEW;

  const pickItemsForDifficulty = () => {
    if (difficulty === ORDER_DIFFICULTIES.SIMPLE) {
      const pool = shuffleArray(PRODUCT_CATALOG);
      const chosen = pool[0];
      return [
        {
          ...chosen,
          id: createUniqueId('item'),
          quantity: 1,
        },
      ];
    }

    if (difficulty === ORDER_DIFFICULTIES.NORMAL) {
      const count = randomInt(2, 3);
      const pool = shuffleArray(PRODUCT_CATALOG).slice(0, count);
      return pool.map((tpl, idx) => ({
        ...tpl,
        id: createUniqueId('item'),
        quantity: idx === 0 && Math.random() < 0.35 ? 2 : 1,
      }));
    }

    // Сложный заказ: 3-5 разных позиций, обязательно присутствует минимум 1 хрупкий товар или электроника
    const count = randomInt(3, 5);
    const fragilePool = shuffleArray(
      PRODUCT_CATALOG.filter(
        (item) => item.fragile || item.category === PRODUCT_CATEGORIES.FRAGILE,
      ),
    );
    const restPool = shuffleArray(
      PRODUCT_CATALOG.filter((item) => item.templateId !== fragilePool[0].templateId),
    );
    const selected = [fragilePool[0], ...restPool.slice(0, count - 1)];

    return shuffleArray(selected).map((tpl, idx) => ({
      ...tpl,
      id: createUniqueId('item'),
      quantity: idx < 2 && Math.random() < 0.5 ? 2 : 1,
    }));
  };

  // Несколько попыток, чтобы подряд не выпадала одинаковая комбинация товаров
  let chosenItems = pickItemsForDifficulty();
  let signature = chosenItems.map((i) => `${i.templateId}:${i.quantity}`).sort().join('|');

  for (let attempt = 0; attempt < 5 && signature === ordersState.lastGeneratedSignature; attempt += 1) {
    chosenItems = pickItemsForDifficulty();
    signature = chosenItems.map((i) => `${i.templateId}:${i.quantity}`).sort().join('|');
  }

  ordersState.lastGeneratedSignature = signature;

  const extraOverrides =
    difficulty === ORDER_DIFFICULTIES.COMPLEX
      ? {
          needsProtectiveFiller: true,
          packingRequirements: {
            requiresFiller: true,
            separateFragileItems: true,
          },
        }
      : {};

  return createOrder({
    items: chosenItems,
    difficulty,
    status,
    addToStore: opts.addToStore !== false,
    ...extraOverrides,
  });
}

/**
 * Возвращает заказ по его уникальному ID.
 * @param {string} orderId
 * @returns {object | null}
 */
export function getOrderById(orderId) {
  if (typeof orderId !== 'string' || !orderId.trim()) {
    return null;
  }

  const order = ordersState.ordersById.get(orderId.trim());
  return order ? cloneOrder(order) : null;
}

/**
 * Возвращает список всех заказов (с опциональной фильтрацией по статусу или сложности).
 * @param {{ status?: string, difficulty?: string } | null} [filter]
 * @returns {Array<object>}
 */
export function getAllOrders(filter = null) {
  let list = ordersState.orders;

  if (filter && typeof filter === 'object') {
    list = list.filter((order) => {
      if (filter.status && order.status !== filter.status) {
        return false;
      }
      if (filter.difficulty && order.difficulty !== filter.difficulty) {
        return false;
      }
      return true;
    });
  }

  return list.map((order) => cloneOrder(order));
}

/**
 * Обновляет статус существующего заказа.
 * @param {string} orderId
 * @param {string} status
 * @returns {object | null} Обновлённый заказ или null, если заказ/статус некорректны.
 */
export function updateOrderStatus(orderId, status) {
  if (typeof orderId !== 'string' || !orderId.trim()) {
    console.warn('[ParcelPoint:Orders] Некорректный ID заказа при смене статуса.');
    return null;
  }

  if (!VALID_ORDER_STATUS_SET.has(status)) {
    console.warn(`[ParcelPoint:Orders] Недопустимый статус заказа: "${status}".`);
    return null;
  }

  const order = ordersState.ordersById.get(orderId.trim());
  if (!order) {
    console.warn(`[ParcelPoint:Orders] Заказ с ID "${orderId}" не найден.`);
    return null;
  }

  order.status = status;
  order.updatedAt = Date.now();
  return cloneOrder(order);
}

/**
 * Удаляет заказ из системы по его ID.
 * @param {string} orderId
 * @returns {boolean} true, если заказ был найден и удалён.
 */
export function removeOrder(orderId) {
  if (typeof orderId !== 'string' || !orderId.trim()) {
    return false;
  }

  const cleanId = orderId.trim();
  if (!ordersState.ordersById.has(cleanId)) {
    return false;
  }

  ordersState.ordersById.delete(cleanId);
  const index = ordersState.orders.findIndex((order) => order.id === cleanId);
  if (index !== -1) {
    ordersState.orders.splice(index, 1);
  }

  return true;
}

/**
 * Возвращает следующий актуальный заказ для работы (по умолчанию ожидающий упаковки или новый).
 * @param {string[]} [priorityStatuses]
 * @returns {object | null}
 */
export function getNextOrder(
  priorityStatuses = [ORDER_STATUSES.WAITING_FOR_PACKING, ORDER_STATUSES.NEW],
) {
  const statusList = Array.isArray(priorityStatuses) && priorityStatuses.length > 0
    ? priorityStatuses
    : [ORDER_STATUSES.WAITING_FOR_PACKING, ORDER_STATUSES.NEW];

  for (const targetStatus of statusList) {
    if (!VALID_ORDER_STATUS_SET.has(targetStatus)) {
      continue;
    }

    const found = ordersState.orders.find((order) => order.status === targetStatus);
    if (found) {
      return cloneOrder(found);
    }
  }

  return null;
}

/**
 * Возвращает копию каталога товаров (для будущих модулей products.js и packing.js).
 * @returns {Array<object>}
 */
export function getProductCatalog() {
  return PRODUCT_CATALOG.map((item) => ({
    ...item,
    dimensions: {...item.dimensions},
  }));
}

/**
 * Очищает все заказы и сбрасывает счётчик номеров заказов.
 */
export function clearOrders() {
  ordersState.orders.length = 0;
  ordersState.ordersById.clear();
  ordersState.nextSequence = 1001;
  ordersState.lastGeneratedSignature = '';
}

/**
 * Сериализует текущее состояние заказов в простой объект для сохранения в localStorage (save.js).
 * @returns {{ nextSequence: number, orders: Array<object> }}
 */
export function exportOrdersState() {
  return {
    nextSequence: ordersState.nextSequence,
    orders: getAllOrders(),
  };
}

/**
 * Восстанавливает состояние заказов из сохранённых данных (localStorage / save.js).
 * @param {{ nextSequence?: number, orders?: Array<object> } | null} snapshot
 * @returns {number} Количество восстановленных заказов.
 */
export function importOrdersState(snapshot) {
  clearOrders();

  if (!snapshot || typeof snapshot !== 'object') {
    return 0;
  }

  if (Number.isFinite(snapshot.nextSequence) && snapshot.nextSequence >= 1001) {
    ordersState.nextSequence = Math.floor(snapshot.nextSequence);
  }

  let restoredCount = 0;
  if (Array.isArray(snapshot.orders)) {
    for (const rawOrder of snapshot.orders) {
      const created = createOrder({
        ...rawOrder,
        addToStore: true,
      });
      if (created) {
        restoredCount += 1;
      }
    }
  }

  return restoredCount;
}

/**
 * Инициализирует систему заказов (подключение к main.js и будущей системе сохранений).
 * @param {{ forceRecreate?: boolean, savedState?: object | null }} [options]
 */
export function initOrders(options = {}) {
  const {forceRecreate = false, savedState = null} = options;

  if (savedState && typeof savedState === 'object') {
    importOrdersState(savedState);
  } else if (!ordersState.initialized || forceRecreate) {
    clearOrders();
  }

  ordersState.initialized = true;

  return {
    createOrder,
    generateOrder,
    getOrderById,
    getAllOrders,
    updateOrderStatus,
    removeOrder,
    getNextOrder,
    getProductCatalog,
    clearOrders,
    exportState: exportOrdersState,
    importState: importOrdersState,
  };
}
