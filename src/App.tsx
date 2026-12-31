import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Sun,
  Moon,
  Clock,
  ShoppingBag,
  Loader2,
  ArrowRight,
} from 'lucide-react';
import type {
  AddonRecord,
  AuthStatus,
  BusinessSettings,
  CategoryRecord,
  Deal,
  NavSection,
  OrderRecord,
  OrderType,
  PrinterSettings,
  Product,
  ProductCategory,
  StockShortageItem,
  SystemPrinter,
  ThemeMode,
} from './types';
import { ClientStockShortageError, getPosApi, isElectronRuntime, unwrap } from './lib/posApi';
import { formatMoney } from './lib/format';
import { onUsbDeviceChange } from './lib/webusb';
import { AuthScreen } from './components/AuthScreen';
import { Sidebar } from './components/Sidebar';
import { HomeView } from './components/HomeView';
import { ProductsView } from './components/ProductsView';
import { DealsView } from './components/DealsView';
import { InventoryView } from './components/InventoryView';
import { OrderDrawer, type CartItem } from './components/OrderDrawer';
import { WhatsAppView } from './components/WhatsAppView';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';
import { ToastHost, type ToastItem } from './components/ToastHost';

function applyThemeClass(mode: ThemeMode): void {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const shouldBeDark = mode === 'dark' || (mode === 'system' && prefersDark);
  document.documentElement.classList.toggle('dark', shouldBeDark);
}

