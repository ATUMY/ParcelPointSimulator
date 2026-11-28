/**
 * Parcel Point Simulator — система товаров и их 3D-моделей (js/systems/products.js).
 * Создаёт товары с характеристиками (вес, габариты, хрупкость, стоимость, данные упаковки)
 * и лёгкими детализированными 3D-моделями Three.js 0.174.0 для режима упаковки.
 * Совместима с orders.js, scene.js, interaction.js и будущим модулем packing.js.
 */

import * as THREE from 'three';
import {
  PRODUCT_CATEGORIES,
  getOrderById,
} from './orders.js';

export {PRODUCT_CATEGORIES};

export const PRODUCT_MODEL_TYPES = Object.freeze({
  SMARTPHONE: 'smartphone',
  HEADPHONES: 'headphones',
  TABLET: 'tablet',
  SHOEBOX: 'shoebox',
  FOLDED_CLOTHING: 'folded_clothing',
  BOTTLE: 'bottle',
  MUG: 'mug',
  SMALL_APPLIANCE: 'small_appliance',
  ACCESSORY_BOX: 'accessory_box',
  VASE: 'vase',
  PLATE: 'plate',
  KEYBOARD: 'keyboard',
});

const VALID_CATEGORIES = new Set(Object.values(PRODUCT_CATEGORIES));

/**
 * Каталог определений товаров: пропорции указаны в метрах, вес в кг, стоимость в рублях.
 */
