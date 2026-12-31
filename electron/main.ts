import path from 'node:path';
import { app, BrowserWindow, ipcMain } from 'electron';
import { closeDatabase, initDatabase } from './db/database';
import * as authService from './services/authService';
import * as categoryService from './services/categoryService';
import * as productService from './services/productService';
import * as dealService from './services/dealService';
import * as orderService from './services/orderService';
import * as inventoryService from './services/inventoryService';
import * as printerService from './services/printerService';
import * as reportService from './services/reportService';
import * as pdfService from './services/pdfService';
import * as backupService from './services/backupService';
import * as settingsService from './services/settingsService';
import type {
  AddonInput,
  ApiResult,
  BusinessSettings,
  CategoryInput,
  CreateOrderInput,
  CreatePurchaseInput,
  CreateWastageInput,
  DealInput,
  InventoryItemInput,
  OrderFilter,
  PrinterSettings,
  ProductCategory,
  ProductInput,
  PurchaseFilter,
  StockAdjustmentInput,
  StockMovementFilter,
  SupplierInput,
  ThemeMode,
} from './shared/types';

let mainWindow: BrowserWindow | null = null;
let autoBackupTimer: NodeJS.Timeout | null = null;

function wrap<T>(fn: () => T | Promise<T>): Promise<ApiResult<T>> {
  return Promise.resolve()
    .then(fn)
    .then((data) => ({ ok: true, data }))
    .catch((err: unknown) => {
      if (err instanceof orderService.InsufficientStockError) {
        return { ok: false, error: err.message, shortages: err.shortages };
      }
      const message = err instanceof Error ? err.message : 'An unexpected error occurred.';
      return { ok: false, error: message };
    });
}

