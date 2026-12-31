import { contextBridge, ipcRenderer } from 'electron';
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
  OrderFilter,
  OrderRecord,
  OrderSummaryMetrics,
  PrintAttempt,
  PrinterSettings,
  PrintResult,
  PrintStatus,
  Product,
  ProductCategory,
  ProductInput,
  PurchaseFilter,
  PurchaseRecord,
  RecipeIngredientLine,
  ReportData,
  StockAdjustmentInput,
  StockMovementFilter,
  StockMovementRecord,
  SupplierInput,
  SupplierRecord,
  SystemPrinter,
  ThemeMode,
  WastageRecord,
} from './shared/types';

export interface PosBridgeAPI {
  auth: {
    status: () => Promise<ApiResult<AuthStatus>>;
    setupAdmin: (input: {
      name: string;
      email: string;
      password: string;
      confirmPassword: string;
    }) => Promise<ApiResult<AuthStatus>>;
    login: (input: {
      email: string;
      password: string;
      rememberMe: boolean;
    }) => Promise<ApiResult<AuthStatus>>;
    logout: () => Promise<ApiResult<AuthStatus>>;
    lock: () => Promise<ApiResult<AuthStatus>>;
    unlock: (password: string) => Promise<ApiResult<AuthStatus>>;
    changeEmail: (input: {
      newEmail: string;
      currentPassword: string;
    }) => Promise<ApiResult<AuthStatus>>;
    changePassword: (input: {
      currentPassword: string;
      newPassword: string;
      confirmPassword: string;
    }) => Promise<ApiResult<AuthStatus>>;
    transferOwnership: (input: {
      currentPassword: string;
      newOwnerName: string;
      newOwnerEmail: string;
      newPassword: string;
      confirmPassword: string;
    }) => Promise<ApiResult<AuthStatus>>;
  };
  settings: {
    getBusiness: () => Promise<ApiResult<BusinessSettings>>;
    saveBusiness: (input: Partial<BusinessSettings>) => Promise<ApiResult<BusinessSettings>>;
    getTheme: () => Promise<ApiResult<ThemeMode>>;
    saveTheme: (theme: ThemeMode) => Promise<ApiResult<ThemeMode>>;
    pickImage: () => Promise<ApiResult<string | null>>;
  };
  categories: {
    list: () => Promise<ApiResult<CategoryRecord[]>>;
    create: (input: CategoryInput) => Promise<ApiResult<CategoryRecord>>;
    update: (input: CategoryInput) => Promise<ApiResult<CategoryRecord>>;
    delete: (id: string) => Promise<ApiResult<boolean>>;
  };
  products: {
    list: (opts?: {
      includeArchived?: boolean;
      category?: ProductCategory | 'all';
      search?: string;
    }) => Promise<ApiResult<Product[]>>;
    create: (input: ProductInput) => Promise<ApiResult<Product>>;
    update: (input: ProductInput) => Promise<ApiResult<Product>>;
    setArchived: (id: string, archived: boolean) => Promise<ApiResult<Product>>;
  };
  deals: {
    list: (opts?: {
      includeArchived?: boolean;
      search?: string;
    }) => Promise<ApiResult<Deal[]>>;
    create: (input: DealInput) => Promise<ApiResult<Deal>>;
    update: (input: DealInput) => Promise<ApiResult<Deal>>;
    setArchived: (id: string, archived: boolean) => Promise<ApiResult<Deal>>;
  };
  orders: {
    nextNumber: () => Promise<ApiResult<string>>;
    create: (input: CreateOrderInput) => Promise<ApiResult<OrderRecord>>;
    cancel: (orderId: string, reason: string) => Promise<ApiResult<OrderRecord>>;
    get: (orderId: string) => Promise<ApiResult<OrderRecord>>;
    list: (filter: OrderFilter) => Promise<ApiResult<OrderRecord[]>>;
    summary: (filter: OrderFilter) => Promise<ApiResult<OrderSummaryMetrics>>;
  };
  inventory: {
    dashboard: () => Promise<ApiResult<InventoryDashboardData>>;
    listCategories: () => Promise<ApiResult<InventoryCategoryRecord[]>>;
    createCategory: (name: string, description?: string) => Promise<ApiResult<InventoryCategoryRecord>>;
    listSuppliers: (includeArchived?: boolean) => Promise<ApiResult<SupplierRecord[]>>;
    createSupplier: (input: SupplierInput) => Promise<ApiResult<SupplierRecord>>;
    updateSupplier: (input: SupplierInput) => Promise<ApiResult<SupplierRecord>>;
    setSupplierArchived: (id: string, archived: boolean) => Promise<ApiResult<SupplierRecord>>;
    listItems: (opts?: {
      includeArchived?: boolean;
      categoryId?: string;
      search?: string;
    }) => Promise<ApiResult<InventoryItemRecord[]>>;
    createItem: (input: InventoryItemInput) => Promise<ApiResult<InventoryItemRecord>>;
    updateItem: (input: InventoryItemInput) => Promise<ApiResult<InventoryItemRecord>>;
    setItemArchived: (id: string, archived: boolean) => Promise<ApiResult<InventoryItemRecord>>;
    createPurchase: (input: CreatePurchaseInput) => Promise<ApiResult<PurchaseRecord>>;
    listPurchases: (filter?: PurchaseFilter) => Promise<ApiResult<PurchaseRecord[]>>;
    adjustStock: (input: StockAdjustmentInput) => Promise<ApiResult<InventoryItemRecord>>;
    createWastage: (input: CreateWastageInput) => Promise<ApiResult<WastageRecord>>;
    listWastage: (startDate?: string, endDate?: string) => Promise<ApiResult<WastageRecord[]>>;
    listMovements: (filter?: StockMovementFilter) => Promise<ApiResult<StockMovementRecord[]>>;
  };
  recipes: {
    get: (productId: string) => Promise<ApiResult<RecipeIngredientLine[]>>;
    save: (
      productId: string,
      ingredients: Array<{ inventoryItemId: string; quantity: number }>,
      costMode: 'manual' | 'recipe'
    ) => Promise<ApiResult<{ recipe: RecipeIngredientLine[]; recipeCost: number }>>;
  };
  addons: {
    list: (includeArchived?: boolean) => Promise<ApiResult<AddonRecord[]>>;
    create: (input: AddonInput) => Promise<ApiResult<AddonRecord>>;
    update: (input: AddonInput) => Promise<ApiResult<AddonRecord>>;
    setArchived: (id: string, archived: boolean) => Promise<ApiResult<AddonRecord>>;
  };
  printer: {
    getPrinters: () => Promise<ApiResult<SystemPrinter[]>>;
    refreshPrinters: () => Promise<ApiResult<SystemPrinter[]>>;
    getSelectedPrinter: () => Promise<ApiResult<PrinterSettings>>;
    savePrinterSettings: (input: Partial<PrinterSettings>) => Promise<ApiResult<PrinterSettings>>;
    testPrint: () => Promise<ApiResult<PrintResult>>;
    printOrder: (orderId: string) => Promise<ApiResult<PrintResult>>;
    retryPrint: (orderId: string) => Promise<ApiResult<PrintResult>>;
    reprintOrder: (orderId: string) => Promise<ApiResult<PrintResult>>;
    getPrintStatus: (
      orderId: string
    ) => Promise<
      ApiResult<{
        orderId: string;
        orderNumber: string;
        orderStatus: string;
        printStatus: PrintStatus;
        attempts: PrintAttempt[];
      }>
    >;
    getPrintAttempts: (orderId?: string | null) => Promise<ApiResult<PrintAttempt[]>>;
  };
  reports: {
    get: (filter: OrderFilter) => Promise<ApiResult<ReportData>>;
    exportPdf: (filter: OrderFilter) => Promise<ApiResult<{ saved: boolean; filePath?: string }>>;
  };
  backup: {
    list: () => Promise<ApiResult<BackupInfo[]>>;
    create: () => Promise<ApiResult<BackupInfo>>;
    export: () => Promise<ApiResult<{ saved: boolean; filePath?: string }>>;
    restore: (filePath: string) => Promise<ApiResult<{ restored: boolean; safetyBackup: BackupInfo }>>;
    restoreDialog: () => Promise<ApiResult<{ restored: boolean; filePath?: string; safetyBackup?: BackupInfo }>>;
    openFolder: () => Promise<ApiResult<boolean>>;
    health: () => Promise<ApiResult<DatabaseHealth>>;
  };
}