const PRODUCT_DEFINITIONS = Object.freeze({
  elec_smartphone: {
    templateId: 'elec_smartphone',
    modelType: PRODUCT_MODEL_TYPES.SMARTPHONE,
    name: 'Смартфон',
    category: PRODUCT_CATEGORIES.ELECTRONICS,
    weight: 0.21,
    width: 0.08,
    height: 0.015,
    depth: 0.16,
    fragile: true,
    price: 24990,
    color: 0x1e293b,
    accentColor: 0x38bdf8,
  },
  elec_headphones: {
    templateId: 'elec_headphones',
    modelType: PRODUCT_MODEL_TYPES.HEADPHONES,
    name: 'Беспроводные наушники',
    category: PRODUCT_CATEGORIES.ELECTRONICS,
    weight: 0.35,
    width: 0.18,
    height: 0.19,
    depth: 0.09,
    fragile: true,
    price: 6490,
    color: 0x1e293b,
    accentColor: 0x2563eb,
  },
  elec_tablet: {
    templateId: 'elec_tablet',
    modelType: PRODUCT_MODEL_TYPES.TABLET,
    name: 'Планшет',
    category: PRODUCT_CATEGORIES.ELECTRONICS,
    weight: 0.48,
    width: 0.24,
    height: 0.016,
    depth: 0.17,
    fragile: true,
    price: 31990,
    color: 0x334155,
    accentColor: 0x60a5fa,
  },
  elec_smartwatch: {
    templateId: 'elec_smartwatch',
    modelType: PRODUCT_MODEL_TYPES.ACCESSORY_BOX,
    name: 'Умные часы',
    category: PRODUCT_CATEGORIES.ELECTRONICS,
    weight: 0.18,
    width: 0.12,
    height: 0.07,
    depth: 0.1,
    fragile: true,
    price: 8990,
    color: 0x0f172a,
    accentColor: 0x38bdf8,
  },
  elec_powerbank: {
    templateId: 'elec_powerbank',
    modelType: PRODUCT_MODEL_TYPES.ACCESSORY_BOX,
    name: 'Портативный аккумулятор',
    category: PRODUCT_CATEGORIES.ELECTRONICS,
    weight: 0.42,
    width: 0.16,
    height: 0.04,
    depth: 0.09,
    fragile: false,
    price: 2490,
    color: 0x334155,
    accentColor: 0xf59e0b,
  },
  elec_keyboard: {
    templateId: 'elec_keyboard',
    modelType: PRODUCT_MODEL_TYPES.KEYBOARD,
    name: 'Беспроводная клавиатура',
    category: PRODUCT_CATEGORIES.ELECTRONICS,
    weight: 0.78,
    width: 0.38,
    height: 0.035,
    depth: 0.14,
    fragile: false,
    price: 4290,
    color: 0x1e293b,
    accentColor: 0x3b82f6,
  },
  elec_speaker: {
    templateId: 'elec_speaker',
    modelType: PRODUCT_MODEL_TYPES.SMALL_APPLIANCE,
    name: 'Портативная колонка',
    category: PRODUCT_CATEGORIES.ELECTRONICS,
    weight: 0.95,
    width: 0.2,
    height: 0.11,
    depth: 0.1,
    fragile: true,
    price: 5490,
    color: 0x1e293b,
    accentColor: 0x38bdf8,
  },
  cloth_hoodie: {
    templateId: 'cloth_hoodie',
    modelType: PRODUCT_MODEL_TYPES.FOLDED_CLOTHING,
    name: 'Тёплое худи',
    category: PRODUCT_CATEGORIES.CLOTHING,
    weight: 0.62,
    width: 0.31,
    height: 0.085,
    depth: 0.24,
    fragile: false,
    price: 3290,
    color: 0x475569,
    accentColor: 0xf8fafc,
  },
  cloth_jacket: {
    templateId: 'cloth_jacket',
    modelType: PRODUCT_MODEL_TYPES.FOLDED_CLOTHING,
    name: 'Демисезонная куртка',
    category: PRODUCT_CATEGORIES.CLOTHING,
    weight: 1.15,
    width: 0.36,
    height: 0.12,
    depth: 0.28,
    fragile: false,
    price: 7490,
    color: 0x1e3a5f,
    accentColor: 0xf59e0b,
  },
  cloth_tshirts: {
    templateId: 'cloth_tshirts',
    modelType: PRODUCT_MODEL_TYPES.FOLDED_CLOTHING,
    name: 'Набор футболок (2 шт.)',
    category: PRODUCT_CATEGORIES.CLOTHING,
    weight: 0.45,
    width: 0.26,
    height: 0.06,
    depth: 0.21,
    fragile: false,
    price: 1890,
    color: 0xe2e8f0,
    accentColor: 0x2563eb,
  },
  cloth_sweater: {
    templateId: 'cloth_sweater',
    modelType: PRODUCT_MODEL_TYPES.FOLDED_CLOTHING,
    name: 'Вязаный свитер',
    category: PRODUCT_CATEGORIES.CLOTHING,
    weight: 0.58,
    width: 0.3,
    height: 0.08,
    depth: 0.24,
    fragile: false,
    price: 3790,
    color: 0xb45309,
    accentColor: 0xfef3c7,
  },
  shoe_sneakers: {
    templateId: 'shoe_sneakers',
    modelType: PRODUCT_MODEL_TYPES.SHOEBOX,
    name: 'Коробка с обувью',
    category: PRODUCT_CATEGORIES.SHOES,
    weight: 0.92,
    width: 0.33,
    height: 0.13,
    depth: 0.22,
    fragile: false,
    price: 5890,
    color: 0xd97706,
    accentColor: 0xf8fafc,
  },
  shoe_boots: {
    templateId: 'shoe_boots',
    modelType: PRODUCT_MODEL_TYPES.SHOEBOX,
    name: 'Кожаные ботинки',
    category: PRODUCT_CATEGORIES.SHOES,
    weight: 1.45,
    width: 0.35,
    height: 0.15,
    depth: 0.24,
    fragile: false,
    price: 8990,
    color: 0x78350f,
    accentColor: 0xfef3c7,
  },
  shoe_slippers: {
    templateId: 'shoe_slippers',
    modelType: PRODUCT_MODEL_TYPES.SHOEBOX,
    name: 'Домашние тапочки',
    category: PRODUCT_CATEGORIES.SHOES,
    weight: 0.38,
    width: 0.28,
    height: 0.095,
    depth: 0.18,
    fragile: false,
    price: 1290,
    color: 0xc29b6f,
    accentColor: 0x3b82f6,
  },
  shoe_trainers: {
    templateId: 'shoe_trainers',
    modelType: PRODUCT_MODEL_TYPES.SHOEBOX,
    name: 'Беговые кеды',
    category: PRODUCT_CATEGORIES.SHOES,
    weight: 0.78,
    width: 0.32,
    height: 0.12,
    depth: 0.21,
    fragile: false,
    price: 4990,
    color: 0x2563eb,
    accentColor: 0xffffff,
  },
  house_bottle: {
    templateId: 'house_bottle',
    modelType: PRODUCT_MODEL_TYPES.BOTTLE,
    name: 'Бутылка спортивная',
    category: PRODUCT_CATEGORIES.HOUSEHOLD,
    weight: 0.45,
    width: 0.085,
    height: 0.25,
    depth: 0.085,
    fragile: false,
    price: 990,
    color: 0x0ea5e9,
    accentColor: 0x1e293b,
  },
  house_thermos: {
    templateId: 'house_thermos',
    modelType: PRODUCT_MODEL_TYPES.BOTTLE,
    name: 'Термос из стали',
    category: PRODUCT_CATEGORIES.HOUSEHOLD,
    weight: 0.55,
    width: 0.09,
    height: 0.26,
    depth: 0.09,
    fragile: false,
    price: 1890,
    color: 0xcbd5e1,
    accentColor: 0x334155,
  },
  house_kettle: {
    templateId: 'house_kettle',
    modelType: PRODUCT_MODEL_TYPES.SMALL_APPLIANCE,
    name: 'Электрический чайник',
    category: PRODUCT_CATEGORIES.HOUSEHOLD,
    weight: 1.35,
    width: 0.22,
    height: 0.23,
    depth: 0.19,
    fragile: true,
    price: 3590,
    color: 0xf1f5f9,
    accentColor: 0x334155,
  },
  house_iron: {
    templateId: 'house_iron',
    modelType: PRODUCT_MODEL_TYPES.SMALL_APPLIANCE,
    name: 'Паровой утюг',
    category: PRODUCT_CATEGORIES.HOUSEHOLD,
    weight: 1.5,
    width: 0.26,
    height: 0.15,
    depth: 0.14,
    fragile: false,
    price: 4190,
    color: 0xe2e8f0,
    accentColor: 0x2563eb,
  },
  house_lamp: {
    templateId: 'house_lamp',
    modelType: PRODUCT_MODEL_TYPES.SMALL_APPLIANCE,
    name: 'Светодиодная лампа',
    category: PRODUCT_CATEGORIES.HOUSEHOLD,
    weight: 0.85,
    width: 0.17,
    height: 0.28,
    depth: 0.17,
    fragile: true,
    price: 2690,
    color: 0xf8fafc,
    accentColor: 0xf59e0b,
  },
  house_organizer: {
    templateId: 'house_organizer',
    modelType: PRODUCT_MODEL_TYPES.ACCESSORY_BOX,
    name: 'Настольный органайзер',
    category: PRODUCT_CATEGORIES.HOUSEHOLD,
    weight: 0.68,
    width: 0.24,
    height: 0.12,
    depth: 0.16,
    fragile: false,
    price: 1490,
    color: 0xd9c2a3,
    accentColor: 0x475569,
  },
  acc_sunglasses: {
    templateId: 'acc_sunglasses',
    modelType: PRODUCT_MODEL_TYPES.ACCESSORY_BOX,
    name: 'Солнцезащитные очки',
    category: PRODUCT_CATEGORIES.ACCESSORIES,
    weight: 0.14,
    width: 0.16,
    height: 0.055,
    depth: 0.075,
    fragile: true,
    price: 2190,
    color: 0x1e293b,
    accentColor: 0xf59e0b,
  },
  acc_belt: {
    templateId: 'acc_belt',
    modelType: PRODUCT_MODEL_TYPES.ACCESSORY_BOX,
    name: 'Кожаный ремень',
    category: PRODUCT_CATEGORIES.ACCESSORIES,
    weight: 0.26,
    width: 0.15,
    height: 0.055,
    depth: 0.15,
    fragile: false,
    price: 1990,
    color: 0x451a03,
    accentColor: 0xd97706,
  },
  acc_backpack: {
    templateId: 'acc_backpack',
    modelType: PRODUCT_MODEL_TYPES.FOLDED_CLOTHING,
    name: 'Городской рюкзак',
    category: PRODUCT_CATEGORIES.ACCESSORIES,
    weight: 0.75,
    width: 0.34,
    height: 0.13,
    depth: 0.26,
    fragile: false,
    price: 3990,
    color: 0x334155,
    accentColor: 0x38bdf8,
  },
  acc_umbrella: {
    templateId: 'acc_umbrella',
    modelType: PRODUCT_MODEL_TYPES.ACCESSORY_BOX,
    name: 'Складной зонт',
    category: PRODUCT_CATEGORIES.ACCESSORIES,
    weight: 0.36,
    width: 0.28,
    height: 0.06,
    depth: 0.075,
    fragile: false,
    price: 1590,
    color: 0x1e3a8a,
    accentColor: 0xe2e8f0,
  },
  frag_mug: {
    templateId: 'frag_mug',
    modelType: PRODUCT_MODEL_TYPES.MUG,
    name: 'Керамическая кружка',
    category: PRODUCT_CATEGORIES.FRAGILE,
    weight: 0.4,
    width: 0.115,
    height: 0.105,
    depth: 0.095,
    fragile: true,
    price: 790,
    color: 0xf8fafc,
    accentColor: 0xf59e0b,
  },
  frag_vase: {
    templateId: 'frag_vase',
    modelType: PRODUCT_MODEL_TYPES.VASE,
    name: 'Стеклянная ваза',
    category: PRODUCT_CATEGORIES.FRAGILE,
    weight: 1.1,
    width: 0.15,
    height: 0.27,
    depth: 0.15,
    fragile: true,
    price: 2890,
    color: 0xbae6fd,
    accentColor: 0x38bdf8,
  },
  frag_glasses: {
    templateId: 'frag_glasses',
    modelType: PRODUCT_MODEL_TYPES.VASE,
    name: 'Набор бокалов (2 шт.)',
    category: PRODUCT_CATEGORIES.FRAGILE,
    weight: 0.72,
    width: 0.18,
    height: 0.22,
    depth: 0.12,
    fragile: true,
    price: 1990,
    color: 0xe0f2fe,
    accentColor: 0x94a3b8,
  },
  frag_plates: {
    templateId: 'frag_plates',
    modelType: PRODUCT_MODEL_TYPES.PLATE,
    name: 'Фарфоровая тарелка',
    category: PRODUCT_CATEGORIES.FRAGILE,
    weight: 0.65,
    width: 0.25,
    height: 0.04,
    depth: 0.25,
    fragile: true,
    price: 1290,
    color: 0xffffff,
    accentColor: 0x3b82f6,
  },
  frag_figurine: {
    templateId: 'frag_figurine',
    modelType: PRODUCT_MODEL_TYPES.VASE,
    name: 'Декоративная статуэтка',
    category: PRODUCT_CATEGORIES.FRAGILE,
    weight: 0.58,
    width: 0.13,
    height: 0.21,
    depth: 0.13,
    fragile: true,
    price: 2390,
    color: 0xfef3c7,
    accentColor: 0xd97706,
  },
});

