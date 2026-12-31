export type ThemeMode = 'dark' | 'light' | 'system';

export type NavSection =
  | 'home'
  | 'products'
  | 'deals'
  | 'inventory'
  | 'whatsapp'
  | 'reports'
  | 'settings';

export type ProductCategory = string;

export interface CategoryRecord {
  id: string;
  name: string;
  subtitle: string;
  imagePath: string;
  sortOrder: number;
  isSystem: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CategoryInput {
  id?: string;
  name: string;
  subtitle?: string;
  imagePath?: string;
}

// Exactly TWO primary order types as specified. Delivery details are optional on WhatsApp/Walk-in.
export type OrderType = 'walk_in' | 'whatsapp';

export type OrderStatus = 'pending' | 'completed' | 'cancelled';

export type PrintStatus = 'awaiting_print' | 'printing' | 'printed' | 'failed';

export type InventoryDeductionStatus = 'none' | 'reserved' | 'deducted' | 'released' | 'reversed';

export type PrinterConnectionType = 'windows_driver' | 'network_escpos' | 'webusb' | 'browser_print';

export type PaperWidth = '58mm' | '80mm';

export type BaseUnit = 'g' | 'kg' | 'ml' | 'l' | 'pcs' | 'pkt' | 'btl' | 'box';

export type StockStatus = 'in_stock' | 'low_stock' | 'out_of_stock';

export type StockAdjustmentReason =
  | 'stock_addition'
  | 'stock_correction'
  | 'opening_stock'
  | 'return'
  | 'wastage'
  | 'damage'
  | 'expired'
  | 'other';

export type MovementType =
  | 'purchase'
  | 'manual_addition'
  | 'opening_stock'
  | 'recipe_consumption'
  | 'addon_consumption'
  | 'wastage'
  | 'damage'
  | 'expired'
  | 'return'
  | 'correction'
  | 'reservation'
  | 'reservation_release'
  | 'reversal';

export type WastageReason =
  | 'spoilage'
  | 'expiry'
  | 'burnt_food'
  | 'damaged_packaging'
  | 'prep_mistake'
  | 'spillage'
  | 'other';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'cashier';
  createdAt: string;
  updatedAt: string;
}

export interface AuthStatus {
  hasAdminAccount: boolean;
  isAuthenticated: boolean;
  isLocked: boolean;
  user: UserProfile | null;
  rememberedEmail: string | null;
  dataDirectory: string;
  databasePath: string;
  runtimeMode?: 'electron' | 'browser';
}

export interface BusinessSettings {
  name: string;
  address: string;
  phone: string;
  receiptFooter: string;
  logoDataUrl: string | null;
  currencySymbol: string;
  cashierHideCost: boolean;
  allowNegativeStockOverride: boolean;
  updatedAt: string;
}

