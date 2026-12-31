import { useMemo, useState, type FormEvent } from 'react';
import {
  Plus,
  Search,
  Pencil,
  Archive,
  RotateCcw,
  Trash2,
  X,
  ImagePlus,
  SlidersHorizontal,
  Eye,
  EyeOff,
} from 'lucide-react';
import type { Deal, DealInput, Product } from '../types';
import { formatMoney } from '../lib/format';
import { getPosApi, unwrap } from '../lib/posApi';

interface DealsViewProps {
  deals: Deal[];
  products: Product[];
  currencySymbol: string;
  hideCost: boolean;
  onToggleHideCost: () => void;
  cartQuantities: Record<string, number>;
  onAddDeal: (deal: Deal) => void;
  onRefreshDeals: () => Promise<void>;
  onNotify: (type: 'success' | 'error', title: string, description?: string) => void;
  startInManageMode?: boolean;
}

const DEAL_IMAGES = [
  { label: 'Burger Deal Box', path: './images/burger-deal.png' },
  { label: 'Family Pizza Feast', path: './images/pizza-fajita.png' },
  { label: 'Duo Roll Box', path: './images/cat-rolls.png' },
  { label: 'Loaded Fries Combo', path: './images/loaded-fries-drink.png' },
];

export function DealsView({
  deals,
  products,
  currencySymbol,
  hideCost,
  onToggleHideCost,
  cartQuantities,
  onAddDeal,
  onRefreshDeals,
  onNotify,
  startInManageMode = false,
}: DealsViewProps) {
  const [manageMode, setManageMode] = useState(startInManageMode);
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Deal | null>(null);
  const [formName, setFormName] = useState('');
  const [formPrice, setFormPrice] = useState('');
  const [formCost, setFormCost] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formImage, setFormImage] = useState('./images/burger-deal.png');
  const [formAvailable, setFormAvailable] = useState(true);
  const [formItems, setFormItems] = useState<Array<{ productId: string; quantity: number }>>([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const activeProducts = useMemo(() => products.filter((p) => !p.isArchived), [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return deals.filter((d) => {
      if (!showArchived && d.isArchived) return false;
      if (q && !d.name.toLowerCase().includes(q) && !d.description.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [deals, search, showArchived]);

  const openCreateModal = () => {
    setEditing(null);
    setFormName('');
    setFormPrice('');
    setFormCost('');
    setFormDesc('');
    setFormImage('./images/burger-deal.png');
    setFormAvailable(true);
    setFormItems(activeProducts[0] ? [{ productId: activeProducts[0].id, quantity: 1 }] : []);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (deal: Deal) => {
    setEditing(deal);
    setFormName(deal.name);
    setFormPrice(String(deal.sellingPrice));
    setFormCost(String(deal.costPrice));
    setFormDesc(deal.description);
    setFormImage(deal.imagePath || './images/burger-deal.png');
    setFormAvailable(deal.isAvailable);
    setFormItems(deal.items.map((i) => ({ productId: i.productId, quantity: i.quantity })));
    setFormError(null);
    setModalOpen(true);
  };

  const suggestedCost = useMemo(() => {
    return formItems.reduce((sum, item) => {
      const p = products.find((prod) => prod.id === item.productId);
      return sum + (p ? p.costPrice * item.quantity : 0);
    }, 0);
  }, [formItems, products]);

  const handlePickImage = async () => {
    try {
      const dataUrl = await unwrap(getPosApi().settings.pickImage());
      if (dataUrl) setFormImage(dataUrl);
    } catch (err) {
      onNotify('error', 'Image selection failed', err instanceof Error ? err.message : undefined);
    }
  };

  const handleAddLine = () => {
    const first = activeProducts[0];
    if (!first) return;
    setFormItems((prev) => [...prev, { productId: first.id, quantity: 1 }]);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const price = Number(formPrice);
    const cost = Number(formCost || 0);

    if (formName.trim().length < 2) {
      setFormError('Deal name must be at least 2 characters.');
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      setFormError('Deal selling price must be greater than 0.');
      return;
    }
    if (!Number.isFinite(cost) || cost < 0) {
      setFormError('Deal cost must be 0 or greater.');
      return;
    }
    if (formItems.length === 0) {
      setFormError('Please add at least one included product.');
      return;
    }

    const payload: DealInput = {
      id: editing?.id,
      name: formName.trim(),
      imagePath: formImage,
      sellingPrice: price,
      costPrice: cost,
      description: formDesc.trim(),
      isAvailable: formAvailable,
      items: formItems,
    };

    try {
      setSaving(true);
      const api = getPosApi();
      if (editing) {
        await unwrap(api.deals.update(payload));
        onNotify('success', 'Deal updated', `${payload.name} saved locally.`);
      } else {
        await unwrap(api.deals.create(payload));
        onNotify('success', 'Deal created', `${payload.name} is ready for ordering.`);
      }
      await onRefreshDeals();
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save deal.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleArchive = async (deal: Deal) => {
    try {
      await unwrap(getPosApi().deals.setArchived(deal.id, !deal.isArchived));
      await onRefreshDeals();
      onNotify(
        'success',
        deal.isArchived ? 'Deal restored' : 'Deal archived',
        deal.isArchived
          ? `${deal.name} is active again.`
          : `${deal.name} archived. Historical order snapshots remain preserved.`
      );
    } catch (err) {
      onNotify('error', 'Action failed', err instanceof Error ? err.message : undefined);
    }
  };

  const livePrice = Number(formPrice) || 0;
  const liveCost = Number(formCost) || 0;
  const liveProfit = livePrice - liveCost;
  const liveMargin = livePrice > 0 ? (liveProfit / livePrice) * 100 : 0;

  return (
    <div className="p-5 lg:p-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search
            className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: 'var(--text-secondary)' }}
          />
          <input
            type="text"
            className="pos-input pl-9 py-2 text-sm"
            placeholder="Search deals & combos..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleHideCost}
            className="btn-secondary py-2 px-3 text-xs"
          >
            {hideCost ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            {hideCost ? 'Show Cost/Profit' : 'Cashier Mode'}
          </button>
          <button
            type="button"
            onClick={() => setManageMode((v) => !v)}
            className={manageMode ? 'btn-primary py-2 px-3 text-xs' : 'btn-secondary py-2 px-3 text-xs'}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            {manageMode ? 'Back to Catalogue' : 'Manage Deals'}
          </button>
          <button type="button" onClick={openCreateModal} className="btn-primary py-2 px-3 text-xs">
            <Plus className="w-3.5 h-3.5" />
            Create Deal
          </button>
        </div>
      </div>

      {manageMode && (
        <label className="flex items-center gap-2 text-xs mb-4 cursor-pointer select-none" style={{ color: 'var(--text-secondary)' }}>
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
            className="w-4 h-4 rounded accent-neutral-700"
          />
          Show archived deals
        </label>
      )}

      {manageMode ? (
        <div className="pos-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr
                className="border-b text-xs uppercase tracking-wider"
                style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}
              >
                <th className="text-left font-medium px-4 py-3">Deal</th>
                <th className="text-left font-medium px-4 py-3">Included Items</th>
                <th className="text-right font-medium px-4 py-3">Price</th>
                <th className="text-right font-medium px-4 py-3">Cost</th>
                <th className="text-right font-medium px-4 py-3">Profit</th>
                <th className="text-right font-medium px-4 py-3">Margin</th>
                <th className="text-left font-medium px-4 py-3">Status</th>
                <th className="text-right font-medium px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((d) => (
                <tr
                  key={d.id}
                  className="border-b last:border-b-0"
                  style={{ borderColor: 'var(--border-color)', opacity: d.isArchived ? 0.65 : 1 }}
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <img
                        src={d.imagePath || './images/burger-deal.png'}
                        alt={d.name}
                        className="w-12 h-10 rounded-lg object-cover border shrink-0"
                        style={{ borderColor: 'var(--border-color)' }}
                      />
                      <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {d.name}
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {d.items.map((i) => `${i.quantity}× ${i.productName}`).join(', ')}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                    {formatMoney(d.sellingPrice, currencySymbol)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    {formatMoney(d.costPrice, currencySymbol)}
                  </td>
                  <td className="px-4 py-3 text-right font-medium tabular-nums" style={{ color: 'var(--success-text)' }}>
                    {formatMoney(d.estimatedProfit, currencySymbol)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums" style={{ color: 'var(--success-text)' }}>
                    {d.marginPercent.toFixed(1)}%
                  </td>
                  <td className="px-4 py-3">
                    {d.isArchived ? (
                      <span className="badge-neutral">Archived</span>
                    ) : d.isAvailable ? (
                      <span className="badge-success">Available</span>
                    ) : (
                      <span className="badge-warning">Unavailable</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1">
                      <button type="button" onClick={() => openEditModal(d)} className="btn-ghost py-1.5 px-2 text-xs">
                        <Pencil className="w-3.5 h-3.5" />
                        Edit
                      </button>
                      <button type="button" onClick={() => handleToggleArchive(d)} className="btn-ghost py-1.5 px-2 text-xs">
                        {d.isArchived ? (
                          <>
                            <RotateCcw className="w-3.5 h-3.5" />
                            Restore
                          </>
                        ) : (
                          <>
                            <Archive className="w-3.5 h-3.5" />
                            Archive
                          </>
                        )}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered
            .filter((d) => !d.isArchived)
            .map((d) => {
              const qtyInCart = cartQuantities[d.id] ?? 0;
              return (
                <div key={d.id} className="pos-card overflow-hidden flex flex-col">
                  <div className="relative h-44 overflow-hidden" style={{ backgroundColor: 'var(--bg-surface)' }}>
                    <img
                      src={d.imagePath || './images/burger-deal.png'}
                      alt={d.name}
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute top-2.5 left-2.5">
                      {d.isAvailable ? (
                        <span className="badge-success">Available</span>
                      ) : (
                        <span className="badge-warning">Unavailable</span>
                      )}
                    </div>
                    {qtyInCart > 0 && (
                      <div className="absolute top-2.5 right-2.5">
                        <span
                          className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold tabular-nums"
                          style={{
                            backgroundColor: 'var(--accent-bg)',
                            color: 'var(--accent-text)',
                          }}
                        >
                          {qtyInCart} in order
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="p-4 flex-1 flex flex-col">
                    <div className="flex items-start justify-between gap-2 mb-1.5">
                      <h3 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {d.name}
                      </h3>
                      <span className="text-base font-bold whitespace-nowrap tabular-nums" style={{ color: 'var(--text-primary)' }}>
                        {formatMoney(d.sellingPrice, currencySymbol)}
                      </span>
                    </div>

                    <ul className="space-y-0.5 text-xs mb-2" style={{ color: 'var(--text-secondary)' }}>
                      {d.items.map((item) => (
                        <li key={item.productId}>
                          • {item.quantity}× {item.productName}
                        </li>
                      ))}
                    </ul>

                    {d.recipeIngredientsSummary && d.recipeIngredientsSummary.length > 0 && (
                      <div className="text-[10px] mb-2.5 px-2.5 py-1.5 rounded-lg border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}>
                        <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>Stock Deduction: </span>
                        {d.recipeIngredientsSummary.map((r) => `${r.quantity}${r.baseUnit} ${r.inventoryItemName}`).join(', ')}
                      </div>
                    )}

                    {!hideCost && (
                      <div
                        className="grid grid-cols-3 gap-2 text-[11px] py-2 mb-3 border-y tabular-nums"
                        style={{ borderColor: 'var(--border-color)' }}
                      >
                        <div>
                          <div style={{ color: 'var(--text-secondary)' }}>Cost</div>
                          <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {formatMoney(d.costPrice, currencySymbol)}
                          </div>
                        </div>
                        <div>
                          <div style={{ color: 'var(--text-secondary)' }}>Est. Profit</div>
                          <div className="font-semibold" style={{ color: 'var(--success-text)' }}>
                            {formatMoney(d.estimatedProfit, currencySymbol)}
                          </div>
                        </div>
                        <div>
                          <div style={{ color: 'var(--text-secondary)' }}>Margin</div>
                          <div className="font-semibold" style={{ color: 'var(--success-text)' }}>
                            {d.marginPercent.toFixed(1)}%
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="mt-auto flex items-center gap-2">
                      <button
                        type="button"
                        disabled={!d.isAvailable}
                        onClick={() => onAddDeal(d)}
                        className="btn-primary flex-1 text-xs py-2"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Deal to Order
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(d)}
                        className="btn-secondary p-2"
                        title="Edit deal"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
        </div>
      )}

      {/* Create / Edit Deal Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(0,0,0,0.58)' }}
        >
          <div className="pos-card w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 animate-dialog-in">
            <div className="flex items-center justify-between mb-5">
              <div>
                <h2 className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {editing ? 'Edit Deal' : 'Create New Deal'}
                </h2>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  Historical deal order snapshots are always preserved.
                </p>
              </div>
              <button type="button" onClick={() => setModalOpen(false)} className="btn-ghost p-1.5">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              <div className="flex items-center gap-4">
                <img
                  src={formImage || './images/burger-deal.png'}
                  alt="Deal preview"
                  className="w-24 h-20 rounded-lg object-cover border shrink-0"
                  style={{ borderColor: 'var(--border-color)' }}
                />
                <div className="space-y-2 flex-1">
                  <button type="button" onClick={handlePickImage} className="btn-secondary text-xs py-1.5 px-3">
                    <ImagePlus className="w-3.5 h-3.5" />
                    Choose Local Image...
                  </button>
                  <select
                    className="pos-input text-xs py-1.5"
                    value={DEAL_IMAGES.some((i) => i.path === formImage) ? formImage : ''}
                    onChange={(e) => e.target.value && setFormImage(e.target.value)}
                  >
                    <option value="">Or pick a built-in photo...</option>
                    {DEAL_IMAGES.map((img) => (
                      <option key={img.path} value={img.path}>
                        {img.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  Deal Name *
                </label>
                <input
                  type="text"
                  className="pos-input"
                  placeholder="e.g. Family Pizza Feast"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  required
                />
              </div>

              {/* Included Products Builder */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Included Products *
                  </label>
                  <button type="button" onClick={handleAddLine} className="btn-secondary text-xs py-1 px-2.5">
                    <Plus className="w-3 h-3" />
                    Add Product
                  </button>
                </div>
                <div className="space-y-2">
                  {formItems.map((line, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <select
                        className="pos-input flex-1 text-xs py-2"
                        value={line.productId}
                        onChange={(e) => {
                          const next = [...formItems];
                          next[idx] = { ...next[idx], productId: e.target.value };
                          setFormItems(next);
                        }}
                      >
                        {activeProducts.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({formatMoney(p.sellingPrice, currencySymbol)})
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min="1"
                        className="pos-input w-20 text-xs py-2 text-center tabular-nums"
                        value={line.quantity}
                        onChange={(e) => {
                          const next = [...formItems];
                          next[idx] = {
                            ...next[idx],
                            quantity: Math.max(1, Math.round(Number(e.target.value) || 1)),
                          };
                          setFormItems(next);
                        }}
                      />
                      <button
                        type="button"
                        disabled={formItems.length <= 1}
                        onClick={() => setFormItems((prev) => prev.filter((_, i) => i !== idx))}
                        className="btn-ghost p-2"
                        aria-label="Remove product from deal"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                    Deal Selling Price ({currencySymbol}) *
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    className="pos-input tabular-nums"
                    placeholder="1150"
                    value={formPrice}
                    onChange={(e) => setFormPrice(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Configured Cost ({currencySymbol})
                    </label>
                    <button
                      type="button"
                      onClick={() => setFormCost(String(Math.round(suggestedCost)))}
                      className="text-[11px] underline cursor-pointer"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      Use sum ({formatMoney(suggestedCost, currencySymbol)})
                    </button>
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    className="pos-input tabular-nums"
                    placeholder={String(Math.round(suggestedCost))}
                    value={formCost}
                    onChange={(e) => setFormCost(e.target.value)}
                  />
                </div>
              </div>

              <div
                className="flex items-center justify-between px-3.5 py-2.5 rounded-lg border text-xs tabular-nums"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}
              >
                <span style={{ color: 'var(--text-secondary)' }}>Estimated Profit &amp; Margin</span>
                <span
                  className="font-semibold"
                  style={{ color: liveProfit >= 0 ? 'var(--success-text)' : 'var(--error-text)' }}
                >
                  {formatMoney(liveProfit, currencySymbol)} ({liveMargin.toFixed(1)}%)
                </span>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  Description (Optional)
                </label>
                <textarea
                  rows={2}
                  className="pos-input resize-none"
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.target.value)}
                  placeholder="Optional deal note..."
                />
              </div>

              <label className="flex items-center gap-2.5 text-sm cursor-pointer select-none" style={{ color: 'var(--text-primary)' }}>
                <input
                  type="checkbox"
                  checked={formAvailable}
                  onChange={(e) => setFormAvailable(e.target.checked)}
                  className="w-4 h-4 rounded accent-neutral-700"
                />
                Available for ordering
              </label>

              {formError && (
                <div
                  className="text-xs px-3 py-2 rounded-lg border"
                  style={{
                    backgroundColor: 'var(--error-bg)',
                    color: 'var(--error-text)',
                    borderColor: 'var(--error-border)',
                  }}
                >
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="btn-primary">
                  {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Deal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