const DEFAULT_PRICE_BY_CATEGORY = Object.freeze({
  [PRODUCT_CATEGORIES.ELECTRONICS]: 5990,
  [PRODUCT_CATEGORIES.CLOTHING]: 2990,
  [PRODUCT_CATEGORIES.SHOES]: 4990,
  [PRODUCT_CATEGORIES.HOUSEHOLD]: 2490,
  [PRODUCT_CATEGORIES.ACCESSORIES]: 1790,
  [PRODUCT_CATEGORIES.FRAGILE]: 1590,
});

/**
 * Состояние активных экземпляров товаров.
 */
const productsState = {
  idCounter: 0,
  products: [],
  productsById: new Map(),
};

function roundThree(value) {
  return Math.round(value * 1000) / 1000;
}

function roundTwo(value) {
  return Math.round(value * 100) / 100;
}

function createUniqueProductId() {
  productsState.idCounter += 1;
  const randomSuffix = Math.random().toString(36).slice(2, 6);
  return `prod_${Date.now().toString(36)}_${productsState.idCounter}_${randomSuffix}`;
}

/**
 * Определяет тип 3D-модели по templateId, названию или категории товара.
 * @param {object} spec
 * @returns {string}
 */
function resolveModelType(spec) {
  if (spec.modelType && Object.values(PRODUCT_MODEL_TYPES).includes(spec.modelType)) {
    return spec.modelType;
  }

  const def = spec.templateId ? PRODUCT_DEFINITIONS[spec.templateId] : null;
  if (def) {
    return def.modelType;
  }

  const lowerName = String(spec.name || '').toLowerCase();
  if (lowerName.includes('смартфон') || lowerName.includes('телефон')) {
    return PRODUCT_MODEL_TYPES.SMARTPHONE;
  }
  if (lowerName.includes('планшет')) {
    return PRODUCT_MODEL_TYPES.TABLET;
  }
  if (lowerName.includes('наушник')) {
    return PRODUCT_MODEL_TYPES.HEADPHONES;
  }
  if (lowerName.includes('клавиатур')) {
    return PRODUCT_MODEL_TYPES.KEYBOARD;
  }
  if (lowerName.includes('обув') || lowerName.includes('кроссов') || lowerName.includes('ботин') || lowerName.includes('кед') || lowerName.includes('тапоч')) {
    return PRODUCT_MODEL_TYPES.SHOEBOX;
  }
  if (lowerName.includes('бутыл') || lowerName.includes('термос')) {
    return PRODUCT_MODEL_TYPES.BOTTLE;
  }
  if (lowerName.includes('кружк')) {
    return PRODUCT_MODEL_TYPES.MUG;
  }
  if (lowerName.includes('тарелк')) {
    return PRODUCT_MODEL_TYPES.PLATE;
  }
  if (lowerName.includes('ваза') || lowerName.includes('бокал') || lowerName.includes('статуэт')) {
    return PRODUCT_MODEL_TYPES.VASE;
  }
  if (lowerName.includes('чайник') || lowerName.includes('утюг') || lowerName.includes('ламп') || lowerName.includes('колонк')) {
    return PRODUCT_MODEL_TYPES.SMALL_APPLIANCE;
  }

  switch (spec.category) {
    case PRODUCT_CATEGORIES.CLOTHING:
      return PRODUCT_MODEL_TYPES.FOLDED_CLOTHING;
    case PRODUCT_CATEGORIES.SHOES:
      return PRODUCT_MODEL_TYPES.SHOEBOX;
    case PRODUCT_CATEGORIES.ELECTRONICS:
      return PRODUCT_MODEL_TYPES.SMARTPHONE;
    case PRODUCT_CATEGORIES.HOUSEHOLD:
      return PRODUCT_MODEL_TYPES.SMALL_APPLIANCE;
    case PRODUCT_CATEGORIES.ACCESSORIES:
      return PRODUCT_MODEL_TYPES.ACCESSORY_BOX;
    case PRODUCT_CATEGORIES.FRAGILE:
      return PRODUCT_MODEL_TYPES.MUG;
    default:
      return PRODUCT_MODEL_TYPES.ACCESSORY_BOX;
  }
}

