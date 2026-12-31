import { jsPDF } from 'jspdf';
import type { PosBridgeAPI } from '../../electron/preload';
import type {
  AddonInput,
  AddonRecord,
  ApiResult,
  AuthStatus,
  BackupInfo,
  BusinessSettings,
  CategoryInput,
  CategoryRecord,
  CreateOrderInput,
  CreatePurchaseInput,
  CreateWastageInput,
  DatabaseHealth,
  Deal,
  DealInput,
  InventoryCategoryRecord,
  InventoryDashboardData,
  InventoryItemInput,
  InventoryItemRecord,
  MovementType,
  OrderAddonSnapshot,
  OrderFilter,
  OrderItemSnapshot,
  OrderRecord,
  OrderSummaryMetrics,
  PrintAttempt,
  PrinterSettings,
  PrintResult,
  Product,
  ProductInput,
  PurchaseFilter,
  PurchaseRecord,
  RecipeIngredientLine,
  ReportData,
  StockAdjustmentInput,
  StockMovementFilter,
  StockMovementRecord,
  StockShortageItem,
  SupplierInput,
  SupplierRecord,
  SystemPrinter,
  ThemeMode,
  UserProfile,
  WastageRecord,
} from '../types';
import {
  buildEscPosReceiptBytes,
  buildEscPosTestBytes,
  getAuthorizedUsbDevices,
  getConnectedUsbDeviceName,
  isWebUsbSupported,
  printReceiptViaBrowserDialog,
  sendEscPosBytesViaUsb,
} from './webusb';

const DB_NAME = 'forno-crust-pos-local-db';
const DB_VERSION = 2;
const STORE_KEY = 'state';
const BACKUP_STORE = 'backups';

interface StoredUser extends UserProfile {
  passwordHash: string;
}

interface StoredRecipeLine {
  inventoryItemId: string;
  quantity: number;
}

interface StoredReservation {
  id: string;
  orderId: string;
  inventoryItemId: string;
  qtyReserved: number;
  status: 'reserved' | 'committed' | 'released' | 'reversed';
  sourceType: 'recipe' | 'addon';
}

interface StoredState {
  schemaVersion: number;
  users: StoredUser[];
  activeUserId: string | null;
  rememberedEmail: string | null;
  orderSequence: number;
  purchaseSequence: number;
  theme: ThemeMode;
  business: BusinessSettings;
  printerSettings: PrinterSettings;
  categories: CategoryRecord[];
  products: Product[];
  deals: Array<Omit<Deal, 'items'> & { items: Array<{ productId: string; quantity: number }> }>;
  inventoryCategories: InventoryCategoryRecord[];
  suppliers: Array<Omit<SupplierRecord, 'totalPurchases' | 'totalSpent' | 'lastPurchaseDate'>>;
  inventoryItems: Array<
    Omit<InventoryItemRecord, 'availableQty' | 'totalStockValue' | 'status' | 'categoryName' | 'supplierName'>
  >;
  purchases: PurchaseRecord[];
  recipes: Record<string, StoredRecipeLine[]>; // productId -> lines
  addons: Array<Omit<AddonRecord, 'costPrice' | 'estimatedProfit' | 'marginPercent' | 'ingredients'> & {
    ingredients: Array<{ inventoryItemId: string; quantity: number }>;
  }>;
  stockMovements: StockMovementRecord[];
  stockReservations: StoredReservation[];
  wastageRecords: WastageRecord[];
  orders: OrderRecord[];
  printAttempts: PrintAttempt[];
  lastAutoBackupAt: string | null;
}

let cachedState: StoredState | null = null;
let sessionLocked = false;
let autoBackupInterval: number | null = null;

function ok<T>(data: T): ApiResult<T> {
  return { ok: true, data };
}

function fail<T>(err: unknown, shortages?: StockShortageItem[]): ApiResult<T> {
  return {
    ok: false,
    error: err instanceof Error ? err.message : String(err),
    ...(shortages ? { shortages } : {}),
  };
}

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

function roundMoney(v: number): number {
  return Math.round((Number.isFinite(v) ? v : 0) * 100) / 100;
}

function roundQty(v: number): number {
  return Math.round((Number.isFinite(v) ? v : 0) * 1000) / 1000;
}

