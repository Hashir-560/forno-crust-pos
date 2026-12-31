import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  LayoutDashboard,
  Boxes,
  ShoppingCart,
  Truck,
  Sparkles,
  Trash2,
  History,
  Plus,
  Search,
  Pencil,
  Archive,
  RotateCcw,
  X,
  SlidersHorizontal,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import type {
  AddonRecord,
  BaseUnit,
  InventoryCategoryRecord,
  InventoryDashboardData,
  InventoryItemRecord,
  MovementType,
  PurchaseFilter,
  PurchaseRecord,
  StockAdjustmentReason,
  StockMovementRecord,
  SupplierRecord,
  WastageReason,
  WastageRecord,
} from '../types';
import { formatDateTime, formatMoney } from '../lib/format';
import { getPosApi, unwrap } from '../lib/posApi';

type InvTab = 'dashboard' | 'items' | 'purchases' | 'suppliers' | 'addons' | 'wastage' | 'movements';

interface InventoryViewProps {
  currencySymbol: string;
  onAddonsUpdated: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'warning' | 'info', title: string, description?: string) => void;
}

const BASE_UNITS: Array<{ value: BaseUnit; label: string }> = [
  { value: 'g', label: 'Gram (g)' },
  { value: 'kg', label: 'Kilogram (kg)' },
  { value: 'ml', label: 'Millilitre (ml)' },
  { value: 'l', label: 'Litre (l)' },
  { value: 'pcs', label: 'Pieces (pcs)' },
  { value: 'pkt', label: 'Packet (pkt)' },
  { value: 'btl', label: 'Bottle (btl)' },
  { value: 'box', label: 'Box (box)' },
];

const WASTAGE_REASONS: Array<{ value: WastageReason; label: string }> = [
  { value: 'spoilage', label: 'Spoilage' },
  { value: 'expiry', label: 'Expiry' },
  { value: 'burnt_food', label: 'Burnt Food' },
  { value: 'damaged_packaging', label: 'Damaged Packaging' },
  { value: 'prep_mistake', label: 'Preparation Mistake' },
  { value: 'spillage', label: 'Spillage' },
  { value: 'other', label: 'Other' },
];

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function stockBadge(status: InventoryItemRecord['status']) {
  if (status === 'out_of_stock') return <span className="badge-error">Out of Stock</span>;
  if (status === 'low_stock') return <span className="badge-warning">Low Stock</span>;
  return <span className="badge-success">In Stock</span>;
}