/**
 * Создаёт отслеживаемую геометрию и материал для конкретного экземпляра 3D-модели.
 */
function createResourceTracker() {
  const disposables = {
    geometries: [],
    materials: [],
    textures: [],
  };

  const trackGeo = (geometry) => {
    disposables.geometries.push(geometry);
    return geometry;
  };

  const trackMat = (material) => {
    disposables.materials.push(material);
    return material;
  };

  const trackTex = (texture) => {
    disposables.textures.push(texture);
    return texture;
  };

  const addBox = (parent, w, h, d, material, x, y, z, castShadow = true) => {
    const mesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, h, d)), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const addCylinder = (parent, rt, rb, h, segs, material, x, y, z, castShadow = true) => {
    const mesh = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(rt, rb, h, segs)), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  return {disposables, trackGeo, trackMat, trackTex, addBox, addCylinder};
}

/**
 * Создаёт компактную CanvasTexture для экранов устройств или наклеек на упаковках.
 */
function createScreenOrLabelTexture(tracker, mode, primaryColorHex = '#0f172a', accentHex = '#38bdf8') {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    if (mode === 'screen') {
      ctx.fillStyle = primaryColorHex;
      ctx.fillRect(0, 0, 128, 128);
      const grad = ctx.createLinearGradient(0, 0, 128, 128);
      grad.addColorStop(0, '#1e3a8a');
      grad.addColorStop(1, '#0f172a');
      ctx.fillStyle = grad;
      ctx.fillRect(6, 6, 116, 116);
      ctx.fillStyle = accentHex;
      ctx.fillRect(18, 22, 92, 16);
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(18, 52, 68, 8);
      ctx.fillRect(18, 68, 48, 8);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(18, 92, 36, 14);
    } else {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 128, 128);
      ctx.fillStyle = accentHex;
      ctx.fillRect(0, 0, 128, 26);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(12, 42, 88, 12);
      ctx.fillStyle = '#64748b';
      ctx.fillRect(12, 64, 64, 8);
      for (let x = 12; x < 114; x += 8) {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(x, 86, x % 16 === 0 ? 4 : 2, 26);
      }
    }
  }

  const texture = tracker.trackTex(new THREE.CanvasTexture(canvas));
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Собирает 3D-модель смартфона (нижняя грань на y = 0).
 */
function buildSmartphoneModel(group, spec, tracker) {
  const {width: w, height: h, depth: d} = spec;
  const bodyMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.color ?? 0x1e293b, roughness: 0.3, metalness: 0.72}),
  );
  const screenTex = createScreenOrLabelTexture(tracker, 'screen', '#0f172a', '#38bdf8');
  const screenMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      map: screenTex,
      emissiveMap: screenTex,
      emissive: 0xffffff,
      emissiveIntensity: 0.35,
      roughness: 0.14,
      metalness: 0.1,
    }),
  );
  const lensMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: 0x090d16, roughness: 0.2, metalness: 0.85}),
  );

  // Металлическая рамка корпуса и стеклянный экран сверху
  tracker.addBox(group, w, h, d, bodyMat, 0, h / 2, 0, true);
  tracker.addBox(group, w * 0.9, 0.002, d * 0.92, screenMat, 0, h + 0.0005, 0, false);
  // Небольшой блок камеры снизу-сзади (если телефон лежит экраном вверх) и кнопка сбоку
  tracker.addBox(group, 0.003, h * 0.45, d * 0.14, lensMat, w / 2 + 0.001, h / 2, -d * 0.12, false);
}

/**
 * Собирает 3D-модель планшета (нижняя грань на y = 0).
 */
function buildTabletModel(group, spec, tracker) {
  const {width: w, height: h, depth: d} = spec;
  const aluminumMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.color ?? 0x475569, roughness: 0.34, metalness: 0.68}),
  );
  const bezelMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: 0x0f172a, roughness: 0.24, metalness: 0.15}),
  );
  const screenTex = createScreenOrLabelTexture(tracker, 'screen', '#0f172a', '#60a5fa');
  const screenMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      map: screenTex,
      emissiveMap: screenTex,
      emissive: 0xffffff,
      emissiveIntensity: 0.35,
      roughness: 0.15,
      metalness: 0.08,
    }),
  );

  tracker.addBox(group, w, h * 0.72, d, aluminumMat, 0, (h * 0.72) / 2, 0, true);
  tracker.addBox(group, w * 0.98, h * 0.28, d * 0.98, bezelMat, 0, h * 0.86, 0, false);
  tracker.addBox(group, w * 0.9, 0.002, d * 0.88, screenMat, 0, h + 0.0005, 0, false);
}

/**
 * Собирает 3D-модель полноразмерных беспроводных наушников (нижняя грань на y = 0).
 */
function buildHeadphonesModel(group, spec, tracker) {
  const {width: w, height: h, depth: d} = spec;
  const shellMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.color ?? 0x1e293b, roughness: 0.42, metalness: 0.35}),
  );
  const cushionMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: 0x334155, roughness: 0.85, metalness: 0.05}),
  );
  const accentMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.accentColor ?? 0x2563eb, roughness: 0.32, metalness: 0.75}),
  );

  const cupRadius = Math.min(d * 0.48, h * 0.24);
  const cupThick = w * 0.18;
  const cupY = cupRadius + 0.004;
  const halfSpan = w * 0.38;

  for (const side of [-1, 1]) {
    // Внешняя чаша + амбушюр + металлическое кольцо
    const cup = tracker.addCylinder(
      group,
      cupRadius,
      cupRadius * 0.94,
      cupThick,
      14,
      shellMat,
      side * halfSpan,
      cupY,
      0,
      true,
    );
    cup.rotation.z = Math.PI / 2;

    const cushion = tracker.addCylinder(
      group,
      cupRadius * 0.9,
      cupRadius * 0.9,
      cupThick * 0.55,
      14,
      cushionMat,
      side * (halfSpan - cupThick * 0.52),
      cupY,
      0,
      false,
    );
    cushion.rotation.z = Math.PI / 2;

    const ring = tracker.addCylinder(
      group,
      cupRadius * 0.65,
      cupRadius * 0.65,
      0.008,
      12,
      accentMat,
      side * (halfSpan + cupThick * 0.51),
      cupY,
      0,
      false,
    );
    ring.rotation.z = Math.PI / 2;

    // Вертикальная дужка крепления
    tracker.addBox(
      group,
      0.016,
      h - cupY - 0.02,
      0.024,
      accentMat,
      side * (halfSpan + 0.004),
      cupY + (h - cupY - 0.02) / 2,
      0,
      true,
    );
  }

  // Верхнее мягкое оголовье
  tracker.addBox(group, halfSpan * 2 + 0.02, 0.024, 0.032, shellMat, 0, h - 0.012, 0, true);
  tracker.addBox(group, halfSpan * 1.4, 0.014, 0.026, cushionMat, 0, h - 0.024, 0, false);
}