export function App() {
  const [electronMode] = useState(() => isElectronRuntime());
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [business, setBusiness] = useState<BusinessSettings>({
    name: 'Forno & Crust Pizzeria',
    address: '',
    phone: '',
    receiptFooter: '',
    logoDataUrl: null,
    currencySymbol: 'Rs.',
    cashierHideCost: false,
    allowNegativeStockOverride: false,
    updatedAt: '',
  });
  const [theme, setTheme] = useState<ThemeMode>('dark');
  const [hideCost, setHideCost] = useState(false);

  const [activeSection, setActiveSection] = useState<NavSection>('home');
  const [selectedCategory, setSelectedCategory] = useState<ProductCategory | 'all'>('all');
  const [productsManageStart, setProductsManageStart] = useState(false);
  const [dealsManageStart, setDealsManageStart] = useState(false);

  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [addons, setAddons] = useState<AddonRecord[]>([]);
  const [printers, setPrinters] = useState<SystemPrinter[]>([]);
  const [printerSettings, setPrinterSettings] = useState<PrinterSettings>({
    printerName: '',
    connectionType: isElectronRuntime() ? 'windows_driver' : 'browser_print',
    paperWidth: '80mm',
    tcpHost: '',
    tcpPort: 9100,
    copies: 1,
    autoPrintOnOrder: false,
    cashDrawerEnabled: false,
    updatedAt: '',
  });
  const [pendingOrderCount, setPendingOrderCount] = useState(0);

  // Order Drawer state — NEVER repeatedly pops open on every add click!
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [badgeBump, setBadgeBump] = useState(false);
  const [nextOrderNumber, setNextOrderNumber] = useState('#ORD-2026-0001');
  const [orderType, setOrderType] = useState<OrderType>('walk_in');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [discount, setDiscount] = useState(0);
  const [deliveryCharge, setDeliveryCharge] = useState(0);
  const [notes, setNotes] = useState('');
  const [stockShortages, setStockShortages] = useState<StockShortageItem[]>([]);
  const [activeSavedOrder, setActiveSavedOrder] = useState<OrderRecord | null>(null);
  const [busyAction, setBusyAction] = useState<'none' | 'place' | 'print' | 'retry'>('none');

  const knownPrinterNamesRef = useRef<Set<string>>(new Set());

  // Clock & Toasts
  const [clockText, setClockText] = useState('');
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback(
    (type: ToastItem['type'], title: string, description?: string) => {
      const id = `${Date.now()}-${Math.random()}`;
      setToasts((prev) => [...prev.slice(-3), { id, type, title, description }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4000);
    },
    []
  );

  // Live clock
  useEffect(() => {
    const updateClock = () => {
      const d = new Date();
      setClockText(
        d.toLocaleString('en-GB', {
          weekday: 'short',
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        })
      );
    };
    updateClock();
    const timer = setInterval(updateClock, 15000);
    return () => clearInterval(timer);
  }, []);

  // Theme listener
  useEffect(() => {
    applyThemeClass(theme);
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => {
      if (theme === 'system') applyThemeClass('system');
    };
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [theme]);

  const loadWorkspaceData = useCallback(async () => {
    const api = getPosApi();
    const [cats, prods, dls, adns, biz, nextNo, prSettings, prList, allSummary] = await Promise.all([
      unwrap(api.categories.list()),
      unwrap(api.products.list({ includeArchived: true })),
      unwrap(api.deals.list({ includeArchived: true })),
      unwrap(api.addons.list(false)),
      unwrap(api.settings.getBusiness()),
      unwrap(api.orders.nextNumber()),
      unwrap(api.printer.getSelectedPrinter()),
      unwrap(api.printer.getPrinters()),
      unwrap(api.orders.summary({ range: 'all' })),
    ]);
    setCategories(cats);
    setProducts(prods);
    setDeals(dls);
    setAddons(adns);
    setBusiness(biz);
    setHideCost(biz.cashierHideCost);
    setNextOrderNumber(nextNo);
    setPrinterSettings(prSettings);
    setPrinters(prList);
    knownPrinterNamesRef.current = new Set(prList.map((p) => p.name));
    setPendingOrderCount(allSummary.pendingOrders);
  }, []);

  const refreshPendingAndNextNo = useCallback(async () => {
    const api = getPosApi();
    const [nextNo, allSummary] = await Promise.all([
      unwrap(api.orders.nextNumber()),
      unwrap(api.orders.summary({ range: 'all' })),
    ]);
    setNextOrderNumber(nextNo);
    setPendingOrderCount(allSummary.pendingOrders);
  }, []);

  // Initial boot (works in BOTH Electron Desktop and Browser / Vercel!)
  useEffect(() => {
    (async () => {
      try {
        const api = getPosApi();
        const [status, biz, savedTheme] = await Promise.all([
          unwrap(api.auth.status()),
          unwrap(api.settings.getBusiness()),
          unwrap(api.settings.getTheme()),
        ]);
        setAuthStatus(status);
        setBusiness(biz);
        setTheme(savedTheme);
        applyThemeClass(savedTheme);
        if (status.isAuthenticated && !status.isLocked) {
          await loadWorkspaceData();
        }
      } catch (err) {
        setBootError(err instanceof Error ? err.message : 'Failed to initialize POS.');
      } finally {
        setBootLoading(false);
      }
    })();
  }, [loadWorkspaceData]);

  // Live USB / Windows Printer Auto-Detection watcher
  useEffect(() => {
    if (!authStatus?.isAuthenticated || authStatus.isLocked) return;

    if (electronMode) {
      const interval = window.setInterval(async () => {
        try {
          const list = await unwrap(getPosApi().printer.refreshPrinters());
          const newPrinters = list.filter(
            (p) => p.isAvailable && !knownPrinterNamesRef.current.has(p.name)
          );
          if (newPrinters.length > 0) {
            const first = newPrinters[0];
            notify(
              'info',
              `Printer detected: ${first.displayName}`,
              'Go to Settings → Printer Configuration for one-click connect.'
            );
          }
          knownPrinterNamesRef.current = new Set(list.map((p) => p.name));
          setPrinters(list);
        } catch {
          // Ignore background poll error
        }
      }, 6000);
      return () => window.clearInterval(interval);
    }

    // Browser WebUSB connect/disconnect listener
    return onUsbDeviceChange(async () => {
      try {
        const list = await unwrap(getPosApi().printer.refreshPrinters());
        setPrinters(list);
        notify('info', 'USB device change detected', 'Check Settings → Printer Configuration.');
      } catch {
        // ignore
      }
    });
  }, [authStatus?.isAuthenticated, authStatus?.isLocked, electronMode, notify]);

  const handleAuthChange = async (next: AuthStatus) => {
    setAuthStatus(next);
    if (next.isAuthenticated && !next.isLocked) {
      try {
        await loadWorkspaceData();
      } catch (err) {
        notify('error', 'Failed to load workspace', err instanceof Error ? err.message : undefined);
      }
    }
  };

  const handleThemeChange = async (next: ThemeMode) => {
    setTheme(next);
    applyThemeClass(next);
    try {
      await unwrap(getPosApi().settings.saveTheme(next));
    } catch {
      // ignore
    }
  };

  const toggleQuickTheme = () => {
    const isCurrentlyDark = document.documentElement.classList.contains('dark');
    handleThemeChange(isCurrentlyDark ? 'light' : 'dark');
  };

  const triggerBump = () => {
    setBadgeBump(false);
    requestAnimationFrame(() => setBadgeBump(true));
  };

  // Add silently to cart WITHOUT forcing the drawer open every click!
  const addProductToCart = (product: Product) => {
    if (activeSavedOrder) {
      setActiveSavedOrder(null);
      setCart([]);
      setDiscount(0);
      setDeliveryCharge(0);
      setNotes('');
    }
    setStockShortages([]);
    const key = `product:${product.id}`;
    setCart((prev) => {
      const existing = prev.find((i) => i.key === key);
      if (existing) {
        return prev.map((i) => (i.key === key ? { ...i, quantity: i.quantity + 1 } : i));
      }
      return [
        ...prev,
        {
          key,
          itemType: 'product',
          itemId: product.id,
          name: product.name,
          imagePath: product.imagePath,
          unitPrice: product.sellingPrice,
          quantity: 1,
          addons: [],
        },
      ];
    });
    triggerBump();
    notify('success', `Added ${product.name}`, 'Click "View Order" below when ready to place or print.');
  };

  const addDealToCart = (deal: Deal) => {
    if (activeSavedOrder) {
      setActiveSavedOrder(null);
      setCart([]);
      setDiscount(0);
      setDeliveryCharge(0);
      setNotes('');
    }
    setStockShortages([]);
    const key = `deal:${deal.id}`;
    setCart((prev) => {
      const existing = prev.find((i) => i.key === key);
      if (existing) {
        return prev.map((i) => (i.key === key ? { ...i, quantity: i.quantity + 1 } : i));
      }
      return [
        ...prev,
        {
          key,
          itemType: 'deal',
          itemId: deal.id,
          name: deal.name,
          imagePath: deal.imagePath,
          unitPrice: deal.sellingPrice,
          quantity: 1,
          addons: [],
        },
      ];
    });
    triggerBump();
    notify('success', `Added ${deal.name}`, 'Click "View Order" below when ready to place or print.');
  };

  const cartQuantities = useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of cart) {
      map[item.itemId] = (map[item.itemId] ?? 0) + item.quantity;
    }
    return map;
  }, [cart]);

  const totalCartItems = cart.reduce((s, i) => s + i.quantity, 0);
  const cartSubtotal = cart.reduce(
    (s, i) =>
      s +
      i.unitPrice * i.quantity +
      (i.addons ?? []).reduce((as, a) => as + a.unitPrice * a.quantity, 0),
    0
  );

  const buildOrderPayload = (allowOverride = false) => ({
    orderType,
    customerName: customerName.trim() || undefined,
    customerPhone: customerPhone.trim() || undefined,
    deliveryAddress: deliveryAddress.trim() || undefined,
    discount,
    deliveryCharge,
    notes,
    allowNegativeStockOverride: allowOverride,
    items: cart.map((i) => ({
      itemType: i.itemType,
      itemId: i.itemId,
      quantity: i.quantity,
      addons: (i.addons ?? []).map((a) => ({ addonId: a.addonId, quantity: a.quantity })),
    })),
  });

  const handleUpdateItemAddon = (itemKey: string, addon: AddonRecord, delta: number) => {
    setStockShortages([]);
    setCart((prev) =>
      prev.map((item) => {
        if (item.key !== itemKey) return item;
        const current = item.addons ?? [];
        const existing = current.find((a) => a.addonId === addon.id);
        let nextAddons;
        if (existing) {
          nextAddons = current
            .map((a) => (a.addonId === addon.id ? { ...a, quantity: a.quantity + delta } : a))
            .filter((a) => a.quantity > 0);
        } else if (delta > 0) {
          nextAddons = [
            ...current,
            { addonId: addon.id, name: addon.name, unitPrice: addon.sellingPrice, quantity: delta },
          ];
        } else {
          nextAddons = current;
        }
        return { ...item, addons: nextAddons };
      })
    );
  };

  const handlePlaceOrder = async (allowOverride = false) => {
    if (cart.length === 0) return;
    setStockShortages([]);
    try {
      setBusyAction('place');
      const api = getPosApi();
      const created = await unwrap(api.orders.create(buildOrderPayload(allowOverride)));

      if (printerSettings.autoPrintOnOrder) {
        const res = await unwrap(api.printer.printOrder(created.id));
        setActiveSavedOrder(res.order ?? created);
        await refreshPendingAndNextNo();
        if (res.success) {
          notify('success', `Order ${created.orderNumber} placed & printed`, res.confirmationNote);
        } else {
          notify('warning', `Order ${created.orderNumber} saved (Unconfirmed)`, res.message);
        }
        return;
      }

      setActiveSavedOrder(created);
      await refreshPendingAndNextNo();
      notify(
        'success',
        `Order ${created.orderNumber} placed (Unconfirmed)`,
        'Stock reserved. Not counted in Completed Sales until printed.'
      );
    } catch (err) {
      if (err instanceof ClientStockShortageError) {
        setStockShortages(err.shortages);
        setDrawerOpen(true);
      }
      notify('error', 'Failed to place order', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction('none');
    }
  };

  const handlePrintOrder = async () => {
    setStockShortages([]);
    try {
      setBusyAction('print');
      const api = getPosApi();
      let target = activeSavedOrder;

      if (!target) {
        if (cart.length === 0) return;
        target = await unwrap(api.orders.create(buildOrderPayload(false)));
        setActiveSavedOrder(target);
      }

      const res =
        target.printStatus === 'printed'
          ? await unwrap(api.printer.reprintOrder(target.id))
          : await unwrap(api.printer.printOrder(target.id));

      if (res.order) {
        setActiveSavedOrder(res.order);
      }
      await refreshPendingAndNextNo();

      if (res.success) {
        notify('success', res.message, res.confirmationNote);
      } else {
        notify('warning', res.message, res.confirmationNote);
      }
    } catch (err) {
      if (err instanceof ClientStockShortageError) {
        setStockShortages(err.shortages);
        setDrawerOpen(true);
      }
      notify('error', 'Print error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction('none');
    }
  };

  const handleRetryPrint = async () => {
    if (!activeSavedOrder) return;
    try {
      setBusyAction('retry');
      const res = await unwrap(getPosApi().printer.retryPrint(activeSavedOrder.id));
      if (res.order) {
        setActiveSavedOrder(res.order);
      }
      await refreshPendingAndNextNo();
      if (res.success) {
        notify('success', res.message, res.confirmationNote);
      } else {
        notify('warning', res.message, res.confirmationNote);
      }
    } catch (err) {
      notify('error', 'Retry failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction('none');
    }
  };

  const handleStartNewOrder = () => {
    setActiveSavedOrder(null);
    setCart([]);
    setCustomerName('');
    setCustomerPhone('');
    setDeliveryAddress('');
    setDiscount(0);
    setDeliveryCharge(0);
    setNotes('');
    setStockShortages([]);
    setOrderType('walk_in');
  };

  if (bootLoading) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center gap-3" style={{ backgroundColor: 'var(--bg-main)' }}>
        <Loader2 className="w-6 h-6 animate-spin" style={{ color: 'var(--text-secondary)' }} />
        <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          {electronMode ? 'Initializing local SQLite database...' : 'Loading local browser database...'}
        </div>
      </div>
    );
  }

  if (bootError || !authStatus) {
    return (
      <div className="h-screen w-screen flex items-center justify-center p-6" style={{ backgroundColor: 'var(--bg-main)' }}>
        <div className="pos-card max-w-md p-6 space-y-3">
          <h1 className="text-lg font-semibold" style={{ color: 'var(--error-text)' }}>
            Startup Error
          </h1>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            {bootError || 'Unable to load authentication state.'}
          </p>
        </div>
      </div>
    );
  }

  if (!authStatus.isAuthenticated || authStatus.isLocked || !authStatus.user) {
    return (
      <>
        <AuthScreen
          authStatus={authStatus}
          businessName={business.name}
          onAuthenticated={handleAuthChange}
        />
        <ToastHost toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
      </>
    );
  }

  const pageTitleMap: Record<NavSection, string> = {
    home: business.name,
    products: 'Normal Products',
    deals: 'Deals & Combos',
    inventory: 'Inventory Management',
    whatsapp: 'WhatsApp Orders',
    reports: 'Orders & Reports',
    settings: 'Settings',
  };

  const matchedPrinter =
    printerSettings.connectionType === 'windows_driver' && printerSettings.printerName
      ? printers.find((p) => p.name === printerSettings.printerName)
      : undefined;

  const isPrinterReady =
    (printerSettings.connectionType === 'windows_driver' && Boolean(matchedPrinter && !matchedPrinter.isOffline)) ||
    (printerSettings.connectionType === 'webusb' && Boolean(printerSettings.printerName)) ||
    printerSettings.connectionType === 'browser_print';

  const showDrawerOnSection =
    activeSection === 'home' || activeSection === 'products' || activeSection === 'deals';

  return (
    <div className="h-screen w-screen flex overflow-hidden" style={{ backgroundColor: 'var(--bg-main)' }}>
      <Sidebar
        activeSection={activeSection}
        onNavigate={(section) => {
          setProductsManageStart(false);
          setDealsManageStart(false);
          setActiveSection(section);
        }}
        businessName={business.name}
        user={authStatus.user}
        printerSettings={printerSettings}
        printers={printers}
        pendingOrderCount={pendingOrderCount}
        onLock={async () => {
          const next = await unwrap(getPosApi().auth.lock());
          setAuthStatus(next);
        }}
        onLogout={async () => {
          const next = await unwrap(getPosApi().auth.logout());
          setAuthStatus(next);
        }}
      />

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
        {/* Top Header */}
        <header
          className="h-16 px-5 lg:px-6 border-b flex items-center justify-between gap-3 shrink-0"
          style={{
            backgroundColor: 'var(--bg-main)',
            borderColor: 'var(--border-color)',
          }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="text-lg font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
              {pageTitleMap[activeSection]}
            </h1>
            {activeSection === 'home' && (
              <span
                className={
                  isPrinterReady ? 'badge-success hidden sm:inline-flex' : 'badge-neutral hidden sm:inline-flex'
                }
              >
                {printerSettings.connectionType === 'browser_print'
                  ? 'Browser Print Ready'
                  : isPrinterReady
                    ? 'Printer Ready'
                    : 'Check Printer'}
              </span>
            )}
            {activeSection === 'inventory' && (
            <InventoryView
              currencySymbol={business.currencySymbol}
              onAddonsUpdated={async () => {
                const list = await unwrap(getPosApi().addons.list(false));
                setAddons(list);
              }}
              onNotify={notify}
            />
          )}

          {activeSection === 'whatsapp' && (
              <span className="badge-neutral hidden sm:inline-flex">Manual Entry</span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              className="hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-mono-num"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-color)',
                color: 'var(--text-secondary)',
              }}
            >
              <Clock className="w-3.5 h-3.5" />
              {clockText}
            </div>

            <button
              type="button"
              onClick={toggleQuickTheme}
              className="btn-secondary py-1.5 px-3 text-xs"
              title="Switch theme"
            >
              {document.documentElement.classList.contains('dark') ? (
                <>
                  <Sun className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Light</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Dark</span>
                </>
              )}
            </button>

            {showDrawerOnSection && (
              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                className={
                  (drawerOpen || totalCartItems > 0 ? 'btn-primary' : 'btn-secondary') +
                  ' py-1.5 px-3 text-xs ' +
                  (badgeBump ? 'animate-badge-bump' : '')
                }
                onAnimationEnd={() => setBadgeBump(false)}
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Order</span>
                {totalCartItems > 0 && (
                  <span className="tabular-nums font-bold">({totalCartItems})</span>
                )}
              </button>
            )}
          </div>
        </header>

        {/* Scrollable Workspace Content */}
        <main className="flex-1 overflow-y-auto min-w-0">
          {activeSection === 'home' && (
            <HomeView
              categories={categories}
              products={products}
              deals={deals}
              currencySymbol={business.currencySymbol}
              hideCost={hideCost}
              cartItemCount={totalCartItems}
              onSelectCategory={(cat) => {
                setSelectedCategory(cat);
                setProductsManageStart(false);
                setActiveSection('products');
              }}
              onOpenDeals={() => {
                setDealsManageStart(false);
                setActiveSection('deals');
              }}
              onOpenWhatsApp={() => setActiveSection('whatsapp')}
              onOpenReports={() => setActiveSection('reports')}
              onOpenOrderDrawer={() => setDrawerOpen(true)}
              onAddProduct={addProductToCart}
              onAddDeal={addDealToCart}
              onRefreshCategories={async () => {
                const cats = await unwrap(getPosApi().categories.list());
                setCategories(cats);
              }}
              onNotify={notify}
            />
          )}

          {activeSection === 'products' && (
            <ProductsView
              key={`prod-${productsManageStart}`}
              categories={categories}
              products={products}
              selectedCategory={selectedCategory}
              onChangeCategory={setSelectedCategory}
              currencySymbol={business.currencySymbol}
              hideCost={hideCost}
              onToggleHideCost={() => setHideCost((v) => !v)}
              cartQuantities={cartQuantities}
              onAddProduct={addProductToCart}
              onRefreshProducts={async () => {
                const list = await unwrap(getPosApi().products.list({ includeArchived: true }));
                setProducts(list);
              }}
              onRefreshCategories={async () => {
                const cats = await unwrap(getPosApi().categories.list());
                setCategories(cats);
              }}
              onNotify={notify}
              startInManageMode={productsManageStart}
            />
          )}

          {activeSection === 'deals' && (
            <DealsView
              key={`deal-${dealsManageStart}`}
              deals={deals}
              products={products}
              currencySymbol={business.currencySymbol}
              hideCost={hideCost}
              onToggleHideCost={() => setHideCost((v) => !v)}
              cartQuantities={cartQuantities}
              onAddDeal={addDealToCart}
              onRefreshDeals={async () => {
                const list = await unwrap(getPosApi().deals.list({ includeArchived: true }));
                setDeals(list);
              }}
              onNotify={notify}
              startInManageMode={dealsManageStart}
            />
          )}

          {activeSection === 'inventory' && (
            <InventoryView
              currencySymbol={business.currencySymbol}
              onAddonsUpdated={async () => {
                const list = await unwrap(getPosApi().addons.list(false));
                setAddons(list);
              }}
              onNotify={notify}
            />
          )}

          {activeSection === 'whatsapp' && (
            <WhatsAppView
              products={products}
              deals={deals}
              currencySymbol={business.currencySymbol}
              onOrderCreated={async () => {
                await refreshPendingAndNextNo();
              }}
              onNotify={notify}
            />
          )}

          {activeSection === 'reports' && (
            <ReportsView
              currencySymbol={business.currencySymbol}
              onRefreshGlobalPending={refreshPendingAndNextNo}
              onNotify={notify}
            />
          )}

          {activeSection === 'settings' && (
            <SettingsView
              authStatus={authStatus}
              business={business}
              theme={theme}
              printers={printers}
              printerSettings={printerSettings}
              onAuthChange={handleAuthChange}
              onBusinessChange={(next) => {
                setBusiness(next);
                setHideCost(next.cashierHideCost);
              }}
              onThemeChange={handleThemeChange}
              onPrintersChange={setPrinters}
              onPrinterSettingsChange={setPrinterSettings}
              onOpenManageProducts={() => {
                setProductsManageStart(true);
                setActiveSection('products');
              }}
              onOpenManageDeals={() => {
                setDealsManageStart(true);
                setActiveSection('deals');
              }}
              onNotify={notify}
            />
          )}
        </main>

        {/* Sleek Floating Order Bar — appears when items are added and drawer is closed */}
        {showDrawerOnSection && !drawerOpen && (totalCartItems > 0 || activeSavedOrder) && (
          <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-30 animate-float-in">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="btn-primary px-5 py-3 rounded-full shadow-lg flex items-center gap-3 text-sm"
            >
              <ShoppingBag className="w-4 h-4" />
              <span className="tabular-nums font-semibold">
                {activeSavedOrder
                  ? `Order ${activeSavedOrder.orderNumber}`
                  : `${totalCartItems} item${totalCartItems > 1 ? 's' : ''} • ${formatMoney(cartSubtotal, business.currencySymbol)}`}
              </span>
              <span className="flex items-center gap-1 opacity-85 text-xs font-medium pl-2 border-l border-current/25">
                View Order
                <ArrowRight className="w-3.5 h-3.5" />
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Right Slide-in Order Drawer */}
      {showDrawerOnSection && (
        <OrderDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          nextOrderNumber={nextOrderNumber}
          orderType={orderType}
          onOrderTypeChange={setOrderType}
          cart={cart}
          availableAddons={addons}
          customerName={customerName}
          customerPhone={customerPhone}
          deliveryAddress={deliveryAddress}
          onCustomerNameChange={setCustomerName}
          onCustomerPhoneChange={setCustomerPhone}
          onDeliveryAddressChange={setDeliveryAddress}
          discount={discount}
          deliveryCharge={deliveryCharge}
          notes={notes}
          onDiscountChange={setDiscount}
          onDeliveryChargeChange={setDeliveryCharge}
          onNotesChange={setNotes}
          onUpdateQty={(key, delta) => {
            setStockShortages([]);
            setCart((prev) =>
              prev
                .map((i) => (i.key === key ? { ...i, quantity: i.quantity + delta } : i))
                .filter((i) => i.quantity > 0)
            );
          }}
          onUpdateItemAddon={handleUpdateItemAddon}
          onRemoveItem={(key) => {
            setStockShortages([]);
            setCart((prev) => prev.filter((i) => i.key !== key));
          }}
          onClearCart={handleStartNewOrder}
          activeSavedOrder={activeSavedOrder}
          stockShortages={stockShortages}
          allowNegativeOverride={business.allowNegativeStockOverride}
          onOverridePlaceOrder={() => handlePlaceOrder(true)}
          currencySymbol={business.currencySymbol}
          busyAction={busyAction}
          onPlaceOrder={() => handlePlaceOrder(false)}
          onPrintOrder={handlePrintOrder}
          onRetryPrint={handleRetryPrint}
          onStartNewOrder={handleStartNewOrder}
        />
      )}

      <ToastHost
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
