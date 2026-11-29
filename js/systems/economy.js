/**
 * Parcel Point Simulator — финансовая и экономическая система (js/systems/economy.js).
 * Управляет балансом игрока, доходами за обслуживание и отправку посылок,
 * расходами на фактически использованные материалы, историей операций и сохранением.
 */

const ECONOMY_STORAGE_KEY = 'parcel_point_economy_v1';
const DEFAULT_INITIAL_BALANCE = 1500;
const MAX_HISTORY_RECORDS = 300;

export const TRANSACTION_TYPES = Object.freeze({
  INCOME: 'income',
  EXPENSE: 'expense',
});

export const ECONOMY_SUPPLY_COSTS = Object.freeze({
  box: Object.freeze({
    small: Object.freeze({name: 'Упаковочная коробка (малая)', cost: 25}),
    medium: Object.freeze({name: 'Упаковочная коробка (средняя)', cost: 40}),
    large: Object.freeze({name: 'Упаковочная коробка (большая)', cost: 65}),
    extra_large: Object.freeze({name: 'Упаковочная коробка (крупная)', cost: 90}),
  }),
  filler: Object.freeze({
    foam: Object.freeze({name: 'Защитный наполнитель (поролон)', cost: 20}),
  }),
  tape: Object.freeze({
    strip: Object.freeze({name: 'Упаковочный скотч', cost: 8}),
  }),
  label: Object.freeze({
    shipping_label: Object.freeze({name: 'Транспортная этикетка', cost: 10}),
  }),
});

export const ECONOMY_REWARD_RATES = Object.freeze({
  send_parcel: Object.freeze({
    simple: 140,
    normal: 220,
    complex: 320,
    perItemBonus: 25,
    fragileServiceBonus: 45,
  }),
  pickup_order: Object.freeze({
    base: 130,
    perItemBonus: 25,
  }),
  receive_parcel: Object.freeze({
    base: 120,
    perItemBonus: 20,
  }),
  delivery_info: Object.freeze({
    base: 60,
  }),
});

const economyState = {
  initialized: false,
  balance: DEFAULT_INITIAL_BALANCE,
  totalIncome: 0,
  totalExpenses: 0,
  transactions: [],
  nextTxSeq: 1,
  hudBalanceEl: null,
  hudTimeEl: null,
  listeners: new Set(),
};

function roundMoney(value) {
  return Math.round(Number(value) * 100) / 100;
}