/**
 * Собирает 3D-модель коробки с обувью (нижняя грань на y = 0).
 */
function buildShoeboxModel(group, spec, tracker) {
  const {width: w, height: h, depth: d} = spec;
  const boxMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.color ?? 0xc29b6f, roughness: 0.78, metalness: 0.04}),
  );
  const lidMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.accentColor ?? 0xf1f5f9, roughness: 0.68, metalness: 0.05}),
  );
  const labelTex = createScreenOrLabelTexture(tracker, 'label', '#ffffff', '#2563eb');
  const labelMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({map: labelTex, roughness: 0.75, metalness: 0.0}),
  );

  const baseH = h * 0.78;
  const lidH = h * 0.24;
  tracker.addBox(group, w, baseH, d, boxMat, 0, baseH / 2, 0, true);
  tracker.addBox(group, w + 0.012, lidH, d + 0.012, lidMat, 0, h - lidH / 2, 0, true);
  // Наклейка размера/модели на боковом торце и сверху крышки
  tracker.addBox(group, 0.003, baseH * 0.55, d * 0.45, labelMat, w / 2 + 0.001, baseH * 0.5, 0, false);
  tracker.addBox(group, w * 0.28, 0.003, d * 0.22, labelMat, -w * 0.24, h + 0.001, d * 0.2, false);
}

/**
 * Собирает 3D-модель аккуратно сложенной одежды (нижняя грань на y = 0).
 */
function buildFoldedClothingModel(group, spec, tracker) {
  const {width: w, height: h, depth: d} = spec;
  const fabricMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.color ?? 0x475569, roughness: 0.92, metalness: 0.02}),
  );
  const foldMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.accentColor ?? 0xf8fafc, roughness: 0.78, metalness: 0.02}),
  );

  const layerH = h * 0.44;
  // Нижний и верхний слои сложенной ткани (со слегка округлыми/ступенчатыми краями)
  tracker.addBox(group, w, layerH, d, fabricMat, 0, layerH / 2, 0, true);
  tracker.addBox(group, w * 0.94, layerH, d * 0.94, fabricMat, 0, layerH + layerH / 2, 0, true);
  // Воротниковый сгиб и бумажная опоясывающая лента
  tracker.addBox(group, w * 0.34, h * 0.14, d * 0.22, fabricMat, 0, h - h * 0.07, -d * 0.28, false);
  tracker.addBox(group, w * 0.18, h * 0.92, d * 0.97, foldMat, 0, h * 0.47, 0, false);
}

/**
 * Собирает 3D-модель бутылки / термоса (нижняя грань на y = 0).
 */
function buildBottleModel(group, spec, tracker) {
  const {width: w, height: h} = spec;
  const radius = Math.min(w, spec.depth) * 0.46;
  const bodyMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.color ?? 0x0ea5e9, roughness: 0.3, metalness: 0.22}),
  );
  const capMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.accentColor ?? 0x1e293b, roughness: 0.45, metalness: 0.5}),
  );
  const bandMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: 0xffffff, roughness: 0.7, metalness: 0.05}),
  );

  const bodyH = h * 0.66;
  const shoulderH = h * 0.16;
  const capH = h * 0.18;

  tracker.addCylinder(group, radius, radius * 0.96, bodyH, 14, bodyMat, 0, bodyH / 2, 0, true);
  tracker.addCylinder(group, radius * 0.5, radius, shoulderH, 14, bodyMat, 0, bodyH + shoulderH / 2, 0, true);
  tracker.addCylinder(group, radius * 0.54, radius * 0.54, capH, 14, capMat, 0, bodyH + shoulderH + capH / 2, 0, true);
  tracker.addCylinder(group, radius + 0.001, radius + 0.001, bodyH * 0.32, 14, bandMat, 0, bodyH * 0.52, 0, false);
}

/**
 * Собирает 3D-модель керамической кружки с ручкой (нижняя грань на y = 0).
 */
function buildMugModel(group, spec, tracker) {
  const {height: h, depth: d} = spec;
  const radius = Math.min(spec.width * 0.38, d * 0.48);
  const ceramicMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.color ?? 0xf8fafc, roughness: 0.25, metalness: 0.05}),
  );
  const innerMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: 0x334155, roughness: 0.35, metalness: 0.05}),
  );
  const stripeMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.accentColor ?? 0xf59e0b, roughness: 0.4, metalness: 0.1}),
  );

  tracker.addCylinder(group, radius, radius * 0.92, h, 16, ceramicMat, -0.008, h / 2, 0, true);
  tracker.addCylinder(group, radius * 0.84, radius * 0.84, 0.006, 14, innerMat, -0.008, h - 0.002, 0, false);
  tracker.addCylinder(group, radius + 0.001, radius + 0.001, h * 0.14, 16, stripeMat, -0.008, h * 0.78, 0, false);

  // С-образная ручка кружки справа
  const handleX = radius - 0.006;
  tracker.addBox(group, 0.028, 0.012, 0.014, ceramicMat, handleX + 0.012, h * 0.72, 0, false);
  tracker.addBox(group, 0.012, h * 0.48, 0.014, ceramicMat, handleX + 0.024, h * 0.5, 0, false);
  tracker.addBox(group, 0.028, 0.012, 0.014, ceramicMat, handleX + 0.012, h * 0.28, 0, false);
}

/**
 * Собирает 3D-модель небольшой бытовой техники (электроприбор с базой, корпусом, ручкой и индикатором).
 */