async function hashPassword(password: string): Promise<string> {
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const saltHex = Array.from(saltBytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  const hashHex = Array.from(new Uint8Array(derived)).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `pbkdf2:${saltHex}:${hashHex}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const [, saltHex, hashHex] = parts;
  const saltBytes = new Uint8Array(saltHex.match(/.{2}/g)!.map((h) => parseInt(h, 16)));
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  const derivedHex = Array.from(new Uint8Array(derived)).map((b) => b.toString(16).padStart(2, '0')).join('');
  return derivedHex === hashHex;
}

function defaultInventoryCategories(ts: string): InventoryCategoryRecord[] {
  return [
    { id: 'icat-raw', name: 'Raw Materials', description: 'General raw supplies', createdAt: ts },
    { id: 'icat-sauces', name: 'Sauces & Dips', description: 'Ketchup, mayonnaise, pizza sauce', createdAt: ts },
    { id: 'icat-meat', name: 'Meat & Chicken', description: 'Chicken fillets, tikka, pepperoni', createdAt: ts },
    { id: 'icat-cheese', name: 'Cheese & Dairy', description: 'Mozzarella, cheddar, butter', createdAt: ts },
    { id: 'icat-veg', name: 'Vegetables & Toppings', description: 'Onions, tomatoes, jalapenos, olives', createdAt: ts },
    { id: 'icat-dough', name: 'Flour, Bread & Dough', description: 'Flour, burger buns, wraps', createdAt: ts },
    { id: 'icat-oil', name: 'Oil & Spices', description: 'Cooking oil, seasoning, herbs', createdAt: ts },
    { id: 'icat-pkg', name: 'Packaging & Disposables', description: 'Pizza boxes, wrappers, bags', createdAt: ts },
    { id: 'icat-prep', name: 'Prepared Items', description: 'Manually managed prepared stock', createdAt: ts },
  ];
}

function ensureStateShape(s: StoredState): StoredState {
  const ts = nowIso();
  if (!Array.isArray(s.inventoryCategories)) s.inventoryCategories = defaultInventoryCategories(ts);
  if (!Array.isArray(s.suppliers)) s.suppliers = [];
  if (!Array.isArray(s.inventoryItems)) s.inventoryItems = [];
  if (!Array.isArray(s.purchases)) s.purchases = [];
  if (!s.recipes) s.recipes = {};
  if (!Array.isArray(s.addons)) s.addons = [];
  if (!Array.isArray(s.stockMovements)) s.stockMovements = [];
  if (!Array.isArray(s.stockReservations)) s.stockReservations = [];
  if (!Array.isArray(s.wastageRecords)) s.wastageRecords = [];
  if (typeof s.purchaseSequence !== 'number') s.purchaseSequence = 0;
  if (typeof s.business.allowNegativeStockOverride !== 'boolean') {
    s.business.allowNegativeStockOverride = false;
  }
  for (const p of s.products) {
    if (!p.costMode) p.costMode = 'manual';
    if (typeof p.recipeCost !== 'number') p.recipeCost = 0;
  }
  for (const o of s.orders) {
    if ((o.orderType as string) === 'delivery') o.orderType = 'whatsapp';
    if (typeof o.addonsTotal !== 'number') o.addonsTotal = 0;
    if (!o.inventoryDeductionStatus) o.inventoryDeductionStatus = 'none';
    for (const i of o.items) {
      if (!Array.isArray(i.addons)) i.addons = [];
    }
  }
  s.schemaVersion = 4;
  return s;
}

function createInitialState(): StoredState {
  const ts = nowIso();
  const categories: CategoryRecord[] = [
    { id: 'cat-pizza', name: 'Pizza', subtitle: 'Classic & specialty pizzas in Small, Medium, and Large', imagePath: './images/cat-pizza.png', sortOrder: 1, isSystem: true, createdAt: ts, updatedAt: ts },
    { id: 'cat-zinger', name: 'Zinger Burgers', subtitle: 'Crispy chicken fillet burgers, double zingers, and grilled options', imagePath: './images/zinger-burger.png', sortOrder: 2, isSystem: true, createdAt: ts, updatedAt: ts },
    { id: 'cat-rolls', name: 'Rolls', subtitle: 'Chicken tikka paratha rolls, garlic mayo rolls, and zinger wraps', imagePath: './images/cat-rolls.png', sortOrder: 3, isSystem: true, createdAt: ts, updatedAt: ts },
    { id: 'cat-normal', name: 'Normal Items', subtitle: 'Crispy fries, garlic dips, loaded boxes, and chilled soft drinks', imagePath: './images/loaded-fries-drink.png', sortOrder: 4, isSystem: true, createdAt: ts, updatedAt: ts },
  ];

  const makeProd = (id: string, name: string, category: string, imagePath: string, sellingPrice: number, costPrice: number, description: string): Product => {
    const estimatedProfit = roundMoney(sellingPrice - costPrice);
    const marginPercent = sellingPrice > 0 ? roundMoney((estimatedProfit / sellingPrice) * 100) : 0;
    return { id, name, category, imagePath, sellingPrice, costPrice, costMode: 'manual', recipeCost: 0, estimatedProfit, marginPercent, description, isAvailable: true, isArchived: false, recipeCount: 0, createdAt: ts, updatedAt: ts };
  };

  return {
    schemaVersion: 4,
    users: [],
    activeUserId: null,
    rememberedEmail: null,
    orderSequence: 0,
    purchaseSequence: 0,
    theme: 'dark',
    business: {
      name: 'Forno & Crust Pizzeria',
      address: 'Main Boulevard, Gulberg II, Lahore',
      phone: '042-35761290',
      receiptFooter: 'Thank you for dining with us! Freshly baked to order.',
      logoDataUrl: null,
      currencySymbol: 'Rs.',
      cashierHideCost: false,
      allowNegativeStockOverride: false,
      updatedAt: ts,
    },
    printerSettings: {
      printerName: 'Browser Printing',
      connectionType: 'browser_print',
      paperWidth: '80mm',
      tcpHost: '',
      tcpPort: 9100,
      copies: 1,
      autoPrintOnOrder: false,
      cashDrawerEnabled: false,
      updatedAt: ts,
    },
    categories,
    products: [
      makeProd('prod-fajita-l', 'Chicken Fajita Pizza (Large)', 'Pizza', './images/pizza-fajita.png', 1450, 820, 'Spiced fajita chicken, bell peppers, onions, jalapenos, and mozzarella.'),
      makeProd('prod-tikka-m', 'Chicken Tikka Pizza (Medium)', 'Pizza', './images/pizza-tikka.png', 1100, 640, 'Smoky tandoori chicken tikka chunks, red onions, and pizza sauce.'),
      makeProd('prod-pepperoni-l', 'Double Pepperoni Pizza (Large)', 'Pizza', './images/pizza-pepperoni.png', 1650, 990, 'Double layer of crisp beef pepperoni with mozzarella and oregano.'),
      makeProd('prod-zinger-classic', 'Crispy Zinger Burger', 'Zinger Burgers', './images/zinger-burger.png', 500, 300, 'Golden crispy fried chicken thigh fillet, lettuce, cheese, and mayo.'),
      makeProd('prod-double-zinger', 'Double Zinger Burger', 'Zinger Burgers', './images/double-zinger.png', 780, 460, 'Twin crispy zinger fillets with melted cheddar and spicy sauce.'),
      makeProd('prod-tikka-roll', 'Chicken Tikka Paratha Roll', 'Rolls', './images/tikka-paratha-roll.png', 380, 210, 'Charcoal-grilled chicken tikka in flaky paratha with mint chutney.'),
      makeProd('prod-garlic-roll', 'Garlic Mayo Roll', 'Rolls', './images/cat-rolls.png', 420, 235, 'Tender chicken strips with garlic mayo sauce in a warm wrap.'),
      makeProd('prod-fries', 'Regular Crispy Fries', 'Normal Items', './images/crispy-fries.png', 250, 110, 'Freshly fried golden potato fries with house seasoning.'),
      makeProd('prod-drink', 'Cold Drink 345ml', 'Normal Items', './images/cold-drink.png', 120, 70, 'Chilled carbonated soft drink bottle.'),
      makeProd('prod-fries-combo', 'Loaded Fries & Drink', 'Normal Items', './images/loaded-fries-drink.png', 480, 260, 'Crispy fries with garlic sauce paired with a chilled drink.'),
    ],
    deals: [
      { id: 'deal-burger-duo', name: 'Burger Deal', imagePath: './images/burger-deal.png', sellingPrice: 1150, costPrice: 720, estimatedProfit: 430, marginPercent: 37.39, description: '2 Crispy Zinger Burgers, 1 Regular Fries, and 2 Cold Drinks.', isAvailable: true, isArchived: false, items: [{ productId: 'prod-zinger-classic', quantity: 2 }, { productId: 'prod-fries', quantity: 1 }, { productId: 'prod-drink', quantity: 2 }], createdAt: ts, updatedAt: ts },
      { id: 'deal-family-feast', name: 'Family Pizza Feast', imagePath: './images/pizza-fajita.png', sellingPrice: 2850, costPrice: 1680, estimatedProfit: 1170, marginPercent: 41.05, description: '1 Large Fajita Pizza, 1 Medium Tikka Pizza, 1 Fries, and 2 Drinks.', isAvailable: true, isArchived: false, items: [{ productId: 'prod-fajita-l', quantity: 1 }, { productId: 'prod-tikka-m', quantity: 1 }, { productId: 'prod-fries', quantity: 1 }, { productId: 'prod-drink', quantity: 2 }], createdAt: ts, updatedAt: ts },
      { id: 'deal-duo-roll', name: 'Duo Roll Box', imagePath: './images/cat-rolls.png', sellingPrice: 890, costPrice: 515, estimatedProfit: 375, marginPercent: 42.13, description: '1 Chicken Tikka Roll, 1 Garlic Mayo Roll, and 2 Chilled Drinks.', isAvailable: true, isArchived: false, items: [{ productId: 'prod-tikka-roll', quantity: 1 }, { productId: 'prod-garlic-roll', quantity: 1 }, { productId: 'prod-drink', quantity: 2 }], createdAt: ts, updatedAt: ts },
    ],
    inventoryCategories: defaultInventoryCategories(ts),
    suppliers: [],
    inventoryItems: [],
    purchases: [],
    recipes: {},
    addons: [],
    stockMovements: [],
    stockReservations: [],
    wastageRecords: [],
    orders: [],
    printAttempts: [],
    lastAutoBackupAt: null,
  };
}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains(BACKUP_STORE)) db.createObjectStore(BACKUP_STORE, { keyPath: 'fileName' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadState(): Promise<StoredState> {
  if (cachedState) return cachedState;
  const db = await openIdb();
  const data = await new Promise<StoredState | undefined>((resolve, reject) => {
    const tx = db.transaction('kv', 'readonly');
    const req = tx.objectStore('kv').get(STORE_KEY);
    req.onsuccess = () => resolve(req.result as StoredState | undefined);
    req.onerror = () => reject(req.error);
  });
  db.close();

  if (data) {
    cachedState = ensureStateShape(data);
  } else {
    cachedState = createInitialState();
    await persistState();
  }

  if (autoBackupInterval === null && typeof window !== 'undefined') {
    autoBackupInterval = window.setInterval(() => {
      void createBrowserBackupSnapshot('fornopos-auto').catch(() => {});
    }, 5 * 60 * 1000);
  }
  return cachedState;
}

async function persistState(): Promise<void> {
  if (!cachedState) return;
  const db = await openIdb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    const req = tx.objectStore('kv').put(cachedState, STORE_KEY);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
  db.close();
}

async function createBrowserBackupSnapshot(prefix: string): Promise<BackupInfo> {
  const s = await loadState();
  const ts = nowIso();
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  const fileName = `${prefix}-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.json`;
  const payload = JSON.stringify({ ...s, lastAutoBackupAt: ts });
  s.lastAutoBackupAt = ts;
  await persistState();

  const db = await openIdb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(BACKUP_STORE, 'readwrite');
    tx.objectStore(BACKUP_STORE).put({ fileName, createdAt: ts, sizeBytes: payload.length, data: payload });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();

  const list = await listBrowserBackups();
  const autos = list.filter((b) => b.fileName.startsWith('fornopos-auto-')).slice(20);
  if (autos.length > 0) {
    const db2 = await openIdb();
    const tx = db2.transaction(BACKUP_STORE, 'readwrite');
    for (const old of autos) tx.objectStore(BACKUP_STORE).delete(old.fileName);
    db2.close();
  }
  return { fileName, fullPath: fileName, sizeBytes: payload.length, createdAt: ts };
}

async function listBrowserBackups(): Promise<BackupInfo[]> {
  const db = await openIdb();
  const rows = await new Promise<Array<{ fileName: string; createdAt: string; sizeBytes: number }>>((resolve, reject) => {
    const tx = db.transaction(BACKUP_STORE, 'readonly');
    const req = tx.objectStore(BACKUP_STORE).getAll();
    req.onsuccess = () => resolve((req.result as Array<{ fileName: string; createdAt: string; sizeBytes: number }>) || []);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return rows
    .map((r) => ({ fileName: r.fileName, fullPath: r.fileName, sizeBytes: r.sizeBytes, createdAt: r.createdAt }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function hydrateInventoryItem(s: StoredState, raw: StoredState['inventoryItems'][number]): InventoryItemRecord {
  const cat = s.inventoryCategories.find((c) => c.id === raw.categoryId);
  const sup = s.suppliers.find((x) => x.id === raw.supplierId);
  const availableQty = roundQty(raw.currentQty - raw.reservedQty);
  return {
    ...raw,
    categoryName: cat?.name || 'Uncategorized',
    supplierName: sup?.name || '',
    availableQty,
    totalStockValue: roundMoney(Math.max(0, raw.currentQty) * raw.unitCost),
    status: availableQty <= 0 ? 'out_of_stock' : availableQty <= raw.reorderLevel ? 'low_stock' : 'in_stock',
  };
}

function hydrateAddon(s: StoredState, raw: StoredState['addons'][number]): AddonRecord {
  const ingredients = raw.ingredients
    .map((ig) => {
      const inv = s.inventoryItems.find((x) => x.id === ig.inventoryItemId);
      if (!inv) return null;
      return {
        inventoryItemId: inv.id,
        inventoryItemName: inv.name,
        baseUnit: inv.baseUnit,
        unitCost: inv.unitCost,
        quantity: ig.quantity,
        lineCost: roundMoney(ig.quantity * inv.unitCost),
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));
  const costPrice = roundMoney(ingredients.reduce((sum, i) => sum + (i.lineCost ?? 0), 0));
  const estimatedProfit = roundMoney(raw.sellingPrice - costPrice);
  const marginPercent = raw.sellingPrice > 0 ? roundMoney((estimatedProfit / raw.sellingPrice) * 100) : 0;
  return {
    id: raw.id,
    name: raw.name,
    imagePath: raw.imagePath,
    sellingPrice: raw.sellingPrice,
    costPrice,
    estimatedProfit,
    marginPercent,
    description: raw.description,
    isAvailable: raw.isAvailable,
    isArchived: raw.isArchived,
    ingredients,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

function hydrateDeal(s: StoredState, d: StoredState['deals'][number]): Deal {
  const items = d.items
    .map((i) => {
      const p = s.products.find((prod) => prod.id === i.productId);
      if (!p) return null;
      return { productId: p.id, productName: p.name, productPrice: p.sellingPrice, productCost: p.costPrice, quantity: i.quantity };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  const reqMap = new Map<string, number>();
  for (const di of d.items) {
    for (const r of s.recipes[di.productId] ?? []) {
      reqMap.set(r.inventoryItemId, roundQty((reqMap.get(r.inventoryItemId) ?? 0) + r.quantity * di.quantity));
    }
  }
  const recipeIngredientsSummary = Array.from(reqMap.entries())
    .map(([invId, qty]) => {
      const inv = s.inventoryItems.find((x) => x.id === invId);
      if (!inv) return null;
      return { inventoryItemId: inv.id, inventoryItemName: inv.name, baseUnit: inv.baseUnit, quantity: qty, estimatedCost: roundMoney(qty * inv.unitCost) };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  const estimatedProfit = roundMoney(d.sellingPrice - d.costPrice);
  const marginPercent = d.sellingPrice > 0 ? roundMoney((estimatedProfit / d.sellingPrice) * 100) : 0;
  return { ...d, estimatedProfit, marginPercent, items, recipeIngredientsSummary };
}

function syncProductRecipeCost(s: StoredState, inventoryItemId: string): void {
  for (const p of s.products) {
    const lines = s.recipes[p.id] ?? [];
    if (!lines.some((l) => l.inventoryItemId === inventoryItemId)) continue;
    const rc = roundMoney(
      lines.reduce((sum, l) => {
        const inv = s.inventoryItems.find((i) => i.id === l.inventoryItemId);
        return sum + (inv ? l.quantity * inv.unitCost : 0);
      }, 0)
    );
    p.recipeCost = rc;
    if (p.costMode === 'recipe') {
      p.costPrice = rc;
      p.estimatedProfit = roundMoney(p.sellingPrice - rc);
      p.marginPercent = p.sellingPrice > 0 ? roundMoney((p.estimatedProfit / p.sellingPrice) * 100) : 0;
    }
  }
}

function addMovement(
  s: StoredState,
  input: Omit<StockMovementRecord, 'id' | 'createdAt'>
): void {
  s.stockMovements.unshift({ ...input, id: makeId('mov'), createdAt: nowIso() });
}

function activeUserName(s: StoredState): string {
  return s.users.find((u) => u.id === s.activeUserId)?.name || 'Admin';
}

function filterOrders(orders: OrderRecord[], filter: OrderFilter): OrderRecord[] {
  const now = new Date();
  const sod = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
  const eod = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
  let startMs: number | null = null;
  let endMs: number | null = null;
  if (filter.range === 'today') { startMs = sod(now); endMs = eod(now); }
  else if (filter.range === 'yesterday') { const y = new Date(now); y.setDate(now.getDate() - 1); startMs = sod(y); endMs = eod(y); }
  else if (filter.range === 'week') { const w = new Date(now); w.setDate(now.getDate() - 6); startMs = sod(w); endMs = eod(now); }
  else if (filter.range === 'month') { startMs = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0).getTime(); endMs = eod(now); }
  else if (filter.range === 'custom' && filter.startDate && filter.endDate) {
    const [sy, sm, sd] = filter.startDate.split('-').map(Number);
    const [ey, em, ed] = filter.endDate.split('-').map(Number);
    startMs = new Date(sy, (sm || 1) - 1, sd || 1, 0, 0, 0, 0).getTime();
    endMs = new Date(ey, (em || 1) - 1, ed || 1, 23, 59, 59, 999).getTime();
  }
  const q = filter.search?.trim().toLowerCase() ?? '';
  return orders
    .filter((o) => {
      const t = new Date(o.createdAt).getTime();
      if (startMs !== null && endMs !== null && (t < startMs || t > endMs)) return false;
      if (filter.orderType && filter.orderType !== 'all' && o.orderType !== filter.orderType) return false;
      if (filter.printStatus && filter.printStatus !== 'all' && o.printStatus !== filter.printStatus) return false;
      if (q) {
        const hit =
          o.orderNumber.toLowerCase().includes(q) ||
          o.customerName.toLowerCase().includes(q) ||
          o.customerPhone.toLowerCase().includes(q) ||
          o.items.some((i) => i.nameSnapshot.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function summarizeOrders(orders: OrderRecord[], wastageLoss = 0, otherLoss = 0): OrderSummaryMetrics {
  let completedOrders = 0;
  let pendingOrders = 0;
  let cancelledOrders = 0;
  let failedPrintOrders = 0;
  let printedOrders = 0;
  let whatsappOrders = 0;
  let walkInOrders = 0;
  let totalCompletedSales = 0;
  let totalDiscounts = 0;
  let totalDeliveryCharges = 0;
  let totalCost = 0;
  let estimatedGrossProfit = 0;
  let netProductSales = 0;
  let walkInSales = 0;
  let whatsappSales = 0;

  for (const o of orders) {
    if (o.orderType === 'whatsapp') whatsappOrders++;
    else walkInOrders++;
    if (o.printStatus === 'printed') printedOrders++;
    if (o.printStatus === 'failed' && o.status !== 'cancelled') failedPrintOrders++;
    if (o.status === 'cancelled') { cancelledOrders++; continue; }
    if (o.status === 'completed') {
      completedOrders++;
      totalCompletedSales += o.total;
      totalDiscounts += o.discount;
      totalDeliveryCharges += o.deliveryCharge;
      totalCost += o.totalCost;
      estimatedGrossProfit += o.estimatedProfit;
      netProductSales += Math.max(0, o.subtotal + o.addonsTotal - o.discount);
      if (o.orderType === 'whatsapp') whatsappSales += o.total;
      else walkInSales += o.total;
    } else {
      pendingOrders++;
    }
  }
  const gp = roundMoney(estimatedGrossProfit);
  const wl = roundMoney(wastageLoss);
  const ol = roundMoney(otherLoss);
  return {
    totalOrders: orders.length,
    completedOrders,
    pendingOrders,
    cancelledOrders,
    failedPrintOrders,
    printedOrders,
    whatsappOrders,
    walkInOrders,
    totalCompletedSales: roundMoney(totalCompletedSales),
    totalDiscounts: roundMoney(totalDiscounts),
    totalDeliveryCharges: roundMoney(totalDeliveryCharges),
    totalCost: roundMoney(totalCost),
    estimatedGrossProfit: gp,
    estimatedGrossMargin: netProductSales > 0 ? roundMoney((gp / netProductSales) * 100) : 0,
    totalWastageLoss: wl,
    totalOtherLoss: ol,
    estimatedOperatingResult: roundMoney(gp - wl - ol),
    walkInSales: roundMoney(walkInSales),
    whatsappSales: roundMoney(whatsappSales),
  };
}

function dateRangeStrings(filter: OrderFilter): { startDate: string | null; endDate: string | null; label: string } {
  const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const now = new Date();
  if (filter.range === 'today') return { startDate: fmt(now), endDate: fmt(now), label: `Today (${fmt(now)})` };
  if (filter.range === 'yesterday') { const y = new Date(now); y.setDate(now.getDate() - 1); return { startDate: fmt(y), endDate: fmt(y), label: `Yesterday (${fmt(y)})` }; }
  if (filter.range === 'week') { const w = new Date(now); w.setDate(now.getDate() - 6); return { startDate: fmt(w), endDate: fmt(now), label: `Last 7 Days` }; }
  if (filter.range === 'month') { const m = new Date(now.getFullYear(), now.getMonth(), 1); return { startDate: fmt(m), endDate: fmt(now), label: 'This Month' }; }
  if (filter.range === 'custom' && filter.startDate && filter.endDate) return { startDate: filter.startDate, endDate: filter.endDate, label: `${filter.startDate} to ${filter.endDate}` };
  return { startDate: null, endDate: null, label: 'All Time' };
}

function commitBrowserOrderStock(s: StoredState, orderId: string): void {
  const order = s.orders.find((o) => o.id === orderId);
  if (!order || order.inventoryDeductionStatus === 'deducted') return;
  const userName = activeUserName(s);
  const resList = s.stockReservations.filter((r) => r.orderId === orderId && r.status === 'reserved');
  for (const r of resList) {
    const inv = s.inventoryItems.find((i) => i.id === r.inventoryItemId);
    if (!inv) continue;
    const prevQty = inv.currentQty;
    inv.currentQty = roundQty(inv.currentQty - r.qtyReserved);
    inv.reservedQty = Math.max(0, roundQty(inv.reservedQty - r.qtyReserved));
    inv.updatedAt = nowIso();
    r.status = 'committed';
    addMovement(s, {
      inventoryItemId: inv.id,
      inventoryItemName: inv.name,
      baseUnit: inv.baseUnit,
      movementType: r.sourceType === 'addon' ? 'addon_consumption' : 'recipe_consumption',
      qtyAdded: 0,
      qtyDeducted: r.qtyReserved,
      prevQty,
      newQty: inv.currentQty,
      unitCostSnapshot: inv.unitCost,
      orderId,
      orderNumber: order.orderNumber,
      purchaseId: null,
      purchaseNumber: null,
      userName,
      notes: `Consumed ${r.qtyReserved} ${inv.baseUnit} on ${order.orderNumber}.`,
    });
  }
  if (resList.length > 0) order.inventoryDeductionStatus = 'deducted';
}

function buildReport(s: StoredState, filter: OrderFilter): ReportData {
  const orders = filterOrders(s.orders, filter);
  const { startDate, endDate, label } = dateRangeStrings(filter);
  const wastage = s.wastageRecords.filter((w) => (!startDate || w.date >= startDate) && (!endDate || w.date <= endDate));
  let wLoss = 0;
  let oLoss = 0;
  const wMap = new Map<string, { name: string; reason: string; baseUnit: string; quantity: number; estimatedLossCost: number }>();
  for (const w of wastage) {
    if (w.reason === 'other') oLoss += w.estimatedLossCost;
    else wLoss += w.estimatedLossCost;
    const key = `${w.inventoryItemName}::${w.reason}`;
    const cur = wMap.get(key) ?? { name: w.inventoryItemName, reason: w.reason, baseUnit: w.baseUnit, quantity: 0, estimatedLossCost: 0 };
    cur.quantity = roundQty(cur.quantity + w.quantity);
    cur.estimatedLossCost = roundMoney(cur.estimatedLossCost + w.estimatedLossCost);
    wMap.set(key, cur);
  }
  const summary = summarizeOrders(orders, wLoss, oLoss);

  const pMap = new Map<string, { name: string; category: string; quantitySold: number; revenue: number; cost: number; estimatedProfit: number }>();
  const dMap = new Map<string, { name: string; quantitySold: number; revenue: number; cost: number; estimatedProfit: number }>();
  const aMap = new Map<string, { name: string; quantitySold: number; revenue: number; cost: number; estimatedProfit: number }>();

  for (const o of orders) {
    if (o.status !== 'completed') continue;
    for (const i of o.items) {
      const aCost = i.addons.reduce((sum, a) => sum + a.lineCost, 0);
      const baseCost = roundMoney(i.lineCost - aCost);
      const baseProf = roundMoney(i.lineTotal - baseCost);
      if (i.itemType === 'product') {
        const key = `${i.nameSnapshot}::${i.categorySnapshot}`;
        const cur = pMap.get(key) ?? { name: i.nameSnapshot, category: i.categorySnapshot, quantitySold: 0, revenue: 0, cost: 0, estimatedProfit: 0 };
        cur.quantitySold += i.quantity;
        cur.revenue = roundMoney(cur.revenue + i.lineTotal);
        cur.cost = roundMoney(cur.cost + baseCost);
        cur.estimatedProfit = roundMoney(cur.estimatedProfit + baseProf);
        pMap.set(key, cur);
      } else {
        const cur = dMap.get(i.nameSnapshot) ?? { name: i.nameSnapshot, quantitySold: 0, revenue: 0, cost: 0, estimatedProfit: 0 };
        cur.quantitySold += i.quantity;
        cur.revenue = roundMoney(cur.revenue + i.lineTotal);
        cur.cost = roundMoney(cur.cost + baseCost);
        cur.estimatedProfit = roundMoney(cur.estimatedProfit + baseProf);
        dMap.set(i.nameSnapshot, cur);
      }
      for (const a of i.addons) {
        const cur = aMap.get(a.nameSnapshot) ?? { name: a.nameSnapshot, quantitySold: 0, revenue: 0, cost: 0, estimatedProfit: 0 };
        cur.quantitySold += a.quantity;
        cur.revenue = roundMoney(cur.revenue + a.lineTotal);
        cur.cost = roundMoney(cur.cost + a.lineCost);
        cur.estimatedProfit = roundMoney(cur.estimatedProfit + (a.lineTotal - a.lineCost));
        aMap.set(a.nameSnapshot, cur);
      }
    }
  }

  const cMap = new Map<string, { name: string; baseUnit: string; qtyConsumed: number; estimatedCost: number }>();
  for (const m of s.stockMovements) {
    if (m.movementType !== 'recipe_consumption' && m.movementType !== 'addon_consumption') continue;
    const dStr = m.createdAt.slice(0, 10);
    if (startDate && dStr < startDate) continue;
    if (endDate && dStr > endDate) continue;
    const cur = cMap.get(m.inventoryItemName) ?? { name: m.inventoryItemName, baseUnit: m.baseUnit, qtyConsumed: 0, estimatedCost: 0 };
    cur.qtyConsumed = roundQty(cur.qtyConsumed + m.qtyDeducted);
    cur.estimatedCost = roundMoney(cur.estimatedCost + m.qtyDeducted * m.unitCostSnapshot);
    cMap.set(m.inventoryItemName, cur);
  }

  const supMap = new Map<string, { supplierName: string; purchaseCount: number; totalAmount: number }>();
  for (const p of s.purchases) {
    if (startDate && p.purchaseDate < startDate) continue;
    if (endDate && p.purchaseDate > endDate) continue;
    const cur = supMap.get(p.supplierName) ?? { supplierName: p.supplierName, purchaseCount: 0, totalAmount: 0 };
    cur.purchaseCount += 1;
    cur.totalAmount = roundMoney(cur.totalAmount + p.totalAmount);
    supMap.set(p.supplierName, cur);
  }

  const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const totalStockValuation = roundMoney(
    s.inventoryItems.filter((i) => !i.isArchived).reduce((sum, i) => sum + Math.max(0, i.currentQty) * i.unitCost, 0)
  );

  return {
    periodLabel: label,
    startDate: startDate || fmt(new Date()),
    endDate: endDate || fmt(new Date()),
    generatedAt: nowIso(),
    preparedBy: activeUserName(s),
    business: s.business,
    summary,
    productBreakdown: Array.from(pMap.values()).sort((a, b) => b.revenue - a.revenue),
    dealBreakdown: Array.from(dMap.values()).sort((a, b) => b.revenue - a.revenue),
    addonBreakdown: Array.from(aMap.values()).sort((a, b) => b.revenue - a.revenue),
    ingredientConsumption: Array.from(cMap.values()).sort((a, b) => b.estimatedCost - a.estimatedCost),
    wastageSummary: Array.from(wMap.values()).sort((a, b) => b.estimatedLossCost - a.estimatedLossCost),
    supplierPurchasesSummary: Array.from(supMap.values()).sort((a, b) => b.totalAmount - a.totalAmount),
    totalStockValuation,
    orders,
  };
}

async function listBrowserPrinters(): Promise<SystemPrinter[]> {
  const list: SystemPrinter[] = [
    {
      name: 'Browser Printing',
      displayName: 'Browser Print Dialog (OS Drivers)',
      description: 'Prints 58mm/80mm receipts using your computer’s installed printer dialog.',
      isDefault: true,
      statusText: 'Available',
      isOffline: false,
      isAvailable: true,
      driverName: 'Browser / OS Print Dialog',
      portName: 'System Print',
      isUsb: false,
      isThermalLikely: false,
      driverInstalled: true,
    },
  ];
  if (isWebUsbSupported()) {
    const devices = await getAuthorizedUsbDevices();
    for (const dev of devices) {
      const label = [dev.manufacturerName, dev.productName].filter(Boolean).join(' ').trim() || `USB Printer (${dev.vendorId.toString(16)}:${dev.productId.toString(16)})`;
      list.push({
        name: `webusb:${dev.vendorId}:${dev.productId}`,
        displayName: `${label} (Direct WebUSB)`,
        description: 'Direct ESC/POS USB thermal printer.',
        isDefault: false,
        statusText: dev.opened ? 'Connected' : 'Ready to Connect',
        isOffline: false,
        isAvailable: true,
        driverName: 'WebUSB ESC/POS',
        portName: 'USB',
        isUsb: true,
        isThermalLikely: true,
        driverInstalled: true,
      });
    }
  }
  return list;
}

async function executeBrowserOrderPrint(
  orderId: string,
  attemptType: 'initial' | 'retry' | 'reprint'
): Promise<PrintResult> {
  const s = await loadState();
  const order = s.orders.find((o) => o.id === orderId);
  if (!order) throw new Error('Order not found.');
  const ps = s.printerSettings;
  const isReprint = attemptType === 'reprint';

  if (ps.connectionType === 'webusb') {
    const usbName = getConnectedUsbDeviceName() || 'Direct WebUSB Printer';
    try {
      const bytes = buildEscPosReceiptBytes(order, s.business, ps.paperWidth, isReprint);
      for (let i = 0; i < Math.max(1, ps.copies); i++) {
        await sendEscPosBytesViaUsb(bytes);
      }
      const attempt: PrintAttempt = {
        id: makeId('pa'), orderId, attemptType, printerName: usbName, paperWidth: ps.paperWidth,
        status: 'submitted', confirmationLevel: 'webusb_sent', errorMessage: null,
        details: `Sent ${ps.copies} ESC/POS copy(ies) via WebUSB.`, createdAt: nowIso(),
      };
      s.printAttempts.unshift(attempt);
      order.printStatus = 'printed';
      if (!isReprint) {
        order.status = 'completed';
        order.completedAt = order.completedAt ?? nowIso();
        commitBrowserOrderStock(s, orderId);
      }
      order.updatedAt = nowIso();
      await persistState();
      return { success: true, attempt, order, message: isReprint ? `Reprint sent via WebUSB (${usbName}).` : `Receipt sent via WebUSB (${usbName}).`, confirmationNote: 'ESC/POS bytes transmitted directly over USB. Check physical paper output.' };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'WebUSB print failed.';
      const attempt: PrintAttempt = { id: makeId('pa'), orderId, attemptType, printerName: usbName, paperWidth: ps.paperWidth, status: 'failed', confirmationLevel: 'failed', errorMessage: errMsg, details: null, createdAt: nowIso() };
      s.printAttempts.unshift(attempt);
      if (!isReprint) order.printStatus = 'failed';
      order.lastPrintError = errMsg;
      order.updatedAt = nowIso();
      await persistState();
      return { success: false, attempt, order, message: `Print failed: ${errMsg}`, confirmationNote: 'Order stays Unconfirmed and stock remains reserved.' };
    }
  }

  try {
    printReceiptViaBrowserDialog(order, s.business, ps.paperWidth, isReprint);
    const attempt: PrintAttempt = { id: makeId('pa'), orderId, attemptType, printerName: 'Browser Print Dialog', paperWidth: ps.paperWidth, status: 'submitted', confirmationLevel: 'browser_dialog', errorMessage: null, details: 'Opened browser print dialog.', createdAt: nowIso() };
    s.printAttempts.unshift(attempt);
    order.printStatus = 'printed';
    if (!isReprint) {
      order.status = 'completed';
      order.completedAt = order.completedAt ?? nowIso();
      commitBrowserOrderStock(s, orderId);
    }
    order.updatedAt = nowIso();
    await persistState();
    return { success: true, attempt, order, message: `Print dialog opened for ${order.orderNumber}.`, confirmationNote: 'Confirm printing in the browser print dialog.' };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Browser print failed.';
    const attempt: PrintAttempt = { id: makeId('pa'), orderId, attemptType, printerName: 'Browser Print Dialog', paperWidth: ps.paperWidth, status: 'failed', confirmationLevel: 'failed', errorMessage: errMsg, details: null, createdAt: nowIso() };
    s.printAttempts.unshift(attempt);
    if (!isReprint) order.printStatus = 'failed';
    order.lastPrintError = errMsg;
    order.updatedAt = nowIso();
    await persistState();
    return { success: false, attempt, order, message: errMsg, confirmationNote: 'Order remains Unconfirmed.' };
  }
}

function authStatusOf(s: StoredState): AuthStatus {
  const user = s.activeUserId ? s.users.find((u) => u.id === s.activeUserId) ?? null : null;
  return {
    hasAdminAccount: s.users.length > 0,
    isAuthenticated: Boolean(user),
    isLocked: Boolean(user) && sessionLocked,
    user: user ? { id: user.id, email: user.email, name: user.name, role: user.role, createdAt: user.createdAt, updatedAt: user.updatedAt } : null,
    rememberedEmail: s.rememberedEmail,
    dataDirectory: 'Browser IndexedDB (Isolated per device/browser)',
    databasePath: `indexeddb://${DB_NAME}`,
    runtimeMode: 'browser',
  };
}

