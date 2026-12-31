import { useMemo, useState, type FormEvent } from 'react';
import {
  Plus,
  Search,
  Pencil,
  Archive,
  RotateCcw,
  Eye,
  EyeOff,
  X,
  ImagePlus,
  SlidersHorizontal,
} from 'lucide-react';
import type { CategoryRecord, Product, ProductCategory, ProductInput } from '../types';
import { formatMoney } from '../lib/format';
import { getPosApi, unwrap } from '../lib/posApi';

interface ProductsViewProps {
  categories: CategoryRecord[];
  products: Product[];
  selectedCategory: ProductCategory | 'all';
  onChangeCategory: (category: ProductCategory | 'all') => void;
  currencySymbol: string;
  hideCost: boolean;
  onToggleHideCost: () => void;
  cartQuantities: Record<string, number>;
  onAddProduct: (product: Product) => void;
  onRefreshProducts: () => Promise<void>;
  onRefreshCategories: () => Promise<void>;
  onNotify: (type: 'success' | 'error', title: string, description?: string) => void;
  startInManageMode?: boolean;
}

const BUILTIN_IMAGES = [
  { label: 'Fajita Pizza', path: './images/pizza-fajita.png' },
  { label: 'Tikka Pizza', path: './images/pizza-tikka.png' },
  { label: 'Pepperoni Pizza', path: './images/pizza-pepperoni.png' },
  { label: 'Zinger Burger', path: './images/zinger-burger.png' },
  { label: 'Double Zinger', path: './images/double-zinger.png' },
  { label: 'Paratha Roll', path: './images/tikka-paratha-roll.png' },
  { label: 'Garlic Roll', path: './images/cat-rolls.png' },
  { label: 'Crispy Fries', path: './images/crispy-fries.png' },
  { label: 'Cold Drink', path: './images/cold-drink.png' },
  { label: 'Fries & Drink', path: './images/loaded-fries-drink.png' },
];