function buildSmallApplianceModel(group, spec, tracker) {
  const {width: w, height: h, depth: d} = spec;
  const bodyMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.color ?? 0xf1f5f9, roughness: 0.42, metalness: 0.22}),
  );
  const trimMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.accentColor ?? 0x334155, roughness: 0.45, metalness: 0.55}),
  );
  const ledMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      emissive: 0x22c55e,
      emissiveIntensity: 0.9,
      roughness: 0.3,
    }),
  );

  // Подставка, корпус прибора, верхняя крышка, боковая рукоятка и кнопка питания
  tracker.addBox(group, w * 0.9, h * 0.12, d * 0.9, trimMat, 0, h * 0.06, 0, true);
  tracker.addBox(group, w * 0.78, h * 0.72, d * 0.78, bodyMat, -w * 0.04, h * 0.48, 0, true);
  tracker.addBox(group, w * 0.72, h * 0.14, d * 0.72, trimMat, -w * 0.04, h * 0.91, 0, true);
  tracker.addBox(group, w * 0.16, h * 0.45, d * 0.18, trimMat, w * 0.38, h * 0.52, 0, false);
  tracker.addBox(group, 0.016, 0.016, 0.01, ledMat, -w * 0.04, h * 0.22, d * 0.4, false);
}

/**
 * Собирает 3D-модель клавиатуры (нижняя грань на y = 0).
 */
function buildKeyboardModel(group, spec, tracker) {
  const {width: w, height: h, depth: d} = spec;
  const chassisMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.color ?? 0x1e293b, roughness: 0.48, metalness: 0.35}),
  );
  const keysMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: 0x475569, roughness: 0.65, metalness: 0.1}),
  );
  const accentMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.accentColor ?? 0x3b82f6, roughness: 0.45}),
  );

  tracker.addBox(group, w, h * 0.65, d, chassisMat, 0, (h * 0.65) / 2, 0, true);
  tracker.addBox(group, w * 0.92, h * 0.35, d * 0.84, keysMat, 0, h * 0.82, 0.003, false);
  tracker.addBox(group, w * 0.05, h * 0.38, d * 0.16, accentMat, -w * 0.42, h * 0.84, -d * 0.3, false);
}

/**
 * Собирает 3D-модель аксессуаров в аккуратной небольшой упаковке (нижняя грань на y = 0).
 */
function buildAccessoryBoxModel(group, spec, tracker) {
  const {width: w, height: h, depth: d} = spec;
  const boxMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.color ?? 0x1e293b, roughness: 0.55, metalness: 0.12}),
  );
  const windowMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.48,
      roughness: 0.15,
      metalness: 0.1,
    }),
  );
  const accentMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.accentColor ?? 0xf59e0b, roughness: 0.45, metalness: 0.2}),
  );

  tracker.addBox(group, w, h, d, boxMat, 0, h / 2, 0, true);
  tracker.addBox(group, w * 0.72, 0.004, d * 0.56, windowMat, 0, h + 0.001, 0, false);
  tracker.addBox(group, w * 0.22, h + 0.002, d + 0.002, accentMat, -w * 0.28, h / 2, 0, false);
}

/**
 * Собирает 3D-модель стеклянной вазы / декоративного хрупкого предмета (нижняя грань на y = 0).
 */
function buildVaseModel(group, spec, tracker) {
  const {width: w, height: h} = spec;
  const radius = Math.min(w, spec.depth) * 0.44;
  const glassMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: spec.color ?? 0xbae6fd,
      transparent: true,
      opacity: 0.76,
      roughness: 0.14,
      metalness: 0.12,
    }),
  );
  const rimMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.accentColor ?? 0x38bdf8, roughness: 0.22, metalness: 0.25}),
  );

  tracker.addCylinder(group, radius * 0.95, radius * 0.68, h * 0.58, 14, glassMat, 0, h * 0.29, 0, true);
  tracker.addCylinder(group, radius * 0.54, radius * 0.95, h * 0.24, 14, glassMat, 0, h * 0.7, 0, true);
  tracker.addCylinder(group, radius * 0.6, radius * 0.54, h * 0.18, 14, rimMat, 0, h * 0.91, 0, false);
}

/**
 * Собирает 3D-модель фарфоровой тарелки (нижняя грань на y = 0).
 */
function buildPlateModel(group, spec, tracker) {
  const {width: w, height: h, depth: d} = spec;
  const radius = Math.min(w, d) * 0.48;
  const porcelainMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.color ?? 0xffffff, roughness: 0.2, metalness: 0.06}),
  );
  const rimMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({color: spec.accentColor ?? 0x3b82f6, roughness: 0.3}),
  );

  tracker.addCylinder(group, radius, radius * 0.62, h, 18, porcelainMat, 0, h / 2, 0, true);
  tracker.addCylinder(group, radius * 0.92, radius * 0.92, 0.003, 18, rimMat, 0, h + 0.001, 0, false);
}

/**
 * Создаёт 3D-модель товара средствами Three.js 0.174.0 (локальный низ модели на y = 0).
 *
 * @param {object} [productOrOptions]
 * @returns {THREE.Group}
 */