export function createBrowserPosApi(): PosBridgeAPI {
  return {
    auth: {
      status: async () => { try { return ok(authStatusOf(await loadState())); } catch (e) { return fail(e); } },
      setupAdmin: async (input) => {
        try {
          const s = await loadState();
          if (s.users.length > 0) throw new Error('Administrator account already exists.');
          if (input.name.trim().length < 2) throw new Error('Enter a valid name.');
          if (!input.email.includes('@')) throw new Error('Enter a valid email address.');
          if (input.password.length < 6) throw new Error('Password must be at least 6 characters.');
          if (input.password !== input.confirmPassword) throw new Error('Passwords do not match.');
          const ts = nowIso();
          const user: StoredUser = { id: makeId('usr'), name: input.name.trim(), email: input.email.trim().toLowerCase(), role: 'admin', passwordHash: await hashPassword(input.password), createdAt: ts, updatedAt: ts };
          s.users.push(user); s.activeUserId = user.id; s.rememberedEmail = user.email; sessionLocked = false;
          await persistState();
          return ok(authStatusOf(s));
        } catch (e) { return fail(e); }
      },
      login: async (input) => {
        try {
          const s = await loadState();
          const user = s.users.find((u) => u.email.toLowerCase() === input.email.trim().toLowerCase());
          if (!user || !(await verifyPassword(input.password, user.passwordHash))) throw new Error('Invalid email address or password.');
          s.activeUserId = user.id; s.rememberedEmail = input.rememberMe ? user.email : null; sessionLocked = false;
          await persistState();
          return ok(authStatusOf(s));
        } catch (e) { return fail(e); }
      },
      logout: async () => { const s = await loadState(); s.activeUserId = null; sessionLocked = false; await persistState(); return ok(authStatusOf(s)); },
      lock: async () => { const s = await loadState(); sessionLocked = true; return ok(authStatusOf(s)); },
      unlock: async (pw) => {
        try {
          const s = await loadState();
          const user = s.users.find((u) => u.id === s.activeUserId);
          if (!user || !(await verifyPassword(pw, user.passwordHash))) throw new Error('Incorrect password.');
          sessionLocked = false; return ok(authStatusOf(s));
        } catch (e) { return fail(e); }
      },
      changeEmail: async (input) => {
        try {
          const s = await loadState();
          const user = s.users.find((u) => u.id === s.activeUserId);
          if (!user || !(await verifyPassword(input.currentPassword, user.passwordHash))) throw new Error('Current password is incorrect.');
          user.email = input.newEmail.trim().toLowerCase(); user.updatedAt = nowIso(); s.rememberedEmail = user.email;
          await persistState(); return ok(authStatusOf(s));
        } catch (e) { return fail(e); }
      },
      changePassword: async (input) => {
        try {
          const s = await loadState();
          const user = s.users.find((u) => u.id === s.activeUserId);
          if (!user || !(await verifyPassword(input.currentPassword, user.passwordHash))) throw new Error('Current password is incorrect.');
          if (input.newPassword.length < 6) throw new Error('Password must be at least 6 characters.');
          if (input.newPassword !== input.confirmPassword) throw new Error('Passwords do not match.');
          user.passwordHash = await hashPassword(input.newPassword); user.updatedAt = nowIso();
          await persistState(); return ok(authStatusOf(s));
        } catch (e) { return fail(e); }
      },
      transferOwnership: async (input) => {
        try {
          const s = await loadState();
          const user = s.users.find((u) => u.id === s.activeUserId);
          if (!user || !(await verifyPassword(input.currentPassword, user.passwordHash))) throw new Error('Current password is incorrect.');
          if (input.newPassword !== input.confirmPassword) throw new Error('Passwords do not match.');
          user.name = input.newOwnerName.trim(); user.email = input.newOwnerEmail.trim().toLowerCase();
          user.passwordHash = await hashPassword(input.newPassword); user.updatedAt = nowIso(); s.rememberedEmail = user.email;
          await persistState(); return ok(authStatusOf(s));
        } catch (e) { return fail(e); }
      },
    },
    settings: {
      getBusiness: async () => ok((await loadState()).business),
      saveBusiness: async (input) => { const s = await loadState(); s.business = { ...s.business, ...input, updatedAt: nowIso() }; await persistState(); return ok(s.business); },
      getTheme: async () => ok((await loadState()).theme),
      saveTheme: async (theme) => { const s = await loadState(); s.theme = theme; await persistState(); return ok(theme); },
      pickImage: async () => new Promise<ApiResult<string | null>>((resolve) => {
        const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/png,image/jpeg,image/webp';
        inp.onchange = () => {
          const file = inp.files?.[0]; if (!file) { resolve(ok(null)); return; }
          if (file.size > 3 * 1024 * 1024) { resolve(fail('Image too large (max 3 MB).')); return; }
          const r = new FileReader(); r.onload = () => resolve(ok(String(r.result))); r.onerror = () => resolve(fail('Read failed.')); r.readAsDataURL(file);
        };
        inp.click();
      }),
    },
    categories: {
      list: async () => ok([...(await loadState()).categories].sort((a, b) => a.sortOrder - b.sortOrder)),
      create: async (input: CategoryInput) => {
        try {
          const s = await loadState(); const name = input.name.trim();
          if (name.length < 2) throw new Error('Category name must be at least 2 characters.');
          if (s.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) throw new Error(`Category "${name}" already exists.`);
          const ts = nowIso();
          const rec: CategoryRecord = { id: makeId('cat'), name, subtitle: input.subtitle?.trim() || `Custom ${name} items`, imagePath: input.imagePath?.trim() || './images/cat-pizza.png', sortOrder: s.categories.length + 1, isSystem: false, createdAt: ts, updatedAt: ts };
          s.categories.push(rec); await persistState(); return ok(rec);
        } catch (e) { return fail(e); }
      },
      update: async (input: CategoryInput) => {
        try {
          const s = await loadState(); const rec = s.categories.find((c) => c.id === input.id);
          if (!rec) throw new Error('Category not found.');
          const old = rec.name; rec.name = input.name.trim();
          if (input.subtitle !== undefined) rec.subtitle = input.subtitle.trim();
          if (input.imagePath !== undefined) rec.imagePath = input.imagePath.trim();
          rec.updatedAt = nowIso();
          if (old !== rec.name) for (const p of s.products) if (p.category === old) p.category = rec.name;
          await persistState(); return ok(rec);
        } catch (e) { return fail(e); }
      },
      delete: async (id) => {
        try {
          const s = await loadState(); const rec = s.categories.find((c) => c.id === id);
          if (!rec) throw new Error('Category not found.');
          if (rec.isSystem) throw new Error('Built-in categories cannot be deleted.');
          if (s.products.some((p) => !p.isArchived && p.category === rec.name)) throw new Error(`Archive or move products in "${rec.name}" first.`);
          s.categories = s.categories.filter((c) => c.id !== id); await persistState(); return ok(true);
        } catch (e) { return fail(e); }
      },
    },
    products: {
      list: async (opts) => {
        const s = await loadState(); const q = opts?.search?.trim().toLowerCase() ?? '';
        return ok(s.products.filter((p) => {
          if (!opts?.includeArchived && p.isArchived) return false;
          if (opts?.category && opts.category !== 'all' && p.category !== opts.category) return false;
          if (q && !p.name.toLowerCase().includes(q) && !p.category.toLowerCase().includes(q)) return false;
          return true;
        }).map((p) => ({ ...p, recipeCount: (s.recipes[p.id] ?? []).length })));
      },
      create: async (input: ProductInput) => {
        try {
          const s = await loadState(); const ts = nowIso();
          const price = roundMoney(input.sellingPrice); const cost = roundMoney(input.costPrice); const profit = roundMoney(price - cost);
          const rec: Product = { id: makeId('prod'), name: input.name.trim(), category: input.category, imagePath: input.imagePath || './images/cat-pizza.png', sellingPrice: price, costPrice: cost, costMode: input.costMode || 'manual', recipeCost: 0, estimatedProfit: profit, marginPercent: price > 0 ? roundMoney((profit / price) * 100) : 0, description: input.description?.trim() ?? '', isAvailable: input.isAvailable, isArchived: false, recipeCount: 0, createdAt: ts, updatedAt: ts };
          s.products.push(rec); await persistState(); return ok(rec);
        } catch (e) { return fail(e); }
      },
      update: async (input: ProductInput) => {
        try {
          const s = await loadState(); const rec = s.products.find((p) => p.id === input.id);
          if (!rec) throw new Error('Product not found.');
          rec.name = input.name.trim(); rec.category = input.category;
          if (input.imagePath) rec.imagePath = input.imagePath;
          rec.sellingPrice = roundMoney(input.sellingPrice); rec.costPrice = roundMoney(input.costPrice);
          if (input.costMode) rec.costMode = input.costMode;
          rec.estimatedProfit = roundMoney(rec.sellingPrice - rec.costPrice);
          rec.marginPercent = rec.sellingPrice > 0 ? roundMoney((rec.estimatedProfit / rec.sellingPrice) * 100) : 0;
          rec.description = input.description?.trim() ?? ''; rec.isAvailable = input.isAvailable; rec.updatedAt = nowIso();
          await persistState(); return ok({ ...rec, recipeCount: (s.recipes[rec.id] ?? []).length });
        } catch (e) { return fail(e); }
      },
      setArchived: async (id, archived) => {
        const s = await loadState(); const rec = s.products.find((p) => p.id === id);
        if (!rec) return fail('Product not found.');
        rec.isArchived = archived; rec.updatedAt = nowIso(); await persistState(); return ok(rec);
      },
    },
    deals: {
      list: async (opts) => {
        const s = await loadState(); const q = opts?.search?.trim().toLowerCase() ?? '';
        return ok(s.deals.filter((d) => (!opts?.includeArchived ? !d.isArchived : true) && (!q || d.name.toLowerCase().includes(q))).map((d) => hydrateDeal(s, d)));
      },
      create: async (input: DealInput) => {
        try {
          const s = await loadState(); const ts = nowIso();
          const price = roundMoney(input.sellingPrice); const cost = roundMoney(input.costPrice); const profit = roundMoney(price - cost);
          const rec = { id: makeId('deal'), name: input.name.trim(), imagePath: input.imagePath || './images/burger-deal.png', sellingPrice: price, costPrice: cost, estimatedProfit: profit, marginPercent: price > 0 ? roundMoney((profit / price) * 100) : 0, description: input.description?.trim() ?? '', isAvailable: input.isAvailable, isArchived: false, items: input.items, createdAt: ts, updatedAt: ts };
          s.deals.push(rec); await persistState(); return ok(hydrateDeal(s, rec));
        } catch (e) { return fail(e); }
      },
      update: async (input: DealInput) => {
        try {
          const s = await loadState(); const rec = s.deals.find((d) => d.id === input.id);
          if (!rec) throw new Error('Deal not found.');
          rec.name = input.name.trim(); if (input.imagePath) rec.imagePath = input.imagePath;
          rec.sellingPrice = roundMoney(input.sellingPrice); rec.costPrice = roundMoney(input.costPrice);
          rec.estimatedProfit = roundMoney(rec.sellingPrice - rec.costPrice); rec.marginPercent = rec.sellingPrice > 0 ? roundMoney((rec.estimatedProfit / rec.sellingPrice) * 100) : 0;
          rec.description = input.description?.trim() ?? ''; rec.isAvailable = input.isAvailable; rec.items = input.items; rec.updatedAt = nowIso();
          await persistState(); return ok(hydrateDeal(s, rec));
        } catch (e) { return fail(e); }
      },
      setArchived: async (id, archived) => {
        const s = await loadState(); const rec = s.deals.find((d) => d.id === id);
        if (!rec) return fail('Deal not found.');
        rec.isArchived = archived; rec.updatedAt = nowIso(); await persistState(); return ok(hydrateDeal(s, rec));
      },
    },
    inventory: {
      dashboard: async () => {
        const s = await loadState();
        const items = s.inventoryItems.filter((i) => !i.isArchived).map((i) => hydrateInventoryItem(s, i));
        const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const today = fmt(new Date());
        const todaysPurchases = s.purchases.filter((p) => p.purchaseDate === today);
        const todaysWastage = s.wastageRecords.filter((w) => w.date === today);
        const todaysCons = s.stockMovements
          .filter((m) => (m.movementType === 'recipe_consumption' || m.movementType === 'addon_consumption') && m.createdAt.slice(0, 10) === today)
          .reduce((sum, m) => sum + m.qtyDeducted * m.unitCostSnapshot, 0);
        const topMap = new Map<string, { inventoryItemId: string; name: string; baseUnit: string; qtyConsumed: number; estimatedCost: number }>();
        for (const m of s.stockMovements) {
          if (m.movementType !== 'recipe_consumption' && m.movementType !== 'addon_consumption') continue;
          const cur = topMap.get(m.inventoryItemId) ?? { inventoryItemId: m.inventoryItemId, name: m.inventoryItemName, baseUnit: m.baseUnit, qtyConsumed: 0, estimatedCost: 0 };
          cur.qtyConsumed = roundQty(cur.qtyConsumed + m.qtyDeducted);
          cur.estimatedCost = roundMoney(cur.estimatedCost + m.qtyDeducted * m.unitCostSnapshot);
          topMap.set(m.inventoryItemId, cur);
        }
        return ok<InventoryDashboardData>({
          totalItems: items.length,
          totalStockValue: roundMoney(items.reduce((sum, i) => sum + i.totalStockValue, 0)),
          lowStockCount: items.filter((i) => i.status === 'low_stock').length,
          outOfStockCount: items.filter((i) => i.status === 'out_of_stock').length,
          todaysPurchasesTotal: roundMoney(todaysPurchases.reduce((sum, p) => sum + p.totalAmount, 0)),
          todaysPurchasesCount: todaysPurchases.length,
          todaysConsumptionValue: roundMoney(todaysCons),
          todaysWastageCost: roundMoney(todaysWastage.reduce((sum, w) => sum + w.estimatedLossCost, 0)),
          lowStockItems: items.filter((i) => i.status !== 'in_stock').slice(0, 8),
          recentPurchases: s.purchases.slice(0, 6),
          recentMovements: s.stockMovements.slice(0, 12),
          topConsumed: Array.from(topMap.values()).sort((a, b) => b.qtyConsumed - a.qtyConsumed).slice(0, 6),
        });
      },
      listCategories: async () => ok([...(await loadState()).inventoryCategories]),
      createCategory: async (name, description = '') => {
        try {
          const s = await loadState(); const trimmed = name.trim();
          if (trimmed.length < 2) throw new Error('Category name must be at least 2 characters.');
          const rec: InventoryCategoryRecord = { id: makeId('icat'), name: trimmed, description: description.trim(), createdAt: nowIso() };
          s.inventoryCategories.push(rec); await persistState(); return ok(rec);
        } catch (e) { return fail(e); }
      },
      listSuppliers: async (includeArchived = false) => {
        const s = await loadState();
        return ok(s.suppliers.filter((x) => includeArchived || !x.isArchived).map((x) => {
          const pList = s.purchases.filter((p) => p.supplierId === x.id);
          return {
            ...x,
            totalPurchases: pList.length,
            totalSpent: roundMoney(pList.reduce((sum, p) => sum + p.totalAmount, 0)),
            lastPurchaseDate: pList.length > 0 ? pList.map((p) => p.purchaseDate).sort().reverse()[0] : null,
          };
        }));
      },
      createSupplier: async (input: SupplierInput) => {
        try {
          const s = await loadState(); const ts = nowIso();
          const raw = { id: makeId('sup'), name: input.name.trim(), phone: (input.phone ?? '').trim(), email: (input.email ?? '').trim(), address: (input.address ?? '').trim(), notes: (input.notes ?? '').trim(), isActive: input.isActive !== false, isArchived: false, createdAt: ts, updatedAt: ts };
          s.suppliers.push(raw); await persistState();
          return ok({ ...raw, totalPurchases: 0, totalSpent: 0, lastPurchaseDate: null });
        } catch (e) { return fail(e); }
      },
      updateSupplier: async (input: SupplierInput) => {
        try {
          const s = await loadState(); const raw = s.suppliers.find((x) => x.id === input.id);
          if (!raw) throw new Error('Supplier not found.');
          raw.name = input.name.trim(); raw.phone = (input.phone ?? '').trim(); raw.email = (input.email ?? '').trim();
          raw.address = (input.address ?? '').trim(); raw.notes = (input.notes ?? '').trim(); raw.isActive = input.isActive !== false; raw.updatedAt = nowIso();
          await persistState();
          return ok({ ...raw, totalPurchases: 0, totalSpent: 0, lastPurchaseDate: null });
        } catch (e) { return fail(e); }
      },
      setSupplierArchived: async (id, archived) => {
        const s = await loadState(); const raw = s.suppliers.find((x) => x.id === id);
        if (!raw) return fail('Supplier not found.');
        raw.isArchived = archived; raw.updatedAt = nowIso(); await persistState();
        return ok({ ...raw, totalPurchases: 0, totalSpent: 0, lastPurchaseDate: null });
      },
      listItems: async (opts) => {
        const s = await loadState(); const q = opts?.search?.trim().toLowerCase() ?? '';
        return ok(s.inventoryItems.filter((i) => {
          if (!opts?.includeArchived && i.isArchived) return false;
          if (opts?.categoryId && opts.categoryId !== 'all' && i.categoryId !== opts.categoryId) return false;
          if (q && !i.name.toLowerCase().includes(q) && !i.sku.toLowerCase().includes(q)) return false;
          return true;
        }).map((i) => hydrateInventoryItem(s, i)).sort((a, b) => a.name.localeCompare(b.name)));
      },
      createItem: async (input: InventoryItemInput) => {
        try {
          const s = await loadState(); const ts = nowIso();
          const openingQty = roundQty(input.openingQty ?? input.currentQty ?? 0);
          const id = makeId('inv');
          const raw = {
            id, name: input.name.trim(), categoryId: input.categoryId ?? null, sku: (input.sku ?? '').trim(),
            imagePath: (input.imagePath ?? '').trim(), purchaseUnit: input.purchaseUnit.trim() || input.baseUnit,
            baseUnit: input.baseUnit, conversionQty: roundQty(input.conversionQty) || 1,
            currentQty: openingQty, reservedQty: 0, openingQty, reorderLevel: roundQty(Math.max(0, input.reorderLevel || 0)),
            unitCost: Math.round(Math.max(0, input.unitCost) * 10000) / 10000, supplierId: input.supplierId ?? null,
            description: (input.description ?? '').trim(), isAvailable: input.isAvailable !== false, isArchived: false,
            createdAt: ts, updatedAt: ts,
          };
          s.inventoryItems.push(raw);
          if (openingQty > 0) {
            addMovement(s, {
              inventoryItemId: id, inventoryItemName: raw.name, baseUnit: raw.baseUnit,
              movementType: 'opening_stock', qtyAdded: openingQty, qtyDeducted: 0,
              prevQty: 0, newQty: openingQty, unitCostSnapshot: raw.unitCost,
              orderId: null, orderNumber: null, purchaseId: null, purchaseNumber: null,
              userName: activeUserName(s), notes: 'Opening stock',
            });
          }
          await persistState();
          return ok(hydrateInventoryItem(s, raw));
        } catch (e) { return fail(e); }
      },
      updateItem: async (input: InventoryItemInput) => {
        try {
          const s = await loadState(); const raw = s.inventoryItems.find((i) => i.id === input.id);
          if (!raw) throw new Error('Inventory item not found.');
          raw.name = input.name.trim(); raw.categoryId = input.categoryId ?? null; raw.sku = (input.sku ?? raw.sku).trim();
          raw.purchaseUnit = input.purchaseUnit.trim() || raw.purchaseUnit; raw.baseUnit = input.baseUnit;
          raw.conversionQty = roundQty(input.conversionQty) || 1; raw.reorderLevel = roundQty(Math.max(0, input.reorderLevel));
          raw.unitCost = Math.round(Math.max(0, input.unitCost) * 10000) / 10000;
          raw.supplierId = input.supplierId ?? null; raw.description = (input.description ?? '').trim();
          raw.isAvailable = input.isAvailable !== false; raw.updatedAt = nowIso();
          syncProductRecipeCost(s, raw.id);
          await persistState();
          return ok(hydrateInventoryItem(s, raw));
        } catch (e) { return fail(e); }
      },
      setItemArchived: async (id, archived) => {
        const s = await loadState(); const raw = s.inventoryItems.find((i) => i.id === id);
        if (!raw) return fail('Inventory item not found.');
        raw.isArchived = archived; raw.updatedAt = nowIso(); await persistState();
        return ok(hydrateInventoryItem(s, raw));
      },
      createPurchase: async (input: CreatePurchaseInput) => {
        try {
          const s = await loadState(); const ts = nowIso();
          if (!input.supplierName.trim()) throw new Error('Supplier name is required.');
          if (!input.items.length) throw new Error('Add at least one item.');
          s.purchaseSequence += 1;
          const purchaseId = makeId('pur');
          const purchaseNumber = `#PUR-${new Date().getFullYear()}-${String(s.purchaseSequence).padStart(4, '0')}`;
          const items = [];
          let totalAmount = 0;

          for (const line of input.items) {
            const inv = s.inventoryItems.find((i) => i.id === line.inventoryItemId);
            if (!inv) throw new Error('Inventory item not found.');
            const addedBaseQty = roundQty(line.quantityPurchased * line.conversionQtyUsed);
            const lineTotal = roundMoney(line.quantityPurchased * line.unitPurchasePrice);
            const prevQty = inv.currentQty;
            const newQty = roundQty(prevQty + addedBaseQty);
            const incomingBaseCost = lineTotal / addedBaseQty;
            inv.unitCost = prevQty > 0 && inv.unitCost > 0
              ? Math.round((((prevQty * inv.unitCost) + lineTotal) / newQty) * 10000) / 10000
              : Math.round(incomingBaseCost * 10000) / 10000;
            inv.currentQty = newQty;
            inv.updatedAt = ts;
            totalAmount += lineTotal;
            items.push({
              id: makeId('pi'), purchaseId, inventoryItemId: inv.id, itemNameSnapshot: inv.name,
              purchaseUnit: line.purchaseUnit, baseUnit: inv.baseUnit,
              quantityPurchased: line.quantityPurchased, conversionQtyUsed: line.conversionQtyUsed,
              addedBaseQty, unitPurchasePrice: line.unitPurchasePrice, lineTotal,
            });
            addMovement(s, {
              inventoryItemId: inv.id, inventoryItemName: inv.name, baseUnit: inv.baseUnit,
              movementType: 'purchase', qtyAdded: addedBaseQty, qtyDeducted: 0,
              prevQty, newQty, unitCostSnapshot: inv.unitCost,
              orderId: null, orderNumber: null, purchaseId, purchaseNumber,
              userName: activeUserName(s), notes: `Purchased ${line.quantityPurchased} ${line.purchaseUnit} from ${input.supplierName}.`,
            });
            syncProductRecipeCost(s, inv.id);
          }

          const rec: PurchaseRecord = {
            id: purchaseId, purchaseNumber, supplierId: input.supplierId ?? null,
            supplierName: input.supplierName.trim(), supplierPhone: (input.supplierPhone ?? '').trim(),
            purchaseDate: input.purchaseDate || ts.slice(0, 10), invoiceNumber: (input.invoiceNumber ?? '').trim(),
            notes: (input.notes ?? '').trim(), totalAmount: roundMoney(totalAmount),
            createdByUserName: activeUserName(s), createdAt: ts, items,
          };
          s.purchases.unshift(rec);
          await persistState();
          return ok(rec);
        } catch (e) { return fail(e); }
      },
      listPurchases: async (filter?: PurchaseFilter) => {
        const s = await loadState();
        const { startDate, endDate } = dateRangeStrings({ range: filter?.range ?? 'all', startDate: filter?.startDate, endDate: filter?.endDate });
        const q = filter?.search?.trim().toLowerCase() ?? '';
        return ok(s.purchases.filter((p) => {
          if (startDate && p.purchaseDate < startDate) return false;
          if (endDate && p.purchaseDate > endDate) return false;
          if (filter?.supplierId && filter.supplierId !== 'all' && p.supplierId !== filter.supplierId) return false;
          if (q && !p.purchaseNumber.toLowerCase().includes(q) && !p.supplierName.toLowerCase().includes(q) && !p.items.some((i) => i.itemNameSnapshot.toLowerCase().includes(q))) return false;
          return true;
        }));
      },
      adjustStock: async (input: StockAdjustmentInput) => {
        try {
          const s = await loadState();
          const inv = s.inventoryItems.find((i) => i.id === input.inventoryItemId);
          if (!inv) throw new Error('Inventory item not found.');
          const baseQty = roundQty(input.unit === 'purchase' ? input.quantity * inv.conversionQty : input.quantity);
          const prevQty = inv.currentQty;
          if (input.direction === 'deduct' && prevQty - baseQty < 0) throw new Error(`Only ${prevQty} ${inv.baseUnit} available.`);
          const newQty = input.direction === 'add' ? roundQty(prevQty + baseQty) : roundQty(prevQty - baseQty);
          inv.currentQty = newQty; inv.updatedAt = nowIso();
          const mt: MovementType = input.reason === 'stock_addition' ? 'manual_addition' : input.reason === 'stock_correction' ? 'correction' : (input.reason as MovementType);
          addMovement(s, {
            inventoryItemId: inv.id, inventoryItemName: inv.name, baseUnit: inv.baseUnit,
            movementType: mt, qtyAdded: input.direction === 'add' ? baseQty : 0, qtyDeducted: input.direction === 'deduct' ? baseQty : 0,
            prevQty, newQty, unitCostSnapshot: inv.unitCost, orderId: null, orderNumber: null, purchaseId: null, purchaseNumber: null,
            userName: activeUserName(s), notes: input.notes?.trim() || `Manual ${input.reason}`,
          });
          if (input.direction === 'deduct' && ['wastage', 'damage', 'expired'].includes(input.reason)) {
            s.wastageRecords.unshift({
              id: makeId('wst'), inventoryItemId: inv.id, inventoryItemName: inv.name, baseUnit: inv.baseUnit,
              quantity: baseQty, reason: input.reason === 'damage' ? 'damaged_packaging' : input.reason === 'expired' ? 'expiry' : 'other',
              unitCostSnapshot: inv.unitCost, estimatedLossCost: roundMoney(baseQty * inv.unitCost),
              date: input.date || nowIso().slice(0, 10), notes: input.notes?.trim() || '', createdByUserName: activeUserName(s), createdAt: nowIso(),
            });
          }
          await persistState();
          return ok(hydrateInventoryItem(s, inv));
        } catch (e) { return fail(e); }
      },
      createWastage: async (input: CreateWastageInput) => {
        try {
          const s = await loadState();
          const inv = s.inventoryItems.find((i) => i.id === input.inventoryItemId);
          if (!inv) throw new Error('Inventory item not found.');
          const baseQty = roundQty(input.unit === 'purchase' ? input.quantity * inv.conversionQty : input.quantity);
          const avail = roundQty(inv.currentQty - inv.reservedQty);
          if (baseQty > avail) throw new Error(`Insufficient stock. Available: ${avail} ${inv.baseUnit}.`);
          const prevQty = inv.currentQty; inv.currentQty = roundQty(prevQty - baseQty); inv.updatedAt = nowIso();
          const rec: WastageRecord = {
            id: makeId('wst'), inventoryItemId: inv.id, inventoryItemName: inv.name, baseUnit: inv.baseUnit,
            quantity: baseQty, reason: input.reason, unitCostSnapshot: inv.unitCost,
            estimatedLossCost: roundMoney(baseQty * inv.unitCost), date: input.date || nowIso().slice(0, 10),
            notes: input.notes?.trim() || '', createdByUserName: activeUserName(s), createdAt: nowIso(),
          };
          s.wastageRecords.unshift(rec);
          addMovement(s, {
            inventoryItemId: inv.id, inventoryItemName: inv.name, baseUnit: inv.baseUnit,
            movementType: input.reason === 'expiry' ? 'expired' : input.reason === 'damaged_packaging' ? 'damage' : 'wastage',
            qtyAdded: 0, qtyDeducted: baseQty, prevQty, newQty: inv.currentQty, unitCostSnapshot: inv.unitCost,
            orderId: null, orderNumber: null, purchaseId: null, purchaseNumber: null,
            userName: activeUserName(s), notes: `Wastage: ${input.reason}`,
          });
          await persistState(); return ok(rec);
        } catch (e) { return fail(e); }
      },
      listWastage: async (startDate, endDate) => {
        const s = await loadState();
        return ok(s.wastageRecords.filter((w) => (!startDate || w.date >= startDate) && (!endDate || w.date <= endDate)));
      },
      listMovements: async (filter?: StockMovementFilter) => {
        const s = await loadState();
        return ok(s.stockMovements.filter((m) => {
          if (filter?.inventoryItemId && filter.inventoryItemId !== 'all' && m.inventoryItemId !== filter.inventoryItemId) return false;
          if (filter?.movementType && filter.movementType !== 'all' && m.movementType !== filter.movementType) return false;
          return true;
        }).slice(0, filter?.limit ?? 200));
      },
    },
    recipes: {
      get: async (productId) => {
        const s = await loadState();
        const lines: RecipeIngredientLine[] = (s.recipes[productId] ?? []).map((l) => {
          const inv = s.inventoryItems.find((i) => i.id === l.inventoryItemId);
          return {
            inventoryItemId: l.inventoryItemId,
            inventoryItemName: inv?.name || 'Unknown',
            baseUnit: inv?.baseUnit || '',
            unitCost: inv?.unitCost || 0,
            quantity: l.quantity,
            lineCost: roundMoney(l.quantity * (inv?.unitCost || 0)),
          };
        });
        return ok(lines);
      },
      save: async (productId, ingredients, costMode) => {
        try {
          const s = await loadState();
          const p = s.products.find((x) => x.id === productId);
          if (!p) throw new Error('Product not found.');
          s.recipes[productId] = ingredients.filter((i) => i.inventoryItemId && i.quantity > 0);
          const rc = roundMoney(s.recipes[productId].reduce((sum, l) => {
            const inv = s.inventoryItems.find((i) => i.id === l.inventoryItemId);
            return sum + (inv ? l.quantity * inv.unitCost : 0);
          }, 0));
          p.costMode = costMode;
          p.recipeCost = rc;
          p.recipeCount = s.recipes[productId].length;
          if (costMode === 'recipe') {
            p.costPrice = rc;
            p.estimatedProfit = roundMoney(p.sellingPrice - rc);
            p.marginPercent = p.sellingPrice > 0 ? roundMoney((p.estimatedProfit / p.sellingPrice) * 100) : 0;
          }
          await persistState();
          const hydrated = s.recipes[productId].map((l) => {
            const inv = s.inventoryItems.find((i) => i.id === l.inventoryItemId);
            return { inventoryItemId: l.inventoryItemId, inventoryItemName: inv?.name, baseUnit: inv?.baseUnit, unitCost: inv?.unitCost, quantity: l.quantity, lineCost: roundMoney(l.quantity * (inv?.unitCost || 0)) };
          });
          return ok({ recipe: hydrated, recipeCost: rc });
        } catch (e) { return fail(e); }
      },
    },
    addons: {
      list: async (includeArchived = false) => {
        const s = await loadState();
        return ok(s.addons.filter((a) => includeArchived || !a.isArchived).map((a) => hydrateAddon(s, a)));
      },
      create: async (input: AddonInput) => {
        try {
          const s = await loadState(); const ts = nowIso();
          const raw = { id: makeId('adn'), name: input.name.trim(), imagePath: (input.imagePath ?? '').trim(), sellingPrice: roundMoney(input.sellingPrice), description: (input.description ?? '').trim(), isAvailable: input.isAvailable, isArchived: false, ingredients: input.ingredients ?? [], createdAt: ts, updatedAt: ts };
          s.addons.push(raw); await persistState(); return ok(hydrateAddon(s, raw));
        } catch (e) { return fail(e); }
      },
      update: async (input: AddonInput) => {
        try {
          const s = await loadState(); const raw = s.addons.find((a) => a.id === input.id);
          if (!raw) throw new Error('Add-on not found.');
          raw.name = input.name.trim(); raw.sellingPrice = roundMoney(input.sellingPrice);
          raw.description = (input.description ?? '').trim(); raw.isAvailable = input.isAvailable;
          raw.ingredients = input.ingredients ?? []; raw.updatedAt = nowIso();
          await persistState(); return ok(hydrateAddon(s, raw));
        } catch (e) { return fail(e); }
      },
      setArchived: async (id, archived) => {
        const s = await loadState(); const raw = s.addons.find((a) => a.id === id);
        if (!raw) return fail('Add-on not found.');
        raw.isArchived = archived; raw.updatedAt = nowIso(); await persistState(); return ok(hydrateAddon(s, raw));
      },
    },
    orders: {
      nextNumber: async () => { const s = await loadState(); return ok(`#ORD-${new Date().getFullYear()}-${String(s.orderSequence + 1).padStart(4, '0')}`); },
      create: async (input: CreateOrderInput) => {
        try {
          const s = await loadState();
          const orderId = makeId('ord');
          const ts = nowIso();
          const normType = input.orderType === 'whatsapp' ? 'whatsapp' : 'walk_in';
          const reqRecipe = new Map<string, number>();
          const reqAddon = new Map<string, number>();
          const addReq = (m: Map<string, number>, id: string, q: number) => m.set(id, roundQty((m.get(id) ?? 0) + q));

          let subtotal = 0; let addonsTotal = 0; let totalCost = 0;
          const items: OrderItemSnapshot[] = [];

          for (const line of input.items) {
            const orderItemId = makeId('oi');
            let baseTotal = 0; let baseCost = 0; let name = ''; let cat = ''; let img = ''; let unitPrice = 0; let unitCost = 0;
            if (line.itemType === 'product') {
              const p = s.products.find((x) => x.id === line.itemId && !x.isArchived);
              if (!p) throw new Error('Product unavailable.');
              unitPrice = p.sellingPrice; unitCost = p.costPrice; baseTotal = roundMoney(p.sellingPrice * line.quantity); baseCost = roundMoney(p.costPrice * line.quantity);
              name = p.name; cat = p.category; img = p.imagePath;
              for (const r of s.recipes[p.id] ?? []) addReq(reqRecipe, r.inventoryItemId, r.quantity * line.quantity);
            } else {
              const d = s.deals.find((x) => x.id === line.itemId && !x.isArchived);
              if (!d) throw new Error('Deal unavailable.');
              unitPrice = d.sellingPrice; unitCost = d.costPrice; baseTotal = roundMoney(d.sellingPrice * line.quantity); baseCost = roundMoney(d.costPrice * line.quantity);
              name = d.name; cat = 'Deals & Combos'; img = d.imagePath;
              for (const di of d.items) {
                for (const r of s.recipes[di.productId] ?? []) addReq(reqRecipe, r.inventoryItemId, r.quantity * di.quantity * line.quantity);
              }
            }
            const addonSnaps: OrderAddonSnapshot[] = [];
            let lineAddPrice = 0; let lineAddCost = 0;
            for (const al of line.addons ?? []) {
              const a = s.addons.find((x) => x.id === al.addonId && !x.isArchived);
              if (!a) continue;
              const hydrated = hydrateAddon(s, a);
              for (const ing of a.ingredients) addReq(reqAddon, ing.inventoryItemId, ing.quantity * al.quantity);
              const alt = roundMoney(hydrated.sellingPrice * al.quantity);
              const alc = roundMoney(hydrated.costPrice * al.quantity);
              lineAddPrice += alt; lineAddCost += alc;
              addonSnaps.push({ id: makeId('oa'), orderItemId, addonId: a.id, nameSnapshot: a.name, unitPriceSnapshot: hydrated.sellingPrice, unitCostSnapshot: hydrated.costPrice, quantity: al.quantity, lineTotal: alt, lineCost: alc });
            }
            subtotal += baseTotal; addonsTotal += lineAddPrice;
            const lc = roundMoney(baseCost + lineAddCost); totalCost += lc;
            items.push({ id: orderItemId, orderId, itemType: line.itemType, itemId: line.itemId, nameSnapshot: name, categorySnapshot: cat, imageSnapshot: img, unitPriceSnapshot: unitPrice, unitCostSnapshot: unitCost, quantity: line.quantity, lineTotal: baseTotal, lineCost: lc, lineProfit: roundMoney(baseTotal + lineAddPrice - lc), addons: addonSnaps });
          }

          const combined = new Map<string, number>();
          for (const [k, v] of reqRecipe.entries()) addReq(combined, k, v);
          for (const [k, v] of reqAddon.entries()) addReq(combined, k, v);

          const shortages: StockShortageItem[] = [];
          for (const [invId, reqQty] of combined.entries()) {
            const inv = s.inventoryItems.find((i) => i.id === invId);
            if (!inv) continue;
            const avail = roundQty(inv.currentQty - inv.reservedQty);
            if (reqQty > avail) shortages.push({ inventoryItemId: invId, name: inv.name, baseUnit: inv.baseUnit, availableQty: Math.max(0, avail), requiredQty: reqQty, shortageQty: roundQty(reqQty - Math.max(0, avail)) });
          }
          const allowOverride = Boolean(input.allowNegativeStockOverride && s.business.allowNegativeStockOverride);
          if (shortages.length > 0 && !allowOverride) {
            return fail(`Insufficient stock — ${shortages[0].name}: need ${shortages[0].requiredQty}${shortages[0].baseUnit}, have ${shortages[0].availableQty}${shortages[0].baseUnit}.`, shortages);
          }

          s.orderSequence += 1;
          const orderNumber = `#ORD-${new Date().getFullYear()}-${String(s.orderSequence).padStart(4, '0')}`;
          const discount = roundMoney(input.discount || 0);
          const deliveryCharge = roundMoney(input.deliveryCharge || 0);
          const gross = roundMoney(subtotal + addonsTotal);
          const total = roundMoney(gross - discount + deliveryCharge);
          const profit = roundMoney(gross - discount - totalCost);

          const order: OrderRecord = {
            id: orderId, orderNumber, orderType: normType, status: 'pending', printStatus: 'awaiting_print',
            inventoryDeductionStatus: combined.size > 0 ? 'reserved' : 'none',
            customerName: input.customerName?.trim() || 'Counter Customer', customerPhone: input.customerPhone?.trim() || '',
            deliveryAddress: input.deliveryAddress?.trim() || '', notes: input.notes?.trim() || '',
            subtotal: roundMoney(subtotal), addonsTotal: roundMoney(addonsTotal), discount, deliveryCharge, total,
            totalCost: roundMoney(totalCost), estimatedProfit: profit,
            marginPercent: gross - discount > 0 ? roundMoney((profit / (gross - discount)) * 100) : 0,
            createdByUserId: s.activeUserId, createdAt: ts, updatedAt: ts, completedAt: null, items,
          };
          s.orders.unshift(order);

          for (const [map, src] of [[reqRecipe, 'recipe'], [reqAddon, 'addon']] as const) {
            for (const [invId, qty] of map.entries()) {
              const inv = s.inventoryItems.find((i) => i.id === invId);
              if (!inv) continue;
              inv.reservedQty = roundQty(inv.reservedQty + qty);
              s.stockReservations.push({ id: makeId('res'), orderId, inventoryItemId: invId, qtyReserved: qty, status: 'reserved', sourceType: src });
              addMovement(s, {
                inventoryItemId: invId, inventoryItemName: inv.name, baseUnit: inv.baseUnit,
                movementType: 'reservation', qtyAdded: 0, qtyDeducted: 0,
                prevQty: inv.currentQty, newQty: inv.currentQty, unitCostSnapshot: inv.unitCost,
                orderId, orderNumber, purchaseId: null, purchaseNumber: null,
                userName: activeUserName(s), notes: `Reserved ${qty} ${inv.baseUnit} (${src})`,
              });
            }
          }
          await persistState();
          return ok(order);
        } catch (e) { return fail(e); }
      },
      cancel: async (orderId, reason) => {
        try {
          const s = await loadState();
          const order = s.orders.find((o) => o.id === orderId);
          if (!order) throw new Error('Order not found.');
          if (order.status === 'cancelled') throw new Error('Order already cancelled.');
          const resList = s.stockReservations.filter((r) => r.orderId === orderId && (r.status === 'reserved' || r.status === 'committed'));
          for (const r of resList) {
            const inv = s.inventoryItems.find((i) => i.id === r.inventoryItemId);
            if (!inv) continue;
            if (r.status === 'reserved') {
              inv.reservedQty = Math.max(0, roundQty(inv.reservedQty - r.qtyReserved));
              r.status = 'released'; order.inventoryDeductionStatus = 'released';
              addMovement(s, { inventoryItemId: inv.id, inventoryItemName: inv.name, baseUnit: inv.baseUnit, movementType: 'reservation_release', qtyAdded: 0, qtyDeducted: 0, prevQty: inv.currentQty, newQty: inv.currentQty, unitCostSnapshot: inv.unitCost, orderId, orderNumber: order.orderNumber, purchaseId: null, purchaseNumber: null, userName: activeUserName(s), notes: `Cancelled: ${reason}` });
            } else {
              const prev = inv.currentQty; inv.currentQty = roundQty(prev + r.qtyReserved);
              r.status = 'reversed'; order.inventoryDeductionStatus = 'reversed';
              addMovement(s, { inventoryItemId: inv.id, inventoryItemName: inv.name, baseUnit: inv.baseUnit, movementType: 'reversal', qtyAdded: r.qtyReserved, qtyDeducted: 0, prevQty: prev, newQty: inv.currentQty, unitCostSnapshot: inv.unitCost, orderId, orderNumber: order.orderNumber, purchaseId: null, purchaseNumber: null, userName: activeUserName(s), notes: `Reversal: ${reason}` });
            }
          }
          order.status = 'cancelled'; order.updatedAt = nowIso();
          await persistState(); return ok(order);
        } catch (e) { return fail(e); }
      },
      get: async (id) => { const s = await loadState(); const o = s.orders.find((x) => x.id === id); return o ? ok(o) : fail('Order not found.'); },
      list: async (filter) => ok(filterOrders((await loadState()).orders, filter)),
      summary: async (filter) => {
        const s = await loadState();
        const { startDate, endDate } = dateRangeStrings(filter);
        const wList = s.wastageRecords.filter((w) => (!startDate || w.date >= startDate) && (!endDate || w.date <= endDate));
        let wl = 0; let ol = 0;
        for (const w of wList) { if (w.reason === 'other') ol += w.estimatedLossCost; else wl += w.estimatedLossCost; }
        return ok(summarizeOrders(filterOrders(s.orders, filter), wl, ol));
      },
    },
    printer: {
      getPrinters: async () => ok(await listBrowserPrinters()),
      refreshPrinters: async () => ok(await listBrowserPrinters()),
      getSelectedPrinter: async () => ok((await loadState()).printerSettings),
      savePrinterSettings: async (input) => { const s = await loadState(); s.printerSettings = { ...s.printerSettings, ...input, updatedAt: nowIso() }; await persistState(); return ok(s.printerSettings); },
      testPrint: async () => {
        const s = await loadState(); const ps = s.printerSettings;
        if (ps.connectionType === 'webusb') {
          try {
            await sendEscPosBytesViaUsb(buildEscPosTestBytes(s.business, ps.paperWidth));
            const attempt: PrintAttempt = { id: makeId('pa'), orderId: null, attemptType: 'test', printerName: getConnectedUsbDeviceName() || 'WebUSB', paperWidth: ps.paperWidth, status: 'submitted', confirmationLevel: 'webusb_sent', errorMessage: null, details: 'WebUSB test sent.', createdAt: nowIso() };
            s.printAttempts.unshift(attempt); await persistState();
            return ok({ success: true, attempt, message: 'Test receipt sent via WebUSB!', confirmationNote: 'Check physical printer output.' });
          } catch (e) {
            const msg = e instanceof Error ? e.message : 'WebUSB test failed.';
            const attempt: PrintAttempt = { id: makeId('pa'), orderId: null, attemptType: 'test', printerName: 'WebUSB', paperWidth: ps.paperWidth, status: 'failed', confirmationLevel: 'failed', errorMessage: msg, details: null, createdAt: nowIso() };
            s.printAttempts.unshift(attempt); await persistState();
            return ok({ success: false, attempt, message: msg, confirmationNote: 'Connect your USB printer first.' });
          }
        }
        window.print();
        const attempt: PrintAttempt = { id: makeId('pa'), orderId: null, attemptType: 'test', printerName: 'Browser Print Dialog', paperWidth: ps.paperWidth, status: 'submitted', confirmationLevel: 'browser_dialog', errorMessage: null, details: 'Opened browser print dialog.', createdAt: nowIso() };
        s.printAttempts.unshift(attempt); await persistState();
        return ok({ success: true, attempt, message: 'Browser print dialog opened.', confirmationNote: 'Select your printer.' });
      },
      printOrder: async (id) => { try { return ok(await executeBrowserOrderPrint(id, 'initial')); } catch (e) { return fail(e); } },
      retryPrint: async (id) => { try { return ok(await executeBrowserOrderPrint(id, 'retry')); } catch (e) { return fail(e); } },
      reprintOrder: async (id) => { try { return ok(await executeBrowserOrderPrint(id, 'reprint')); } catch (e) { return fail(e); } },
      getPrintStatus: async (orderId) => {
        const s = await loadState(); const o = s.orders.find((x) => x.id === orderId);
        if (!o) return fail('Order not found.');
        return ok({ orderId: o.id, orderNumber: o.orderNumber, orderStatus: o.status, printStatus: o.printStatus, attempts: s.printAttempts.filter((a) => a.orderId === orderId) });
      },
      getPrintAttempts: async (orderId) => {
        const s = await loadState();
        return ok(orderId ? s.printAttempts.filter((a) => a.orderId === orderId) : s.printAttempts.slice(0, 100));
      },
    },
    reports: {
      get: async (filter) => ok(buildReport(await loadState(), filter)),
      exportPdf: async (filter) => {
        try {
          const rep = buildReport(await loadState(), filter);
          const sym = rep.business.currencySymbol || 'Rs.';
          const doc = new jsPDF({ unit: 'pt', format: 'a4' });
          let y = 48;
          doc.setFontSize(9).setTextColor(110).text('CONSOLIDATED PROFIT, LOSS & INVENTORY REPORT', 42, y); y += 20;
          doc.setFontSize(18).setTextColor(20).text(rep.business.name, 42, y); y += 16;
          doc.setFontSize(9.5).setTextColor(80).text(`${rep.periodLabel}  |  Stock Value: ${sym} ${Math.round(rep.totalStockValuation).toLocaleString('en-US')}`, 42, y); y += 24;
          doc.setFontSize(10).setTextColor(20);
          doc.text(`Completed Sales: ${sym} ${Math.round(rep.summary.totalCompletedSales)} (Walk-in: ${sym} ${Math.round(rep.summary.walkInSales)} | WhatsApp: ${sym} ${Math.round(rep.summary.whatsappSales)})`, 42, y); y += 15;
          doc.text(`Est. COGS: ${sym} ${Math.round(rep.summary.totalCost)}  |  Gross Profit: ${sym} ${Math.round(rep.summary.estimatedGrossProfit)} (${rep.summary.estimatedGrossMargin.toFixed(1)}%)`, 42, y); y += 15;
          doc.text(`Recorded Wastage/Loss: ${sym} ${Math.round(rep.summary.totalWastageLoss + rep.summary.totalOtherLoss)}  |  Operating Result*: ${sym} ${Math.round(rep.summary.estimatedOperatingResult)}`, 42, y); y += 22;
          doc.setFontSize(11).text('Products & Deals', 42, y); y += 14; doc.setFontSize(9);
          for (const p of rep.productBreakdown) { if (y > 780) { doc.addPage(); y = 48; } doc.text(`${p.name} — Qty ${p.quantitySold} — Rev ${sym} ${Math.round(p.revenue)} — Profit ${sym} ${Math.round(p.estimatedProfit)}`, 46, y); y += 13; }
          for (const d of rep.dealBreakdown) { if (y > 780) { doc.addPage(); y = 48; } doc.text(`[Deal] ${d.name} — Qty ${d.quantitySold} — Rev ${sym} ${Math.round(d.revenue)} — Profit ${sym} ${Math.round(d.estimatedProfit)}`, 46, y); y += 13; }
          for (const a of rep.addonBreakdown) { if (y > 780) { doc.addPage(); y = 48; } doc.text(`[Add-on] ${a.name} — Qty ${a.quantitySold} — Rev ${sym} ${Math.round(a.revenue)} — Profit ${sym} ${Math.round(a.estimatedProfit)}`, 46, y); y += 13; }
          const outName = `Profit-Loss-Report-${rep.startDate}-to-${rep.endDate}.pdf`;
          doc.save(outName);
          return ok({ saved: true, filePath: outName });
        } catch (e) { return fail(e); }
      },
    },
    backup: {
      list: async () => ok(await listBrowserBackups()),
      create: async () => ok(await createBrowserBackupSnapshot('fornopos-manual')),
      export: async () => {
        const s = await loadState();
        const blob = new Blob([JSON.stringify(s, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob); const a = document.createElement('a');
        const name = `fornopos-backup-${new Date().toISOString().slice(0, 10)}.json`;
        a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
        return ok({ saved: true, filePath: name });
      },
      restore: async (fileName) => {
        try {
          const db = await openIdb();
          const row = await new Promise<{ data: string } | undefined>((resolve, reject) => {
            const tx = db.transaction(BACKUP_STORE, 'readonly'); const req = tx.objectStore(BACKUP_STORE).get(fileName);
            req.onsuccess = () => resolve(req.result as { data: string } | undefined); req.onerror = () => reject(req.error);
          });
          db.close();
          if (!row) throw new Error('Backup not found.');
          const safetyBackup = await createBrowserBackupSnapshot('fornopos-pre-restore');
          const parsed = ensureStateShape(JSON.parse(row.data) as StoredState);
          parsed.activeUserId = null; cachedState = parsed; sessionLocked = false;
          await persistState(); return ok({ restored: true, safetyBackup });
        } catch (e) { return fail(e); }
      },
      restoreDialog: async () => new Promise<ApiResult<{ restored: boolean; filePath?: string; safetyBackup?: BackupInfo }>>((resolve) => {
        const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
        inp.onchange = async () => {
          const file = inp.files?.[0]; if (!file) { resolve(ok({ restored: false })); return; }
          try {
            const parsed = ensureStateShape(JSON.parse(await file.text()) as StoredState);
            if (!Array.isArray(parsed.products) || !Array.isArray(parsed.orders)) throw new Error('Invalid backup file.');
            const safetyBackup = await createBrowserBackupSnapshot('fornopos-pre-restore');
            parsed.activeUserId = null; cachedState = parsed; sessionLocked = false;
            await persistState(); resolve(ok({ restored: true, filePath: file.name, safetyBackup }));
          } catch (e) { resolve(fail(e)); }
        };
        inp.click();
      }),
      openFolder: async () => ok(false),
      health: async () => {
        const s = await loadState();
        return ok<DatabaseHealth>({
          databasePath: `indexeddb://${DB_NAME}`,
          dataDirectory: 'Local Browser Storage (Isolated per computer/browser)',
          backupDirectory: 'IndexedDB Rolling Snapshots (Every 5 min)',
          sizeBytes: JSON.stringify(s).length,
          schemaVersion: 4,
          journalMode: 'indexeddb',
          integrityOk: true,
          lastAutoBackupAt: s.lastAutoBackupAt,
          counts: {
            users: s.users.length, products: s.products.length, deals: s.deals.length,
            inventoryItems: s.inventoryItems.length, suppliers: s.suppliers.length, purchases: s.purchases.length,
            orders: s.orders.length, orderItems: s.orders.reduce((sum, o) => sum + o.items.length, 0),
            printAttempts: s.printAttempts.length,
          },
        });
      },
    },
  };
}