function formatCurrency(amount) {
  const numeric = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${numeric.toLocaleString('ru-RU')} ₽`;
}

function formatCurrentDate() {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yyyy = now.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

function resolveGameTime() {
  const timeEl = economyState.hudTimeEl || document.getElementById('hud-time');
  const raw = timeEl?.textContent?.trim();
  return raw || '08:00';
}

function createTransactionId() {
  const seq = economyState.nextTxSeq;
  economyState.nextTxSeq += 1;
  const rand = Math.random().toString(36).slice(2, 6);
  return `tx_${seq}_${Date.now().toString(36)}_${rand}`;
}

function cloneTransaction(tx) {
  return {
    id: tx.id,
    type: tx.type,
    name: tx.name,
    amount: tx.amount,
    date: tx.date,
    gameTime: tx.gameTime,
    timestamp: tx.timestamp,
    orderId: tx.orderId || null,
    orderNumber: tx.orderNumber || null,
    category: tx.category || 'other',
  };
}

function updateBalanceHud() {
  const el = economyState.hudBalanceEl || document.getElementById('hud-balance');
  if (el) {
    el.textContent = formatCurrency(economyState.balance);
  }
}

function notifyEconomyChange(lastTransaction = null) {
  updateBalanceHud();
  const summary = getEconomySummary();
  for (const listener of economyState.listeners) {
    try {
      listener(summary, lastTransaction ? cloneTransaction(lastTransaction) : null);
    } catch (error) {
      console.warn('[ParcelPoint:Economy] Ошибка в подписчике изменений баланса:', error);
    }
  }
}

function recordTransaction(type, amount, meta = {}) {
  const tx = {
    id: createTransactionId(),
    type,
    name:
      typeof meta.name === 'string' && meta.name.trim()
        ? meta.name.trim()
        : type === TRANSACTION_TYPES.INCOME
          ? 'Доход от услуги'
          : 'Расход на материалы',
    amount: roundMoney(amount),
    date: typeof meta.date === 'string' && meta.date ? meta.date : formatCurrentDate(),
    gameTime:
      typeof meta.gameTime === 'string' && meta.gameTime
        ? meta.gameTime
        : resolveGameTime(),
    timestamp: Date.now(),
    orderId: typeof meta.orderId === 'string' ? meta.orderId : null,
    orderNumber: typeof meta.orderNumber === 'string' ? meta.orderNumber : null,
    category: typeof meta.category === 'string' ? meta.category : 'other',
  };

  economyState.transactions.unshift(tx);
  if (economyState.transactions.length > MAX_HISTORY_RECORDS) {
    economyState.transactions.length = MAX_HISTORY_RECORDS;
  }

  return tx;
}

/**
 * Возвращает текущий баланс игрока.
 * @returns {number}
 */
export function getBalance() {
  return roundMoney(economyState.balance);
}

/**
 * Проверяет, достаточно ли средств для списания указанной суммы.
 * @param {number} amount
 * @returns {boolean}
 */
export function canAfford(amount) {
  const numeric = roundMoney(amount);
  return Number.isFinite(numeric) && numeric >= 0 && economyState.balance + 1e-6 >= numeric;
}

/**
 * Начисляет деньги на счёт игрока и записывает операцию в историю.
 * @param {number} amount
 * @param {object} [meta]
 * @returns {{ success: boolean, balance: number, transaction: object | null, reason?: string }}
 */
export function addMoney(amount, meta = {}) {
  const numeric = roundMoney(amount);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return {
      success: false,
      balance: getBalance(),
      transaction: null,
      reason: 'Сумма начисления должна быть больше нуля.',
    };
  }

  economyState.balance = roundMoney(economyState.balance + numeric);
  economyState.totalIncome = roundMoney(economyState.totalIncome + numeric);

  const tx = recordTransaction(TRANSACTION_TYPES.INCOME, numeric, meta);
  saveEconomy();
  notifyEconomyChange(tx);

  return {
    success: true,
    balance: getBalance(),
    transaction: cloneTransaction(tx),
  };
}

/**
 * Списывает деньги со счёта игрока (не допуская отрицательного баланса).
 * @param {number} amount
 * @param {object} [meta]
 * @returns {{ success: boolean, balance: number, transaction: object | null, reason?: string }}
 */
export function removeMoney(amount, meta = {}) {
  const numeric = roundMoney(amount);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return {
      success: false,
      balance: getBalance(),
      transaction: null,
      reason: 'Сумма списания должна быть больше нуля.',
    };
  }

  if (economyState.balance + 1e-6 < numeric) {
    return {
      success: false,
      balance: getBalance(),
      transaction: null,
      reason: `Недостаточно средств (требуется ${formatCurrency(numeric)}, доступно ${formatCurrency(economyState.balance)}).`,
    };
  }

  economyState.balance = Math.max(0, roundMoney(economyState.balance - numeric));
  economyState.totalExpenses = roundMoney(economyState.totalExpenses + numeric);

  const tx = recordTransaction(TRANSACTION_TYPES.EXPENSE, numeric, meta);
  saveEconomy();
  notifyEconomyChange(tx);

  return {
    success: true,
    balance: getBalance(),
    transaction: cloneTransaction(tx),
  };
}

/**
 * Возвращает историю финансовых операций с фильтрацией по типу, заказу или категории.
 * @param {'all' | 'income' | 'expense' | { type?: string, orderId?: string, category?: string, limit?: number }} [filter='all']
 * @returns {Array<object>}
 */
export function getTransactionHistory(filter = 'all') {
  let typeFilter = null;
  let orderIdFilter = null;
  let categoryFilter = null;
  let limit = null;

  if (typeof filter === 'string') {
    if (filter === TRANSACTION_TYPES.INCOME || filter === TRANSACTION_TYPES.EXPENSE) {
      typeFilter = filter;
    }
  } else if (filter && typeof filter === 'object') {
    if (filter.type === TRANSACTION_TYPES.INCOME || filter.type === TRANSACTION_TYPES.EXPENSE) {
      typeFilter = filter.type;
    }
    if (typeof filter.orderId === 'string' && filter.orderId.trim()) {
      orderIdFilter = filter.orderId.trim();
    }
    if (typeof filter.category === 'string' && filter.category.trim()) {
      categoryFilter = filter.category.trim();
    }
    if (Number.isFinite(filter.limit) && filter.limit > 0) {
      limit = Math.floor(filter.limit);
    }
  }

  let list = economyState.transactions.filter((tx) => {
    if (typeFilter && tx.type !== typeFilter) {
      return false;
    }
    if (orderIdFilter && tx.orderId !== orderIdFilter) {
      return false;
    }
    if (categoryFilter && tx.category !== categoryFilter) {
      return false;
    }
    return true;
  });

  if (limit !== null) {
    list = list.slice(0, limit);
  }

  return list.map(cloneTransaction);
}

/**
 * Возвращает общую сумму заработка игрока.
 * @returns {number}
 */
export function getTotalIncome() {
  return roundMoney(economyState.totalIncome);
}

/**
 * Возвращает общую сумму расходов игрока.
 * @returns {number}
 */
export function getTotalExpenses() {
  return roundMoney(economyState.totalExpenses);
}

/**
 * Сохраняет экономическое состояние в localStorage.
 * @returns {boolean}
 */
export function saveEconomy() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return false;
    }
    const payload = {
      version: 1,
      balance: getBalance(),
      totalIncome: getTotalIncome(),
      totalExpenses: getTotalExpenses(),
      nextTxSeq: economyState.nextTxSeq,
      transactions: economyState.transactions.map(cloneTransaction),
    };
    window.localStorage.setItem(ECONOMY_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch (error) {
    console.warn('[ParcelPoint:Economy] Не удалось сохранить данные финансов:', error);
    return false;
  }
}

/**
 * Загружает экономическое состояние из localStorage.
 * @returns {object}
 */
export function loadEconomy() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return getEconomySummary();
    }
    const raw = window.localStorage.getItem(ECONOMY_STORAGE_KEY);
    if (!raw) {
      updateBalanceHud();
      return getEconomySummary();
    }

    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return getEconomySummary();
    }

    if (Number.isFinite(parsed.balance) && parsed.balance >= 0) {
      economyState.balance = roundMoney(parsed.balance);
    }
    if (Number.isFinite(parsed.totalIncome) && parsed.totalIncome >= 0) {
      economyState.totalIncome = roundMoney(parsed.totalIncome);
    }
    if (Number.isFinite(parsed.totalExpenses) && parsed.totalExpenses >= 0) {
      economyState.totalExpenses = roundMoney(parsed.totalExpenses);
    }
    if (Number.isFinite(parsed.nextTxSeq) && parsed.nextTxSeq >= 1) {
      economyState.nextTxSeq = Math.floor(parsed.nextTxSeq);
    }

    if (Array.isArray(parsed.transactions)) {
      economyState.transactions = parsed.transactions
        .filter(
          (tx) =>
            tx &&
            typeof tx === 'object' &&
            (tx.type === TRANSACTION_TYPES.INCOME || tx.type === TRANSACTION_TYPES.EXPENSE) &&
            Number.isFinite(tx.amount) &&
            tx.amount > 0,
        )
        .slice(0, MAX_HISTORY_RECORDS)
        .map((tx) => ({
          id: typeof tx.id === 'string' && tx.id ? tx.id : createTransactionId(),
          type: tx.type,
          name: typeof tx.name === 'string' ? tx.name : 'Операция',
          amount: roundMoney(tx.amount),
          date: typeof tx.date === 'string' ? tx.date : formatCurrentDate(),
          gameTime: typeof tx.gameTime === 'string' ? tx.gameTime : resolveGameTime(),
          timestamp: Number.isFinite(tx.timestamp) ? tx.timestamp : Date.now(),
          orderId: typeof tx.orderId === 'string' ? tx.orderId : null,
          orderNumber: typeof tx.orderNumber === 'string' ? tx.orderNumber : null,
          category: typeof tx.category === 'string' ? tx.category : 'other',
        }));
    }

    notifyEconomyChange();
    return getEconomySummary();
  } catch (error) {
    console.warn('[ParcelPoint:Economy] Не удалось загрузить данные финансов:', error);
    updateBalanceHud();
    return getEconomySummary();
  }
}

/**
 * Сбрасывает финансы к стартовым значениям (например, для «Новой игры»).
 * @param {number} [initialBalance=DEFAULT_INITIAL_BALANCE]
 */
export function resetEconomy(initialBalance = DEFAULT_INITIAL_BALANCE) {
  const start =
    Number.isFinite(initialBalance) && initialBalance >= 0
      ? roundMoney(initialBalance)
      : DEFAULT_INITIAL_BALANCE;
  economyState.balance = start;
  economyState.totalIncome = 0;
  economyState.totalExpenses = 0;
  economyState.transactions = [];
  economyState.nextTxSeq = 1;
  saveEconomy();
  notifyEconomyChange();
}

/**
 * Рассчитывает вознаграждение за заказ или услугу в зависимости от типа и сложности.
 * @param {object | null} order
 * @param {string} [serviceType='send_parcel']
 * @returns {number}
 */
export function calculateOrderReward(order, serviceType = 'send_parcel') {
  if (serviceType === 'delivery_info') {
    return ECONOMY_REWARD_RATES.delivery_info.base;
  }

  if (serviceType === 'pickup_order') {
    const itemsCount = Math.max(1, Number(order?.itemsCount || order?.totalItemsCount || 1));
    return (
      ECONOMY_REWARD_RATES.pickup_order.base +
      itemsCount * ECONOMY_REWARD_RATES.pickup_order.perItemBonus
    );
  }

  if (serviceType === 'receive_parcel') {
    const itemsCount = Math.max(1, Number(order?.itemsCount || order?.totalItemsCount || 1));
    return (
      ECONOMY_REWARD_RATES.receive_parcel.base +
      itemsCount * ECONOMY_REWARD_RATES.receive_parcel.perItemBonus
    );
  }

  // send_parcel (зависит от сложности, количества товаров и защитной упаковки)
  const rates = ECONOMY_REWARD_RATES.send_parcel;
  const difficulty = order?.difficulty || 'normal';
  const base = rates[difficulty] || rates.normal;
  const itemsCount = Math.max(1, Number(order?.totalItemsCount || 1));
  const itemsBonus = itemsCount * rates.perItemBonus;
  const fragileBonus = order?.needsProtectiveFiller ? rates.fragileServiceBonus : 0;
  return roundMoney(base + itemsBonus + fragileBonus);
}

/**
 * Рассчитывает стоимость фактически использованных упаковочных материалов.
 */
export function calculatePackingMaterialsBreakdown({
  parcel = null,
  fillerUsed = false,
  tapeStripsCount = 0,
} = {}) {
  const items = [];
  const boxSize = parcel?.size || 'medium';
  const boxSpec = ECONOMY_SUPPLY_COSTS.box[boxSize] || ECONOMY_SUPPLY_COSTS.box.medium;
  items.push({
    category: 'box',
    name: boxSpec.name,
    amount: boxSpec.cost,
  });

  if (fillerUsed) {
    const foamSpec = ECONOMY_SUPPLY_COSTS.filler.foam;
    items.push({
      category: 'filler',
      name: foamSpec.name,
      amount: foamSpec.cost,
    });
  }

  const strips = Math.max(0, Math.floor(Number(tapeStripsCount) || 0));
  if (strips > 0) {
    const tapeSpec = ECONOMY_SUPPLY_COSTS.tape.strip;
    items.push({
      category: 'tape',
      name: strips > 1 ? `${tapeSpec.name} (${strips} полосы)` : tapeSpec.name,
      amount: roundMoney(tapeSpec.cost * strips),
    });
  }

  const totalCost = roundMoney(items.reduce((acc, item) => acc + item.amount, 0));
  return {items, totalCost};
}

/**
 * Списывает стоимость фактически использованных упаковочных материалов при завершении упаковки.
 * Не допускает отрицательного баланса и не списывает за неиспользованные материалы.
 */
export function chargePackingMaterials({
  order = null,
  parcel = null,
  fillerUsed = false,
  tapeStripsCount = 0,
} = {}) {
  const {items, totalCost} = calculatePackingMaterialsBreakdown({
    parcel,
    fillerUsed,
    tapeStripsCount,
  });

  if (!canAfford(totalCost)) {
    return {
      success: false,
      totalCost,
      balance: getBalance(),
      reason: `Недостаточно средств на упаковочные материалы (${formatCurrency(totalCost)}).`,
    };
  }

  const orderId = order?.id || parcel?.orderId || null;
  const orderNumber = order?.orderNumber || parcel?.orderNumber || null;

  for (const item of items) {
    removeMoney(item.amount, {
      name: item.name,
      category: item.category,
      orderId,
      orderNumber,
    });
  }

  return {
    success: true,
    totalCost,
    balance: getBalance(),
  };
}

/**
 * Списывает стоимость транспортной этикетки при фактической печати на принтере.
 */
export function chargeLabelPrint(parcel = null) {
  const labelSpec = ECONOMY_SUPPLY_COSTS.label.shipping_label;
  return removeMoney(labelSpec.cost, {
    name: labelSpec.name,
    category: 'label',
    orderId: parcel?.orderId || null,
    orderNumber: parcel?.orderNumber || null,
  });
}

/**
 * Начисляет вознаграждение после полного выполнения заказа на отправку (посылка на стеллаже).
 */
export function rewardShippedOrder(order, parcel = null) {
  const amount = calculateOrderReward(order, 'send_parcel');
  const orderNum = order?.orderNumber || parcel?.orderNumber || '';
  return addMoney(amount, {
    name: `Оформление и отправка посылки ${orderNum}`.trim(),
    category: 'parcel_send',
    orderId: order?.id || parcel?.orderId || null,
    orderNumber: orderNum || null,
  });
}

/**
 * Начисляет вознаграждение после завершения обслуживания клиента у стойки
 * (выдача посылки / заказа или консультация; отправка посылок оплачивается только после размещения на стеллаже).
 */
export function rewardCustomerService({requestType, orderData = null, customerName = ''} = {}) {
  if (requestType === 'send_parcel') {
    return {
      success: false,
      balance: getBalance(),
      transaction: null,
      deferred: true,
    };
  }

  const amount = calculateOrderReward(orderData, requestType);
  const orderNum = orderData?.orderNumber || '';
  let title = 'Обслуживание клиента';
  let category = 'service';

  if (requestType === 'pickup_order') {
    title = `Выдача заказа ${orderNum}`.trim();
    category = 'parcel_pickup';
  } else if (requestType === 'receive_parcel') {
    title = `Выдача посылки ${orderNum}`.trim();
    category = 'parcel_pickup';
  } else if (requestType === 'delivery_info') {
    title = `Консультация по доставке${customerName ? ` (${customerName})` : ''}`;
    category = 'service';
  }

  return addMoney(amount, {
    name: title,
    category,
    orderId: orderData?.linkedOrderId || null,
    orderNumber: orderNum || null,
  });
}

/**
 * Подготавливает сводные данные для будущего интерфейса финансового меню.
 */
export function getEconomySummary() {
  const balance = getBalance();
  const totalIncome = getTotalIncome();
  const totalExpenses = getTotalExpenses();
  return {
    balance,
    formattedBalance: formatCurrency(balance),
    totalIncome,
    formattedTotalIncome: formatCurrency(totalIncome),
    totalExpenses,
    formattedTotalExpenses: formatCurrency(totalExpenses),
    netProfit: roundMoney(totalIncome - totalExpenses),
    transactionCount: economyState.transactions.length,
    transactions: getTransactionHistory('all'),
  };
}

/**
 * Регистрирует слушателя изменений баланса и истории операций.
 * @param {(summary: object, tx: object | null) => void} listener
 * @returns {() => void}
 */
export function subscribeEconomy(listener) {
  if (typeof listener !== 'function') {
    return () => {};
  }
  economyState.listeners.add(listener);
  return () => {
    economyState.listeners.delete(listener);
  };
}

/**
 * Инициализирует финансовую систему игрока и связывает её с существующим HUD.
 */
export function initEconomy(options = {}) {
  const {
    hudBalanceEl = document.getElementById('hud-balance'),
    hudTimeEl = document.getElementById('hud-time'),
    initialBalance = DEFAULT_INITIAL_BALANCE,
    reset = false,
  } = options;

  economyState.hudBalanceEl = hudBalanceEl;
  economyState.hudTimeEl = hudTimeEl;
  economyState.initialized = true;

  if (reset) {
    resetEconomy(initialBalance);
  } else {
    loadEconomy();
    updateBalanceHud();
  }

  return {
    getBalance,
    addMoney,
    removeMoney,
    getTransactionHistory,
    getTotalIncome,
    getTotalExpenses,
    saveEconomy,
    loadEconomy,
    resetEconomy,
    getSummary: getEconomySummary,
  };
}