function registerIpcHandlers(): void {
  // Auth
  ipcMain.handle('auth:status', () => wrap(() => authService.getAuthStatus()));
  ipcMain.handle(
    'auth:setupAdmin',
    (_e, input: { name: string; email: string; password: string; confirmPassword: string }) =>
      wrap(() => authService.setupInitialAdmin(input))
  );
  ipcMain.handle(
    'auth:login',
    (_e, input: { email: string; password: string; rememberMe: boolean }) =>
      wrap(() => authService.login(input))
  );
  ipcMain.handle('auth:logout', () => wrap(() => authService.logout()));
  ipcMain.handle('auth:lock', () => wrap(() => authService.lockSession()));
  ipcMain.handle('auth:unlock', (_e, password: string) =>
    wrap(() => authService.unlockSession(password))
  );
  ipcMain.handle(
    'auth:changeEmail',
    (_e, input: { newEmail: string; currentPassword: string }) =>
      wrap(() => authService.changeEmail(input))
  );
  ipcMain.handle(
    'auth:changePassword',
    (_e, input: { currentPassword: string; newPassword: string; confirmPassword: string }) =>
      wrap(() => authService.changePassword(input))
  );
  ipcMain.handle(
    'auth:transferOwnership',
    (
      _e,
      input: {
        currentPassword: string;
        newOwnerName: string;
        newOwnerEmail: string;
        newPassword: string;
        confirmPassword: string;
      }
    ) => wrap(() => authService.transferOwnership(input))
  );

  // Settings & Theme
  ipcMain.handle('settings:getBusiness', () =>
    wrap(() => settingsService.getBusinessSettings())
  );
  ipcMain.handle('settings:saveBusiness', (_e, input: Partial<BusinessSettings>) =>
    wrap(() => {
      authService.requireAuth();
      return settingsService.saveBusinessSettings(input);
    })
  );
  ipcMain.handle('settings:getTheme', () => wrap(() => settingsService.getThemeMode()));
  ipcMain.handle('settings:saveTheme', (_e, theme: ThemeMode) =>
    wrap(() => settingsService.saveThemeMode(theme))
  );
  ipcMain.handle('settings:pickImage', () =>
    wrap(() => {
      authService.requireAuth();
      return settingsService.pickImageAsDataUrl(mainWindow);
    })
  );

  // Categories
  ipcMain.handle('categories:list', () =>
    wrap(() => {
      authService.requireAuth();
      return categoryService.listCategories();
    })
  );
  ipcMain.handle('categories:create', (_e, input: CategoryInput) =>
    wrap(() => {
      authService.requireAuth();
      return categoryService.createCategory(input);
    })
  );
  ipcMain.handle('categories:update', (_e, input: CategoryInput) =>
    wrap(() => {
      authService.requireAuth();
      return categoryService.updateCategory(input);
    })
  );
  ipcMain.handle('categories:delete', (_e, id: string) =>
    wrap(() => {
      authService.requireAuth();
      return categoryService.deleteCategory(id);
    })
  );

  // Products
  ipcMain.handle(
    'products:list',
    (_e, opts?: { includeArchived?: boolean; category?: ProductCategory | 'all'; search?: string }) =>
      wrap(() => {
        authService.requireAuth();
        return productService.listProducts(opts);
      })
  );
  ipcMain.handle('products:create', (_e, input: ProductInput) =>
    wrap(() => {
      authService.requireAuth();
      return productService.createProduct(input);
    })
  );
  ipcMain.handle('products:update', (_e, input: ProductInput) =>
    wrap(() => {
      authService.requireAuth();
      return productService.updateProduct(input);
    })
  );
  ipcMain.handle('products:setArchived', (_e, id: string, archived: boolean) =>
    wrap(() => {
      authService.requireAuth();
      return productService.setProductArchived(id, archived);
    })
  );

  // Deals
  ipcMain.handle(
    'deals:list',
    (_e, opts?: { includeArchived?: boolean; search?: string }) =>
      wrap(() => {
        authService.requireAuth();
        return dealService.listDeals(opts);
      })
  );
  ipcMain.handle('deals:create', (_e, input: DealInput) =>
    wrap(() => {
      authService.requireAuth();
      return dealService.createDeal(input);
    })
  );
  ipcMain.handle('deals:update', (_e, input: DealInput) =>
    wrap(() => {
      authService.requireAuth();
      return dealService.updateDeal(input);
    })
  );
  ipcMain.handle('deals:setArchived', (_e, id: string, archived: boolean) =>
    wrap(() => {
      authService.requireAuth();
      return dealService.setDealArchived(id, archived);
    })
  );

  // Orders
  ipcMain.handle('orders:nextNumber', () =>
    wrap(() => {
      authService.requireAuth();
      return orderService.previewNextOrderNumber();
    })
  );
  ipcMain.handle('orders:create', (_e, input: CreateOrderInput) =>
    wrap(() => {
      const user = authService.requireAuth();
      return orderService.createOrder(input, user.id, user.name);
    })
  );
  ipcMain.handle('orders:cancel', (_e, orderId: string, reason: string) =>
    wrap(() => {
      const user = authService.requireAuth();
      return orderService.cancelOrder(orderId, reason, user.name);
    })
  );
  ipcMain.handle('orders:get', (_e, orderId: string) =>
    wrap(() => {
      authService.requireAuth();
      const order = orderService.getOrderById(orderId);
      if (!order) throw new Error('Order not found.');
      return order;
    })
  );
  ipcMain.handle('orders:list', (_e, filter: OrderFilter) =>
    wrap(() => {
      authService.requireAuth();
      return orderService.listOrders(filter);
    })
  );
  ipcMain.handle('orders:summary', (_e, filter: OrderFilter) =>
    wrap(() => {
      authService.requireAuth();
      const bounds = orderService.resolveDateBounds(filter);
      const orders = orderService.listOrders(filter);
      const wastageList = inventoryService.listWastageRecords(
        bounds.startIso ? bounds.startDateInput : undefined,
        bounds.endIso ? bounds.endDateInput : undefined
      );
      let wLoss = 0;
      let oLoss = 0;
      for (const w of wastageList) {
        if (w.reason === 'other') oLoss += w.estimatedLossCost;
        else wLoss += w.estimatedLossCost;
      }
      return orderService.computeOrderSummary(orders, wLoss, oLoss);
    })
  );

  // Inventory, Suppliers, Purchases, Wastage & Movements
  ipcMain.handle('inventory:dashboard', () =>
    wrap(() => {
      authService.requireAuth();
      return inventoryService.getInventoryDashboard();
    })
  );
  ipcMain.handle('inventory:listCategories', () =>
    wrap(() => {
      authService.requireAuth();
      return inventoryService.listInventoryCategories();
    })
  );
  ipcMain.handle('inventory:createCategory', (_e, name: string, description?: string) =>
    wrap(() => {
      authService.requireAuth();
      return inventoryService.createInventoryCategory(name, description);
    })
  );
  ipcMain.handle('inventory:listSuppliers', (_e, includeArchived?: boolean) =>
    wrap(() => {
      authService.requireAuth();
      return inventoryService.listSuppliers(includeArchived);
    })
  );
  ipcMain.handle('inventory:createSupplier', (_e, input: SupplierInput) =>
    wrap(() => {
      authService.requireAuth();
      return inventoryService.createSupplier(input);
    })
  );
  ipcMain.handle('inventory:updateSupplier', (_e, input: SupplierInput) =>
    wrap(() => {
      authService.requireAuth();
      return inventoryService.updateSupplier(input);
    })
  );
  ipcMain.handle('inventory:setSupplierArchived', (_e, id: string, archived: boolean) =>
    wrap(() => {
      authService.requireAuth();
      return inventoryService.setSupplierArchived(id, archived);
    })
  );
  ipcMain.handle(
    'inventory:listItems',
    (_e, opts?: { includeArchived?: boolean; categoryId?: string; search?: string }) =>
      wrap(() => {
        authService.requireAuth();
        return inventoryService.listInventoryItems(opts);
      })
  );
  ipcMain.handle('inventory:createItem', (_e, input: InventoryItemInput) =>
    wrap(() => {
      const user = authService.requireAuth();
      return inventoryService.createInventoryItem(input, user.name);
    })
  );
  ipcMain.handle('inventory:updateItem', (_e, input: InventoryItemInput) =>
    wrap(() => {
      authService.requireAuth();
      return inventoryService.updateInventoryItem(input);
    })
  );
  ipcMain.handle('inventory:setItemArchived', (_e, id: string, archived: boolean) =>
    wrap(() => {
      authService.requireAuth();
      return inventoryService.setInventoryItemArchived(id, archived);
    })
  );
  ipcMain.handle('inventory:createPurchase', (_e, input: CreatePurchaseInput) =>
    wrap(() => {
      const user = authService.requireAuth();
      return inventoryService.createPurchase(input, user.name);
    })
  );
  ipcMain.handle('inventory:listPurchases', (_e, filter?: PurchaseFilter) =>
    wrap(() => {
      authService.requireAuth();
      return inventoryService.listPurchases(filter);
    })
  );
  ipcMain.handle('inventory:adjustStock', (_e, input: StockAdjustmentInput) =>
    wrap(() => {
      const user = authService.requireAuth();
      return inventoryService.adjustStock(input, user.name);
    })
  );
  ipcMain.handle('inventory:createWastage', (_e, input: CreateWastageInput) =>
    wrap(() => {
      const user = authService.requireAuth();
      return inventoryService.createWastageRecord(input, user.name);
    })
  );
  ipcMain.handle('inventory:listWastage', (_e, startDate?: string, endDate?: string) =>
    wrap(() => {
      authService.requireAuth();
      return inventoryService.listWastageRecords(startDate, endDate);
    })
  );
  ipcMain.handle('inventory:listMovements', (_e, filter?: StockMovementFilter) =>
    wrap(() => {
      authService.requireAuth();
      return inventoryService.listStockMovements(filter);
    })
  );

  // Recipes
  ipcMain.handle('recipes:get', (_e, productId: string) =>
    wrap(() => {
      authService.requireAuth();
      return inventoryService.getProductRecipe(productId);
    })
  );
  ipcMain.handle(
    'recipes:save',
    (
      _e,
      productId: string,
      ingredients: Array<{ inventoryItemId: string; quantity: number }>,
      costMode: 'manual' | 'recipe'
    ) =>
      wrap(() => {
        authService.requireAuth();
        return inventoryService.saveProductRecipe(productId, ingredients, costMode);
      })
  );

  // Add-ons
  ipcMain.handle('addons:list', (_e, includeArchived?: boolean) =>
    wrap(() => {
      authService.requireAuth();
      return inventoryService.listAddons(includeArchived);
    })
  );
  ipcMain.handle('addons:create', (_e, input: AddonInput) =>
    wrap(() => {
      authService.requireAuth();
      return inventoryService.createAddon(input);
    })
  );
  ipcMain.handle('addons:update', (_e, input: AddonInput) =>
    wrap(() => {
      authService.requireAuth();
      return inventoryService.updateAddon(input);
    })
  );
  ipcMain.handle('addons:setArchived', (_e, id: string, archived: boolean) =>
    wrap(() => {
      authService.requireAuth();
      return inventoryService.setAddonArchived(id, archived);
    })
  );

  // Printer Service (all 10 required functions)
  ipcMain.handle('printer:getPrinters', () =>
    wrap(() => {
      authService.requireAuth();
      return printerService.getPrinters(mainWindow);
    })
  );
  ipcMain.handle('printer:refreshPrinters', () =>
    wrap(() => {
      authService.requireAuth();
      return printerService.refreshPrinters(mainWindow);
    })
  );
  ipcMain.handle('printer:getSelectedPrinter', () =>
    wrap(() => {
      authService.requireAuth();
      return printerService.getSelectedPrinter();
    })
  );
  ipcMain.handle('printer:savePrinterSettings', (_e, input: Partial<PrinterSettings>) =>
    wrap(() => {
      authService.requireAuth();
      return printerService.savePrinterSettings(input);
    })
  );
  ipcMain.handle('printer:testPrint', () =>
    wrap(() => {
      authService.requireAuth();
      return printerService.testPrint(mainWindow);
    })
  );
  ipcMain.handle('printer:printOrder', (_e, orderId: string) =>
    wrap(() => {
      authService.requireAuth();
      return printerService.printOrder(orderId, mainWindow);
    })
  );
  ipcMain.handle('printer:retryPrint', (_e, orderId: string) =>
    wrap(() => {
      authService.requireAuth();
      return printerService.retryPrint(orderId, mainWindow);
    })
  );
  ipcMain.handle('printer:reprintOrder', (_e, orderId: string) =>
    wrap(() => {
      authService.requireAuth();
      return printerService.reprintOrder(orderId, mainWindow);
    })
  );
  ipcMain.handle('printer:getPrintStatus', (_e, orderId: string) =>
    wrap(() => {
      authService.requireAuth();
      return printerService.getPrintStatus(orderId);
    })
  );
  ipcMain.handle('printer:getPrintAttempts', (_e, orderId?: string | null) =>
    wrap(() => {
      authService.requireAuth();
      return printerService.getPrintAttempts(orderId);
    })
  );

  // Reports & PDF
  ipcMain.handle('reports:get', (_e, filter: OrderFilter) =>
    wrap(() => {
      const user = authService.requireAuth();
      return reportService.buildReportData(filter, user.name);
    })
  );
  ipcMain.handle('reports:exportPdf', (_e, filter: OrderFilter) =>
    wrap(() => {
      const user = authService.requireAuth();
      const report = reportService.buildReportData(filter, user.name);
      return pdfService.generateReportPdf(report, mainWindow);
    })
  );

  // Local Backups & Database Health
  ipcMain.handle('backup:list', () =>
    wrap(() => {
      authService.requireAuth();
      return backupService.listBackups();
    })
  );
  ipcMain.handle('backup:create', () =>
    wrap(() => {
      authService.requireAuth();
      return backupService.createBackup('fornopos-manual');
    })
  );
  ipcMain.handle('backup:export', () =>
    wrap(() => {
      authService.requireAuth();
      return backupService.exportBackupToDialog(mainWindow);
    })
  );
  ipcMain.handle('backup:restore', (_e, filePath: string) =>
    wrap(() => {
      authService.requireAuth();
      return backupService.restoreBackupFromFile(filePath);
    })
  );
  ipcMain.handle('backup:restoreDialog', () =>
    wrap(() => {
      authService.requireAuth();
      return backupService.restoreBackupViaDialog(mainWindow);
    })
  );
  ipcMain.handle('backup:openFolder', () =>
    wrap(() => {
      authService.requireAuth();
      backupService.openBackupFolder();
      return true;
    })
  );
  ipcMain.handle('backup:health', () =>
    wrap(() => {
      authService.requireAuth();
      return backupService.getDatabaseHealth();
    })
  );
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 840,
    minWidth: 1024,
    minHeight: 680,
    title: 'Forno & Crust POS',
    backgroundColor: '#171717',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  // Prevent navigation to arbitrary external URLs
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl && url.startsWith(devUrl)) return;
    if (url.startsWith('file://')) return;
    event.preventDefault();
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Enforce single instance per installation
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    initDatabase(app.getPath('userData'));
    registerIpcHandlers();
    createWindow();

    // Rolling local auto-backup every 5 minutes
    autoBackupTimer = setInterval(() => {
      try {
        backupService.createBackup('fornopos-auto');
      } catch {
        // Ignore background auto-backup error
      }
    }, 5 * 60 * 1000);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });

  app.on('before-quit', () => {
    if (autoBackupTimer) {
      clearInterval(autoBackupTimer);
      autoBackupTimer = null;
    }
    closeDatabase();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
