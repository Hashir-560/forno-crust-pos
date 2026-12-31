export type ThemeMode = 'dark' | 'light' | 'system';

export type NavSection =
  | 'home'
  | 'products'
  | 'deals'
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

export type OrderType = 'walk_in' | 'whatsapp' | 'delivery';

export type OrderStatus = 'pending' | 'completed';

export type PrintStatus = 'awaiting_print' | 'printing' | 'printed' | 'failed';

export type PrinterConnectionType = 'windows_driver' | 'network_escpos' | 'webusb' | 'browser_print';

export type PaperWidth = '58mm' | '80mm';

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
  updatedAt: string;
}

export interface Product {
  id: string;
  name: string;
  category: ProductCategory;
  imagePath: string;
  sellingPrice: number;
  costPrice: number;
  estimatedProfit: number;
  marginPercent: number;
  description: string;
  isAvailable: boolean;
  isArchived: boolean;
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
  description?: string;
  isAvailable: boolean;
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

export interface OrderItemInput {
  itemType: 'product' | 'deal';
  itemId: string;
  quantity: number;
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
}

export interface OrderRecord {
  id: string;
  orderNumber: string;
  orderType: OrderType;
  status: OrderStatus;
  printStatus: PrintStatus;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  notes: string;
  subtotal: number;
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
  failedPrintOrders: number;
  printedOrders: number;
  whatsappOrders: number;
  deliveryOrders: number;
  walkInOrders: number;
  totalCompletedSales: number;
  totalDiscounts: number;
  totalDeliveryCharges: number;
  totalCost: number;
  estimatedGrossProfit: number;
  estimatedGrossMargin: number;
  walkInSales: number;
  whatsappSales: number;
  deliverySales: number;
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
    orders: number;
    orderItems: number;
    printAttempts: number;
  };
}

export interface ApiResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
}