export interface Product {
  id: string;
  name: string;
  category: ProductCategory;
  imagePath: string;
  sellingPrice: number;
  costPrice: number;
  costMode: 'manual' | 'recipe';
  recipeCost: number;
  estimatedProfit: number;
  marginPercent: number;
  description: string;
  isAvailable: boolean;
  isArchived: boolean;
  recipeCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProductInput {
  id?: string;
  name: string;
  category: ProductCategory;
  imagePath?: string;
  sellingPrice: number;
  costPrice: number;
  costMode?: 'manual' | 'recipe';
  description?: string;
  isAvailable: boolean;
}

export interface RecipeIngredientLine {
  id?: string;
  inventoryItemId: string;
  inventoryItemName?: string;
  baseUnit?: string;
  unitCost?: number;
  quantity: number;
  lineCost?: number;
}

export interface DealItem {
  productId: string;
  productName: string;
  productPrice: number;
  productCost: number;
  quantity: number;
}

export interface Deal {
  id: string;
  name: string;
  imagePath: string;
  sellingPrice: number;
  costPrice: number;
  estimatedProfit: number;
  marginPercent: number;
  description: string;
  isAvailable: boolean;
  isArchived: boolean;
  items: DealItem[];
  recipeIngredientsSummary?: Array<{
    inventoryItemId: string;
    inventoryItemName: string;
    baseUnit: string;
    quantity: number;
    estimatedCost: number;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface DealInput {
  id?: string;
  name: string;
  imagePath?: string;
  sellingPrice: number;
  costPrice: number;
  description?: string;
  isAvailable: boolean;
  items: { productId: string; quantity: number }[];
}

// ==========================================
// INVENTORY, SUPPLIERS, PURCHASES, ADD-ONS
// ==========================================

export interface InventoryCategoryRecord {
  id: string;
  name: string;
  description: string;
  createdAt: string;
}

export interface SupplierRecord {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  isActive: boolean;
  isArchived: boolean;
  totalPurchases: number;
  totalSpent: number;
  lastPurchaseDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierInput {
  id?: string;
  name: string;
  phone: string;
  email?: string;
  address?: string;
  notes?: string;
  isActive?: boolean;
}

export interface InventoryItemRecord {
  id: string;
  name: string;
  categoryId: string | null;
  categoryName: string;
  sku: string;
  imagePath: string;
  purchaseUnit: string;
  baseUnit: BaseUnit;
  conversionQty: number; // e.g., 1 pkt = 500 g -> conversionQty = 500
  currentQty: number; // stored in baseUnit
  reservedQty: number; // stored in baseUnit
  availableQty: number; // currentQty - reservedQty
  openingQty: number;
  reorderLevel: number; // stored in baseUnit
  unitCost: number; // cost per 1 baseUnit
  totalStockValue: number; // currentQty * unitCost
  supplierId: string | null;
  supplierName: string;
  description: string;
  isAvailable: boolean;
  isArchived: boolean;
  status: StockStatus;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryItemInput {
  id?: string;
  name: string;
  categoryId?: string | null;
  categoryName?: string;
  sku?: string;
  imagePath?: string;
  purchaseUnit: string;
  baseUnit: BaseUnit;
  conversionQty: number;
  openingQty?: number;
  currentQty?: number;
  reorderLevel: number;
  unitCost: number;
  supplierId?: string | null;
  description?: string;
  isAvailable?: boolean;
}

export interface PurchaseLineInput {
  inventoryItemId: string;
  quantityPurchased: number; // in purchaseUnit (or baseUnit if unitType === 'base')
  purchaseUnit: string;
  conversionQtyUsed: number; // base units per 1 purchaseUnit
  unitPurchasePrice: number; // price per 1 purchaseUnit
}

export interface CreatePurchaseInput {
  supplierId?: string | null;
  supplierName: string;
  supplierPhone: string;
  purchaseDate: string; // YYYY-MM-DD
  invoiceNumber?: string;
  notes?: string;
  items: PurchaseLineInput[];
}

export interface PurchaseItemRecord {
  id: string;
  purchaseId: string;
  inventoryItemId: string;
  itemNameSnapshot: string;
  purchaseUnit: string;
  baseUnit: string;
  quantityPurchased: number;
  conversionQtyUsed: number;
  addedBaseQty: number;
  unitPurchasePrice: number;
  lineTotal: number;
}

export interface PurchaseRecord {
  id: string;
  purchaseNumber: string;
  supplierId: string | null;
  supplierName: string;
  supplierPhone: string;
  purchaseDate: string;
  invoiceNumber: string;
  notes: string;
  totalAmount: number;
  createdByUserName: string;
  createdAt: string;
  items: PurchaseItemRecord[];
}

export interface PurchaseFilter {
  range: 'today' | 'week' | 'month' | 'custom' | 'all';
  startDate?: string;
  endDate?: string;
  supplierId?: string;
  search?: string;
}

export interface StockAdjustmentInput {
  inventoryItemId: string;
  quantity: number; // positive value; direction determined by reason
  direction: 'add' | 'deduct';
  unit: 'base' | 'purchase';
  reason: StockAdjustmentReason;
  supplierId?: string | null;
  notes?: string;
  date?: string;
}

export interface StockMovementRecord {
  id: string;
  inventoryItemId: string;
  inventoryItemName: string;
  baseUnit: string;
  movementType: MovementType;
  qtyAdded: number;
  qtyDeducted: number;
  prevQty: number;
  newQty: number;
  unitCostSnapshot: number;
  orderId: string | null;
  orderNumber: string | null;
  purchaseId: string | null;
  purchaseNumber: string | null;
  userName: string;
  notes: string;
  createdAt: string;
}

export interface StockMovementFilter {
  inventoryItemId?: string;
  movementType?: MovementType | 'all';
  startDate?: string;
  endDate?: string;
  limit?: number;
}

export interface WastageRecord {
  id: string;
  inventoryItemId: string;
  inventoryItemName: string;
  baseUnit: string;
  quantity: number;
  reason: WastageReason;
  unitCostSnapshot: number;
  estimatedLossCost: number;
  date: string;
  notes: string;
  createdByUserName: string;
  createdAt: string;
}

export interface CreateWastageInput {
  inventoryItemId: string;
  quantity: number;
  unit: 'base' | 'purchase';
  reason: WastageReason;
  date: string;
  notes?: string;
}

export interface AddonIngredientMapping {
  inventoryItemId: string;
  inventoryItemName?: string;
  baseUnit?: string;
  unitCost?: number;
  quantity: number; // baseUnit
  lineCost?: number;
}

export interface AddonRecord {
  id: string;
  name: string;
  imagePath: string;
  sellingPrice: number;
  costPrice: number; // computed from ingredients
  estimatedProfit: number;
  marginPercent: number;
  description: string;
  isAvailable: boolean;
  isArchived: boolean;
  ingredients: AddonIngredientMapping[];
  createdAt: string;
  updatedAt: string;
}

export interface AddonInput {
  id?: string;
  name: string;
  imagePath?: string;
  sellingPrice: number;
  description?: string;
  isAvailable: boolean;
  ingredients: Array<{ inventoryItemId: string; quantity: number }>;
}

export interface InventoryDashboardData {
  totalItems: number;
  totalStockValue: number;
  lowStockCount: number;
  outOfStockCount: number;
  todaysPurchasesTotal: number;
  todaysPurchasesCount: number;
  todaysConsumptionValue: number;
  todaysWastageCost: number;
  lowStockItems: InventoryItemRecord[];
  recentPurchases: PurchaseRecord[];
  recentMovements: StockMovementRecord[];
  topConsumed: Array<{
    inventoryItemId: string;
    name: string;
    baseUnit: string;
    qtyConsumed: number;
    estimatedCost: number;
  }>;
}

export interface StockShortageItem {
  inventoryItemId: string;
  name: string;
  baseUnit: string;
  availableQty: number;
  requiredQty: number;
  shortageQty: number;
}

// ==========================================
// ORDERS & ADD-ON SNAPSHOTS
// ==========================================

export interface OrderAddonInput {
  addonId: string;
  quantity: number;
}

export interface OrderItemInput {
  itemType: 'product' | 'deal';
  itemId: string;
  quantity: number;
  addons?: OrderAddonInput[];
}

export interface CreateOrderInput {
  orderType: OrderType;
  customerName?: string;
  customerPhone?: string;
  deliveryAddress?: string;
  notes?: string;
  discount: number;
  deliveryCharge: number;
  items: OrderItemInput[];
  allowNegativeStockOverride?: boolean;
}

export interface OrderAddonSnapshot {
  id: string;
  orderItemId: string;
  addonId: string;
  nameSnapshot: string;
  unitPriceSnapshot: number;
  unitCostSnapshot: number;
  quantity: number;
  lineTotal: number;
  lineCost: number;
}

export interface OrderItemSnapshot {
  id: string;
  orderId: string;
  itemType: 'product' | 'deal';
  itemId: string;
  nameSnapshot: string;
  categorySnapshot: string;
  imageSnapshot: string;
  unitPriceSnapshot: number;
  unitCostSnapshot: number;
  quantity: number;
  lineTotal: number;
  lineCost: number;
  lineProfit: number;
  addons: OrderAddonSnapshot[];
}

export interface OrderRecord {
  id: string;
  orderNumber: string;
  orderType: OrderType;
  status: OrderStatus;
  printStatus: PrintStatus;
  inventoryDeductionStatus: InventoryDeductionStatus;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  notes: string;
  subtotal: number;
  addonsTotal: number;
  discount: number;
  deliveryCharge: number;
  total: number;
  totalCost: number;
  estimatedProfit: number;
  marginPercent: number;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  items: OrderItemSnapshot[];
  printAttemptCount?: number;
  lastPrintError?: string | null;
}

export interface PrintAttempt {
  id: string;
  orderId: string | null;
  attemptType: 'initial' | 'retry' | 'reprint' | 'test';
  printerName: string;
  paperWidth: PaperWidth;
  status: 'submitted' | 'failed';
  confirmationLevel: 'spooler_submitted' | 'tcp_sent' | 'webusb_sent' | 'browser_dialog' | 'failed';
  errorMessage: string | null;
  details: string | null;
  createdAt: string;
}

export interface SystemPrinter {
  name: string;
  displayName: string;
  description: string;
  isDefault: boolean;
  statusText: string;
  isOffline: boolean;
  isAvailable: boolean;
  driverName: string;
  portName: string;
  isUsb?: boolean;
  isThermalLikely?: boolean;
  driverInstalled?: boolean;
}

export interface PrinterSettings {
  printerName: string;
  connectionType: PrinterConnectionType;
  paperWidth: PaperWidth;
  tcpHost: string;
  tcpPort: number;
  copies: number;
  autoPrintOnOrder: boolean;
  cashDrawerEnabled: boolean;
  updatedAt: string;
}

export interface PrintResult {
  success: boolean;
  attempt: PrintAttempt;
  order?: OrderRecord;
  message: string;
  confirmationNote: string;
}

export interface OrderFilter {
  range: 'today' | 'yesterday' | 'week' | 'month' | 'custom' | 'all';
  startDate?: string;
  endDate?: string;
  orderType?: OrderType | 'all';
  printStatus?: PrintStatus | 'all';
  search?: string;
}

export interface OrderSummaryMetrics {
  totalOrders: number;
  completedOrders: number;
  pendingOrders: number;
  cancelledOrders: number;
  failedPrintOrders: number;
  printedOrders: number;
  whatsappOrders: number;
  walkInOrders: number;
  totalCompletedSales: number;
  totalDiscounts: number;
  totalDeliveryCharges: number;
  totalCost: number;
  estimatedGrossProfit: number;
  estimatedGrossMargin: number;
  totalWastageLoss: number;
  totalOtherLoss: number;
  estimatedOperatingResult: number; // Gross Profit - Recorded Wastage/Loss (before unrecorded expenses)
  walkInSales: number;
  whatsappSales: number;
}

export interface ReportData {
  periodLabel: string;
  startDate: string;
  endDate: string;
  generatedAt: string;
  preparedBy: string;
  business: BusinessSettings;
  summary: OrderSummaryMetrics;
  productBreakdown: Array<{
    name: string;
    category: string;
    quantitySold: number;
    revenue: number;
    cost: number;
    estimatedProfit: number;
  }>;
  dealBreakdown: Array<{
    name: string;
    quantitySold: number;
    revenue: number;
    cost: number;
    estimatedProfit: number;
  }>;
  addonBreakdown: Array<{
    name: string;
    quantitySold: number;
    revenue: number;
    cost: number;
    estimatedProfit: number;
  }>;
  ingredientConsumption: Array<{
    name: string;
    baseUnit: string;
    qtyConsumed: number;
    estimatedCost: number;
  }>;
  wastageSummary: Array<{
    name: string;
    reason: string;
    baseUnit: string;
    quantity: number;
    estimatedLossCost: number;
  }>;
  supplierPurchasesSummary: Array<{
    supplierName: string;
    purchaseCount: number;
    totalAmount: number;
  }>;
  totalStockValuation: number;
  orders: OrderRecord[];
}

export interface BackupInfo {
  fileName: string;
  fullPath: string;
  sizeBytes: number;
  createdAt: string;
}

export interface DatabaseHealth {
  databasePath: string;
  dataDirectory: string;
  backupDirectory: string;
  sizeBytes: number;
  schemaVersion: number;
  journalMode: string;
  integrityOk: boolean;
  lastAutoBackupAt?: string | null;
  counts: {
    users: number;
    products: number;
    deals: number;
    inventoryItems: number;
    suppliers: number;
    purchases: number;
    orders: number;
    orderItems: number;
    printAttempts: number;
  };
}

export interface ApiResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
  shortages?: StockShortageItem[];
}