export function ProductsView({
  categories,
  products,
  selectedCategory,
  onChangeCategory,
  currencySymbol,
  hideCost,
  onToggleHideCost,
  cartQuantities,
  onAddProduct,
  onRefreshProducts,
  onRefreshCategories,
  onNotify,
  startInManageMode = false,
}: ProductsViewProps) {
  const categoryNames = useMemo(
    () => categories.map((c) => c.name),
    [categories]
  );
  const [manageMode, setManageMode] = useState(startInManageMode);
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [formName, setFormName] = useState('');
  const [formCategory, setFormCategory] = useState<ProductCategory>('Pizza');
  const [formPrice, setFormPrice] = useState('');
  const [formCost, setFormCost] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formImage, setFormImage] = useState('./images/pizza-fajita.png');
  const [formAvailable, setFormAvailable] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (!showArchived && p.isArchived) return false;
      if (selectedCategory !== 'all' && p.category !== selectedCategory) return false;
      if (q && !p.name.toLowerCase().includes(q) && !p.description.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [products, selectedCategory, search, showArchived]);

  const openCreateModal = () => {
    setEditing(null);
    setFormName('');
    setFormCategory(
      selectedCategory === 'all' ? categoryNames[0] || 'Pizza' : selectedCategory
    );
    setFormPrice('');
    setFormCost('');
    setFormDesc('');
    setFormImage('./images/pizza-fajita.png');
    setFormAvailable(true);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (product: Product) => {
    setEditing(product);
    setFormName(product.name);
    setFormCategory(product.category);
    setFormPrice(String(product.sellingPrice));
    setFormCost(String(product.costPrice));
    setFormDesc(product.description);
    setFormImage(product.imagePath || './images/cat-pizza.png');
    setFormAvailable(product.isAvailable);
    setFormError(null);
    setModalOpen(true);
  };

  const handlePickImage = async () => {
    try {
      const dataUrl = await unwrap(getPosApi().settings.pickImage());
      if (dataUrl) setFormImage(dataUrl);
    } catch (err) {
      onNotify('error', 'Image selection failed', err instanceof Error ? err.message : undefined);
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const price = Number(formPrice);
    const cost = Number(formCost || 0);
    if (formName.trim().length < 2) {
      setFormError('Product name must be at least 2 characters.');
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      setFormError('Selling price must be greater than 0.');
      return;
    }
    if (!Number.isFinite(cost) || cost < 0) {
      setFormError('Configured cost must be 0 or greater.');
      return;
    }

    const payload: ProductInput = {
      id: editing?.id,
      name: formName.trim(),
      category: formCategory,
      imagePath: formImage,
      sellingPrice: price,
      costPrice: cost,
      description: formDesc.trim(),
      isAvailable: formAvailable,
    };

    try {
      setSaving(true);
      const api = getPosApi();
      if (editing) {
        await unwrap(api.products.update(payload));
        onNotify('success', 'Product updated', `${payload.name} saved to SQLite.`);
      } else {
        await unwrap(api.products.create(payload));
        onNotify('success', 'Product added', `${payload.name} is now in the catalogue.`);
      }
      await onRefreshProducts();
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save product.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleArchive = async (product: Product) => {
    try {
      await unwrap(getPosApi().products.setArchived(product.id, !product.isArchived));
      await onRefreshProducts();
      onNotify(
        'success',
        product.isArchived ? 'Product restored' : 'Product archived',
        product.isArchived
          ? `${product.name} is active in the catalogue again.`
          : `${product.name} removed from new orders. Historical orders remain untouched.`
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
      {/* Category Pills & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => onChangeCategory('all')}
            className={selectedCategory === 'all' ? 'btn-primary py-2 px-3 text-xs' : 'btn-secondary py-2 px-3 text-xs'}
          >
            All Categories
          </button>
          {categoryNames.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => onChangeCategory(cat)}
              className={
                selectedCategory === cat ? 'btn-primary py-2 px-3 text-xs' : 'btn-secondary py-2 px-3 text-xs'
              }
            >
              {cat}
            </button>
          ))}
          <button
            type="button"
            onClick={async () => {
              const name = window.prompt('Enter new category name (e.g. Pasta, Shakes, Wings):');
              if (!name || name.trim().length < 2) return;
              try {
                await unwrap(getPosApi().categories.create({ name: name.trim() }));
                await onRefreshCategories();
                onChangeCategory(name.trim());
                onNotify('success', 'Category added', `"${name.trim()}" is now ready.`);
              } catch (err) {
                onNotify('error', 'Could not add category', err instanceof Error ? err.message : undefined);
              }
            }}
            className="btn-ghost py-2 px-2.5 text-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            Category
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleHideCost}
            className="btn-secondary py-2 px-3 text-xs"
            title="Toggle internal cost and profit visibility (Cashier Mode)"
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
            {manageMode ? 'Back to Catalogue' : 'Manage Products'}
          </button>
          <button type="button" onClick={openCreateModal} className="btn-primary py-2 px-3 text-xs">
            <Plus className="w-3.5 h-3.5" />
            Add Product
          </button>
        </div>
      </div>

      {/* Search Bar */}
      <div className="flex flex-wrap items-center gap-3 mb-5">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search
            className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: 'var(--text-secondary)' }}
          />
          <input
            type="text"
            className="pos-input pl-9 py-2 text-sm"
            placeholder="Search products..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {manageMode && (
          <label className="flex items-center gap-2 text-xs cursor-pointer select-none" style={{ color: 'var(--text-secondary)' }}>
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="w-4 h-4 rounded accent-neutral-700"
            />
            Show archived products
          </label>
        )}
      </div>

      {/* Manage Mode Table */}
      {manageMode ? (
        <div className="pos-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr
                className="border-b text-xs uppercase tracking-wider"
                style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}
              >
                <th className="text-left font-medium px-4 py-3">Product</th>
                <th className="text-left font-medium px-4 py-3">Category</th>
                <th className="text-right font-medium px-4 py-3">Price</th>
                <th className="text-right font-medium px-4 py-3">Cost</th>
                <th className="text-right font-medium px-4 py-3">Est. Profit</th>
                <th className="text-right font-medium px-4 py-3">Margin</th>
                <th className="text-left font-medium px-4 py-3">Status</th>
                <th className="text-right font-medium px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
                    No products match the current filter.
                  </td>
                </tr>
              ) : (
                filtered.map((p) => (
                  <tr
                    key={p.id}
                    className="border-b last:border-b-0 transition-colors"
                    style={{ borderColor: 'var(--border-color)', opacity: p.isArchived ? 0.65 : 1 }}
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <img
                          src={p.imagePath || './images/cat-pizza.png'}
                          alt={p.name}
                          className="w-10 h-10 rounded-lg object-cover shrink-0 border"
                          style={{ borderColor: 'var(--border-color)' }}
                        />
                        <div className="min-w-0">
                          <div className="font-semibold truncate max-w-[220px]" style={{ color: 'var(--text-primary)' }}>
                            {p.name}
                          </div>
                          {p.description && (
                            <div className="text-[11px] truncate max-w-[220px]" style={{ color: 'var(--text-secondary)' }}>
                              {p.description}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="badge-neutral">{p.category}</span>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                      {formatMoney(p.sellingPrice, currencySymbol)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                      {formatMoney(p.costPrice, currencySymbol)}
                    </td>
                    <td className="px-4 py-3 text-right font-medium tabular-nums" style={{ color: 'var(--success-text)' }}>
                      {formatMoney(p.estimatedProfit, currencySymbol)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums" style={{ color: 'var(--success-text)' }}>
                      {p.marginPercent.toFixed(1)}%
                    </td>
                    <td className="px-4 py-3">
                      {p.isArchived ? (
                        <span className="badge-neutral">Archived</span>
                      ) : p.isAvailable ? (
                        <span className="badge-success">Available</span>
                      ) : (
                        <span className="badge-warning">Unavailable</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => openEditModal(p)}
                          className="btn-ghost py-1.5 px-2 text-xs"
                          title="Edit product"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleArchive(p)}
                          className="btn-ghost py-1.5 px-2 text-xs"
                          title={p.isArchived ? 'Restore product' : 'Archive product'}
                        >
                          {p.isArchived ? (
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
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        /* Catalogue Card Grid */
        filtered.length === 0 ? (
          <div className="pos-card p-12 text-center">
            <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
              No products found in this view
            </p>
            <p className="text-xs mt-1 mb-4" style={{ color: 'var(--text-secondary)' }}>
              Add a new menu item or switch categories.
            </p>
            <button type="button" onClick={openCreateModal} className="btn-primary text-xs">
              <Plus className="w-3.5 h-3.5" />
              Add First Product
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            {filtered
              .filter((p) => !p.isArchived)
              .map((p) => {
                const qtyInCart = cartQuantities[p.id] ?? 0;
                return (
                  <div key={p.id} className="pos-card overflow-hidden flex flex-col">
                    <div className="relative h-40 overflow-hidden" style={{ backgroundColor: 'var(--bg-surface)' }}>
                      <img
                        src={p.imagePath || './images/cat-pizza.png'}
                        alt={p.name}
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute top-2.5 left-2.5">
                        {p.isAvailable ? (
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
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <h3 className="text-sm font-semibold leading-snug" style={{ color: 'var(--text-primary)' }}>
                          {p.name}
                        </h3>
                        <span className="text-sm font-bold whitespace-nowrap tabular-nums" style={{ color: 'var(--text-primary)' }}>
                          {formatMoney(p.sellingPrice, currencySymbol)}
                        </span>
                      </div>

                      {!hideCost && (
                        <div
                          className="grid grid-cols-3 gap-2 text-[11px] py-2 mb-3 border-y tabular-nums"
                          style={{ borderColor: 'var(--border-color)' }}
                        >
                          <div>
                            <div style={{ color: 'var(--text-secondary)' }}>Cost</div>
                            <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                              {formatMoney(p.costPrice, currencySymbol)}
                            </div>
                          </div>
                          <div>
                            <div style={{ color: 'var(--text-secondary)' }}>Est. Profit</div>
                            <div className="font-semibold" style={{ color: 'var(--success-text)' }}>
                              {formatMoney(p.estimatedProfit, currencySymbol)}
                            </div>
                          </div>
                          <div>
                            <div style={{ color: 'var(--text-secondary)' }}>Margin</div>
                            <div className="font-semibold" style={{ color: 'var(--success-text)' }}>
                              {p.marginPercent.toFixed(1)}%
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="mt-auto flex items-center gap-2">
                        <button
                          type="button"
                          disabled={!p.isAvailable}
                          onClick={() => onAddProduct(p)}
                          className="btn-primary flex-1 text-xs py-2"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          {p.isAvailable ? 'Add to Order' : 'Unavailable'}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(p)}
                          className="btn-secondary p-2"
                          title="Edit product"
                          aria-label="Edit product"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
          </div>
        )
      )}

      {/* Add / Edit Product Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(0,0,0,0.58)' }}
        >
          <div className="pos-card w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 animate-dialog-in">
            <div className="flex items-center justify-between mb-5">
              <div>
                <h2 className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {editing ? 'Edit Product' : 'Add New Product'}
                </h2>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  Changes save locally to SQLite and never alter historical orders.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="btn-ghost p-1.5"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              <div className="flex items-center gap-4">
                <img
                  src={formImage || './images/cat-pizza.png'}
                  alt="Preview"
                  className="w-24 h-20 rounded-lg object-cover border shrink-0"
                  style={{ borderColor: 'var(--border-color)' }}
                />
                <div className="space-y-2 flex-1 min-w-0">
                  <button type="button" onClick={handlePickImage} className="btn-secondary text-xs py-1.5 px-3">
                    <ImagePlus className="w-3.5 h-3.5" />
                    Choose Local Image...
                  </button>
                  <select
                    className="pos-input text-xs py-1.5"
                    value={BUILTIN_IMAGES.some((i) => i.path === formImage) ? formImage : ''}
                    onChange={(e) => e.target.value && setFormImage(e.target.value)}
                  >
                    <option value="">Or pick a built-in photo...</option>
                    {BUILTIN_IMAGES.map((img) => (
                      <option key={img.path} value={img.path}>
                        {img.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  Product Name *
                </label>
                <input
                  type="text"
                  className="pos-input"
                  placeholder="e.g. Chicken Fajita Pizza (Large)"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                    Category *
                  </label>
                  <select
                    className="pos-input"
                    value={formCategory}
                    onChange={(e) => setFormCategory(e.target.value as ProductCategory)}
                  >
                    {categoryNames.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                    Selling Price ({currencySymbol}) *
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    className="pos-input tabular-nums"
                    placeholder="1450"
                    value={formPrice}
                    onChange={(e) => setFormPrice(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                    Configured Cost ({currencySymbol})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    className="pos-input tabular-nums"
                    placeholder="820"
                    value={formCost}
                    onChange={(e) => setFormCost(e.target.value)}
                  />
                </div>
              </div>

              {/* Live Profit Preview */}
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
                  placeholder="Short menu description..."
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.target.value)}
                />
              </div>

              <label className="flex items-center gap-2.5 text-sm cursor-pointer select-none" style={{ color: 'var(--text-primary)' }}>
                <input
                  type="checkbox"
                  checked={formAvailable}
                  onChange={(e) => setFormAvailable(e.target.checked)}
                  className="w-4 h-4 rounded accent-neutral-700"
                />
                Available for ordering (manual toggle — no stock tracking)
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
                  {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
