import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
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
  ArrowUpRight,
  ArrowDownRight,
  ArrowRight,
  CheckCircle2,
  PackageOpen,
  DollarSign,
  TrendingDown,
  Phone,
  Eye,
  Calendar,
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
  StockStatus,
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

const MOVEMENT_LABELS: Record<MovementType, string> = {
  purchase: 'Purchase',
  opening_stock: 'Opening Stock',
  manual_addition: 'Manual Add',
  recipe_consumption: 'Recipe Used',
  addon_consumption: 'Add-on Used',
  reservation: 'Reserved',
  reservation_release: 'Unreserved',
  reversal: 'Order Reversal',
  wastage: 'Wastage',
  damage: 'Damage',
  expired: 'Expired',
  return: 'Return',
  correction: 'Correction',
};

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function stockBadge(status: InventoryItemRecord['status']) {
  if (status === 'out_of_stock') return <span className="badge-error">Out of Stock</span>;
  if (status === 'low_stock') return <span className="badge-warning">Low Stock</span>;
  return <span className="badge-success">In Stock</span>;
}

function StockMeter({ available, reorder }: { available: number; reorder: number }) {
  const max = Math.max(reorder * 2.5, available, 1);
  const pct = Math.min(100, Math.max(0, (available / max) * 100));
  const color =
    available <= 0 ? 'var(--error-text)' : available <= reorder ? 'var(--warning-text)' : 'var(--success-text)';
  return (
    <div
      className="h-1.5 w-full rounded-full overflow-hidden mt-1"
      style={{ backgroundColor: 'var(--bg-surface)' }}
    >
      <div
        className="h-full rounded-full transition-all duration-300"
        style={{ width: `${pct}%`, backgroundColor: color }}
      />
    </div>
  );
}