export function InventoryView({ currencySymbol, onAddonsUpdated, onNotify }: InventoryViewProps) {
  const [tab, setTab] = useState<InvTab>('dashboard');
  const [loading, setLoading] = useState(false);

  const [dashboard, setDashboard] = useState<InventoryDashboardData | null>(null);
  const [invCategories, setInvCategories] = useState<InventoryCategoryRecord[]>([]);
  const [items, setItems] = useState<InventoryItemRecord[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [addons, setAddons] = useState<AddonRecord[]>([]);
  const [wastageList, setWastageList] = useState<WastageRecord[]>([]);
  const [movements, setMovements] = useState<StockMovementRecord[]>([]);

  // Filters
  const [itemSearch, setItemSearch] = useState('');
  const [itemCatFilter, setItemCatFilter] = useState('all');
  const [showArchivedItems, setShowArchivedItems] = useState(false);
  const [purRange, setPurRange] = useState<PurchaseFilter['range']>('all');
  const [purSupplier, setPurSupplier] = useState('all');
  const [purSearch, setPurSearch] = useState('');
  const [movItemFilter, setMovItemFilter] = useState('all');
  const [movTypeFilter, setMovTypeFilter] = useState<MovementType | 'all'>('all');

  // Modals
  const [itemModal, setItemModal] = useState<{ open: boolean; editing: InventoryItemRecord | null }>({ open: false, editing: null });
  const [supModal, setSupModal] = useState<{ open: boolean; editing: SupplierRecord | null }>({ open: false, editing: null });
  const [purModalOpen, setPurModalOpen] = useState(false);
  const [adjModalItem, setAdjModalItem] = useState<InventoryItemRecord | null>(null);
  const [addonModal, setAddonModal] = useState<{ open: boolean; editing: AddonRecord | null }>({ open: false, editing: null });
  const [purDetail, setPurDetail] = useState<PurchaseRecord | null>(null);

  const loadAll = useCallback(async () => {
    try {
      setLoading(true);
      const api = getPosApi();
      const [dash, cats, invItems, sups, purs, adns, wst, movs] = await Promise.all([
        unwrap(api.inventory.dashboard()),
        unwrap(api.inventory.listCategories()),
        unwrap(api.inventory.listItems({ includeArchived: true })),
        unwrap(api.inventory.listSuppliers(true)),
        unwrap(api.inventory.listPurchases({ range: purRange, supplierId: purSupplier, search: purSearch })),
        unwrap(api.addons.list(true)),
        unwrap(api.inventory.listWastage()),
        unwrap(api.inventory.listMovements({ inventoryItemId: movItemFilter, movementType: movTypeFilter, limit: 250 })),
      ]);
      setDashboard(dash);
      setInvCategories(cats);
      setItems(invItems);
      setSuppliers(sups);
      setPurchases(purs);
      setAddons(adns);
      setWastageList(wst);
      setMovements(movs);
    } catch (err) {
      onNotify('error', 'Failed to load inventory', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [purRange, purSupplier, purSearch, movItemFilter, movTypeFilter, onNotify]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const activeItems = useMemo(() => items.filter((i) => !i.isArchived), [items]);
  const activeSuppliers = useMemo(() => suppliers.filter((s) => !s.isArchived), [suppliers]);

  const filteredItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    return items.filter((i) => {
      if (!showArchivedItems && i.isArchived) return false;
      if (itemCatFilter !== 'all' && i.categoryId !== itemCatFilter) return false;
      if (q && !i.name.toLowerCase().includes(q) && !i.sku.toLowerCase().includes(q) && !i.categoryName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, itemSearch, itemCatFilter, showArchivedItems]);

  // Item form state
  const [iName, setIName] = useState('');
  const [iCatId, setICatId] = useState('');
  const [iSku, setISku] = useState('');
  const [iPurUnit, setIPurUnit] = useState('pkt');
  const [iBaseUnit, setIBaseUnit] = useState<BaseUnit>('g');
  const [iConv, setIConv] = useState('500');
  const [iOpenQty, setIOpenQty] = useState('0');
  const [iReorder, setIReorder] = useState('200');
  const [iUnitCost, setIUnitCost] = useState('0');
  const [iSupId, setISupId] = useState('');
  const [iDesc, setIDesc] = useState('');

  const openItemModal = (editing: InventoryItemRecord | null) => {
    setItemModal({ open: true, editing });
    if (editing) {
      setIName(editing.name); setICatId(editing.categoryId || ''); setISku(editing.sku);
      setIPurUnit(editing.purchaseUnit); setIBaseUnit(editing.baseUnit); setIConv(String(editing.conversionQty));
      setIOpenQty(String(editing.openingQty)); setIReorder(String(editing.reorderLevel));
      setIUnitCost(String(editing.unitCost)); setISupId(editing.supplierId || ''); setIDesc(editing.description);
    } else {
      setIName(''); setICatId(invCategories[0]?.id || ''); setISku('');
      setIPurUnit('pkt'); setIBaseUnit('g'); setIConv('500');
      setIOpenQty('0'); setIReorder('200'); setIUnitCost('0'); setISupId(''); setIDesc('');
    }
  };

  const handleSaveItem = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        id: itemModal.editing?.id,
        name: iName.trim(),
        categoryId: iCatId || null,
        sku: iSku.trim(),
        purchaseUnit: iPurUnit.trim() || iBaseUnit,
        baseUnit: iBaseUnit,
        conversionQty: Number(iConv) || 1,
        openingQty: Number(iOpenQty) || 0,
        reorderLevel: Number(iReorder) || 0,
        unitCost: Number(iUnitCost) || 0,
        supplierId: iSupId || null,
        description: iDesc.trim(),
        isAvailable: true,
      };
      if (itemModal.editing) {
        await unwrap(getPosApi().inventory.updateItem(payload));
        onNotify('success', 'Inventory item updated', payload.name);
      } else {
        await unwrap(getPosApi().inventory.createItem(payload));
        onNotify('success', 'Inventory item added', payload.name);
      }
      setItemModal({ open: false, editing: null });
      await loadAll();
    } catch (err) {
      onNotify('error', 'Failed to save item', err instanceof Error ? err.message : undefined);
    }
  };

  // Supplier form state
  const [sName, setSName] = useState('');
  const [sPhone, setSPhone] = useState('');
  const [sEmail, setSEmail] = useState('');
  const [sAddr, setSAddr] = useState('');
  const [sNotes, setSNotes] = useState('');

  const openSupModal = (editing: SupplierRecord | null) => {
    setSupModal({ open: true, editing });
    setSName(editing?.name || ''); setSPhone(editing?.phone || ''); setSEmail(editing?.email || '');
    setSAddr(editing?.address || ''); setSNotes(editing?.notes || '');
  };

  const handleSaveSupplier = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const payload = { id: supModal.editing?.id, name: sName.trim(), phone: sPhone.trim(), email: sEmail.trim(), address: sAddr.trim(), notes: sNotes.trim(), isActive: true };
      if (supModal.editing) await unwrap(getPosApi().inventory.updateSupplier(payload));
      else await unwrap(getPosApi().inventory.createSupplier(payload));
      onNotify('success', supModal.editing ? 'Supplier updated' : 'Supplier added', payload.name);
      setSupModal({ open: false, editing: null });
      await loadAll();
    } catch (err) {
      onNotify('error', 'Supplier save failed', err instanceof Error ? err.message : undefined);
    }
  };

  // Purchase form state (multi-item!)
  const [pSupId, setPSupId] = useState('');
  const [pSupName, setPSupName] = useState('');
  const [pSupPhone, setPSupPhone] = useState('');
  const [pDate, setPDate] = useState(todayStr());
  const [pInvoice, setPInvoice] = useState('');
  const [pNotes, setPNotes] = useState('');
  const [pLines, setPLines] = useState<Array<{ inventoryItemId: string; quantityPurchased: string; purchaseUnit: string; conversionQtyUsed: string; unitPurchasePrice: string }>>([]);

  const openPurchaseModal = (preselectItem?: InventoryItemRecord) => {
    setPSupId(''); setPSupName(''); setPSupPhone(''); setPDate(todayStr()); setPInvoice(''); setPNotes('');
    const first = preselectItem || activeItems[0];
    setPLines(first ? [{ inventoryItemId: first.id, quantityPurchased: '1', purchaseUnit: first.purchaseUnit, conversionQtyUsed: String(first.conversionQty), unitPurchasePrice: '' }] : []);
    setPurModalOpen(true);
  };

  const handleSavePurchase = async (e: FormEvent) => {
    e.preventDefault();
    try {
      if (!pSupName.trim()) throw new Error('Enter or select a supplier name.');
      const mapped = pLines.map((l) => ({
        inventoryItemId: l.inventoryItemId,
        quantityPurchased: Number(l.quantityPurchased),
        purchaseUnit: l.purchaseUnit,
        conversionQtyUsed: Number(l.conversionQtyUsed),
        unitPurchasePrice: Number(l.unitPurchasePrice),
      }));
      const saved = await unwrap(getPosApi().inventory.createPurchase({
        supplierId: pSupId || null,
        supplierName: pSupName.trim(),
        supplierPhone: pSupPhone.trim(),
        purchaseDate: pDate,
        invoiceNumber: pInvoice.trim(),
        notes: pNotes.trim(),
        items: mapped,
      }));
      onNotify('success', `Purchase ${saved.purchaseNumber} saved`, `Total: ${formatMoney(saved.totalAmount, currencySymbol)} added to stock.`);
      setPurModalOpen(false);
      await loadAll();
    } catch (err) {
      onNotify('error', 'Purchase failed', err instanceof Error ? err.message : undefined);
    }
  };

  // Manual Adjustment state
  const [aQty, setAQty] = useState('');
  const [aDir, setADir] = useState<'add' | 'deduct'>('add');
  const [aUnit, setAUnit] = useState<'base' | 'purchase'>('base');
  const [aReason, setAReason] = useState<StockAdjustmentReason>('stock_addition');
  const [aNotes, setANotes] = useState('');

  const handleAdjustStock = async (e: FormEvent) => {
    e.preventDefault();
    if (!adjModalItem) return;
    try {
      await unwrap(getPosApi().inventory.adjustStock({
        inventoryItemId: adjModalItem.id,
        quantity: Number(aQty),
        direction: aDir,
        unit: aUnit,
        reason: aReason,
        notes: aNotes.trim(),
        date: todayStr(),
      }));
      onNotify('success', 'Stock adjusted', `${adjModalItem.name} movement recorded.`);
      setAdjModalItem(null); setAQty(''); setANotes('');
      await loadAll();
    } catch (err) {
      onNotify('error', 'Adjustment failed', err instanceof Error ? err.message : undefined);
    }
  };

  // Add-on modal state
  const [adName, setAdName] = useState('');
  const [adPrice, setAdPrice] = useState('');
  const [adDesc, setAdDesc] = useState('');
  const [adAvail, setAdAvail] = useState(true);
  const [adIngs, setAdIngs] = useState<Array<{ inventoryItemId: string; quantity: string }>>([]);

  const openAddonModal = (editing: AddonRecord | null) => {
    setAddonModal({ open: true, editing });
    if (editing) {
      setAdName(editing.name); setAdPrice(String(editing.sellingPrice)); setAdDesc(editing.description); setAdAvail(editing.isAvailable);
      setAdIngs(editing.ingredients.map((i) => ({ inventoryItemId: i.inventoryItemId, quantity: String(i.quantity) })));
    } else {
      setAdName(''); setAdPrice(''); setAdDesc(''); setAdAvail(true);
      setAdIngs(activeItems[0] ? [{ inventoryItemId: activeItems[0].id, quantity: '30' }] : []);
    }
  };

  const handleSaveAddon = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        id: addonModal.editing?.id,
        name: adName.trim(),
        sellingPrice: Number(adPrice) || 0,
        description: adDesc.trim(),
        isAvailable: adAvail,
        ingredients: adIngs.filter((i) => i.inventoryItemId && Number(i.quantity) > 0).map((i) => ({ inventoryItemId: i.inventoryItemId, quantity: Number(i.quantity) })),
      };
      if (addonModal.editing) await unwrap(getPosApi().addons.update(payload));
      else await unwrap(getPosApi().addons.create(payload));
      onNotify('success', addonModal.editing ? 'Add-on updated' : 'Add-on created', payload.name);
      setAddonModal({ open: false, editing: null });
      await loadAll();
      await onAddonsUpdated();
    } catch (err) {
      onNotify('error', 'Add-on save failed', err instanceof Error ? err.message : undefined);
    }
  };

  // Wastage quick form state
  const [wItemId, setWItemId] = useState('');
  const [wQty, setWQty] = useState('');
  const [wUnit, setWUnit] = useState<'base' | 'purchase'>('base');
  const [wReason, setWReason] = useState<WastageReason>('spoilage');
  const [wDate, setWDate] = useState(todayStr());
  const [wNotes, setWNotes] = useState('');

  const handleSaveWastage = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const rec = await unwrap(getPosApi().inventory.createWastage({
        inventoryItemId: wItemId || activeItems[0]?.id || '',
        quantity: Number(wQty),
        unit: wUnit,
        reason: wReason,
        date: wDate,
        notes: wNotes.trim(),
      }));
      onNotify('warning', 'Wastage recorded', `Deducted ${rec.quantity} ${rec.baseUnit} (Loss: ${formatMoney(rec.estimatedLossCost, currencySymbol)})`);
      setWQty(''); setWNotes('');
      await loadAll();
    } catch (err) {
      onNotify('error', 'Wastage error', err instanceof Error ? err.message : undefined);
    }
  };

  const TABS: Array<{ id: InvTab; label: string; icon: typeof Boxes }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'items', label: 'Stock Items', icon: Boxes },
    { id: 'purchases', label: 'Purchases', icon: ShoppingCart },
    { id: 'suppliers', label: 'Suppliers', icon: Truck },
    { id: 'addons', label: 'Add-ons', icon: Sparkles },
    { id: 'wastage', label: 'Wastage & Loss', icon: Trash2 },
    { id: 'movements', label: 'Movements', icon: History },
  ];

  const totalWastageValue = wastageList.reduce((s, w) => s + w.estimatedLossCost, 0);

  return (
    <div className="p-5 lg:p-6 max-w-[1400px] mx-auto animate-fade-in space-y-5">
      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b pb-3" style={{ borderColor: 'var(--border-color)' }}>
        <div className="flex flex-wrap items-center gap-1.5">
          {TABS.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={tab === t.id ? 'btn-primary py-2 px-3 text-xs' : 'btn-secondary py-2 px-3 text-xs'}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={loadAll} className="btn-ghost py-1.5 px-2.5 text-xs">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button type="button" onClick={() => openPurchaseModal()} className="btn-primary py-2 px-3 text-xs">
            <Plus className="w-3.5 h-3.5" />
            Add Purchase
          </button>
        </div>
      </div>

      {/* DASHBOARD TAB */}
      {tab === 'dashboard' && dashboard && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-3">
            {[
              { label: 'Total Items', val: String(dashboard.totalItems) },
              { label: 'Stock Value', val: formatMoney(dashboard.totalStockValue, currencySymbol) },
              { label: 'Low Stock', val: String(dashboard.lowStockCount), warn: dashboard.lowStockCount > 0 },
              { label: 'Out of Stock', val: String(dashboard.outOfStockCount), err: dashboard.outOfStockCount > 0 },
              { label: "Today's Purchases", val: formatMoney(dashboard.todaysPurchasesTotal, currencySymbol) },
              { label: "Today's Consumption", val: formatMoney(dashboard.todaysConsumptionValue, currencySymbol) },
              { label: "Today's Wastage", val: formatMoney(dashboard.todaysWastageCost, currencySymbol), err: dashboard.todaysWastageCost > 0 },
            ].map((k) => (
              <div key={k.label} className="pos-card p-3.5">
                <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>{k.label}</div>
                <div
                  className="text-lg font-bold tabular-nums mt-1"
                  style={{ color: k.err ? 'var(--error-text)' : k.warn ? 'var(--warning-text)' : 'var(--text-primary)' }}
                >
                  {k.val}
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="pos-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                  <AlertTriangle className="w-4 h-4" style={{ color: 'var(--warning-text)' }} />
                  Low Stock &amp; Out of Stock Alerts
                </h3>
                <button type="button" onClick={() => setTab('items')} className="btn-ghost text-xs py-1">View All</button>
              </div>
              {dashboard.lowStockItems.length === 0 ? (
                <p className="text-xs py-4" style={{ color: 'var(--text-secondary)' }}>
                  {dashboard.totalItems === 0 ? 'Add your first inventory items to start tracking stock.' : 'All active items are above reorder levels.'}
                </p>
              ) : (
                <div className="space-y-2">
                  {dashboard.lowStockItems.map((it) => (
                    <div key={it.id} className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}>
                      <div>
                        <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>{it.name}</div>
                        <div className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                          Avail: {it.availableQty} {it.baseUnit} • Reorder: {it.reorderLevel} {it.baseUnit}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {stockBadge(it.status)}
                        <button type="button" onClick={() => openPurchaseModal(it)} className="btn-secondary py-1 px-2 text-[11px]">Restock</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pos-card p-5 space-y-3">
              <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Frequently Consumed Ingredients</h3>
              {dashboard.topConsumed.length === 0 ? (
                <p className="text-xs py-4" style={{ color: 'var(--text-secondary)' }}>Consumption appears automatically once orders with recipes are printed/completed.</p>
              ) : (
                <div className="space-y-2">
                  {dashboard.topConsumed.map((c) => (
                    <div key={c.inventoryItemId} className="flex items-center justify-between text-xs py-1.5 border-b last:border-b-0" style={{ borderColor: 'var(--border-color)' }}>
                      <span className="font-medium" style={{ color: 'var(--text-primary)' }}>{c.name}</span>
                      <span className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        {c.qtyConsumed} {c.baseUnit} • {formatMoney(c.estimatedCost, currencySymbol)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pos-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Recent Purchases</h3>
                <button type="button" onClick={() => setTab('purchases')} className="btn-ghost text-xs py-1">History</button>
              </div>
              {dashboard.recentPurchases.length === 0 ? (
                <p className="text-xs py-4" style={{ color: 'var(--text-secondary)' }}>No purchases recorded yet.</p>
              ) : (
                <div className="space-y-2">
                  {dashboard.recentPurchases.map((p) => (
                    <div key={p.id} className="flex items-center justify-between text-xs py-1.5 border-b last:border-b-0" style={{ borderColor: 'var(--border-color)' }}>
                      <div>
                        <span className="font-mono-num font-semibold">{p.purchaseNumber}</span>{' '}
                        <span style={{ color: 'var(--text-secondary)' }}>• {p.supplierName}</span>
                      </div>
                      <span className="font-semibold tabular-nums">{formatMoney(p.totalAmount, currencySymbol)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pos-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Recent Stock Movements</h3>
                <button type="button" onClick={() => setTab('movements')} className="btn-ghost text-xs py-1">Audit Log</button>
              </div>
              {dashboard.recentMovements.length === 0 ? (
                <p className="text-xs py-4" style={{ color: 'var(--text-secondary)' }}>No stock movements yet.</p>
              ) : (
                <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                  {dashboard.recentMovements.map((m) => (
                    <div key={m.id} className="flex items-center justify-between text-[11px] py-1 border-b last:border-b-0" style={{ borderColor: 'var(--border-color)' }}>
                      <div className="min-w-0 pr-2">
                        <span className="font-medium">{m.inventoryItemName}</span>{' '}
                        <span className="capitalize" style={{ color: 'var(--text-secondary)' }}>({m.movementType.replace(/_/g, ' ')})</span>
                      </div>
                      <span className="font-mono-num shrink-0" style={{ color: m.qtyAdded > 0 ? 'var(--success-text)' : m.qtyDeducted > 0 ? 'var(--error-text)' : 'var(--text-secondary)' }}>
                        {m.qtyAdded > 0 ? `+${m.qtyAdded}` : m.qtyDeducted > 0 ? `-${m.qtyDeducted}` : '0'} {m.baseUnit}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* STOCK ITEMS TAB */}
      {tab === 'items' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1">
              <div className="relative min-w-[220px] max-w-xs flex-1">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-secondary)' }} />
                <input type="text" className="pos-input pl-9 py-2 text-xs" placeholder="Search stock items or SKU..." value={itemSearch} onChange={(e) => setItemSearch(e.target.value)} />
              </div>
              <select className="pos-input w-auto py-2 text-xs" value={itemCatFilter} onChange={(e) => setItemCatFilter(e.target.value)}>
                <option value="all">All Categories</option>
                {invCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
                <input type="checkbox" checked={showArchivedItems} onChange={(e) => setShowArchivedItems(e.target.checked)} className="w-4 h-4 rounded accent-neutral-700" />
                Archived
              </label>
            </div>
            <button type="button" onClick={() => openItemModal(null)} className="btn-primary text-xs py-2 px-3">
              <Plus className="w-3.5 h-3.5" />
              Add Inventory Item
            </button>
          </div>

          <div className="pos-card overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b uppercase text-[11px]" style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}>
                  <th className="text-left px-3.5 py-3">Item Name</th>
                  <th className="text-left px-3.5 py-3">Category</th>
                  <th className="text-right px-3.5 py-3">On Hand / Avail</th>
                  <th className="text-left px-3.5 py-3">Unit</th>
                  <th className="text-right px-3.5 py-3">Reorder</th>
                  <th className="text-right px-3.5 py-3">Unit Cost</th>
                  <th className="text-right px-3.5 py-3">Stock Value</th>
                  <th className="text-left px-3.5 py-3">Status</th>
                  <th className="text-right px-3.5 py-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.length === 0 ? (
                  <tr><td colSpan={9} className="px-4 py-10 text-center" style={{ color: 'var(--text-secondary)' }}>No inventory items yet. Click &ldquo;Add Inventory Item&rdquo; to create raw materials, sauces, cheese, or packaging.</td></tr>
                ) : (
                  filteredItems.map((it) => (
                    <tr key={it.id} className="border-b last:border-b-0" style={{ borderColor: 'var(--border-color)', opacity: it.isArchived ? 0.6 : 1 }}>
                      <td className="px-3.5 py-3">
                        <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>{it.name}</div>
                        <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                          1 {it.purchaseUnit} = {it.conversionQty} {it.baseUnit}{it.sku ? ` • ${it.sku}` : ''}
                        </div>
                      </td>
                      <td className="px-3.5 py-3"><span className="badge-neutral">{it.categoryName}</span></td>
                      <td className="px-3.5 py-3 text-right font-mono-num">
                        <div className="font-semibold">{it.currentQty}</div>
                        {it.reservedQty > 0 && <div className="text-[10px]" style={{ color: 'var(--warning-text)' }}>Avail: {it.availableQty} (Res: {it.reservedQty})</div>}
                      </td>
                      <td className="px-3.5 py-3">{it.baseUnit}</td>
                      <td className="px-3.5 py-3 text-right font-mono-num">{it.reorderLevel}</td>
                      <td className="px-3.5 py-3 text-right font-mono-num">{currencySymbol} {it.unitCost.toFixed(2)}</td>
                      <td className="px-3.5 py-3 text-right font-semibold tabular-nums">{formatMoney(it.totalStockValue, currencySymbol)}</td>
                      <td className="px-3.5 py-3">{it.isArchived ? <span className="badge-neutral">Archived</span> : stockBadge(it.status)}</td>
                      <td className="px-3.5 py-3">
                        <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                          <button type="button" onClick={() => openPurchaseModal(it)} className="btn-secondary py-1 px-2 text-[11px]">+ Stock</button>
                          <button type="button" onClick={() => { setAdjModalItem(it); setADir('add'); setAReason('stock_addition'); setAUnit('base'); }} className="btn-ghost py-1 px-1.5" title="Adjust stock"><SlidersHorizontal className="w-3.5 h-3.5" /></button>
                          <button type="button" onClick={() => openItemModal(it)} className="btn-ghost py-1 px-1.5" title="Edit"><Pencil className="w-3.5 h-3.5" /></button>
                          <button
                            type="button"
                            onClick={async () => {
                              await unwrap(getPosApi().inventory.setItemArchived(it.id, !it.isArchived));
                              loadAll();
                            }}
                            className="btn-ghost py-1 px-1.5"
                            title={it.isArchived ? 'Restore' : 'Archive'}
                          >
                            {it.isArchived ? <RotateCcw className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* PURCHASES TAB */}
      {tab === 'purchases' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(['today', 'week', 'month', 'all'] as const).map((r) => (
                <button key={r} type="button" onClick={() => setPurRange(r)} className={purRange === r ? 'btn-primary py-1.5 px-3 text-xs capitalize' : 'btn-secondary py-1.5 px-3 text-xs capitalize'}>{r}</button>
              ))}
              <select className="pos-input w-auto py-1.5 text-xs" value={purSupplier} onChange={(e) => setPurSupplier(e.target.value)}>
                <option value="all">All Suppliers</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <input type="text" className="pos-input w-48 py-1.5 text-xs" placeholder="Search #PUR, supplier, item..." value={purSearch} onChange={(e) => setPurSearch(e.target.value)} />
            </div>
            <button type="button" onClick={() => openPurchaseModal()} className="btn-primary text-xs py-2 px-3">
              <Plus className="w-3.5 h-3.5" />
              Record Purchase
            </button>
          </div>

          <div className="pos-card overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b uppercase text-[11px]" style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}>
                  <th className="text-left px-3.5 py-3">Purchase ID</th>
                  <th className="text-left px-3.5 py-3">Date</th>
                  <th className="text-left px-3.5 py-3">Supplier</th>
                  <th className="text-left px-3.5 py-3">Phone</th>
                  <th className="text-left px-3.5 py-3">Items</th>
                  <th className="text-right px-3.5 py-3">Total Amount</th>
                  <th className="text-right px-3.5 py-3">Details</th>
                </tr>
              </thead>
              <tbody>
                {purchases.length === 0 ? (
                  <tr><td colSpan={7} className="px-4 py-10 text-center" style={{ color: 'var(--text-secondary)' }}>No purchase records found. Record supplier purchases to increase stock permanently.</td></tr>
                ) : (
                  purchases.map((p) => (
                    <tr key={p.id} className="border-b last:border-b-0" style={{ borderColor: 'var(--border-color)' }}>
                      <td className="px-3.5 py-3 font-mono-num font-semibold">{p.purchaseNumber}</td>
                      <td className="px-3.5 py-3">{p.purchaseDate}</td>
                      <td className="px-3.5 py-3 font-medium">{p.supplierName}</td>
                      <td className="px-3.5 py-3 font-mono-num" style={{ color: 'var(--text-secondary)' }}>{p.supplierPhone || '—'}</td>
                      <td className="px-3.5 py-3 max-w-[260px] truncate" style={{ color: 'var(--text-secondary)' }}>
                        {p.items.map((i) => `${i.quantityPurchased} ${i.purchaseUnit} ${i.itemNameSnapshot}`).join(', ')}
                      </td>
                      <td className="px-3.5 py-3 text-right font-semibold tabular-nums">{formatMoney(p.totalAmount, currencySymbol)}</td>
                      <td className="px-3.5 py-3 text-right">
                        <button type="button" onClick={() => setPurDetail(p)} className="btn-ghost py-1 px-2 text-xs">View</button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUPPLIERS TAB */}
      {tab === 'suppliers' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button type="button" onClick={() => openSupModal(null)} className="btn-primary text-xs py-2 px-3">
              <Plus className="w-3.5 h-3.5" />
              Add Supplier
            </button>
          </div>
          <div className="pos-card overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b uppercase text-[11px]" style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}>
                  <th className="text-left px-3.5 py-3">Supplier Name</th>
                  <th className="text-left px-3.5 py-3">Phone</th>
                  <th className="text-right px-3.5 py-3">Purchase Records</th>
                  <th className="text-right px-3.5 py-3">Total Purchased</th>
                  <th className="text-left px-3.5 py-3">Last Purchase</th>
                  <th className="text-left px-3.5 py-3">Status</th>
                  <th className="text-right px-3.5 py-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {suppliers.length === 0 ? (
                  <tr><td colSpan={7} className="px-4 py-10 text-center" style={{ color: 'var(--text-secondary)' }}>No suppliers added yet.</td></tr>
                ) : (
                  suppliers.map((s) => (
                    <tr key={s.id} className="border-b last:border-b-0" style={{ borderColor: 'var(--border-color)', opacity: s.isArchived ? 0.6 : 1 }}>
                      <td className="px-3.5 py-3 font-semibold">{s.name}</td>
                      <td className="px-3.5 py-3 font-mono-num">{s.phone || '—'}</td>
                      <td className="px-3.5 py-3 text-right tabular-nums">{s.totalPurchases}</td>
                      <td className="px-3.5 py-3 text-right font-semibold tabular-nums">{formatMoney(s.totalSpent, currencySymbol)}</td>
                      <td className="px-3.5 py-3">{s.lastPurchaseDate || 'Never'}</td>
                      <td className="px-3.5 py-3">{s.isArchived ? <span className="badge-neutral">Archived</span> : <span className="badge-success">Active</span>}</td>
                      <td className="px-3.5 py-3 text-right">
                        <button type="button" onClick={() => openSupModal(s)} className="btn-ghost py-1 px-2 text-xs">Edit</button>
                        <button type="button" onClick={async () => { await unwrap(getPosApi().inventory.setSupplierArchived(s.id, !s.isArchived)); loadAll(); }} className="btn-ghost py-1 px-2 text-xs">{s.isArchived ? 'Restore' : 'Archive'}</button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ADD-ONS TAB */}
      {tab === 'addons' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Create extra toppings &amp; modifiers (e.g. Extra Cheese, Extra Chicken, Extra Ketchup) mapped to real inventory items.
            </p>
            <button type="button" onClick={() => openAddonModal(null)} className="btn-primary text-xs py-2 px-3">
              <Plus className="w-3.5 h-3.5" />
              Create Add-on
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {addons.length === 0 ? (
              <div className="pos-card p-10 text-center col-span-full text-xs" style={{ color: 'var(--text-secondary)' }}>
                No add-ons configured yet. Add inventory items first, then create Extra Cheese, Extra Sauce, etc.
              </div>
            ) : (
              addons.map((a) => (
                <div key={a.id} className="pos-card p-4 space-y-2.5" style={{ opacity: a.isArchived ? 0.6 : 1 }}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold">{a.name}</h3>
                      <div className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                        {a.ingredients.length > 0
                          ? a.ingredients.map((i) => `${i.quantity}${i.baseUnit} ${i.inventoryItemName}`).join(', ')
                          : 'No ingredient mapped'}
                      </div>
                    </div>
                    <span className="text-sm font-bold tabular-nums">{formatMoney(a.sellingPrice, currencySymbol)}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-[11px] pt-2 border-t tabular-nums" style={{ borderColor: 'var(--border-color)' }}>
                    <div><div style={{ color: 'var(--text-secondary)' }}>Cost</div><div className="font-semibold">{formatMoney(a.costPrice, currencySymbol)}</div></div>
                    <div><div style={{ color: 'var(--text-secondary)' }}>Profit</div><div className="font-semibold" style={{ color: 'var(--success-text)' }}>{formatMoney(a.estimatedProfit, currencySymbol)}</div></div>
                    <div><div style={{ color: 'var(--text-secondary)' }}>Margin</div><div className="font-semibold" style={{ color: 'var(--success-text)' }}>{a.marginPercent.toFixed(1)}%</div></div>
                  </div>
                  <div className="flex justify-end gap-1.5 pt-1">
                    <button type="button" onClick={() => openAddonModal(a)} className="btn-secondary py-1 px-2.5 text-xs">Edit</button>
                    <button
                      type="button"
                      onClick={async () => {
                        await unwrap(getPosApi().addons.setArchived(a.id, !a.isArchived));
                        await loadAll();
                        await onAddonsUpdated();
                      }}
                      className="btn-ghost py-1 px-2 text-xs"
                    >
                      {a.isArchived ? 'Restore' : 'Archive'}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* WASTAGE & LOSS TAB */}
      {tab === 'wastage' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleSaveWastage} className="pos-card p-5 space-y-3.5 h-fit">
            <h3 className="text-sm font-semibold">Record Wastage / Stock Loss</h3>
            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Inventory Item</label>
              <select className="pos-input text-xs" value={wItemId || activeItems[0]?.id || ''} onChange={(e) => setWItemId(e.target.value)} required>
                {activeItems.map((it) => <option key={it.id} value={it.id}>{it.name} (Avail: {it.availableQty} {it.baseUnit})</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Quantity</label>
                <input type="number" step="any" min="0.001" className="pos-input text-xs tabular-nums" value={wQty} onChange={(e) => setWQty(e.target.value)} required />
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Unit</label>
                <select className="pos-input text-xs" value={wUnit} onChange={(e) => setWUnit(e.target.value as 'base' | 'purchase')}>
                  <option value="base">Base Unit</option>
                  <option value="purchase">Purchase Unit</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Reason</label>
                <select className="pos-input text-xs" value={wReason} onChange={(e) => setWReason(e.target.value as WastageReason)}>
                  {WASTAGE_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Date</label>
                <input type="date" className="pos-input text-xs" value={wDate} onChange={(e) => setWDate(e.target.value)} required />
              </div>
            </div>
            <input type="text" className="pos-input text-xs" placeholder="Notes (optional)" value={wNotes} onChange={(e) => setWNotes(e.target.value)} />
            <button type="submit" disabled={activeItems.length === 0} className="btn-danger w-full text-xs">Deduct &amp; Record Loss</button>
          </form>

          <div className="lg:col-span-2 pos-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Wastage &amp; Loss Records</h3>
              <span className="badge-error tabular-nums">Total Loss: {formatMoney(totalWastageValue, currencySymbol)}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b uppercase text-[11px]" style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}>
                    <th className="text-left px-3 py-2">Date</th>
                    <th className="text-left px-3 py-2">Item</th>
                    <th className="text-left px-3 py-2">Reason</th>
                    <th className="text-right px-3 py-2">Qty</th>
                    <th className="text-right px-3 py-2">Est. Loss Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {wastageList.length === 0 ? (
                    <tr><td colSpan={5} className="px-3 py-8 text-center" style={{ color: 'var(--text-secondary)' }}>No wastage recorded.</td></tr>
                  ) : (
                    wastageList.map((w) => (
                      <tr key={w.id} className="border-b last:border-b-0" style={{ borderColor: 'var(--border-color)' }}>
                        <td className="px-3 py-2">{w.date}</td>
                        <td className="px-3 py-2 font-medium">{w.inventoryItemName}</td>
                        <td className="px-3 py-2 capitalize">{w.reason.replace('_', ' ')}</td>
                        <td className="px-3 py-2 text-right font-mono-num">{w.quantity} {w.baseUnit}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums" style={{ color: 'var(--error-text)' }}>{formatMoney(w.estimatedLossCost, currencySymbol)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* MOVEMENTS AUDIT LOG TAB */}
      {tab === 'movements' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <select className="pos-input w-auto py-1.5 text-xs" value={movItemFilter} onChange={(e) => setMovItemFilter(e.target.value)}>
              <option value="all">All Inventory Items</option>
              {items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}
            </select>
            <select className="pos-input w-auto py-1.5 text-xs" value={movTypeFilter} onChange={(e) => setMovTypeFilter(e.target.value as MovementType | 'all')}>
              <option value="all">All Movement Types</option>
              <option value="purchase">Purchase</option>
              <option value="opening_stock">Opening Stock</option>
              <option value="manual_addition">Manual Addition</option>
              <option value="recipe_consumption">Recipe Consumption</option>
              <option value="addon_consumption">Add-on Consumption</option>
              <option value="reservation">Reservation</option>
              <option value="reservation_release">Reservation Release</option>
              <option value="reversal">Reversal</option>
              <option value="wastage">Wastage</option>
              <option value="damage">Damage</option>
              <option value="expired">Expired</option>
              <option value="return">Return</option>
              <option value="correction">Correction</option>
            </select>
          </div>
          <div className="pos-card overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b uppercase text-[11px]" style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}>
                  <th className="text-left px-3 py-2.5">Time</th>
                  <th className="text-left px-3 py-2.5">Item</th>
                  <th className="text-left px-3 py-2.5">Type</th>
                  <th className="text-right px-3 py-2.5">Prev</th>
                  <th className="text-right px-3 py-2.5">Change</th>
                  <th className="text-right px-3 py-2.5">New</th>
                  <th className="text-left px-3 py-2.5">Ref / Notes</th>
                </tr>
              </thead>
              <tbody>
                {movements.length === 0 ? (
                  <tr><td colSpan={7} className="px-4 py-10 text-center" style={{ color: 'var(--text-secondary)' }}>No stock movements logged.</td></tr>
                ) : (
                  movements.map((m) => (
                    <tr key={m.id} className="border-b last:border-b-0" style={{ borderColor: 'var(--border-color)' }}>
                      <td className="px-3 py-2.5 whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>{formatDateTime(m.createdAt)}</td>
                      <td className="px-3 py-2.5 font-medium">{m.inventoryItemName}</td>
                      <td className="px-3 py-2.5 capitalize"><span className="badge-neutral">{m.movementType.replace(/_/g, ' ')}</span></td>
                      <td className="px-3 py-2.5 text-right font-mono-num">{m.prevQty} {m.baseUnit}</td>
                      <td className="px-3 py-2.5 text-right font-mono-num font-semibold" style={{ color: m.qtyAdded > 0 ? 'var(--success-text)' : m.qtyDeducted > 0 ? 'var(--error-text)' : 'var(--text-secondary)' }}>
                        {m.qtyAdded > 0 ? `+${m.qtyAdded}` : m.qtyDeducted > 0 ? `-${m.qtyDeducted}` : '0'} {m.baseUnit}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num font-semibold">{m.newQty} {m.baseUnit}</td>
                      <td className="px-3 py-2.5 max-w-[260px] truncate" style={{ color: 'var(--text-secondary)' }}>
                        {m.orderNumber || m.purchaseNumber ? `${m.orderNumber || m.purchaseNumber} • ` : ''}{m.notes}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ADD / EDIT INVENTORY ITEM MODAL */}
      {itemModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: 'rgba(0,0,0,0.58)' }}>
          <div className="pos-card w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 animate-dialog-in">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold">{itemModal.editing ? 'Edit Inventory Item' : 'Add Inventory Item'}</h2>
              <button type="button" onClick={() => setItemModal({ open: false, editing: null })} className="btn-ghost p-1.5"><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleSaveItem} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Item Name *</label>
                  <input type="text" className="pos-input" placeholder="e.g. Ketchup, Cheese, Burger Bun" value={iName} onChange={(e) => setIName(e.target.value)} required />
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Category</label>
                  <select className="pos-input" value={iCatId} onChange={(e) => setICatId(e.target.value)}>
                    <option value="">Uncategorized</option>
                    {invCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Purchase Unit *</label>
                  <input type="text" className="pos-input" placeholder="pkt, box, kg" value={iPurUnit} onChange={(e) => setIPurUnit(e.target.value)} required />
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Base Unit *</label>
                  <select className="pos-input" value={iBaseUnit} onChange={(e) => setIBaseUnit(e.target.value as BaseUnit)}>
                    {BASE_UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>1 {iPurUnit || 'unit'} = ? {iBaseUnit}</label>
                  <input type="number" step="any" min="0.001" className="pos-input tabular-nums" value={iConv} onChange={(e) => setIConv(e.target.value)} required />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                {!itemModal.editing && (
                  <div>
                    <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Opening Qty ({iBaseUnit})</label>
                    <input type="number" step="any" min="0" className="pos-input tabular-nums" value={iOpenQty} onChange={(e) => setIOpenQty(e.target.value)} />
                  </div>
                )}
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Reorder Level ({iBaseUnit})</label>
                  <input type="number" step="any" min="0" className="pos-input tabular-nums" value={iReorder} onChange={(e) => setIReorder(e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Cost / 1 {iBaseUnit} ({currencySymbol})</label>
                  <input type="number" step="any" min="0" className="pos-input tabular-nums" value={iUnitCost} onChange={(e) => setIUnitCost(e.target.value)} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>SKU / Code (Optional)</label>
                  <input type="text" className="pos-input" value={iSku} onChange={(e) => setISku(e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Default Supplier (Optional)</label>
                  <select className="pos-input" value={iSupId} onChange={(e) => setISupId(e.target.value)}>
                    <option value="">None</option>
                    {activeSuppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
              </div>
              <textarea rows={2} className="pos-input resize-none" placeholder="Description / notes (optional)" value={iDesc} onChange={(e) => setIDesc(e.target.value)} />
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setItemModal({ open: false, editing: null })} className="btn-secondary">Cancel</button>
                <button type="submit" className="btn-primary">{itemModal.editing ? 'Save Changes' : 'Create Item'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RECORD PURCHASE MODAL */}
      {purModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: 'rgba(0,0,0,0.58)' }}>
          <div className="pos-card w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 animate-dialog-in">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-lg font-semibold">Record Supplier Purchase</h2>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>Converted base quantities are added to inventory immediately and logged permanently.</p>
              </div>
              <button type="button" onClick={() => setPurModalOpen(false)} className="btn-ghost p-1.5"><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleSavePurchase} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Select Supplier</label>
                  <select
                    className="pos-input text-xs"
                    value={pSupId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setPSupId(id);
                      const found = suppliers.find((s) => s.id === id);
                      if (found) { setPSupName(found.name); setPSupPhone(found.phone); }
                    }}
                  >
                    <option value="">-- Enter Manually --</option>
                    {activeSuppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Supplier Name *</label>
                  <input type="text" className="pos-input text-xs" placeholder="e.g. ABC Supplier" value={pSupName} onChange={(e) => setPSupName(e.target.value)} required />
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Supplier Phone</label>
                  <input type="text" className="pos-input text-xs font-mono-num" placeholder="03XX-XXXXXXX" value={pSupPhone} onChange={(e) => setPSupPhone(e.target.value)} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Purchase Date *</label>
                  <input type="date" className="pos-input text-xs" value={pDate} onChange={(e) => setPDate(e.target.value)} required />
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Invoice / Ref # (Optional)</label>
                  <input type="text" className="pos-input text-xs" value={pInvoice} onChange={(e) => setPInvoice(e.target.value)} />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">Purchased Items</span>
                  <button
                    type="button"
                    onClick={() => {
                      const f = activeItems[0];
                      if (!f) return;
                      setPLines((prev) => [...prev, { inventoryItemId: f.id, quantityPurchased: '1', purchaseUnit: f.purchaseUnit, conversionQtyUsed: String(f.conversionQty), unitPurchasePrice: '' }]);
                    }}
                    className="btn-secondary py-1 px-2.5 text-xs"
                  >
                    + Add Line
                  </button>
                </div>
                {pLines.map((line, idx) => {
                  const inv = items.find((i) => i.id === line.inventoryItemId);
                  const addedBase = (Number(line.quantityPurchased) || 0) * (Number(line.conversionQtyUsed) || 1);
                  return (
                    <div key={idx} className="p-3 rounded-lg border space-y-2" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}>
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                        <select
                          className="pos-input text-xs sm:col-span-2"
                          value={line.inventoryItemId}
                          onChange={(e) => {
                            const next = [...pLines];
                            const found = items.find((i) => i.id === e.target.value);
                            next[idx] = { ...next[idx], inventoryItemId: e.target.value, purchaseUnit: found?.purchaseUnit || 'unit', conversionQtyUsed: String(found?.conversionQty || 1) };
                            setPLines(next);
                          }}
                        >
                          {activeItems.map((it) => <option key={it.id} value={it.id}>{it.name} ({it.baseUnit})</option>)}
                        </select>
                        <input type="number" step="any" min="0.01" className="pos-input text-xs tabular-nums" placeholder={`Qty (${line.purchaseUnit})`} value={line.quantityPurchased} onChange={(e) => { const next = [...pLines]; next[idx].quantityPurchased = e.target.value; setPLines(next); }} required />
                        <input type="number" step="any" min="0" className="pos-input text-xs tabular-nums" placeholder={`Price / ${line.purchaseUnit}`} value={line.unitPurchasePrice} onChange={(e) => { const next = [...pLines]; next[idx].unitPurchasePrice = e.target.value; setPLines(next); }} required />
                      </div>
                      <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                        <span>Adds <strong>{addedBase} {inv?.baseUnit || ''}</strong> to inventory (1 {line.purchaseUnit} = {line.conversionQtyUsed} {inv?.baseUnit || ''})</span>
                        {pLines.length > 1 && <button type="button" onClick={() => setPLines((p) => p.filter((_, i) => i !== idx))} className="underline cursor-pointer">Remove</button>}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-between px-4 py-2.5 rounded-lg border text-sm font-bold tabular-nums" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}>
                <span>Total Purchase Amount</span>
                <span>{formatMoney(pLines.reduce((s, l) => s + (Number(l.quantityPurchased) || 0) * (Number(l.unitPurchasePrice) || 0), 0), currencySymbol)}</span>
              </div>

              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setPurModalOpen(false)} className="btn-secondary">Cancel</button>
                <button type="submit" disabled={activeItems.length === 0} className="btn-primary">Save Purchase &amp; Add Stock</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SUPPLIER MODAL */}
      {supModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: 'rgba(0,0,0,0.58)' }}>
          <div className="pos-card w-full max-w-md p-6 animate-dialog-in">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold">{supModal.editing ? 'Edit Supplier' : 'Add Supplier'}</h2>
              <button type="button" onClick={() => setSupModal({ open: false, editing: null })} className="btn-ghost p-1.5"><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleSaveSupplier} className="space-y-3">
              <input type="text" className="pos-input" placeholder="Supplier Name *" value={sName} onChange={(e) => setSName(e.target.value)} required />
              <input type="text" className="pos-input font-mono-num" placeholder="Phone Number" value={sPhone} onChange={(e) => setSPhone(e.target.value)} />
              <input type="email" className="pos-input" placeholder="Email (optional)" value={sEmail} onChange={(e) => setSEmail(e.target.value)} />
              <input type="text" className="pos-input" placeholder="Address (optional)" value={sAddr} onChange={(e) => setSAddr(e.target.value)} />
              <textarea rows={2} className="pos-input resize-none" placeholder="Notes (optional)" value={sNotes} onChange={(e) => setSNotes(e.target.value)} />
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setSupModal({ open: false, editing: null })} className="btn-secondary">Cancel</button>
                <button type="submit" className="btn-primary">Save Supplier</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MANUAL ADJUSTMENT MODAL */}
      {adjModalItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: 'rgba(0,0,0,0.58)' }}>
          <div className="pos-card w-full max-w-md p-6 animate-dialog-in">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-semibold">Adjust Stock: {adjModalItem.name}</h2>
                <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Current: {adjModalItem.currentQty} {adjModalItem.baseUnit} (Avail: {adjModalItem.availableQty})</p>
              </div>
              <button type="button" onClick={() => setAdjModalItem(null)} className="btn-ghost p-1.5"><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleAdjustStock} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => { setADir('add'); setAReason('stock_addition'); }} className={aDir === 'add' ? 'btn-primary text-xs' : 'btn-secondary text-xs'}>+ Add Stock</button>
                <button type="button" onClick={() => { setADir('deduct'); setAReason('wastage'); }} className={aDir === 'deduct' ? 'btn-danger text-xs' : 'btn-secondary text-xs'}>− Deduct Stock</button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input type="number" step="any" min="0.001" className="pos-input text-xs tabular-nums" placeholder="Quantity" value={aQty} onChange={(e) => setAQty(e.target.value)} required />
                <select className="pos-input text-xs" value={aUnit} onChange={(e) => setAUnit(e.target.value as 'base' | 'purchase')}>
                  <option value="base">{adjModalItem.baseUnit}</option>
                  <option value="purchase">{adjModalItem.purchaseUnit} (×{adjModalItem.conversionQty})</option>
                </select>
              </div>
              <select className="pos-input text-xs" value={aReason} onChange={(e) => setAReason(e.target.value as StockAdjustmentReason)}>
                <option value="stock_addition">Stock Addition</option>
                <option value="stock_correction">Stock Correction</option>
                <option value="opening_stock">Opening Stock</option>
                <option value="return">Return</option>
                <option value="wastage">Wastage</option>
                <option value="damage">Damage</option>
                <option value="expired">Expired Material</option>
                <option value="other">Other</option>
              </select>
              <input type="text" className="pos-input text-xs" placeholder="Reason / notes" value={aNotes} onChange={(e) => setANotes(e.target.value)} />
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setAdjModalItem(null)} className="btn-secondary">Cancel</button>
                <button type="submit" className="btn-primary">Apply Adjustment</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ADD-ON MODAL */}
      {addonModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: 'rgba(0,0,0,0.58)' }}>
          <div className="pos-card w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 animate-dialog-in">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold">{addonModal.editing ? 'Edit Add-on' : 'Create Add-on / Topping'}</h2>
              <button type="button" onClick={() => setAddonModal({ open: false, editing: null })} className="btn-ghost p-1.5"><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleSaveAddon} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input type="text" className="pos-input" placeholder="e.g. Extra Cheese *" value={adName} onChange={(e) => setAdName(e.target.value)} required />
                <input type="number" step="any" min="0" className="pos-input tabular-nums" placeholder={`Selling Price (${currencySymbol}) *`} value={adPrice} onChange={(e) => setAdPrice(e.target.value)} required />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>Mapped Inventory Consumption</span>
                  <button type="button" onClick={() => activeItems[0] && setAdIngs((p) => [...p, { inventoryItemId: activeItems[0].id, quantity: '15' }])} className="btn-secondary py-1 px-2 text-xs">+ Ingredient</button>
                </div>
                {adIngs.map((row, idx) => {
                  const inv = items.find((i) => i.id === row.inventoryItemId);
                  return (
                    <div key={idx} className="flex items-center gap-2">
                      <select className="pos-input text-xs flex-1" value={row.inventoryItemId} onChange={(e) => { const n = [...adIngs]; n[idx].inventoryItemId = e.target.value; setAdIngs(n); }}>
                        {activeItems.map((it) => <option key={it.id} value={it.id}>{it.name} ({it.baseUnit})</option>)}
                      </select>
                      <input type="number" step="any" min="0.01" className="pos-input text-xs w-24 tabular-nums" placeholder={inv?.baseUnit || 'qty'} value={row.quantity} onChange={(e) => { const n = [...adIngs]; n[idx].quantity = e.target.value; setAdIngs(n); }} />
                      <button type="button" onClick={() => setAdIngs((p) => p.filter((_, i) => i !== idx))} className="btn-ghost p-1.5"><X className="w-3.5 h-3.5" /></button>
                    </div>
                  );
                })}
              </div>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input type="checkbox" checked={adAvail} onChange={(e) => setAdAvail(e.target.checked)} className="w-4 h-4 rounded accent-neutral-700" />
                Available for ordering
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setAddonModal({ open: false, editing: null })} className="btn-secondary">Cancel</button>
                <button type="submit" className="btn-primary">Save Add-on</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PURCHASE DETAILS MODAL */}
      {purDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: 'rgba(0,0,0,0.58)' }}>
          <div className="pos-card w-full max-w-lg p-6 animate-dialog-in space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold font-mono-num">{purDetail.purchaseNumber}</h2>
                <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>{purDetail.purchaseDate} • {purDetail.supplierName} {purDetail.supplierPhone}</p>
              </div>
              <button type="button" onClick={() => setPurDetail(null)} className="btn-ghost p-1.5"><X className="w-4 h-4" /></button>
            </div>
            <div className="space-y-2 text-xs">
              {purDetail.items.map((i) => (
                <div key={i.id} className="flex justify-between py-2 border-b" style={{ borderColor: 'var(--border-color)' }}>
                  <div>
                    <div className="font-semibold">{i.itemNameSnapshot}</div>
                    <div style={{ color: 'var(--text-secondary)' }}>{i.quantityPurchased} {i.purchaseUnit} → +{i.addedBaseQty} {i.baseUnit}</div>
                  </div>
                  <span className="font-semibold tabular-nums">{formatMoney(i.lineTotal, currencySymbol)}</span>
                </div>
              ))}
              <div className="flex justify-between text-sm font-bold pt-2">
                <span>Total Purchase</span>
                <span>{formatMoney(purDetail.totalAmount, currencySymbol)}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