export function createProductModel(productOrOptions = {}) {
  const def = productOrOptions.templateId
    ? PRODUCT_DEFINITIONS[productOrOptions.templateId]
    : null;

  const spec = {
    id: productOrOptions.id || 'preview_product',
    templateId: productOrOptions.templateId || def?.templateId || 'custom_product',
    name: String(productOrOptions.name || def?.name || 'Товар'),
    category: VALID_CATEGORIES.has(productOrOptions.category)
      ? productOrOptions.category
      : def?.category || PRODUCT_CATEGORIES.HOUSEHOLD,
    width: Number.isFinite(productOrOptions.width) && productOrOptions.width > 0
      ? productOrOptions.width
      : Number.isFinite(productOrOptions.dimensions?.width) && productOrOptions.dimensions.width > 0
        ? productOrOptions.dimensions.width
        : def?.width || 0.16,
    height: Number.isFinite(productOrOptions.height) && productOrOptions.height > 0
      ? productOrOptions.height
      : Number.isFinite(productOrOptions.dimensions?.height) && productOrOptions.dimensions.height > 0
        ? productOrOptions.dimensions.height
        : def?.height || 0.12,
    depth: Number.isFinite(productOrOptions.depth) && productOrOptions.depth > 0
      ? productOrOptions.depth
      : Number.isFinite(productOrOptions.dimensions?.depth) && productOrOptions.dimensions.depth > 0
        ? productOrOptions.dimensions.depth
        : def?.depth || 0.16,
    fragile: productOrOptions.fragile !== undefined
      ? Boolean(productOrOptions.fragile)
      : Boolean(def?.fragile),
    color: productOrOptions.color ?? def?.color,
    accentColor: productOrOptions.accentColor ?? def?.accentColor,
    modelType: productOrOptions.modelType,
  };

  const modelType = resolveModelType(spec);
  const tracker = createResourceTracker();
  const group = new THREE.Group();
  group.name = `Product_${spec.id}`;

  switch (modelType) {
    case PRODUCT_MODEL_TYPES.SMARTPHONE:
      buildSmartphoneModel(group, spec, tracker);
      break;
    case PRODUCT_MODEL_TYPES.TABLET:
      buildTabletModel(group, spec, tracker);
      break;
    case PRODUCT_MODEL_TYPES.HEADPHONES:
      buildHeadphonesModel(group, spec, tracker);
      break;
    case PRODUCT_MODEL_TYPES.SHOEBOX:
      buildShoeboxModel(group, spec, tracker);
      break;
    case PRODUCT_MODEL_TYPES.FOLDED_CLOTHING:
      buildFoldedClothingModel(group, spec, tracker);
      break;
    case PRODUCT_MODEL_TYPES.BOTTLE:
      buildBottleModel(group, spec, tracker);
      break;
    case PRODUCT_MODEL_TYPES.MUG:
      buildMugModel(group, spec, tracker);
      break;
    case PRODUCT_MODEL_TYPES.SMALL_APPLIANCE:
      buildSmallApplianceModel(group, spec, tracker);
      break;
    case PRODUCT_MODEL_TYPES.KEYBOARD:
      buildKeyboardModel(group, spec, tracker);
      break;
    case PRODUCT_MODEL_TYPES.VASE:
      buildVaseModel(group, spec, tracker);
      break;
    case PRODUCT_MODEL_TYPES.PLATE:
      buildPlateModel(group, spec, tracker);
      break;
    case PRODUCT_MODEL_TYPES.ACCESSORY_BOX:
    default:
      buildAccessoryBoxModel(group, spec, tracker);
      break;
  }

  group.userData.type = 'product';
  group.userData.productId = spec.id;
  group.userData.templateId = spec.templateId;
  group.userData.modelType = modelType;
  group.userData.label = spec.name;
  group.userData.category = spec.category;
  group.userData.fragile = spec.fragile;
  group.userData.interactive = true;
  group.userData._disposables = tracker.disposables;

  group.traverse((child) => {
    if (child !== group && child.isMesh) {
      child.userData.type = 'product';
      child.userData.productId = spec.id;
      child.userData.label = spec.name;
      child.userData.interactive = true;
      child.userData.rootGroup = group;
    }
  });

  return group;
}

/**
 * Создаёт экземпляр товара с характеристиками, 3D-моделью и данными для будущей упаковки.
 *
 * @param {object} [options]
 * @param {string} [options.id]
 * @param {string} [options.templateId]
 * @param {string} [options.modelType]
 * @param {string} [options.name]
 * @param {string} [options.category]
 * @param {number} [options.weight]
 * @param {number} [options.width]
 * @param {number} [options.height]
 * @param {number} [options.depth]
 * @param {{ width?: number, height?: number, depth?: number }} [options.dimensions]
 * @param {boolean} [options.fragile]
 * @param {number} [options.price]
 * @param {string | null} [options.orderId=null]
 * @param {string | null} [options.orderItemId=null]
 * @param {THREE.Object3D | null} [options.scene=null] - Необязательная сцена/группа для добавления 3D-модели.
 * @param {{ x?: number, y?: number, z?: number } | null} [options.position=null]
 * @returns {object | null}
 */
export function createProduct(options = {}) {
  if (!options || typeof options !== 'object') {
    console.warn('[ParcelPoint:Products] Переданы некорректные параметры товара.');
    return null;
  }

  const def = options.templateId && PRODUCT_DEFINITIONS[options.templateId]
    ? PRODUCT_DEFINITIONS[options.templateId]
    : null;

  const category = VALID_CATEGORIES.has(options.category)
    ? options.category
    : def?.category || PRODUCT_CATEGORIES.HOUSEHOLD;

  const name = typeof options.name === 'string' && options.name.trim().length > 0
    ? options.name.trim()
    : def?.name || 'Товар';

  const weightRaw = Number(options.weight ?? def?.weight ?? 0.5);
  const weight = Number.isFinite(weightRaw) && weightRaw > 0 ? roundTwo(weightRaw) : 0.5;

  const widthRaw = Number(options.width ?? options.dimensions?.width ?? def?.width ?? 0.16);
  const heightRaw = Number(options.height ?? options.dimensions?.height ?? def?.height ?? 0.12);
  const depthRaw = Number(options.depth ?? options.dimensions?.depth ?? def?.depth ?? 0.16);

  const width = Number.isFinite(widthRaw) && widthRaw > 0 ? roundThree(widthRaw) : 0.16;
  const height = Number.isFinite(heightRaw) && heightRaw > 0 ? roundThree(heightRaw) : 0.12;
  const depth = Number.isFinite(depthRaw) && depthRaw > 0 ? roundThree(depthRaw) : 0.16;

  const fragile =
    options.fragile !== undefined
      ? Boolean(options.fragile)
      : def?.fragile !== undefined
        ? Boolean(def.fragile)
        : category === PRODUCT_CATEGORIES.FRAGILE;

  const priceRaw = Number(
    options.price ?? def?.price ?? DEFAULT_PRICE_BY_CATEGORY[category] ?? 1500,
  );
  const price = Number.isFinite(priceRaw) && priceRaw >= 0 ? Math.round(priceRaw) : 1500;

  let id =
    typeof options.id === 'string' && options.id.trim().length > 0
      ? options.id.trim()
      : createUniqueProductId();

  if (productsState.productsById.has(id)) {
    id = createUniqueProductId();
  }

  const templateId = String(options.templateId || def?.templateId || 'custom_product');
  const modelType = resolveModelType({
    templateId,
    name,
    category,
    modelType: options.modelType,
  });

  const model = createProductModel({
    id,
    templateId,
    modelType,
    name,
    category,
    width,
    height,
    depth,
    fragile,
    color: options.color ?? def?.color,
    accentColor: options.accentColor ?? def?.accentColor,
  });

  const orderId = typeof options.orderId === 'string' && options.orderId.trim()
    ? options.orderId.trim()
    : null;
  const orderItemId = typeof options.orderItemId === 'string' && options.orderItemId.trim()
    ? options.orderItemId.trim()
    : null;

  model.userData.orderId = orderId;
  model.userData.orderItemId = orderItemId;

  const product = {
    id,
    templateId,
    modelType,
    orderId,
    orderItemId,
    name,
    category,
    weight,
    width,
    height,
    depth,
    dimensions: {width, height, depth},
    fragile,
    price,
    model,
    packingData: {
      packed: false,
      parcelId: null,
      keepUpright:
        fragile ||
        modelType === PRODUCT_MODEL_TYPES.MUG ||
        modelType === PRODUCT_MODEL_TYPES.BOTTLE ||
        modelType === PRODUCT_MODEL_TYPES.VASE ||
        modelType === PRODUCT_MODEL_TYPES.SMALL_APPLIANCE,
      canRotate: true,
      requiresFiller: fragile || category === PRODUCT_CATEGORIES.ELECTRONICS,
      needsBubbleWrap: fragile,
      volume: roundThree(width * height * depth),
      boundingSize: {width, height, depth},
      slotOffset: {x: 0, y: 0, z: 0},
      rotationY: 0,
    },
  };

  if (options.position && typeof options.position === 'object') {
    model.position.set(
      Number(options.position.x) || 0,
      Number(options.position.y) || 0,
      Number(options.position.z) || 0,
    );
  }

  const targetContainer = options.scene || options.parent || null;
  if (targetContainer && targetContainer.isObject3D) {
    targetContainer.add(model);
  }

  productsState.products.push(product);
  productsState.productsById.set(product.id, product);

  return product;
}