function ModalShell({
  title,
  subtitle,
  maxWidth = 'max-w-lg',
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  maxWidth?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-[2px] animate-fade-in"
      style={{ backgroundColor: 'rgba(0,0,0,0.58)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`pos-card w-full ${maxWidth} max-h-[90vh] flex flex-col overflow-hidden animate-dialog-in`}
        style={{ boxShadow: '0 20px 50px rgba(0,0,0,0.45)' }}
      >
        <div
          className="px-6 py-4 border-b flex items-start justify-between gap-3 shrink-0"
          style={{ borderColor: 'var(--border-color)' }}
        >
          <div className="min-w-0">
            <h2 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
              {title}
            </h2>
            {subtitle && (
              <p className="text-xs mt-0.5 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost p-1.5 -mr-1.5 shrink-0"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6 overflow-y-auto flex-1">{children}</div>
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label className="block text-[11px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
        {label}
      </label>
      {children}
      {hint && (
        <div className="text-[10px] mt-1" style={{ color: 'var(--text-secondary)' }}>
          {hint}
        </div>
      )}
    </div>
  );
}

function ErrorBox({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div
      className="text-xs px-3 py-2.5 rounded-lg border flex items-start gap-2"
      style={{
        backgroundColor: 'var(--error-bg)',
        color: 'var(--error-text)',
        borderColor: 'var(--error-border)',
      }}
    >
      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
      <span>{message}</span>
    </div>
  );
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
  const [itemStatusFilter, setItemStatusFilter] = useState<StockStatus | 'attention' | 'all'>('all');
  const [showArchivedItems, setShowArchivedItems] = useState(false);

  const [purRange, setPurRange] = useState<PurchaseFilter['range']>('all');
  const [purStart, setPurStart] = useState(todayStr());
  const [purEnd, setPurEnd] = useState(todayStr());
  const [purSupplier, setPurSupplier] = useState('all');
  const [purSearch, setPurSearch] = useState('');
  const [purSearchDebounced, setPurSearchDebounced] = useState('');

  useEffect(() => {
    const t = window.setTimeout(() => setPurSearchDebounced(purSearch), 220);
    return () => window.clearTimeout(t);
  }, [purSearch]);

  const [supSearch, setSupSearch] = useState('');
  const [addonSearch, setAddonSearch] = useState('');
  const [wastageFrom, setWastageFrom] = useState('');
  const [wastageTo, setWastageTo] = useState('');

  const [movItemFilter, setMovItemFilter] = useState('all');
  const [movTypeFilter, setMovTypeFilter] = useState<MovementType | 'all'>('all');

  // Modals & Inline Errors
  const [itemModal, setItemModal] = useState<{ open: boolean; editing: InventoryItemRecord | null }>({ open: false, editing: null });
  const [supModal, setSupModal] = useState<{ open: boolean; editing: SupplierRecord | null }>({ open: false, editing: null });
  const [purModalOpen, setPurModalOpen] = useState(false);
  const [adjModalItem, setAdjModalItem] = useState<InventoryItemRecord | null>(null);
  const [addonModal, setAddonModal] = useState<{ open: boolean; editing: AddonRecord | null }>({ open: false, editing: null });
  const [purDetail, setPurDetail] = useState<PurchaseRecord | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      setLoading(true);
      const api = getPosApi();
      const [dash, cats, invItems, sups, purs, adns, wst, movs] = await Promise.all([
        unwrap(api.inventory.dashboard()),
        unwrap(api.inventory.listCategories()),
        unwrap(api.inventory.listItems({ includeArchived: true })),
        unwrap(api.inventory.listSuppliers(true)),
        unwrap(
          api.inventory.listPurchases({
            range: purRange,
            startDate: purRange === 'custom' ? purStart : undefined,
            endDate: purRange === 'custom' ? purEnd : undefined,
            supplierId: purSupplier,
            search: purSearchDebounced,
          })
        ),
        unwrap(api.addons.list(true)),
        unwrap(api.inventory.listWastage(wastageFrom || undefined, wastageTo || undefined)),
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
  }, [purRange, purStart, purEnd, purSupplier, purSearchDebounced, wastageFrom, wastageTo, movItemFilter, movTypeFilter, onNotify]);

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
      if (itemStatusFilter === 'attention') {
        if (i.status === 'in_stock') return false;
      } else if (itemStatusFilter !== 'all' && i.status !== itemStatusFilter) {
        return false;
      }
      if (q && !i.name.toLowerCase().includes(q) && !i.sku.toLowerCase().includes(q) && !i.categoryName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, itemSearch, itemCatFilter, itemStatusFilter, showArchivedItems]);

  const hasItemFilters = itemSearch.trim() !== '' || itemCatFilter !== 'all' || itemStatusFilter !== 'all' || showArchivedItems;

  const filteredSuppliers = useMemo(() => {
    const q = supSearch.trim().toLowerCase();
    if (!q) return suppliers;
    return suppliers.filter(
      (s) => s.name.toLowerCase().includes(q) || s.phone.toLowerCase().includes(q) || s.address.toLowerCase().includes(q)
    );
  }, [suppliers, supSearch]);

  const filteredAddons = useMemo(() => {
    const q = addonSearch.trim().toLowerCase();
    if (!q) return addons;
    return addons.filter((a) => a.name.toLowerCase().includes(q) || a.description.toLowerCase().includes(q));
  }, [addons, addonSearch]);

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
    setModalError(null);
    setItemModal({ open: true, editing });
    if (editing) {
      setIName(editing.name); setICatId(editing.categoryId || ''); setISku(editing.sku);
      setIPurUnit(editing.purchaseUnit); setIBaseUnit(editing.baseUnit); setIConv(String(editing.conversionQty));
      setIOpenQty(String(editing.openingQty)); setIReorder(String(editing.reorderLevel));
      setIUnitCost(String(editing.unitCost)); setISupId(editing.supplierId || ''); setIDesc(editing.description);
    } else {
      setIName(''); setICatId(invCategories[0]?.id || ''); setISku('');
      setIPurUnit('pkt'); setIBaseUnit('g'); setIConv('500');
      setIOpenQty('0'); setIReorder('200'); setIUnitCost('0'); setISupId(activeSuppliers[0]?.id || ''); setIDesc('');
    }
  };

  const handleSaveItem = async (e: FormEvent) => {
    e.preventDefault();
    setModalError(null);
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
      setModalError(err instanceof Error ? err.message : 'Failed to save item.');
    }
  };

  // Supplier form state
  const [sName, setSName] = useState('');
  const [sPhone, setSPhone] = useState('');
  const [sEmail, setSEmail] = useState('');
  const [sAddr, setSAddr] = useState('');
  const [sNotes, setSNotes] = useState('');

  const openSupModal = (editing: SupplierRecord | null) => {
    setModalError(null);
    setSupModal({ open: true, editing });
    setSName(editing?.name || ''); setSPhone(editing?.phone || ''); setSEmail(editing?.email || '');
    setSAddr(editing?.address || ''); setSNotes(editing?.notes || '');
  };

  const handleSaveSupplier = async (e: FormEvent) => {
    e.preventDefault();
    setModalError(null);
    try {
      const payload = {
        id: supModal.editing?.id,
        name: sName.trim(),
        phone: sPhone.trim(),
        email: sEmail.trim(),
        address: sAddr.trim(),
        notes: sNotes.trim(),
        isActive: true,
      };
      if (supModal.editing) await unwrap(getPosApi().inventory.updateSupplier(payload));
      else await unwrap(getPosApi().inventory.createSupplier(payload));
      onNotify('success', supModal.editing ? 'Supplier updated' : 'Supplier added', payload.name);
      setSupModal({ open: false, editing: null });
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to save supplier.');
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
    setModalError(null);
    const defaultSup = preselectItem?.supplierId ? suppliers.find((s) => s.id === preselectItem.supplierId) : undefined;
    setPSupId(defaultSup?.id || '');
    setPSupName(defaultSup?.name || '');
    setPSupPhone(defaultSup?.phone || '');
    setPDate(todayStr());
    setPInvoice('');
    setPNotes('');
    const first = preselectItem || activeItems[0];
    setPLines(
      first
        ? [{ inventoryItemId: first.id, quantityPurchased: '1', purchaseUnit: first.purchaseUnit, conversionQtyUsed: String(first.conversionQty), unitPurchasePrice: '' }]
        : []
    );
    setPurModalOpen(true);
  };

  const handleSavePurchase = async (e: FormEvent) => {
    e.preventDefault();
    setModalError(null);
    try {
      if (!pSupName.trim()) throw new Error('Enter or select a supplier name.');
      if (pLines.length === 0) throw new Error('Add at least one inventory item.');
      const mapped = pLines.map((l) => ({
        inventoryItemId: l.inventoryItemId,
        quantityPurchased: Number(l.quantityPurchased),
        purchaseUnit: l.purchaseUnit,
        conversionQtyUsed: Number(l.conversionQtyUsed),
        unitPurchasePrice: Number(l.unitPurchasePrice),
      }));
      const saved = await unwrap(
        getPosApi().inventory.createPurchase({
          supplierId: pSupId || null,
          supplierName: pSupName.trim(),
          supplierPhone: pSupPhone.trim(),
          purchaseDate: pDate,
          invoiceNumber: pInvoice.trim(),
          notes: pNotes.trim(),
          items: mapped,
        })
      );
      onNotify('success', `Purchase ${saved.purchaseNumber} saved`, `Total: ${formatMoney(saved.totalAmount, currencySymbol)} added to stock.`);
      setPurModalOpen(false);
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to record purchase.');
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
    setModalError(null);
    try {
      await unwrap(
        getPosApi().inventory.adjustStock({
          inventoryItemId: adjModalItem.id,
          quantity: Number(aQty),
          direction: aDir,
          unit: aUnit,
          reason: aReason,
          notes: aNotes.trim(),
          date: todayStr(),
        })
      );
      onNotify('success', 'Stock adjusted', `${adjModalItem.name} movement recorded.`);
      setAdjModalItem(null);
      setAQty('');
      setANotes('');
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to adjust stock.');
    }
  };

  // Add-on modal state
  const [adName, setAdName] = useState('');
  const [adPrice, setAdPrice] = useState('');
  const [adDesc, setAdDesc] = useState('');
  const [adAvail, setAdAvail] = useState(true);
  const [adIngs, setAdIngs] = useState<Array<{ inventoryItemId: string; quantity: string }>>([]);

  const openAddonModal = (editing: AddonRecord | null) => {
    setModalError(null);
    setAddonModal({ open: true, editing });
    if (editing) {
      setAdName(editing.name);
      setAdPrice(String(editing.sellingPrice));
      setAdDesc(editing.description);
      setAdAvail(editing.isAvailable);
      setAdIngs(editing.ingredients.map((i) => ({ inventoryItemId: i.inventoryItemId, quantity: String(i.quantity) })));
    } else {
      setAdName('');
      setAdPrice('');
      setAdDesc('');
      setAdAvail(true);
      setAdIngs(activeItems[0] ? [{ inventoryItemId: activeItems[0].id, quantity: '30' }] : []);
    }
  };

  const addonLiveCost = useMemo(() => {
    return adIngs.reduce((sum, row) => {
      const inv = items.find((i) => i.id === row.inventoryItemId);
      return sum + (inv ? (Number(row.quantity) || 0) * inv.unitCost : 0);
    }, 0);
  }, [adIngs, items]);

  const handleSaveAddon = async (e: FormEvent) => {
    e.preventDefault();
    setModalError(null);
    try {
      const payload = {
        id: addonModal.editing?.id,
        name: adName.trim(),
        sellingPrice: Number(adPrice) || 0,
        description: adDesc.trim(),
        isAvailable: adAvail,
        ingredients: adIngs
          .filter((i) => i.inventoryItemId && Number(i.quantity) > 0)
          .map((i) => ({ inventoryItemId: i.inventoryItemId, quantity: Number(i.quantity) })),
      };
      if (addonModal.editing) await unwrap(getPosApi().addons.update(payload));
      else await unwrap(getPosApi().addons.create(payload));
      onNotify('success', addonModal.editing ? 'Add-on updated' : 'Add-on created', payload.name);
      setAddonModal({ open: false, editing: null });
      await loadAll();
      await onAddonsUpdated();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to save add-on.');
    }
  };

  // Wastage quick form state
  const [wItemId, setWItemId] = useState('');
  const [wQty, setWQty] = useState('');
  const [wUnit, setWUnit] = useState<'base' | 'purchase'>('base');
  const [wReason, setWReason] = useState<WastageReason>('spoilage');
  const [wDate, setWDate] = useState(todayStr());
  const [wNotes, setWNotes] = useState('');
  const [wError, setWError] = useState<string | null>(null);

  const selectedWastageItem = items.find((i) => i.id === (wItemId || activeItems[0]?.id));
  const wastageEstimatedCost = useMemo(() => {
    if (!selectedWastageItem) return 0;
    const qty = Number(wQty) || 0;
    const baseQty = wUnit === 'purchase' ? qty * selectedWastageItem.conversionQty : qty;
    return baseQty * selectedWastageItem.unitCost;
  }, [selectedWastageItem, wQty, wUnit]);

  const handleSaveWastage = async (e: FormEvent) => {
    e.preventDefault();
    setWError(null);
    try {
      const rec = await unwrap(
        getPosApi().inventory.createWastage({
          inventoryItemId: wItemId || activeItems[0]?.id || '',
          quantity: Number(wQty),
          unit: wUnit,
          reason: wReason,
          date: wDate,
          notes: wNotes.trim(),
        })
      );
      onNotify('warning', 'Wastage recorded', `Deducted ${rec.quantity} ${rec.baseUnit} (Loss: ${formatMoney(rec.estimatedLossCost, currencySymbol)})`);
      setWQty('');
      setWNotes('');
      await loadAll();
    } catch (err) {
      setWError(err instanceof Error ? err.message : 'Could not record wastage.');
    }
  };

  const alertCount = (dashboard?.lowStockCount ?? 0) + (dashboard?.outOfStockCount ?? 0);
  const totalWastageValue = wastageList.reduce((s, w) => s + w.estimatedLossCost, 0);
  const purchaseTotal = purchases.reduce((s, p) => s + p.totalAmount, 0);

  const TABS: Array<{ id: InvTab; label: string; icon: typeof Boxes; count?: number; alert?: boolean }> = [
    { id: 'dashboard', label: 'Overview', icon: LayoutDashboard, alert: alertCount > 0 },
    { id: 'items', label: 'Stock Items', icon: Boxes, count: activeItems.length },
    { id: 'purchases', label: 'Purchases', icon: ShoppingCart, count: purchases.length },
    { id: 'suppliers', label: 'Suppliers', icon: Truck, count: activeSuppliers.length },
    { id: 'addons', label: 'Add-ons', icon: Sparkles, count: addons.filter((a) => !a.isArchived).length },
    { id: 'wastage', label: 'Wastage', icon: Trash2, count: wastageList.length },
    { id: 'movements', label: 'History', icon: History },
  ];

  const jumpToItemHistory = (itemId: string) => {
    setMovItemFilter(itemId);
    setMovTypeFilter('all');
    setTab('movements');
  };

  return (
    <div className="p-5 lg:p-6 max-w-[1380px] mx-auto animate-fade-in space-y-5">
      {/* Clean Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>
            Kitchen Inventory &amp; Stock Control
          </h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
            Manage raw materials, suppliers, purchases, add-ons, wastage loss, and full audit history.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={loadAll}
            className="btn-secondary py-2 px-3 text-xs"
            title="Refresh inventory data"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => openItemModal(null)}
            className="btn-secondary py-2 px-3 text-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Item
          </button>
          <button
            type="button"
            onClick={() => openPurchaseModal()}
            disabled={activeItems.length === 0}
            className="btn-primary py-2 px-3.5 text-xs"
            title={activeItems.length === 0 ? 'Add at least one stock item first' : 'Record supplier purchase'}
          >
            <ShoppingCart className="w-3.5 h-3.5" />
            Record Purchase
          </button>
        </div>
      </div>

      {/* Cohesive Underline Tab Bar (Clean & Calm — NOT 7 competing buttons) */}
      <div
        className="flex items-center gap-1 overflow-x-auto border-b"
        style={{ borderColor: 'var(--border-color)' }}
      >
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className="relative flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors duration-150 shrink-0"
              style={{
                color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
              {typeof t.count === 'number' && t.count > 0 && (
                <span
                  className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full tabular-nums"
                  style={{
                    backgroundColor: active ? 'var(--accent-bg)' : 'var(--bg-surface)',
                    color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                  }}
                >
                  {t.count}
                </span>
              )}
              {t.alert && (
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: 'var(--warning-text)' }}
                  title={`${alertCount} low/out-of-stock item(s)`}
                />
              )}
              {active && (
                <span
                  className="absolute bottom-0 left-2 right-2 h-[2px] rounded-full"
                  style={{ backgroundColor: 'var(--text-primary)' }}
                />
              )}
            </button>
          );
        })}
      </div>

      {/* ===================== OVERVIEW / DASHBOARD ===================== */}
      {tab === 'dashboard' && dashboard && (
        <div className="space-y-5">
          {/* Guided 3-step onboarding when inventory is empty */}
          {dashboard.totalItems === 0 && (
            <div className="pos-card p-6 space-y-4">
              <div>
                <h3 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Get Started with Inventory in 3 Quick Steps
                </h3>
                <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                  Once set up, every completed/printed order automatically deducts ingredients and calculates real Profit &amp; Loss.
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {[
                  {
                    step: '1',
                    title: 'Add a Supplier',
                    desc: 'Save supplier name and phone for fast purchase logging.',
                    cta: 'Add Supplier',
                    done: activeSuppliers.length > 0,
                    onClick: () => openSupModal(null),
                  },
                  {
                    step: '2',
                    title: 'Add Ingredients & Units',
                    desc: 'Create Ketchup, Cheese, Chicken, Buns, Boxes with pkt → g conversions.',
                    cta: 'Add Stock Item',
                    done: activeItems.length > 0,
                    onClick: () => openItemModal(null),
                  },
                  {
                    step: '3',
                    title: 'Create Add-ons or Recipes',
                    desc: 'Link ingredients to products (Normal Products → Recipe) or add Extra Cheese.',
                    cta: 'Create Add-on',
                    done: addons.length > 0,
                    onClick: () => openAddonModal(null),
                  },
                ].map((s) => (
                  <div
                    key={s.step}
                    className="p-4 rounded-xl border flex flex-col gap-3"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className="w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center"
                        style={{
                          backgroundColor: s.done ? 'var(--success-bg)' : 'var(--accent-bg)',
                          color: s.done ? 'var(--success-text)' : 'var(--accent-text)',
                        }}
                      >
                        {s.done ? <CheckCircle2 className="w-3.5 h-3.5" /> : s.step}
                      </span>
                      {s.done && <span className="badge-success">Done</span>}
                    </div>
                    <div>
                      <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {s.title}
                      </div>
                      <p className="text-xs mt-1 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        {s.desc}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={s.onClick}
                      className="btn-secondary text-xs py-1.5 mt-auto justify-between"
                    >
                      <span>{s.cta}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Spacious 4-Card Primary KPI Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="pos-card p-5 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium truncate" style={{ color: 'var(--text-secondary)' }}>
                  Total Stock Value
                </span>
                <DollarSign className="w-4 h-4 shrink-0" style={{ color: 'var(--text-secondary)' }} />
              </div>
              <div>
                <div className="text-2xl font-bold tabular-nums leading-tight" style={{ color: 'var(--text-primary)' }}>
                  {formatMoney(dashboard.totalStockValue, currencySymbol)}
                </div>
                <div className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
                  {dashboard.totalItems} active inventory item(s)
                </div>
              </div>
            </div>

            <div className="pos-card p-5 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium truncate" style={{ color: 'var(--text-secondary)' }}>
                  Stock Health Alerts
                </span>
                <AlertTriangle
                  className="w-4 h-4 shrink-0"
                  style={{ color: alertCount > 0 ? 'var(--warning-text)' : 'var(--text-secondary)' }}
                />
              </div>
              <div>
                <div
                  className="text-2xl font-bold tabular-nums leading-tight"
                  style={{
                    color:
                      dashboard.outOfStockCount > 0
                        ? 'var(--error-text)'
                        : dashboard.lowStockCount > 0
                          ? 'var(--warning-text)'
                          : 'var(--text-primary)',
                  }}
                >
                  {alertCount}
                </div>
                <div className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
                  {dashboard.lowStockCount} low stock • {dashboard.outOfStockCount} out of stock
                </div>
              </div>
            </div>

            <div className="pos-card p-5 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium truncate" style={{ color: 'var(--text-secondary)' }}>
                  Today&rsquo;s Purchases
                </span>
                <ShoppingCart className="w-4 h-4 shrink-0" style={{ color: 'var(--text-secondary)' }} />
              </div>
              <div>
                <div className="text-2xl font-bold tabular-nums leading-tight" style={{ color: 'var(--text-primary)' }}>
                  {formatMoney(dashboard.todaysPurchasesTotal, currencySymbol)}
                </div>
                <div className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
                  {dashboard.todaysPurchasesCount} purchase record(s) today
                </div>
              </div>
            </div>

            <div className="pos-card p-5 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium truncate" style={{ color: 'var(--text-secondary)' }}>
                  Used &amp; Wastage Today
                </span>
                <TrendingDown className="w-4 h-4 shrink-0" style={{ color: 'var(--text-secondary)' }} />
              </div>
              <div>
                <div className="text-2xl font-bold tabular-nums leading-tight" style={{ color: 'var(--text-primary)' }}>
                  {formatMoney(dashboard.todaysConsumptionValue, currencySymbol)}
                </div>
                <div
                  className="text-[11px] mt-1 tabular-nums"
                  style={{ color: dashboard.todaysWastageCost > 0 ? 'var(--error-text)' : 'var(--text-secondary)' }}
                >
                  Wastage loss today: {formatMoney(dashboard.todaysWastageCost, currencySymbol)}
                </div>
              </div>
            </div>
          </div>

          {/* Balanced 2-Column Operational Panels */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Low Stock Alerts */}
            <div className="pos-card p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                  <AlertTriangle className="w-4 h-4" style={{ color: 'var(--warning-text)' }} />
                  Needs Restocking
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setItemStatusFilter(alertCount > 0 ? 'attention' : 'all');
                    setTab('items');
                  }}
                  className="btn-ghost text-xs py-1 px-2"
                >
                  View Items <ArrowRight className="w-3 h-3" />
                </button>
              </div>
              {dashboard.lowStockItems.length === 0 ? (
                <div className="py-8 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
                  {dashboard.totalItems === 0
                    ? 'No inventory items configured yet.'
                    : 'Everything is healthy and above reorder levels.'}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {dashboard.lowStockItems.map((it) => (
                    <div
                      key={it.id}
                      className="p-3 rounded-xl border flex items-center justify-between gap-3"
                      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                            {it.name}
                          </span>
                          {stockBadge(it.status)}
                        </div>
                        <div className="text-[11px] tabular-nums mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                          Available: <strong style={{ color: 'var(--text-primary)' }}>{it.availableQty} {it.baseUnit}</strong> / Reorder at {it.reorderLevel} {it.baseUnit}
                        </div>
                        <StockMeter available={it.availableQty} reorder={it.reorderLevel} />
                      </div>
                      <button
                        type="button"
                        onClick={() => openPurchaseModal(it)}
                        className="btn-primary py-1.5 px-3 text-[11px] shrink-0"
                      >
                        Restock
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Frequently Consumed */}
            <div className="pos-card p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Most Consumed Ingredients
                </h3>
                <button type="button" onClick={() => setTab('movements')} className="btn-ghost text-xs py-1 px-2">
                  Audit Log <ArrowRight className="w-3 h-3" />
                </button>
              </div>
              {dashboard.topConsumed.length === 0 ? (
                <div className="py-8 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Consumption appears automatically when orders with mapped recipes or add-ons are printed.
                </div>
              ) : (
                <div className="divide-y" style={{ borderColor: 'var(--border-color)' }}>
                  {dashboard.topConsumed.map((c) => (
                    <div key={c.inventoryItemId} className="py-2.5 flex items-center justify-between text-xs">
                      <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                        {c.name}
                      </span>
                      <span className="tabular-nums font-mono-num" style={{ color: 'var(--text-secondary)' }}>
                        {c.qtyConsumed} {c.baseUnit}{' '}
                        <span className="ml-2 font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {formatMoney(c.estimatedCost, currencySymbol)}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Recent Purchases */}
            <div className="pos-card p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Recent Purchases
                </h3>
                <button type="button" onClick={() => setTab('purchases')} className="btn-ghost text-xs py-1 px-2">
                  All Purchases <ArrowRight className="w-3 h-3" />
                </button>
              </div>
              {dashboard.recentPurchases.length === 0 ? (
                <div className="py-8 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
                  No supplier purchases recorded yet.
                </div>
              ) : (
                <div className="divide-y" style={{ borderColor: 'var(--border-color)' }}>
                  {dashboard.recentPurchases.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setPurDetail(p)}
                      className="w-full py-2.5 flex items-center justify-between gap-2 text-xs text-left cursor-pointer hover:opacity-80"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono-num font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {p.purchaseNumber}
                          </span>
                          <span style={{ color: 'var(--text-secondary)' }}>• {p.supplierName}</span>
                        </div>
                        <div className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>
                          {p.purchaseDate} • {p.items.length} item(s)
                        </div>
                      </div>
                      <span className="font-semibold tabular-nums shrink-0" style={{ color: 'var(--text-primary)' }}>
                        {formatMoney(p.totalAmount, currencySymbol)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Recent Movements */}
            <div className="pos-card p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Recent Stock Activity
                </h3>
                <button type="button" onClick={() => setTab('movements')} className="btn-ghost text-xs py-1 px-2">
                  Full History <ArrowRight className="w-3 h-3" />
                </button>
              </div>
              {dashboard.recentMovements.length === 0 ? (
                <div className="py-8 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Every stock addition, sale deduction, reservation, and wastage entry will appear here.
                </div>
              ) : (
                <div className="divide-y max-h-[260px] overflow-y-auto pr-1" style={{ borderColor: 'var(--border-color)' }}>
                  {dashboard.recentMovements.map((m) => (
                    <div key={m.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        {m.qtyAdded > 0 ? (
                          <ArrowUpRight className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--success-text)' }} />
                        ) : m.qtyDeducted > 0 ? (
                          <ArrowDownRight className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--error-text)' }} />
                        ) : (
                          <span className="w-3.5 h-3.5 shrink-0 inline-block rounded-full" style={{ backgroundColor: 'var(--border-strong)' }} />
                        )}
                        <div className="min-w-0">
                          <div className="font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                            {m.inventoryItemName}
                          </div>
                          <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                            {MOVEMENT_LABELS[m.movementType] ?? m.movementType} • {formatDateTime(m.createdAt)}
                          </div>
                        </div>
                      </div>
                      <span
                        className="font-mono-num text-[11px] font-semibold shrink-0"
                        style={{
                          color:
                            m.qtyAdded > 0
                              ? 'var(--success-text)'
                              : m.qtyDeducted > 0
                                ? 'var(--error-text)'
                                : 'var(--text-secondary)',
                        }}
                      >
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

      {/* ===================== STOCK ITEMS TAB ===================== */}
      {tab === 'items' && (
        <div className="space-y-4">
          <div className="pos-card p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative min-w-[210px] max-w-xs flex-1">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--text-secondary)' }} />
                <input
                  type="text"
                  className="pos-input pl-8 py-1.5 text-xs"
                  placeholder="Search item name, SKU, category..."
                  value={itemSearch}
                  onChange={(e) => setItemSearch(e.target.value)}
                />
              </div>
              <select
                className="pos-input w-auto py-1.5 text-xs"
                value={itemCatFilter}
                onChange={(e) => setItemCatFilter(e.target.value)}
              >
                <option value="all">All Categories</option>
                {invCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-1 p-0.5 rounded-lg border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}>
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'attention', label: 'Alerts' },
                    { id: 'in_stock', label: 'Healthy' },
                    { id: 'low_stock', label: 'Low' },
                    { id: 'out_of_stock', label: 'Out' },
                  ] as const
                ).map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setItemStatusFilter(st.id)}
                    className="px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors"
                    style={{
                      backgroundColor: itemStatusFilter === st.id ? 'var(--bg-card)' : 'transparent',
                      color: itemStatusFilter === st.id ? 'var(--text-primary)' : 'var(--text-secondary)',
                    }}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer select-none" style={{ color: 'var(--text-secondary)' }}>
              <input
                type="checkbox"
                checked={showArchivedItems}
                onChange={(e) => setShowArchivedItems(e.target.checked)}
                className="w-3.5 h-3.5 rounded accent-neutral-700"
              />
              Show Archived
            </label>
          </div>

          <div className="pos-card overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr
                  className="border-b uppercase tracking-wider text-[10px]"
                  style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)', backgroundColor: 'var(--bg-surface)' }}
                >
                  <th className="text-left font-semibold px-4 py-3">Item &amp; Unit Conversion</th>
                  <th className="text-left font-semibold px-3 py-3">Category</th>
                  <th className="text-left font-semibold px-3 py-3 min-w-[155px]">Available Stock</th>
                  <th className="text-right font-semibold px-3 py-3">Reorder</th>
                  <th className="text-right font-semibold px-3 py-3">Unit Cost</th>
                  <th className="text-right font-semibold px-3 py-3">Stock Value</th>
                  <th className="text-left font-semibold px-3 py-3">Status</th>
                  <th className="text-right font-semibold px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-14 text-center">
                      <PackageOpen className="w-8 h-8 mx-auto mb-2 opacity-40" />
                      <div className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                        No inventory items match this view
                      </div>
                      <p className="text-xs mt-1 mb-3" style={{ color: 'var(--text-secondary)' }}>
                        {hasItemFilters
                          ? 'Try clearing your search or status filters.'
                          : 'Create ingredients, sauces, toppings, or packaging materials.'}
                      </p>
                      <div className="flex items-center justify-center gap-2">
                        {hasItemFilters && (
                          <button
                            type="button"
                            onClick={() => {
                              setItemSearch('');
                              setItemCatFilter('all');
                              setItemStatusFilter('all');
                              setShowArchivedItems(false);
                            }}
                            className="btn-secondary text-xs"
                          >
                            Clear Filters
                          </button>
                        )}
                        <button type="button" onClick={() => openItemModal(null)} className="btn-primary text-xs">
                          <Plus className="w-3.5 h-3.5" /> Add Inventory Item
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredItems.map((it) => (
                    <tr
                      key={it.id}
                      className="border-b last:border-b-0 pos-row-hover"
                      style={{ borderColor: 'var(--border-color)', opacity: it.isArchived ? 0.55 : 1 }}
                    >
                      <td className="px-4 py-3.5">
                        <div className="font-semibold text-[13px]" style={{ color: 'var(--text-primary)' }}>
                          {it.name}
                        </div>
                        <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                          1 {it.purchaseUnit} = {it.conversionQty} {it.baseUnit}
                          {it.sku ? ` • SKU: ${it.sku}` : ''}
                          {it.supplierName ? ` • ${it.supplierName}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-3.5">
                        <span className="badge-neutral">{it.categoryName}</span>
                      </td>
                      <td className="px-3 py-3.5">
                        <div className="flex items-baseline justify-between gap-2 font-mono-num">
                          <span className="font-bold text-[13px]" style={{ color: 'var(--text-primary)' }}>
                            {it.availableQty} <span className="text-[11px] font-normal">{it.baseUnit}</span>
                          </span>
                          {it.reservedQty > 0 && (
                            <span className="text-[10px]" style={{ color: 'var(--warning-text)' }}>
                              {it.reservedQty} reserved
                            </span>
                          )}
                        </div>
                        <StockMeter available={it.availableQty} reorder={it.reorderLevel} />
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono-num" style={{ color: 'var(--text-secondary)' }}>
                        {it.reorderLevel} {it.baseUnit}
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono-num" style={{ color: 'var(--text-secondary)' }}>
                        {currencySymbol} {it.unitCost.toFixed(2)}/{it.baseUnit}
                      </td>
                      <td className="px-3 py-3.5 text-right font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                        {formatMoney(it.totalStockValue, currencySymbol)}
                      </td>
                      <td className="px-3 py-3.5">
                        {it.isArchived ? <span className="badge-neutral">Archived</span> : stockBadge(it.status)}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openPurchaseModal(it)}
                            className="btn-secondary py-1 px-2.5 text-[11px]"
                            title="Add stock via purchase"
                          >
                            + Stock
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setModalError(null);
                              setAdjModalItem(it);
                              setADir('add');
                              setAReason('stock_addition');
                              setAUnit('base');
                            }}
                            className="btn-ghost py-1.5 px-1.5"
                            title="Manual stock adjustment"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => jumpToItemHistory(it.id)}
                            className="btn-ghost py-1.5 px-1.5"
                            title="View movement history"
                          >
                            <History className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openItemModal(it)}
                            className="btn-ghost py-1.5 px-1.5"
                            title="Edit item"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await unwrap(getPosApi().inventory.setItemArchived(it.id, !it.isArchived));
                              onNotify('success', it.isArchived ? 'Item restored' : 'Item archived', it.name);
                              loadAll();
                            }}
                            className="btn-ghost py-1.5 px-1.5"
                            title={it.isArchived ? 'Restore item' : 'Archive item'}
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

      {/* ===================== PURCHASES TAB ===================== */}
      {tab === 'purchases' && (
        <div className="space-y-4">
          <div className="pos-card p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-0.5 rounded-lg border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}>
                {(['today', 'week', 'month', 'custom', 'all'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setPurRange(r)}
                    className="px-2.5 py-1 rounded-md text-[11px] font-medium capitalize cursor-pointer transition-colors"
                    style={{
                      backgroundColor: purRange === r ? 'var(--bg-card)' : 'transparent',
                      color: purRange === r ? 'var(--text-primary)' : 'var(--text-secondary)',
                    }}
                  >
                    {r}
                  </button>
                ))}
              </div>
              {purRange === 'custom' && (
                <div className="flex items-center gap-1.5 text-xs">
                  <input type="date" className="pos-input w-auto py-1 text-xs" value={purStart} onChange={(e) => setPurStart(e.target.value)} />
                  <span style={{ color: 'var(--text-secondary)' }}>to</span>
                  <input type="date" className="pos-input w-auto py-1 text-xs" value={purEnd} onChange={(e) => setPurEnd(e.target.value)} />
                </div>
              )}
              <select className="pos-input w-auto py-1.5 text-xs" value={purSupplier} onChange={(e) => setPurSupplier(e.target.value)}>
                <option value="all">All Suppliers</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--text-secondary)' }} />
                <input
                  type="text"
                  className="pos-input pl-8 py-1.5 text-xs w-48"
                  placeholder="Search #PUR, supplier..."
                  value={purSearch}
                  onChange={(e) => setPurSearch(e.target.value)}
                />
              </div>
            </div>
            <div className="text-xs font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
              Period Total: {formatMoney(purchaseTotal, currencySymbol)}
            </div>
          </div>

          <div className="pos-card overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr
                  className="border-b uppercase tracking-wider text-[10px]"
                  style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)', backgroundColor: 'var(--bg-surface)' }}
                >
                  <th className="text-left font-semibold px-4 py-3">Purchase ID</th>
                  <th className="text-left font-semibold px-3 py-3">Date</th>
                  <th className="text-left font-semibold px-3 py-3">Supplier</th>
                  <th className="text-left font-semibold px-3 py-3">Phone</th>
                  <th className="text-left font-semibold px-3 py-3">Items Purchased</th>
                  <th className="text-right font-semibold px-3 py-3">Total Amount</th>
                  <th className="text-right font-semibold px-4 py-3">Details</th>
                </tr>
              </thead>
              <tbody>
                {purchases.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center" style={{ color: 'var(--text-secondary)' }}>
                      No purchase records found for this filter.
                    </td>
                  </tr>
                ) : (
                  purchases.map((p) => (
                    <tr
                      key={p.id}
                      className="border-b last:border-b-0 pos-row-hover"
                      style={{ borderColor: 'var(--border-color)' }}
                    >
                      <td className="px-4 py-3.5 font-mono-num font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {p.purchaseNumber}
                        {p.invoiceNumber && (
                          <div className="text-[10px] font-normal" style={{ color: 'var(--text-secondary)' }}>
                            Ref: {p.invoiceNumber}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3.5 whitespace-nowrap">{p.purchaseDate}</td>
                      <td className="px-3 py-3.5 font-medium">{p.supplierName}</td>
                      <td className="px-3 py-3.5 font-mono-num" style={{ color: 'var(--text-secondary)' }}>
                        {p.supplierPhone || '—'}
                      </td>
                      <td className="px-3 py-3.5 max-w-[280px] truncate" style={{ color: 'var(--text-secondary)' }}>
                        {p.items.map((i) => `${i.quantityPurchased} ${i.purchaseUnit} ${i.itemNameSnapshot}`).join(', ')}
                      </td>
                      <td className="px-3 py-3.5 text-right font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                        {formatMoney(p.totalAmount, currencySymbol)}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <button type="button" onClick={() => setPurDetail(p)} className="btn-secondary py-1 px-2.5 text-[11px]">
                          <Eye className="w-3 h-3" /> View
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================== SUPPLIERS TAB ===================== */}
      {tab === 'suppliers' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-[220px] max-w-xs flex-1">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--text-secondary)' }} />
              <input
                type="text"
                className="pos-input pl-8 py-2 text-xs"
                placeholder="Search supplier name or phone..."
                value={supSearch}
                onChange={(e) => setSupSearch(e.target.value)}
              />
            </div>
            <button type="button" onClick={() => openSupModal(null)} className="btn-primary text-xs py-2 px-3.5">
              <Plus className="w-3.5 h-3.5" /> Add Supplier
            </button>
          </div>

          {filteredSuppliers.length === 0 ? (
            <div className="pos-card p-12 text-center space-y-2">
              <Truck className="w-8 h-8 mx-auto opacity-40" />
              <div className="text-sm font-medium">No suppliers found</div>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Save your regular vendors to auto-fill phone numbers when recording purchases.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredSuppliers.map((s) => (
                <div
                  key={s.id}
                  className="pos-card p-5 flex flex-col gap-3"
                  style={{ opacity: s.isArchived ? 0.58 : 1 }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                        {s.name}
                      </h3>
                      <div className="flex items-center gap-1.5 text-xs font-mono-num mt-1" style={{ color: 'var(--text-secondary)' }}>
                        <Phone className="w-3 h-3" />
                        {s.phone || 'No phone saved'}
                      </div>
                    </div>
                    {s.isArchived ? <span className="badge-neutral">Archived</span> : <span className="badge-success">Active</span>}
                  </div>
                  {(s.address || s.notes) && (
                    <p className="text-[11px] line-clamp-2" style={{ color: 'var(--text-secondary)' }}>
                      {s.address || s.notes}
                    </p>
                  )}
                  <div
                    className="grid grid-cols-3 gap-2 pt-3 border-t text-[11px] tabular-nums"
                    style={{ borderColor: 'var(--border-color)' }}
                  >
                    <div>
                      <div style={{ color: 'var(--text-secondary)' }}>Purchases</div>
                      <div className="font-semibold mt-0.5">{s.totalPurchases}</div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--text-secondary)' }}>Total Bought</div>
                      <div className="font-semibold mt-0.5">{formatMoney(s.totalSpent, currencySymbol)}</div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--text-secondary)' }}>Last Date</div>
                      <div className="font-semibold mt-0.5">{s.lastPurchaseDate || '—'}</div>
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-1.5 pt-1 mt-auto">
                    <button type="button" onClick={() => openSupModal(s)} className="btn-secondary py-1 px-2.5 text-[11px]">
                      <Pencil className="w-3 h-3" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await unwrap(getPosApi().inventory.setSupplierArchived(s.id, !s.isArchived));
                        loadAll();
                      }}
                      className="btn-ghost py-1 px-2 text-[11px]"
                    >
                      {s.isArchived ? 'Restore' : 'Archive'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ===================== ADD-ONS TAB ===================== */}
      {tab === 'addons' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-[220px] max-w-xs flex-1">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--text-secondary)' }} />
              <input
                type="text"
                className="pos-input pl-8 py-2 text-xs"
                placeholder="Search add-ons & toppings..."
                value={addonSearch}
                onChange={(e) => setAddonSearch(e.target.value)}
              />
            </div>
            <button type="button" onClick={() => openAddonModal(null)} className="btn-primary text-xs py-2 px-3.5">
              <Plus className="w-3.5 h-3.5" /> Create Add-on
            </button>
          </div>

          {filteredAddons.length === 0 ? (
            <div className="pos-card p-12 text-center space-y-2">
              <Sparkles className="w-8 h-8 mx-auto opacity-40" />
              <div className="text-sm font-medium">No add-ons created yet</div>
              <p className="text-xs max-w-md mx-auto" style={{ color: 'var(--text-secondary)' }}>
                Create Extra Cheese, Extra Chicken, Extra Ketchup, or Jalapenos and map each to real inventory consumption.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredAddons.map((a) => (
                <div
                  key={a.id}
                  className="pos-card p-5 flex flex-col gap-3"
                  style={{ opacity: a.isArchived ? 0.58 : 1 }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold truncate">{a.name}</h3>
                        {a.isArchived ? (
                          <span className="badge-neutral">Archived</span>
                        ) : a.isAvailable ? (
                          <span className="badge-success">Active</span>
                        ) : (
                          <span className="badge-warning">Off</span>
                        )}
                      </div>
                      <p className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
                        {a.ingredients.length > 0
                          ? a.ingredients.map((i) => `${i.quantity} ${i.baseUnit} ${i.inventoryItemName}`).join(' • ')
                          : 'No inventory ingredient mapped'}
                      </p>
                    </div>
                    <span className="text-base font-bold tabular-nums shrink-0">
                      {formatMoney(a.sellingPrice, currencySymbol)}
                    </span>
                  </div>
                  <div
                    className="grid grid-cols-3 gap-2 pt-3 border-t text-[11px] tabular-nums"
                    style={{ borderColor: 'var(--border-color)' }}
                  >
                    <div>
                      <div style={{ color: 'var(--text-secondary)' }}>Est. Cost</div>
                      <div className="font-semibold mt-0.5">{formatMoney(a.costPrice, currencySymbol)}</div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--text-secondary)' }}>Est. Profit</div>
                      <div className="font-semibold mt-0.5" style={{ color: 'var(--success-text)' }}>
                        {formatMoney(a.estimatedProfit, currencySymbol)}
                      </div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--text-secondary)' }}>Margin</div>
                      <div className="font-semibold mt-0.5" style={{ color: 'var(--success-text)' }}>
                        {a.marginPercent.toFixed(1)}%
                      </div>
                    </div>
                  </div>
                  <div className="flex justify-end gap-1.5 mt-auto">
                    <button type="button" onClick={() => openAddonModal(a)} className="btn-secondary py-1 px-2.5 text-[11px]">
                      <Pencil className="w-3 h-3" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await unwrap(getPosApi().addons.setArchived(a.id, !a.isArchived));
                        await loadAll();
                        await onAddonsUpdated();
                      }}
                      className="btn-ghost py-1 px-2 text-[11px]"
                    >
                      {a.isArchived ? 'Restore' : 'Archive'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ===================== WASTAGE & LOSS TAB ===================== */}
      {tab === 'wastage' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleSaveWastage} className="pos-card p-5 space-y-4 h-fit">
            <div>
              <h3 className="text-sm font-semibold">Record Wastage / Stock Loss</h3>
              <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                Deducts from inventory and feeds into P&amp;L Loss reports (never counted as a sale).
              </p>
            </div>
            <Field label="Inventory Item *">
              <select className="pos-input text-xs" value={wItemId || activeItems[0]?.id || ''} onChange={(e) => setWItemId(e.target.value)} required>
                {activeItems.map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.name} (Avail: {it.availableQty} {it.baseUnit})
                  </option>
                ))}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-2.5">
              <Field label="Quantity *">
                <input type="number" step="any" min="0.001" className="pos-input text-xs tabular-nums" value={wQty} onChange={(e) => setWQty(e.target.value)} placeholder="e.g. 50" required />
              </Field>
              <Field label="Unit">
                <select className="pos-input text-xs" value={wUnit} onChange={(e) => setWUnit(e.target.value as 'base' | 'purchase')}>
                  <option value="base">Base ({selectedWastageItem?.baseUnit || 'unit'})</option>
                  <option value="purchase">Purchase ({selectedWastageItem?.purchaseUnit || 'pkt'})</option>
                </select>
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <Field label="Loss Reason *">
                <select className="pos-input text-xs" value={wReason} onChange={(e) => setWReason(e.target.value as WastageReason)}>
                  {WASTAGE_REASONS.map((r) => (
                    <option key={r.value} value={r.value}>{r.label}</option>
                  ))}
                </select>
              </Field>
              <Field label="Date *">
                <input type="date" className="pos-input text-xs" value={wDate} onChange={(e) => setWDate(e.target.value)} required />
              </Field>
            </div>
            <Field label="Notes (Optional)">
              <input type="text" className="pos-input text-xs" placeholder="Brief reason or batch note" value={wNotes} onChange={(e) => setWNotes(e.target.value)} />
            </Field>
            {Number(wQty) > 0 && (
              <div
                className="px-3 py-2 rounded-lg border flex justify-between text-xs tabular-nums"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}
              >
                <span style={{ color: 'var(--text-secondary)' }}>Estimated Loss Cost</span>
                <span className="font-bold" style={{ color: 'var(--error-text)' }}>
                  {formatMoney(wastageEstimatedCost, currencySymbol)}
                </span>
              </div>
            )}
            <ErrorBox message={wError} />
            <button type="submit" disabled={activeItems.length === 0} className="btn-danger w-full text-xs py-2.5">
              Deduct Stock &amp; Record Loss
            </button>
          </form>

          <div className="lg:col-span-2 pos-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold">Wastage &amp; Loss History</h3>
                <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  Filter by date range to audit spoilage, expiry, or damaged material.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5 text-xs">
                  <Calendar className="w-3.5 h-3.5" style={{ color: 'var(--text-secondary)' }} />
                  <input type="date" className="pos-input w-auto py-1 text-xs" value={wastageFrom} onChange={(e) => setWastageFrom(e.target.value)} />
                  <span style={{ color: 'var(--text-secondary)' }}>–</span>
                  <input type="date" className="pos-input w-auto py-1 text-xs" value={wastageTo} onChange={(e) => setWastageTo(e.target.value)} />
                </div>
                <span className="badge-error tabular-nums">Total: {formatMoney(totalWastageValue, currencySymbol)}</span>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr
                    className="border-b uppercase tracking-wider text-[10px]"
                    style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)', backgroundColor: 'var(--bg-surface)' }}
                  >
                    <th className="text-left font-semibold px-3 py-2.5">Date</th>
                    <th className="text-left font-semibold px-3 py-2.5">Item</th>
                    <th className="text-left font-semibold px-3 py-2.5">Reason</th>
                    <th className="text-right font-semibold px-3 py-2.5">Quantity</th>
                    <th className="text-right font-semibold px-3 py-2.5">Est. Loss</th>
                  </tr>
                </thead>
                <tbody>
                  {wastageList.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-10 text-center" style={{ color: 'var(--text-secondary)' }}>
                        No wastage entries recorded in this period.
                      </td>
                    </tr>
                  ) : (
                    wastageList.map((w) => (
                      <tr key={w.id} className="border-b last:border-b-0 pos-row-hover" style={{ borderColor: 'var(--border-color)' }}>
                        <td className="px-3 py-3 whitespace-nowrap">{w.date}</td>
                        <td className="px-3 py-3">
                          <div className="font-semibold">{w.inventoryItemName}</div>
                          {w.notes && <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>{w.notes}</div>}
                        </td>
                        <td className="px-3 py-3"><span className="badge-neutral capitalize">{w.reason.replace('_', ' ')}</span></td>
                        <td className="px-3 py-3 text-right font-mono-num">{w.quantity} {w.baseUnit}</td>
                        <td className="px-3 py-3 text-right font-bold tabular-nums" style={{ color: 'var(--error-text)' }}>
                          {formatMoney(w.estimatedLossCost, currencySymbol)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================== MOVEMENTS AUDIT LOG TAB ===================== */}
      {tab === 'movements' && (
        <div className="space-y-4">
          <div className="pos-card p-3.5 flex flex-wrap items-center gap-2.5">
            <select className="pos-input w-auto py-1.5 text-xs" value={movItemFilter} onChange={(e) => setMovItemFilter(e.target.value)}>
              <option value="all">All Inventory Items</option>
              {items.map((it) => (
                <option key={it.id} value={it.id}>{it.name}</option>
              ))}
            </select>
            <select className="pos-input w-auto py-1.5 text-xs" value={movTypeFilter} onChange={(e) => setMovTypeFilter(e.target.value as MovementType | 'all')}>
              <option value="all">All Movement Types</option>
              {Object.entries(MOVEMENT_LABELS).map(([k, lbl]) => (
                <option key={k} value={k}>{lbl}</option>
              ))}
            </select>
            {(movItemFilter !== 'all' || movTypeFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setMovItemFilter('all');
                  setMovTypeFilter('all');
                }}
                className="btn-ghost text-xs py-1 px-2"
              >
                Clear Filters
              </button>
            )}
          </div>

          <div className="pos-card overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr
                  className="border-b uppercase tracking-wider text-[10px]"
                  style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)', backgroundColor: 'var(--bg-surface)' }}
                >
                  <th className="text-left font-semibold px-4 py-3">Date &amp; Time</th>
                  <th className="text-left font-semibold px-3 py-3">Item</th>
                  <th className="text-left font-semibold px-3 py-3">Type</th>
                  <th className="text-right font-semibold px-3 py-3">Previous</th>
                  <th className="text-right font-semibold px-3 py-3">Change</th>
                  <th className="text-right font-semibold px-3 py-3">New Qty</th>
                  <th className="text-left font-semibold px-4 py-3">Reference / Notes</th>
                </tr>
              </thead>
              <tbody>
                {movements.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center" style={{ color: 'var(--text-secondary)' }}>
                      No stock movement records found.
                    </td>
                  </tr>
                ) : (
                  movements.map((m) => (
                    <tr key={m.id} className="border-b last:border-b-0 pos-row-hover" style={{ borderColor: 'var(--border-color)' }}>
                      <td className="px-4 py-3 whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                        {formatDateTime(m.createdAt)}
                      </td>
                      <td className="px-3 py-3 font-semibold">{m.inventoryItemName}</td>
                      <td className="px-3 py-3">
                        <span className="badge-neutral">{MOVEMENT_LABELS[m.movementType] ?? m.movementType}</span>
                      </td>
                      <td className="px-3 py-3 text-right font-mono-num" style={{ color: 'var(--text-secondary)' }}>
                        {m.prevQty} {m.baseUnit}
                      </td>
                      <td
                        className="px-3 py-3 text-right font-mono-num font-bold whitespace-nowrap"
                        style={{
                          color:
                            m.qtyAdded > 0
                              ? 'var(--success-text)'
                              : m.qtyDeducted > 0
                                ? 'var(--error-text)'
                                : 'var(--text-secondary)',
                        }}
                      >
                        {m.qtyAdded > 0 ? `+${m.qtyAdded}` : m.qtyDeducted > 0 ? `-${m.qtyDeducted}` : '0'} {m.baseUnit}
                      </td>
                      <td className="px-3 py-3 text-right font-mono-num font-semibold">
                        {m.newQty} {m.baseUnit}
                      </td>
                      <td className="px-4 py-3 max-w-[290px]" style={{ color: 'var(--text-secondary)' }}>
                        {(m.orderNumber || m.purchaseNumber) && (
                          <span className="font-mono-num font-semibold mr-1.5" style={{ color: 'var(--text-primary)' }}>
                            {m.orderNumber || m.purchaseNumber}
                          </span>
                        )}
                        <span className="truncate">{m.notes}</span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================== MODALS ===================== */}

      {itemModal.open && (
        <ModalShell
          title={itemModal.editing ? `Edit Item: ${itemModal.editing.name}` : 'Add Inventory Item'}
          subtitle="Define purchase-to-base conversion so recipes stay strictly accurate (e.g. 1 pkt = 500 g)."
          maxWidth="max-w-xl"
          onClose={() => setItemModal({ open: false, editing: null })}
        >
          <form onSubmit={handleSaveItem} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <Field label="Item Name *">
                <input type="text" className="pos-input" placeholder="e.g. Ketchup, Mozzarella Cheese" value={iName} onChange={(e) => setIName(e.target.value)} autoFocus required />
              </Field>
              <Field label="Category">
                <select className="pos-input" value={iCatId} onChange={(e) => setICatId(e.target.value)}>
                  <option value="">Uncategorized</option>
                  {invCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
            </div>

            <div className="p-3.5 rounded-xl border space-y-3" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}>
              <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                Unit Conversion
              </div>
              <div className="grid grid-cols-3 gap-3">
                <Field label="Purchase Unit *">
                  <input type="text" className="pos-input" placeholder="pkt, box, kg" value={iPurUnit} onChange={(e) => setIPurUnit(e.target.value)} required />
                </Field>
                <Field label="Base Unit *">
                  <select className="pos-input" value={iBaseUnit} onChange={(e) => setIBaseUnit(e.target.value as BaseUnit)}>
                    {BASE_UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
                  </select>
                </Field>
                <Field label={`1 ${iPurUnit || 'unit'} = ? ${iBaseUnit}`}>
                  <input type="number" step="any" min="0.001" className="pos-input tabular-nums" value={iConv} onChange={(e) => setIConv(e.target.value)} required />
                </Field>
              </div>
              <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                Buying <strong>2 {iPurUnit || 'unit'}</strong> adds <strong>{(Number(iConv) || 0) * 2} {iBaseUnit}</strong> into inventory automatically.
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              {!itemModal.editing && (
                <Field label={`Opening Stock (${iBaseUnit})`}>
                  <input type="number" step="any" min="0" className="pos-input tabular-nums" value={iOpenQty} onChange={(e) => setIOpenQty(e.target.value)} />
                </Field>
              )}
              <Field label={`Reorder Level (${iBaseUnit})`}>
                <input type="number" step="any" min="0" className="pos-input tabular-nums" value={iReorder} onChange={(e) => setIReorder(e.target.value)} />
              </Field>
              <Field label={`Cost / 1 ${iBaseUnit} (${currencySymbol})`}>
                <input type="number" step="any" min="0" className="pos-input tabular-nums" value={iUnitCost} onChange={(e) => setIUnitCost(e.target.value)} />
              </Field>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <Field label="SKU / Code (Optional)">
                <input type="text" className="pos-input" placeholder="e.g. SAU-001" value={iSku} onChange={(e) => setISku(e.target.value)} />
              </Field>
              <Field label="Default Supplier (Optional)">
                <select className="pos-input" value={iSupId} onChange={(e) => setISupId(e.target.value)}>
                  <option value="">None</option>
                  {activeSuppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </Field>
            </div>

            <Field label="Notes (Optional)">
              <textarea rows={2} className="pos-input resize-none" placeholder="Brand, storage instruction, etc." value={iDesc} onChange={(e) => setIDesc(e.target.value)} />
            </Field>

            <ErrorBox message={modalError} />

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setItemModal({ open: false, editing: null })} className="btn-secondary">Cancel</button>
              <button type="submit" className="btn-primary">{itemModal.editing ? 'Save Changes' : 'Create Item'}</button>
            </div>
          </form>
        </ModalShell>
      )}

      {purModalOpen && (
        <ModalShell
          title="Record Supplier Purchase"
          subtitle="Converted base quantities are added to inventory immediately and logged permanently."
          maxWidth="max-w-2xl"
          onClose={() => setPurModalOpen(false)}
        >
          <form onSubmit={handleSavePurchase} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field label="Saved Supplier">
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
              </Field>
              <Field label="Supplier Name *">
                <input
                  type="text"
                  className="pos-input text-xs"
                  placeholder="e.g. ABC Supplier"
                  value={pSupName}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPSupName(val);
                    const current = suppliers.find((s) => s.id === pSupId);
                    if (current && current.name !== val) setPSupId('');
                  }}
                  required
                />
              </Field>
              <Field label="Supplier Phone">
                <input type="text" className="pos-input text-xs font-mono-num" placeholder="03XX-XXXXXXX" value={pSupPhone} onChange={(e) => setPSupPhone(e.target.value)} />
              </Field>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Purchase Date *">
                <input type="date" className="pos-input text-xs" value={pDate} onChange={(e) => setPDate(e.target.value)} required />
              </Field>
              <Field label="Invoice / Ref # (Optional)">
                <input type="text" className="pos-input text-xs" placeholder="INV-1042" value={pInvoice} onChange={(e) => setPInvoice(e.target.value)} />
              </Field>
            </div>

            <div className="space-y-2.5">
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
                  <Plus className="w-3 h-3" /> Add Line
                </button>
              </div>
              {pLines.map((line, idx) => {
                const inv = items.find((i) => i.id === line.inventoryItemId);
                const addedBase = (Number(line.quantityPurchased) || 0) * (Number(line.conversionQtyUsed) || 1);
                const lineTotal = (Number(line.quantityPurchased) || 0) * (Number(line.unitPurchasePrice) || 0);
                return (
                  <div key={idx} className="p-3.5 rounded-xl border space-y-2.5" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                      <div className="sm:col-span-2">
                        <Field label="Inventory Item">
                          <select
                            className="pos-input text-xs"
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
                        </Field>
                      </div>
                      <Field label={`Qty (${line.purchaseUnit})`}>
                        <input type="number" step="any" min="0.01" className="pos-input text-xs tabular-nums" value={line.quantityPurchased} onChange={(e) => { const next = [...pLines]; next[idx].quantityPurchased = e.target.value; setPLines(next); }} required />
                      </Field>
                      <Field label={`Price / ${line.purchaseUnit} (${currencySymbol})`}>
                        <input type="number" step="any" min="0" className="pos-input text-xs tabular-nums" placeholder="300" value={line.unitPurchasePrice} onChange={(e) => { const next = [...pLines]; next[idx].unitPurchasePrice = e.target.value; setPLines(next); }} required />
                      </Field>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      <span>
                        Adds <strong style={{ color: 'var(--text-primary)' }}>{addedBase} {inv?.baseUnit || ''}</strong> to stock • Line total: <strong style={{ color: 'var(--text-primary)' }}>{formatMoney(lineTotal, currencySymbol)}</strong>
                      </span>
                      {pLines.length > 1 && (
                        <button type="button" onClick={() => setPLines((p) => p.filter((_, i) => i !== idx))} className="underline cursor-pointer" style={{ color: 'var(--error-text)' }}>
                          Remove line
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <Field label="Notes (Optional)">
              <input type="text" className="pos-input text-xs" placeholder="Delivery note or bill details" value={pNotes} onChange={(e) => setPNotes(e.target.value)} />
            </Field>

            <div className="flex items-center justify-between px-4 py-3 rounded-xl border text-sm font-bold tabular-nums" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}>
              <span>Total Purchase Amount</span>
              <span>{formatMoney(pLines.reduce((s, l) => s + (Number(l.quantityPurchased) || 0) * (Number(l.unitPurchasePrice) || 0), 0), currencySymbol)}</span>
            </div>

            <ErrorBox message={modalError} />

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPurModalOpen(false)} className="btn-secondary">Cancel</button>
              <button type="submit" disabled={activeItems.length === 0} className="btn-primary">Save Purchase &amp; Add Stock</button>
            </div>
          </form>
        </ModalShell>
      )}

      {supModal.open && (
        <ModalShell
          title={supModal.editing ? 'Edit Supplier' : 'Add Supplier'}
          subtitle="Vendor details are saved locally for quick purchase selection."
          maxWidth="max-w-md"
          onClose={() => setSupModal({ open: false, editing: null })}
        >
          <form onSubmit={handleSaveSupplier} className="space-y-3.5">
            <Field label="Supplier Name *">
              <input type="text" className="pos-input" placeholder="e.g. ABC Foods & Spices" value={sName} onChange={(e) => setSName(e.target.value)} autoFocus required />
            </Field>
            <Field label="Phone Number">
              <input type="text" className="pos-input font-mono-num" placeholder="03XX-XXXXXXX" value={sPhone} onChange={(e) => setSPhone(e.target.value)} />
            </Field>
            <Field label="Email (Optional)">
              <input type="email" className="pos-input" placeholder="vendor@example.com" value={sEmail} onChange={(e) => setSEmail(e.target.value)} />
            </Field>
            <Field label="Address (Optional)">
              <input type="text" className="pos-input" placeholder="Market / Street / Area" value={sAddr} onChange={(e) => setSAddr(e.target.value)} />
            </Field>
            <Field label="Notes (Optional)">
              <textarea rows={2} className="pos-input resize-none" placeholder="Supply days, credit terms, notes..." value={sNotes} onChange={(e) => setSNotes(e.target.value)} />
            </Field>
            <ErrorBox message={modalError} />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setSupModal({ open: false, editing: null })} className="btn-secondary">Cancel</button>
              <button type="submit" className="btn-primary">Save Supplier</button>
            </div>
          </form>
        </ModalShell>
      )}

      {adjModalItem && (
        <ModalShell
          title={`Adjust Stock: ${adjModalItem.name}`}
          subtitle={`Current on-hand: ${adjModalItem.currentQty} ${adjModalItem.baseUnit} • Available: ${adjModalItem.availableQty} ${adjModalItem.baseUnit}`}
          maxWidth="max-w-md"
          onClose={() => setAdjModalItem(null)}
        >
          <form onSubmit={handleAdjustStock} className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => { setADir('add'); setAReason('stock_addition'); }} className={aDir === 'add' ? 'btn-primary text-xs' : 'btn-secondary text-xs'}>
                + Add Stock
              </button>
              <button type="button" onClick={() => { setADir('deduct'); setAReason('wastage'); }} className={aDir === 'deduct' ? 'btn-danger text-xs' : 'btn-secondary text-xs'}>
                − Deduct Stock
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Quantity *">
                <input type="number" step="any" min="0.001" className="pos-input text-xs tabular-nums" placeholder="e.g. 50" value={aQty} onChange={(e) => setAQty(e.target.value)} autoFocus required />
              </Field>
              <Field label="Unit">
                <select className="pos-input text-xs" value={aUnit} onChange={(e) => setAUnit(e.target.value as 'base' | 'purchase')}>
                  <option value="base">{adjModalItem.baseUnit}</option>
                  <option value="purchase">{adjModalItem.purchaseUnit} (×{adjModalItem.conversionQty})</option>
                </select>
              </Field>
            </div>
            <Field label="Adjustment Reason">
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
            </Field>
            <Field label="Notes (Optional)">
              <input type="text" className="pos-input text-xs" placeholder="Explain why this adjustment was made" value={aNotes} onChange={(e) => setANotes(e.target.value)} />
            </Field>
            <ErrorBox message={modalError} />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAdjModalItem(null)} className="btn-secondary">Cancel</button>
              <button type="submit" className="btn-primary">Apply Adjustment</button>
            </div>
          </form>
        </ModalShell>
      )}

      {addonModal.open && (
        <ModalShell
          title={addonModal.editing ? `Edit Add-on: ${addonModal.editing.name}` : 'Create Add-on / Extra Topping'}
          subtitle="Charges are shown separately in the Order Drawer & receipt, and ingredients auto-deduct on print."
          maxWidth="max-w-lg"
          onClose={() => setAddonModal({ open: false, editing: null })}
        >
          <form onSubmit={handleSaveAddon} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Add-on Name *">
                <input type="text" className="pos-input" placeholder="e.g. Extra Cheese" value={adName} onChange={(e) => setAdName(e.target.value)} autoFocus required />
              </Field>
              <Field label={`Selling Price (${currencySymbol}) *`}>
                <input type="number" step="any" min="0" className="pos-input tabular-nums" placeholder="100" value={adPrice} onChange={(e) => setAdPrice(e.target.value)} required />
              </Field>
            </div>
            <Field label="Description (Optional)">
              <input type="text" className="pos-input text-xs" placeholder="Short note (optional)" value={adDesc} onChange={(e) => setAdDesc(e.target.value)} />
            </Field>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Mapped Inventory Consumption
                </span>
                <button
                  type="button"
                  disabled={activeItems.length === 0}
                  onClick={() => activeItems[0] && setAdIngs((p) => [...p, { inventoryItemId: activeItems[0].id, quantity: '15' }])}
                  className="btn-secondary py-1 px-2 text-xs"
                >
                  <Plus className="w-3 h-3" /> Add Ingredient
                </button>
              </div>
              {adIngs.length === 0 ? (
                <div className="text-xs p-3 rounded-lg border border-dashed text-center" style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}>
                  No ingredients mapped yet.
                </div>
              ) : (
                adIngs.map((row, idx) => {
                  const inv = items.find((i) => i.id === row.inventoryItemId);
                  return (
                    <div key={idx} className="flex items-center gap-2">
                      <select
                        className="pos-input text-xs flex-1"
                        value={row.inventoryItemId}
                        onChange={(e) => {
                          const n = [...adIngs];
                          n[idx].inventoryItemId = e.target.value;
                          setAdIngs(n);
                        }}
                      >
                        {activeItems.map((it) => <option key={it.id} value={it.id}>{it.name} ({it.baseUnit})</option>)}
                      </select>
                      <input
                        type="number"
                        step="any"
                        min="0.01"
                        className="pos-input text-xs w-24 tabular-nums"
                        placeholder={inv?.baseUnit || 'qty'}
                        value={row.quantity}
                        onChange={(e) => {
                          const n = [...adIngs];
                          n[idx].quantity = e.target.value;
                          setAdIngs(n);
                        }}
                      />
                      <button type="button" onClick={() => setAdIngs((p) => p.filter((_, i) => i !== idx))} className="btn-ghost p-1.5">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
            <div className="px-3.5 py-2.5 rounded-xl border flex justify-between text-xs tabular-nums" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Est. Cost / Profit</span>
              <span className="font-semibold">
                {formatMoney(addonLiveCost, currencySymbol)} cost •{' '}
                <span style={{ color: (Number(adPrice) || 0) - addonLiveCost >= 0 ? 'var(--success-text)' : 'var(--error-text)' }}>
                  {formatMoney((Number(adPrice) || 0) - addonLiveCost, currencySymbol)} profit
                </span>
              </span>
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input type="checkbox" checked={adAvail} onChange={(e) => setAdAvail(e.target.checked)} className="w-4 h-4 rounded accent-neutral-700" />
              Available in Order Drawer
            </label>
            <ErrorBox message={modalError} />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAddonModal({ open: false, editing: null })} className="btn-secondary">Cancel</button>
              <button type="submit" className="btn-primary">Save Add-on</button>
            </div>
          </form>
        </ModalShell>
      )}

      {purDetail && (
        <ModalShell
          title={`Purchase ${purDetail.purchaseNumber}`}
          subtitle={`${purDetail.purchaseDate} • ${purDetail.supplierName}${purDetail.supplierPhone ? ` (${purDetail.supplierPhone})` : ''}`}
          maxWidth="max-w-lg"
          onClose={() => setPurDetail(null)}
        >
          <div className="space-y-3 text-xs">
            {purDetail.invoiceNumber && (
              <div style={{ color: 'var(--text-secondary)' }}>Invoice / Ref: <strong style={{ color: 'var(--text-primary)' }}>{purDetail.invoiceNumber}</strong></div>
            )}
            <div className="divide-y rounded-xl border overflow-hidden" style={{ borderColor: 'var(--border-color)' }}>
              {purDetail.items.map((i) => (
                <div key={i.id} className="p-3 flex items-center justify-between gap-3" style={{ backgroundColor: 'var(--bg-surface)' }}>
                  <div>
                    <div className="font-semibold text-[13px]">{i.itemNameSnapshot}</div>
                    <div className="mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                      {i.quantityPurchased} {i.purchaseUnit} × {formatMoney(i.unitPurchasePrice, currencySymbol)} → <strong style={{ color: 'var(--success-text)' }}>+{i.addedBaseQty} {i.baseUnit}</strong>
                    </div>
                  </div>
                  <span className="font-bold tabular-nums">{formatMoney(i.lineTotal, currencySymbol)}</span>
                </div>
              ))}
            </div>
            {purDetail.notes && (
              <div className="p-3 rounded-lg border" style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}>
                {purDetail.notes}
              </div>
            )}
            <div className="flex justify-between text-base font-bold pt-2 border-t tabular-nums" style={{ borderColor: 'var(--border-color)' }}>
              <span>Total Purchase</span>
              <span>{formatMoney(purDetail.totalAmount, currencySymbol)}</span>
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  );
}