const posAPI: PosBridgeAPI = {
  auth: {
    status: () => ipcRenderer.invoke('auth:status'),
    setupAdmin: (input) => ipcRenderer.invoke('auth:setupAdmin', input),
    login: (input) => ipcRenderer.invoke('auth:login', input),
    logout: () => ipcRenderer.invoke('auth:logout'),
    lock: () => ipcRenderer.invoke('auth:lock'),
    unlock: (password) => ipcRenderer.invoke('auth:unlock', password),
    changeEmail: (input) => ipcRenderer.invoke('auth:changeEmail', input),
    changePassword: (input) => ipcRenderer.invoke('auth:changePassword', input),
    transferOwnership: (input) => ipcRenderer.invoke('auth:transferOwnership', input),
  },
  settings: {
    getBusiness: () => ipcRenderer.invoke('settings:getBusiness'),
    saveBusiness: (input) => ipcRenderer.invoke('settings:saveBusiness', input),
    getTheme: () => ipcRenderer.invoke('settings:getTheme'),
    saveTheme: (theme) => ipcRenderer.invoke('settings:saveTheme', theme),
    pickImage: () => ipcRenderer.invoke('settings:pickImage'),
  },
  categories: {
    list: () => ipcRenderer.invoke('categories:list'),
    create: (input) => ipcRenderer.invoke('categories:create', input),
    update: (input) => ipcRenderer.invoke('categories:update', input),
    delete: (id) => ipcRenderer.invoke('categories:delete', id),
  },
  products: {
    list: (opts) => ipcRenderer.invoke('products:list', opts),
    create: (input) => ipcRenderer.invoke('products:create', input),
    update: (input) => ipcRenderer.invoke('products:update', input),
    setArchived: (id, archived) => ipcRenderer.invoke('products:setArchived', id, archived),
  },
  deals: {
    list: (opts) => ipcRenderer.invoke('deals:list', opts),
    create: (input) => ipcRenderer.invoke('deals:create', input),
    update: (input) => ipcRenderer.invoke('deals:update', input),
    setArchived: (id, archived) => ipcRenderer.invoke('deals:setArchived', id, archived),
  },
  orders: {
    nextNumber: () => ipcRenderer.invoke('orders:nextNumber'),
    create: (input) => ipcRenderer.invoke('orders:create', input),
    cancel: (orderId, reason) => ipcRenderer.invoke('orders:cancel', orderId, reason),
    get: (orderId) => ipcRenderer.invoke('orders:get', orderId),
    list: (filter) => ipcRenderer.invoke('orders:list', filter),
    summary: (filter) => ipcRenderer.invoke('orders:summary', filter),
  },
  inventory: {
    dashboard: () => ipcRenderer.invoke('inventory:dashboard'),
    listCategories: () => ipcRenderer.invoke('inventory:listCategories'),
    createCategory: (name, description) => ipcRenderer.invoke('inventory:createCategory', name, description),
    listSuppliers: (includeArchived) => ipcRenderer.invoke('inventory:listSuppliers', includeArchived),
    createSupplier: (input) => ipcRenderer.invoke('inventory:createSupplier', input),
    updateSupplier: (input) => ipcRenderer.invoke('inventory:updateSupplier', input),
    setSupplierArchived: (id, archived) => ipcRenderer.invoke('inventory:setSupplierArchived', id, archived),
    listItems: (opts) => ipcRenderer.invoke('inventory:listItems', opts),
    createItem: (input) => ipcRenderer.invoke('inventory:createItem', input),
    updateItem: (input) => ipcRenderer.invoke('inventory:updateItem', input),
    setItemArchived: (id, archived) => ipcRenderer.invoke('inventory:setItemArchived', id, archived),
    createPurchase: (input) => ipcRenderer.invoke('inventory:createPurchase', input),
    listPurchases: (filter) => ipcRenderer.invoke('inventory:listPurchases', filter),
    adjustStock: (input) => ipcRenderer.invoke('inventory:adjustStock', input),
    createWastage: (input) => ipcRenderer.invoke('inventory:createWastage', input),
    listWastage: (startDate, endDate) => ipcRenderer.invoke('inventory:listWastage', startDate, endDate),
    listMovements: (filter) => ipcRenderer.invoke('inventory:listMovements', filter),
  },
  recipes: {
    get: (productId) => ipcRenderer.invoke('recipes:get', productId),
    save: (productId, ingredients, costMode) =>
      ipcRenderer.invoke('recipes:save', productId, ingredients, costMode),
  },
  addons: {
    list: (includeArchived) => ipcRenderer.invoke('addons:list', includeArchived),
    create: (input) => ipcRenderer.invoke('addons:create', input),
    update: (input) => ipcRenderer.invoke('addons:update', input),
    setArchived: (id, archived) => ipcRenderer.invoke('addons:setArchived', id, archived),
  },
  printer: {
    getPrinters: () => ipcRenderer.invoke('printer:getPrinters'),
    refreshPrinters: () => ipcRenderer.invoke('printer:refreshPrinters'),
    getSelectedPrinter: () => ipcRenderer.invoke('printer:getSelectedPrinter'),
    savePrinterSettings: (input) => ipcRenderer.invoke('printer:savePrinterSettings', input),
    testPrint: () => ipcRenderer.invoke('printer:testPrint'),
    printOrder: (orderId) => ipcRenderer.invoke('printer:printOrder', orderId),
    retryPrint: (orderId) => ipcRenderer.invoke('printer:retryPrint', orderId),
    reprintOrder: (orderId) => ipcRenderer.invoke('printer:reprintOrder', orderId),
    getPrintStatus: (orderId) => ipcRenderer.invoke('printer:getPrintStatus', orderId),
    getPrintAttempts: (orderId) => ipcRenderer.invoke('printer:getPrintAttempts', orderId),
  },
  reports: {
    get: (filter) => ipcRenderer.invoke('reports:get', filter),
    exportPdf: (filter) => ipcRenderer.invoke('reports:exportPdf', filter),
  },
  backup: {
    list: () => ipcRenderer.invoke('backup:list'),
    create: () => ipcRenderer.invoke('backup:create'),
    export: () => ipcRenderer.invoke('backup:export'),
    restore: (filePath) => ipcRenderer.invoke('backup:restore', filePath),
    restoreDialog: () => ipcRenderer.invoke('backup:restoreDialog'),
    openFolder: () => ipcRenderer.invoke('backup:openFolder'),
    health: () => ipcRenderer.invoke('backup:health'),
  },
};

contextBridge.exposeInMainWorld('posAPI', posAPI);