/**
 * Добавляет 3D-модель существующего товара в указанную сцену или группу Three.js.
 * @param {object | string} productOrId
 * @param {THREE.Object3D} targetParent
 * @param {{ x?: number, y?: number, z?: number }} [position]
 * @returns {boolean}
 */
export function addProductToScene(productOrId, targetParent, position = null) {
  const product =
    typeof productOrId === 'string' ? getProductById(productOrId) : productOrId;

  if (!product || !product.model || !targetParent || !targetParent.isObject3D) {
    return false;
  }

  if (position && typeof position === 'object') {
    product.model.position.set(
      Number(position.x) || 0,
      Number(position.y) || 0,
      Number(position.z) || 0,
    );
  }

  targetParent.add(product.model);
  return true;
}

/**
 * Создаёт физические 3D-товары на основании конкретного заказа из orders.js (учитывая quantity).
 *
 * @param {object | string} orderOrId - Объект заказа или его строковый ID.
 * @param {object} [options]
 * @param {THREE.Object3D | null} [options.scene=null] - Необязательная сцена/группа для размещения моделей.
 * @returns {Array<object>} Массив созданных товаров.
 */
export function createProductsForOrder(orderOrId, options = {}) {
  const order =
    typeof orderOrId === 'string' ? getOrderById(orderOrId) : orderOrId;

  if (!order || !Array.isArray(order.items) || order.items.length === 0) {
    console.warn('[ParcelPoint:Products] Невозможно создать товары: заказ не найден или пуст.');
    return [];
  }

  const created = [];
  const targetParent = options.scene || options.parent || null;

  for (const item of order.items) {
    const qty = Math.max(1, Math.floor(Number(item.quantity ?? 1)));
    for (let unitIndex = 0; unitIndex < qty; unitIndex += 1) {
      const product = createProduct({
        templateId: item.templateId,
        modelType: item.modelType,
        name: item.name,
        category: item.category,
        weight: item.weight,
        dimensions: item.dimensions,
        fragile: item.fragile,
        price: item.price,
        orderId: order.id || null,
        orderItemId: item.id || null,
        scene: targetParent,
      });

      if (product) {
        created.push(product);
      }
    }
  }

  return created;
}

/**
 * Возвращает товар по его уникальному ID.
 * @param {string} productId
 * @returns {object | null}
 */
export function getProductById(productId) {
  if (typeof productId !== 'string' || !productId.trim()) {
    return null;
  }
  return productsState.productsById.get(productId.trim()) || null;
}

/**
 * Возвращает список всех активных товаров (с опциональной фильтрацией).
 * @param {{ orderId?: string, category?: string, packed?: boolean, fragile?: boolean } | null} [filter]
 * @returns {Array<object>}
 */
export function getAllProducts(filter = null) {
  if (!filter || typeof filter !== 'object') {
    return [...productsState.products];
  }

  return productsState.products.filter((product) => {
    if (filter.orderId && product.orderId !== filter.orderId) {
      return false;
    }
    if (filter.category && product.category !== filter.category) {
      return false;
    }
    if (typeof filter.packed === 'boolean' && product.packingData.packed !== filter.packed) {
      return false;
    }
    if (typeof filter.fragile === 'boolean' && product.fragile !== filter.fragile) {
      return false;
    }
    return true;
  });
}

/**
 * Удаляет товар по ссылке или ID, убирает 3D-модель из сцены и освобождает ресурсы GPU.
 * @param {object | string} productOrId
 * @returns {boolean}
 */
export function removeProduct(productOrId) {
  const id =
    typeof productOrId === 'string'
      ? productOrId.trim()
      : productOrId && typeof productOrId === 'object'
        ? productOrId.id
        : '';

  if (!id) {
    return false;
  }

  const product = productsState.productsById.get(id);
  if (!product) {
    return false;
  }

  if (product.model) {
    if (product.model.parent) {
      product.model.parent.remove(product.model);
    }

    const disposables = product.model.userData?._disposables;
    if (disposables) {
      for (const geo of disposables.geometries) {
        geo.dispose();
      }
      for (const mat of disposables.materials) {
        mat.dispose();
      }
      for (const tex of disposables.textures) {
        tex.dispose();
      }
      disposables.geometries.length = 0;
      disposables.materials.length = 0;
      disposables.textures.length = 0;
    }
  }

  productsState.productsById.delete(id);
  const index = productsState.products.findIndex((p) => p.id === id);
  if (index !== -1) {
    productsState.products.splice(index, 1);
  }

  return true;
}

/**
 * Удаляет все активные товары и освобождает их 3D-ресурсы.
 */
export function clearAllProducts() {
  const ids = productsState.products.map((p) => p.id);
  for (const id of ids) {
    removeProduct(id);
  }
}

/**
 * Возвращает список доступных шаблонов товаров.
 * @returns {Array<object>}
 */
export function getProductDefinitions() {
  return Object.values(PRODUCT_DEFINITIONS).map((def) => ({...def}));
}
