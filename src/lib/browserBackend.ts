import { jsPDF } from 'jspdf';
import type { PosBridgeAPI } from '../../electron/preload';
import type {
  ApiResult,
  AuthStatus,
  BackupInfo,
  BusinessSettings,
  CategoryInput,
  CategoryRecord,
  CreateOrderInput,
  DatabaseHealth,
  Deal,
  DealInput,
  OrderFilter,
  OrderItemSnapshot,
  OrderRecord,
  OrderSummaryMetrics,
  PrintAttempt,
  PrinterSettings,
  PrintResult,
  Product,
  ProductInput,
  ReportData,
  SystemPrinter,
  ThemeMode,
  UserProfile,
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
const DB_VERSION = 1;
const STORE_KEY = 'state';
const BACKUP_STORE = 'backups';

interface StoredUser extends UserProfile {
  passwordHash: string;
}

interface StoredState {
  schemaVersion: number;
  users: StoredUser[];
  activeUserId: string | null;
  rememberedEmail: string | null;
  orderSequence: number;
  theme: ThemeMode;
  business: BusinessSettings;
  printerSettings: PrinterSettings;
  categories: CategoryRecord[];
  products: Product[];
  deals: Array<Omit<Deal, 'items'> & { items: Array<{ productId: string; quantity: number }> }>;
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

function fail<T>(err: unknown): ApiResult<T> {
  return { ok: false, error: err instanceof Error ? err.message : String(err) };
}

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  const rand = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

function roundMoney(v: number): number {
  return Math.round((Number.isFinite(v) ? v : 0) * 100) / 100;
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
    return { id, name, category, imagePath, sellingPrice, costPrice, estimatedProfit, marginPercent, description, isAvailable: true, isArchived: false, createdAt: ts, updatedAt: ts };
  };

  const products: Product[] = [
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
  ];

  return {
    schemaVersion: 2,
    users: [],
    activeUserId: null,
    rememberedEmail: null,
    orderSequence: 0,
    theme: 'dark',
    business: {
      name: 'Forno & Crust Pizzeria',
      address: 'Main Boulevard, Gulberg II, Lahore',
      phone: '042-35761290',
      receiptFooter: 'Thank you for dining with us! Freshly baked to order.',
      logoDataUrl: null,
      currencySymbol: 'Rs.',
      cashierHideCost: false,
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
    products,
    deals: [
      { id: 'deal-burger-duo', name: 'Burger Deal', imagePath: './images/burger-deal.png', sellingPrice: 1150, costPrice: 720, estimatedProfit: 430, marginPercent: 37.39, description: '2 Crispy Zinger Burgers, 1 Regular Fries, and 2 Cold Drinks.', isAvailable: true, isArchived: false, items: [{ productId: 'prod-zinger-classic', quantity: 2 }, { productId: 'prod-fries', quantity: 1 }, { productId: 'prod-drink', quantity: 2 }], createdAt: ts, updatedAt: ts },
      { id: 'deal-family-feast', name: 'Family Pizza Feast', imagePath: './images/pizza-fajita.png', sellingPrice: 2850, costPrice: 1680, estimatedProfit: 1170, marginPercent: 41.05, description: '1 Large Fajita Pizza, 1 Medium Tikka Pizza, 1 Fries, and 2 Drinks.', isAvailable: true, isArchived: false, items: [{ productId: 'prod-fajita-l', quantity: 1 }, { productId: 'prod-tikka-m', quantity: 1 }, { productId: 'prod-fries', quantity: 1 }, { productId: 'prod-drink', quantity: 2 }], createdAt: ts, updatedAt: ts },
      { id: 'deal-duo-roll', name: 'Duo Roll Box', imagePath: './images/cat-rolls.png', sellingPrice: 890, costPrice: 515, estimatedProfit: 375, marginPercent: 42.13, description: '1 Chicken Tikka Roll, 1 Garlic Mayo Roll, and 2 Chilled Drinks.', isAvailable: true, isArchived: false, items: [{ productId: 'prod-tikka-roll', quantity: 1 }, { productId: 'prod-garlic-roll', quantity: 1 }, { productId: 'prod-drink', quantity: 2 }], createdAt: ts, updatedAt: ts },
    ],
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
    cachedState = data;
  } else {
    cachedState = createInitialState();
    await persistState();
  }

  // Start rolling 5-minute auto-backup in browser mode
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
    const store = tx.objectStore(BACKUP_STORE);
    store.put({ fileName, createdAt: ts, sizeBytes: payload.length, data: payload });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();

  // Keep last 20 auto snapshots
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

function stripUser(u: StoredUser): UserProfile {
  return { id: u.id, email: u.email, name: u.name, role: u.role, createdAt: u.createdAt, updatedAt: u.updatedAt };
}

function getAuthStatusFromState(s: StoredState): AuthStatus {
  const user = s.activeUserId ? s.users.find((u) => u.id === s.activeUserId) ?? null : null;
  return {
    hasAdminAccount: s.users.length > 0,
    isAuthenticated: Boolean(user),
    isLocked: Boolean(user) && sessionLocked,
    user: user ? stripUser(user) : null,
    rememberedEmail: s.rememberedEmail,
    dataDirectory: 'Browser IndexedDB (Isolated per device/browser)',
    databasePath: `indexeddb://${DB_NAME}`,
    runtimeMode: 'browser',
  };
}

function hydrateDeal(d: StoredState['deals'][number], products: Product[]): Deal {
  const items = d.items
    .map((i) => {
      const p = products.find((prod) => prod.id === i.productId);
      if (!p) return null;
      return {
        productId: p.id,
        productName: p.name,
        productPrice: p.sellingPrice,
        productCost: p.costPrice,
        quantity: i.quantity,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  const estimatedProfit = roundMoney(d.sellingPrice - d.costPrice);
  const marginPercent = d.sellingPrice > 0 ? roundMoney((estimatedProfit / d.sellingPrice) * 100) : 0;
  return { ...d, estimatedProfit, marginPercent, items };
}

function filterOrders(orders: OrderRecord[], filter: OrderFilter): OrderRecord[] {
  const now = new Date();
  const sod = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
  const eod = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();

  let startMs: number | null = null;
  let endMs: number | null = null;
  if (filter.range === 'today') {
    startMs = sod(now);
    endMs = eod(now);
  } else if (filter.range === 'yesterday') {
    const y = new Date(now);
    y.setDate(now.getDate() - 1);
    startMs = sod(y);
    endMs = eod(y);
  } else if (filter.range === 'week') {
    const w = new Date(now);
    w.setDate(now.getDate() - 6);
    startMs = sod(w);
    endMs = eod(now);
  } else if (filter.range === 'month') {
    startMs = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0).getTime();
    endMs = eod(now);
  } else if (filter.range === 'custom' && filter.startDate && filter.endDate) {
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

function summarizeOrders(orders: OrderRecord[]): OrderSummaryMetrics {
  let completedOrders = 0;
  let pendingOrders = 0;
  let failedPrintOrders = 0;
  let printedOrders = 0;
  let whatsappOrders = 0;
  let deliveryOrders = 0;
  let walkInOrders = 0;
  let totalCompletedSales = 0;
  let totalDiscounts = 0;
  let totalDeliveryCharges = 0;
  let totalCost = 0;
  let estimatedGrossProfit = 0;
  let netProductSales = 0;
  let walkInSales = 0;
  let whatsappSales = 0;
  let deliverySales = 0;

  for (const o of orders) {
    if (o.orderType === 'whatsapp') whatsappOrders++;
    else if (o.orderType === 'delivery') deliveryOrders++;
    else walkInOrders++;

    if (o.printStatus === 'printed') printedOrders++;
    if (o.printStatus === 'failed') failedPrintOrders++;

    if (o.status === 'completed') {
      completedOrders++;
      totalCompletedSales += o.total;
      totalDiscounts += o.discount;
      totalDeliveryCharges += o.deliveryCharge;
      totalCost += o.totalCost;
      estimatedGrossProfit += o.estimatedProfit;
      netProductSales += Math.max(0, o.subtotal - o.discount);
      if (o.orderType === 'whatsapp') whatsappSales += o.total;
      else if (o.orderType === 'delivery') deliverySales += o.total;
      else walkInSales += o.total;
    } else {
      pendingOrders++;
    }
  }

  return {
    totalOrders: orders.length,
    completedOrders,
    pendingOrders,
    failedPrintOrders,
    printedOrders,
    whatsappOrders,
    deliveryOrders,
    walkInOrders,
    totalCompletedSales: roundMoney(totalCompletedSales),
    totalDiscounts: roundMoney(totalDiscounts),
    totalDeliveryCharges: roundMoney(totalDeliveryCharges),
    totalCost: roundMoney(totalCost),
    estimatedGrossProfit: roundMoney(estimatedGrossProfit),
    estimatedGrossMargin: netProductSales > 0 ? roundMoney((estimatedGrossProfit / netProductSales) * 100) : 0,
    walkInSales: roundMoney(walkInSales),
    whatsappSales: roundMoney(whatsappSales),
    deliverySales: roundMoney(deliverySales),
  };
}

function buildReport(s: StoredState, filter: OrderFilter): ReportData {
  const orders = filterOrders(s.orders, filter);
  const summary = summarizeOrders(orders);
  const activeUser = s.users.find((u) => u.id === s.activeUserId);

  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const now = new Date();
  const label =
    filter.range === 'today'
      ? `Today (${fmt(now)})`
      : filter.range === 'yesterday'
        ? 'Yesterday'
        : filter.range === 'week'
          ? 'This Week (Last 7 Days)'
          : filter.range === 'month'
            ? 'This Month'
            : filter.range === 'custom' && filter.startDate && filter.endDate
              ? `${filter.startDate} to ${filter.endDate}`
              : 'All Time';

  const pMap = new Map<string, { name: string; category: string; quantitySold: number; revenue: number; cost: number; estimatedProfit: number }>();
  const dMap = new Map<string, { name: string; quantitySold: number; revenue: number; cost: number; estimatedProfit: number }>();

  for (const o of orders) {
    if (o.status !== 'completed') continue;
    for (const i of o.items) {
      if (i.itemType === 'product') {
        const key = `${i.nameSnapshot}::${i.categorySnapshot}`;
        const cur = pMap.get(key) ?? { name: i.nameSnapshot, category: i.categorySnapshot, quantitySold: 0, revenue: 0, cost: 0, estimatedProfit: 0 };
        cur.quantitySold += i.quantity;
        cur.revenue = roundMoney(cur.revenue + i.lineTotal);
        cur.cost = roundMoney(cur.cost + i.lineCost);
        cur.estimatedProfit = roundMoney(cur.estimatedProfit + i.lineProfit);
        pMap.set(key, cur);
      } else {
        const cur = dMap.get(i.nameSnapshot) ?? { name: i.nameSnapshot, quantitySold: 0, revenue: 0, cost: 0, estimatedProfit: 0 };
        cur.quantitySold += i.quantity;
        cur.revenue = roundMoney(cur.revenue + i.lineTotal);
        cur.cost = roundMoney(cur.cost + i.lineCost);
        cur.estimatedProfit = roundMoney(cur.estimatedProfit + i.lineProfit);
        dMap.set(i.nameSnapshot, cur);
      }
    }
  }

  return {
    periodLabel: label,
    startDate: filter.startDate || fmt(now),
    endDate: filter.endDate || fmt(now),
    generatedAt: nowIso(),
    preparedBy: activeUser?.name || 'Admin',
    business: s.business,
    summary,
    productBreakdown: Array.from(pMap.values()).sort((a, b) => b.revenue - a.revenue),
    dealBreakdown: Array.from(dMap.values()).sort((a, b) => b.revenue - a.revenue),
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
        id: makeId('pa'),
        orderId,
        attemptType,
        printerName: usbName,
        paperWidth: ps.paperWidth,
        status: 'submitted',
        confirmationLevel: 'webusb_sent',
        errorMessage: null,
        details: `Sent ${ps.copies} ESC/POS copy(ies) via WebUSB.`,
        createdAt: nowIso(),
      };
      s.printAttempts.unshift(attempt);
      order.printStatus = 'printed';
      if (!isReprint) {
        order.status = 'completed';
        order.completedAt = order.completedAt ?? nowIso();
      }
      order.updatedAt = nowIso();
      await persistState();
      return {
        success: true,
        attempt,
        order,
        message: isReprint ? `Reprint sent via WebUSB (${usbName}).` : `Receipt sent via WebUSB (${usbName}).`,
        confirmationNote: 'ESC/POS bytes transmitted directly over USB. Check physical paper output.',
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'WebUSB print failed.';
      const attempt: PrintAttempt = {
        id: makeId('pa'),
        orderId,
        attemptType,
        printerName: usbName,
        paperWidth: ps.paperWidth,
        status: 'failed',
        confirmationLevel: 'failed',
        errorMessage: errMsg,
        details: null,
        createdAt: nowIso(),
      };
      s.printAttempts.unshift(attempt);
      if (!isReprint) order.printStatus = 'failed';
      order.lastPrintError = errMsg;
      order.updatedAt = nowIso();
      await persistState();
      return {
        success: false,
        attempt,
        order,
        message: `Print failed: ${errMsg}`,
        confirmationNote: 'Order stays Unconfirmed and is NOT counted in completed sales.',
      };
    }
  }

  // Standard Browser Print Dialog (works on every Windows printer driver from Vercel!)
  try {
    printReceiptViaBrowserDialog(order, s.business, ps.paperWidth, isReprint);
    const attempt: PrintAttempt = {
      id: makeId('pa'),
      orderId,
      attemptType,
      printerName: 'Browser Print Dialog',
      paperWidth: ps.paperWidth,
      status: 'submitted',
      confirmationLevel: 'browser_dialog',
      errorMessage: null,
      details: 'Opened browser print dialog formatted for thermal paper width.',
      createdAt: nowIso(),
    };
    s.printAttempts.unshift(attempt);
    order.printStatus = 'printed';
    if (!isReprint) {
      order.status = 'completed';
      order.completedAt = order.completedAt ?? nowIso();
    }
    order.updatedAt = nowIso();
    await persistState();
    return {
      success: true,
      attempt,
      order,
      message: `Print dialog opened for ${order.orderNumber}.`,
      confirmationNote: 'Browser opened the OS print dialog. Confirm printing in the dialog to output paper.',
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Browser print failed.';
    const attempt: PrintAttempt = {
      id: makeId('pa'),
      orderId,
      attemptType,
      printerName: 'Browser Print Dialog',
      paperWidth: ps.paperWidth,
      status: 'failed',
      confirmationLevel: 'failed',
      errorMessage: errMsg,
      details: null,
      createdAt: nowIso(),
    };
    s.printAttempts.unshift(attempt);
    if (!isReprint) order.printStatus = 'failed';
    order.lastPrintError = errMsg;
    await persistState();
    return {
      success: false,
      attempt,
      order,
      message: errMsg,
      confirmationNote: 'Order remains Unconfirmed.',
    };
  }
}

export function createBrowserPosApi(): PosBridgeAPI {
  return {
    auth: {
      status: async () => {
        try {
          return ok(getAuthStatusFromState(await loadState()));
        } catch (err) {
          return fail(err);
        }
      },
      setupAdmin: async (input) => {
        try {
          const s = await loadState();
          if (s.users.length > 0) throw new Error('Administrator account already exists in this browser.');
          if (input.name.trim().length < 2) throw new Error('Enter a valid name.');
          if (!input.email.includes('@')) throw new Error('Enter a valid email address.');
          if (input.password.length < 6) throw new Error('Password must be at least 6 characters.');
          if (input.password !== input.confirmPassword) throw new Error('Passwords do not match.');
          const ts = nowIso();
          const user: StoredUser = {
            id: makeId('usr'),
            name: input.name.trim(),
            email: input.email.trim().toLowerCase(),
            role: 'admin',
            passwordHash: await hashPassword(input.password),
            createdAt: ts,
            updatedAt: ts,
          };
          s.users.push(user);
          s.activeUserId = user.id;
          s.rememberedEmail = user.email;
          sessionLocked = false;
          await persistState();
          return ok(getAuthStatusFromState(s));
        } catch (err) {
          return fail(err);
        }
      },
      login: async (input) => {
        try {
          const s = await loadState();
          const user = s.users.find((u) => u.email.toLowerCase() === input.email.trim().toLowerCase());
          if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
            throw new Error('Invalid email address or password.');
          }
          s.activeUserId = user.id;
          s.rememberedEmail = input.rememberMe ? user.email : null;
          sessionLocked = false;
          await persistState();
          return ok(getAuthStatusFromState(s));
        } catch (err) {
          return fail(err);
        }
      },
      logout: async () => {
        const s = await loadState();
        s.activeUserId = null;
        sessionLocked = false;
        await persistState();
        return ok(getAuthStatusFromState(s));
      },
      lock: async () => {
        const s = await loadState();
        sessionLocked = true;
        return ok(getAuthStatusFromState(s));
      },
      unlock: async (password) => {
        try {
          const s = await loadState();
          const user = s.users.find((u) => u.id === s.activeUserId);
          if (!user || !(await verifyPassword(password, user.passwordHash))) {
            throw new Error('Incorrect password.');
          }
          sessionLocked = false;
          return ok(getAuthStatusFromState(s));
        } catch (err) {
          return fail(err);
        }
      },
      changeEmail: async (input) => {
        try {
          const s = await loadState();
          const user = s.users.find((u) => u.id === s.activeUserId);
          if (!user || !(await verifyPassword(input.currentPassword, user.passwordHash))) {
            throw new Error('Current password is incorrect.');
          }
          user.email = input.newEmail.trim().toLowerCase();
          user.updatedAt = nowIso();
          s.rememberedEmail = user.email;
          await persistState();
          return ok(getAuthStatusFromState(s));
        } catch (err) {
          return fail(err);
        }
      },
      changePassword: async (input) => {
        try {
          const s = await loadState();
          const user = s.users.find((u) => u.id === s.activeUserId);
          if (!user || !(await verifyPassword(input.currentPassword, user.passwordHash))) {
            throw new Error('Current password is incorrect.');
          }
          if (input.newPassword.length < 6) throw new Error('Password must be at least 6 characters.');
          if (input.newPassword !== input.confirmPassword) throw new Error('Passwords do not match.');
          user.passwordHash = await hashPassword(input.newPassword);
          user.updatedAt = nowIso();
          await persistState();
          return ok(getAuthStatusFromState(s));
        } catch (err) {
          return fail(err);
        }
      },
      transferOwnership: async (input) => {
        try {
          const s = await loadState();
          const user = s.users.find((u) => u.id === s.activeUserId);
          if (!user || !(await verifyPassword(input.currentPassword, user.passwordHash))) {
            throw new Error('Current password is incorrect.');
          }
          if (input.newPassword !== input.confirmPassword) throw new Error('Passwords do not match.');
          user.name = input.newOwnerName.trim();
          user.email = input.newOwnerEmail.trim().toLowerCase();
          user.passwordHash = await hashPassword(input.newPassword);
          user.updatedAt = nowIso();
          s.rememberedEmail = user.email;
          await persistState();
          return ok(getAuthStatusFromState(s));
        } catch (err) {
          return fail(err);
        }
      },
    },
    settings: {
      getBusiness: async () => ok((await loadState()).business),
      saveBusiness: async (input) => {
        const s = await loadState();
        s.business = { ...s.business, ...input, updatedAt: nowIso() };
        await persistState();
        return ok(s.business);
      },
      getTheme: async () => ok((await loadState()).theme),
      saveTheme: async (theme) => {
        const s = await loadState();
        s.theme = theme;
        await persistState();
        return ok(theme);
      },
      pickImage: async () =>
        new Promise<ApiResult<string | null>>((resolve) => {
          const inp = document.createElement('input');
          inp.type = 'file';
          inp.accept = 'image/png,image/jpeg,image/webp';
          inp.onchange = () => {
            const file = inp.files?.[0];
            if (!file) {
              resolve(ok(null));
              return;
            }
            if (file.size > 3 * 1024 * 1024) {
              resolve(fail('Image too large (max 3 MB).'));
              return;
            }
            const reader = new FileReader();
            reader.onload = () => resolve(ok(String(reader.result)));
            reader.onerror = () => resolve(fail('Failed to read image file.'));
            reader.readAsDataURL(file);
          };
          inp.click();
        }),
    },
    categories: {
      list: async () => ok([...(await loadState()).categories].sort((a, b) => a.sortOrder - b.sortOrder)),
      create: async (input: CategoryInput) => {
        try {
          const s = await loadState();
          const name = input.name.trim();
          if (name.length < 2) throw new Error('Category name must be at least 2 characters.');
          if (s.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
            throw new Error(`Category "${name}" already exists.`);
          }
          const ts = nowIso();
          const rec: CategoryRecord = {
            id: makeId('cat'),
            name,
            subtitle: input.subtitle?.trim() || `Custom ${name} menu items`,
            imagePath: input.imagePath?.trim() || './images/cat-pizza.png',
            sortOrder: s.categories.length + 1,
            isSystem: false,
            createdAt: ts,
            updatedAt: ts,
          };
          s.categories.push(rec);
          await persistState();
          return ok(rec);
        } catch (err) {
          return fail(err);
        }
      },
      update: async (input: CategoryInput) => {
        try {
          const s = await loadState();
          const rec = s.categories.find((c) => c.id === input.id);
          if (!rec) throw new Error('Category not found.');
          const oldName = rec.name;
          rec.name = input.name.trim();
          if (input.subtitle !== undefined) rec.subtitle = input.subtitle.trim();
          if (input.imagePath !== undefined) rec.imagePath = input.imagePath.trim();
          rec.updatedAt = nowIso();
          if (oldName !== rec.name) {
            for (const p of s.products) {
              if (p.category === oldName) p.category = rec.name;
            }
          }
          await persistState();
          return ok(rec);
        } catch (err) {
          return fail(err);
        }
      },
      delete: async (id) => {
        try {
          const s = await loadState();
          const rec = s.categories.find((c) => c.id === id);
          if (!rec) throw new Error('Category not found.');
          if (rec.isSystem) throw new Error('Built-in categories cannot be deleted.');
          if (s.products.some((p) => !p.isArchived && p.category === rec.name)) {
            throw new Error(`Archive or move products in "${rec.name}" before deleting.`);
          }
          s.categories = s.categories.filter((c) => c.id !== id);
          await persistState();
          return ok(true);
        } catch (err) {
          return fail(err);
        }
      },
    },
    products: {
      list: async (opts) => {
        const s = await loadState();
        const q = opts?.search?.trim().toLowerCase() ?? '';
        const list = s.products.filter((p) => {
          if (!opts?.includeArchived && p.isArchived) return false;
          if (opts?.category && opts.category !== 'all' && p.category !== opts.category) return false;
          if (q && !p.name.toLowerCase().includes(q) && !p.category.toLowerCase().includes(q)) return false;
          return true;
        });
        return ok(list);
      },
      create: async (input: ProductInput) => {
        try {
          const s = await loadState();
          const ts = nowIso();
          const price = roundMoney(input.sellingPrice);
          const cost = roundMoney(input.costPrice);
          const profit = roundMoney(price - cost);
          const rec: Product = {
            id: makeId('prod'),
            name: input.name.trim(),
            category: input.category,
            imagePath: input.imagePath || './images/cat-pizza.png',
            sellingPrice: price,
            costPrice: cost,
            estimatedProfit: profit,
            marginPercent: price > 0 ? roundMoney((profit / price) * 100) : 0,
            description: input.description?.trim() ?? '',
            isAvailable: input.isAvailable,
            isArchived: false,
            createdAt: ts,
            updatedAt: ts,
          };
          s.products.push(rec);
          await persistState();
          return ok(rec);
        } catch (err) {
          return fail(err);
        }
      },
      update: async (input: ProductInput) => {
        try {
          const s = await loadState();
          const rec = s.products.find((p) => p.id === input.id);
          if (!rec) throw new Error('Product not found.');
          rec.name = input.name.trim();
          rec.category = input.category;
          if (input.imagePath) rec.imagePath = input.imagePath;
          rec.sellingPrice = roundMoney(input.sellingPrice);
          rec.costPrice = roundMoney(input.costPrice);
          rec.estimatedProfit = roundMoney(rec.sellingPrice - rec.costPrice);
          rec.marginPercent = rec.sellingPrice > 0 ? roundMoney((rec.estimatedProfit / rec.sellingPrice) * 100) : 0;
          rec.description = input.description?.trim() ?? '';
          rec.isAvailable = input.isAvailable;
          rec.updatedAt = nowIso();
          await persistState();
          return ok(rec);
        } catch (err) {
          return fail(err);
        }
      },
      setArchived: async (id, archived) => {
        const s = await loadState();
        const rec = s.products.find((p) => p.id === id);
        if (!rec) return fail('Product not found.');
        rec.isArchived = archived;
        rec.updatedAt = nowIso();
        await persistState();
        return ok(rec);
      },
    },
    deals: {
      list: async (opts) => {
        const s = await loadState();
        const q = opts?.search?.trim().toLowerCase() ?? '';
        const list = s.deals
          .filter((d) => {
            if (!opts?.includeArchived && d.isArchived) return false;
            if (q && !d.name.toLowerCase().includes(q)) return false;
            return true;
          })
          .map((d) => hydrateDeal(d, s.products));
        return ok(list);
      },
      create: async (input: DealInput) => {
        try {
          const s = await loadState();
          const ts = nowIso();
          const price = roundMoney(input.sellingPrice);
          const cost = roundMoney(input.costPrice);
          const profit = roundMoney(price - cost);
          const rec = {
            id: makeId('deal'),
            name: input.name.trim(),
            imagePath: input.imagePath || './images/burger-deal.png',
            sellingPrice: price,
            costPrice: cost,
            estimatedProfit: profit,
            marginPercent: price > 0 ? roundMoney((profit / price) * 100) : 0,
            description: input.description?.trim() ?? '',
            isAvailable: input.isAvailable,
            isArchived: false,
            items: input.items,
            createdAt: ts,
            updatedAt: ts,
          };
          s.deals.push(rec);
          await persistState();
          return ok(hydrateDeal(rec, s.products));
        } catch (err) {
          return fail(err);
        }
      },
      update: async (input: DealInput) => {
        try {
          const s = await loadState();
          const rec = s.deals.find((d) => d.id === input.id);
          if (!rec) throw new Error('Deal not found.');
          rec.name = input.name.trim();
          if (input.imagePath) rec.imagePath = input.imagePath;
          rec.sellingPrice = roundMoney(input.sellingPrice);
          rec.costPrice = roundMoney(input.costPrice);
          rec.estimatedProfit = roundMoney(rec.sellingPrice - rec.costPrice);
          rec.marginPercent = rec.sellingPrice > 0 ? roundMoney((rec.estimatedProfit / rec.sellingPrice) * 100) : 0;
          rec.description = input.description?.trim() ?? '';
          rec.isAvailable = input.isAvailable;
          rec.items = input.items;
          rec.updatedAt = nowIso();
          await persistState();
          return ok(hydrateDeal(rec, s.products));
        } catch (err) {
          return fail(err);
        }
      },
      setArchived: async (id, archived) => {
        const s = await loadState();
        const rec = s.deals.find((d) => d.id === id);
        if (!rec) return fail('Deal not found.');
        rec.isArchived = archived;
        rec.updatedAt = nowIso();
        await persistState();
        return ok(hydrateDeal(rec, s.products));
      },
    },
    orders: {
      nextNumber: async () => {
        const s = await loadState();
        return ok(`#ORD-${new Date().getFullYear()}-${String(s.orderSequence + 1).padStart(4, '0')}`);
      },
      create: async (input: CreateOrderInput) => {
        try {
          const s = await loadState();
          const orderId = makeId('ord');
          const ts = nowIso();
          s.orderSequence += 1;
          const orderNumber = `#ORD-${new Date().getFullYear()}-${String(s.orderSequence).padStart(4, '0')}`;

          let subtotal = 0;
          let totalCost = 0;
          const items: OrderItemSnapshot[] = [];

          for (const line of input.items) {
            if (line.itemType === 'product') {
              const p = s.products.find((x) => x.id === line.itemId && !x.isArchived);
              if (!p) throw new Error('Product no longer available.');
              const lt = roundMoney(p.sellingPrice * line.quantity);
              const lc = roundMoney(p.costPrice * line.quantity);
              subtotal += lt;
              totalCost += lc;
              items.push({
                id: makeId('oi'),
                orderId,
                itemType: 'product',
                itemId: p.id,
                nameSnapshot: p.name,
                categorySnapshot: p.category,
                imageSnapshot: p.imagePath,
                unitPriceSnapshot: p.sellingPrice,
                unitCostSnapshot: p.costPrice,
                quantity: line.quantity,
                lineTotal: lt,
                lineCost: lc,
                lineProfit: roundMoney(lt - lc),
              });
            } else {
              const d = s.deals.find((x) => x.id === line.itemId && !x.isArchived);
              if (!d) throw new Error('Deal no longer available.');
              const lt = roundMoney(d.sellingPrice * line.quantity);
              const lc = roundMoney(d.costPrice * line.quantity);
              subtotal += lt;
              totalCost += lc;
              items.push({
                id: makeId('oi'),
                orderId,
                itemType: 'deal',
                itemId: d.id,
                nameSnapshot: d.name,
                categorySnapshot: 'Deals & Combos',
                imageSnapshot: d.imagePath,
                unitPriceSnapshot: d.sellingPrice,
                unitCostSnapshot: d.costPrice,
                quantity: line.quantity,
                lineTotal: lt,
                lineCost: lc,
                lineProfit: roundMoney(lt - lc),
              });
            }
          }

          const discount = roundMoney(input.discount || 0);
          const deliveryCharge = roundMoney(input.deliveryCharge || 0);
          const total = roundMoney(subtotal - discount + deliveryCharge);
          const estimatedProfit = roundMoney(subtotal - discount - totalCost);
          const netFood = Math.max(0, subtotal - discount);

          const order: OrderRecord = {
            id: orderId,
            orderNumber,
            orderType: input.orderType,
            status: 'pending',
            printStatus: 'awaiting_print',
            customerName: input.customerName?.trim() || 'Counter Customer',
            customerPhone: input.customerPhone?.trim() || '',
            deliveryAddress: input.deliveryAddress?.trim() || '',
            notes: input.notes?.trim() || '',
            subtotal: roundMoney(subtotal),
            discount,
            deliveryCharge,
            total,
            totalCost: roundMoney(totalCost),
            estimatedProfit,
            marginPercent: netFood > 0 ? roundMoney((estimatedProfit / netFood) * 100) : 0,
            createdByUserId: s.activeUserId,
            createdAt: ts,
            updatedAt: ts,
            completedAt: null,
            items,
          };

          s.orders.unshift(order);
          await persistState();
          return ok(order);
        } catch (err) {
          return fail(err);
        }
      },
      get: async (id) => {
        const s = await loadState();
        const o = s.orders.find((x) => x.id === id);
        return o ? ok(o) : fail('Order not found.');
      },
      list: async (filter) => ok(filterOrders((await loadState()).orders, filter)),
      summary: async (filter) => ok(summarizeOrders(filterOrders((await loadState()).orders, filter))),
    },
    printer: {
      getPrinters: async () => ok(await listBrowserPrinters()),
      refreshPrinters: async () => ok(await listBrowserPrinters()),
      getSelectedPrinter: async () => ok((await loadState()).printerSettings),
      savePrinterSettings: async (input) => {
        const s = await loadState();
        s.printerSettings = { ...s.printerSettings, ...input, updatedAt: nowIso() };
        await persistState();
        return ok(s.printerSettings);
      },
      testPrint: async () => {
        const s = await loadState();
        const ps = s.printerSettings;
        if (ps.connectionType === 'webusb') {
          try {
            await sendEscPosBytesViaUsb(buildEscPosTestBytes(s.business, ps.paperWidth));
            const attempt: PrintAttempt = {
              id: makeId('pa'),
              orderId: null,
              attemptType: 'test',
              printerName: getConnectedUsbDeviceName() || 'WebUSB Printer',
              paperWidth: ps.paperWidth,
              status: 'submitted',
              confirmationLevel: 'webusb_sent',
              errorMessage: null,
              details: 'Test ESC/POS bytes sent via WebUSB.',
              createdAt: nowIso(),
            };
            s.printAttempts.unshift(attempt);
            await persistState();
            return ok({ success: true, attempt, message: 'Test receipt sent via WebUSB!', confirmationNote: 'Check your physical USB thermal printer.' });
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'WebUSB test print failed.';
            const attempt: PrintAttempt = {
              id: makeId('pa'),
              orderId: null,
              attemptType: 'test',
              printerName: 'WebUSB Printer',
              paperWidth: ps.paperWidth,
              status: 'failed',
              confirmationLevel: 'failed',
              errorMessage: msg,
              details: null,
              createdAt: nowIso(),
            };
            s.printAttempts.unshift(attempt);
            await persistState();
            return ok({ success: false, attempt, message: msg, confirmationNote: 'Connect your USB thermal printer in Chrome/Edge over HTTPS or localhost.' });
          }
        }
        window.print();
        const attempt: PrintAttempt = {
          id: makeId('pa'),
          orderId: null,
          attemptType: 'test',
          printerName: 'Browser Print Dialog',
          paperWidth: ps.paperWidth,
          status: 'submitted',
          confirmationLevel: 'browser_dialog',
          errorMessage: null,
          details: 'Opened browser print dialog.',
          createdAt: nowIso(),
        };
        s.printAttempts.unshift(attempt);
        await persistState();
        return ok({ success: true, attempt, message: 'Browser print dialog opened.', confirmationNote: 'Select your installed printer in the browser dialog.' });
      },
      printOrder: async (orderId) => {
        try {
          return ok(await executeBrowserOrderPrint(orderId, 'initial'));
        } catch (err) {
          return fail(err);
        }
      },
      retryPrint: async (orderId) => {
        try {
          return ok(await executeBrowserOrderPrint(orderId, 'retry'));
        } catch (err) {
          return fail(err);
        }
      },
      reprintOrder: async (orderId) => {
        try {
          return ok(await executeBrowserOrderPrint(orderId, 'reprint'));
        } catch (err) {
          return fail(err);
        }
      },
      getPrintStatus: async (orderId) => {
        const s = await loadState();
        const order = s.orders.find((o) => o.id === orderId);
        if (!order) return fail('Order not found.');
        return ok({
          orderId: order.id,
          orderNumber: order.orderNumber,
          orderStatus: order.status,
          printStatus: order.printStatus,
          attempts: s.printAttempts.filter((a) => a.orderId === orderId),
        });
      },
      getPrintAttempts: async (orderId) => {
        const s = await loadState();
        const list = orderId ? s.printAttempts.filter((a) => a.orderId === orderId) : s.printAttempts.slice(0, 100);
        return ok(list);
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
          doc.setFontSize(9).setTextColor(110).text('CONSOLIDATED SALES & PROFIT REPORT', 42, y);
          y += 20;
          doc.setFontSize(18).setTextColor(20).text(rep.business.name, 42, y);
          y += 16;
          doc.setFontSize(9.5).setTextColor(80).text(`${rep.periodLabel}  |  Generated: ${new Date(rep.generatedAt).toLocaleString('en-GB')}`, 42, y);
          y += 26;
          doc.setFontSize(10.5).setTextColor(20);
          doc.text(`Total Orders: ${rep.summary.totalOrders} (${rep.summary.completedOrders} completed, ${rep.summary.pendingOrders} unconfirmed)`, 42, y); y += 16;
          doc.text(`Completed Sales: ${sym} ${Math.round(rep.summary.totalCompletedSales).toLocaleString('en-US')}`, 42, y); y += 16;
          doc.text(`Walk-in: ${sym} ${Math.round(rep.summary.walkInSales)}  |  WhatsApp: ${sym} ${Math.round(rep.summary.whatsappSales)}  |  Delivery: ${sym} ${Math.round(rep.summary.deliverySales)}`, 42, y); y += 16;
          doc.text(`Discounts: ${sym} ${Math.round(rep.summary.totalDiscounts)}  |  Delivery Charges: ${sym} ${Math.round(rep.summary.totalDeliveryCharges)}`, 42, y); y += 16;
          doc.text(`Est. Gross Profit: ${sym} ${Math.round(rep.summary.estimatedGrossProfit).toLocaleString('en-US')} (${rep.summary.estimatedGrossMargin.toFixed(1)}%)`, 42, y); y += 26;

          doc.setFontSize(12).text('Product-wise Sales', 42, y); y += 16;
          doc.setFontSize(9);
          for (const p of rep.productBreakdown) {
            if (y > 780) { doc.addPage(); y = 48; }
            doc.text(`${p.name} (${p.category}) — Qty ${p.quantitySold} — Rev ${sym} ${Math.round(p.revenue)} — Profit ${sym} ${Math.round(p.estimatedProfit)}`, 46, y);
            y += 14;
          }
          y += 12;
          doc.setFontSize(12).text('Deal-wise Sales', 42, y); y += 16;
          doc.setFontSize(9);
          for (const d of rep.dealBreakdown) {
            if (y > 780) { doc.addPage(); y = 48; }
            doc.text(`${d.name} — Qty ${d.quantitySold} — Rev ${sym} ${Math.round(d.revenue)} — Profit ${sym} ${Math.round(d.estimatedProfit)}`, 46, y);
            y += 14;
          }
          const outName = `Sales-Report-${rep.startDate}-to-${rep.endDate}.pdf`;
          doc.save(outName);
          return ok({ saved: true, filePath: outName });
        } catch (err) {
          return fail(err);
        }
      },
    },
    backup: {
      list: async () => ok(await listBrowserBackups()),
      create: async () => ok(await createBrowserBackupSnapshot('fornopos-manual')),
      export: async () => {
        const s = await loadState();
        const blob = new Blob([JSON.stringify(s, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const name = `fornopos-backup-${new Date().toISOString().slice(0, 10)}.json`;
        a.href = url;
        a.download = name;
        a.click();
        URL.revokeObjectURL(url);
        return ok({ saved: true, filePath: name });
      },
      restore: async (fileName) => {
        try {
          const db = await openIdb();
          const row = await new Promise<{ data: string } | undefined>((resolve, reject) => {
            const tx = db.transaction(BACKUP_STORE, 'readonly');
            const req = tx.objectStore(BACKUP_STORE).get(fileName);
            req.onsuccess = () => resolve(req.result as { data: string } | undefined);
            req.onerror = () => reject(req.error);
          });
          db.close();
          if (!row) throw new Error('Backup snapshot not found.');
          const safetyBackup = await createBrowserBackupSnapshot('fornopos-pre-restore');
          const parsed = JSON.parse(row.data) as StoredState;
          parsed.activeUserId = null;
          cachedState = parsed;
          sessionLocked = false;
          await persistState();
          return ok({ restored: true, safetyBackup });
        } catch (err) {
          return fail(err);
        }
      },
      restoreDialog: async () =>
        new Promise<ApiResult<{ restored: boolean; filePath?: string; safetyBackup?: BackupInfo }>>((resolve) => {
          const inp = document.createElement('input');
          inp.type = 'file';
          inp.accept = '.json,application/json';
          inp.onchange = async () => {
            const file = inp.files?.[0];
            if (!file) {
              resolve(ok({ restored: false }));
              return;
            }
            try {
              const text = await file.text();
              const parsed = JSON.parse(text) as StoredState;
              if (!Array.isArray(parsed.products) || !Array.isArray(parsed.orders)) {
                throw new Error('Invalid POS backup JSON file.');
              }
              const safetyBackup = await createBrowserBackupSnapshot('fornopos-pre-restore');
              parsed.activeUserId = null;
              cachedState = parsed;
              sessionLocked = false;
              await persistState();
              resolve(ok({ restored: true, filePath: file.name, safetyBackup }));
            } catch (err) {
              resolve(fail(err));
            }
          };
          inp.click();
        }),
      openFolder: async () => ok(false),
      health: async () => {
        const s = await loadState();
        const serialized = JSON.stringify(s);
        return ok<DatabaseHealth>({
          databasePath: `indexeddb://${DB_NAME}`,
          dataDirectory: 'Local Browser Storage (Isolated per computer/browser)',
          backupDirectory: 'IndexedDB Rolling Snapshots (Every 5 min)',
          sizeBytes: serialized.length,
          schemaVersion: 2,
          journalMode: 'indexeddb',
          integrityOk: true,
          lastAutoBackupAt: s.lastAutoBackupAt,
          counts: {
            users: s.users.length,
            products: s.products.length,
            deals: s.deals.length,
            orders: s.orders.length,
            orderItems: s.orders.reduce((sum, o) => sum + o.items.length, 0),
            printAttempts: s.printAttempts.length,
          },
        });
      },
    },
  };
}
