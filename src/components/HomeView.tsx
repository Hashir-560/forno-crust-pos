import { useMemo, useState, type FormEvent } from 'react';
import {
  Search,
  ArrowRight,
  ShoppingBag,
  PhoneCall,
  ReceiptText,
  Plus,
  X,
  FolderPlus,
  Trash2,
} from 'lucide-react';
import type { CategoryRecord, Deal, Product, ProductCategory } from '../types';
import { formatMoney } from '../lib/format';
import { getPosApi, unwrap } from '../lib/posApi';

interface HomeViewProps {
  categories: CategoryRecord[];
  products: Product[];
  deals: Deal[];
  currencySymbol: string;
  hideCost: boolean;
  cartItemCount: number;
  onSelectCategory: (category: ProductCategory) => void;
  onOpenDeals: () => void;
  onOpenWhatsApp: () => void;
  onOpenReports: () => void;
  onOpenOrderDrawer: () => void;
  onAddProduct: (product: Product) => void;
  onAddDeal: (deal: Deal) => void;
  onRefreshCategories: () => Promise<void>;
  onNotify: (type: 'success' | 'error', title: string, description?: string) => void;
}

const CAT_IMAGES = [
  { label: 'Pizza', path: './images/cat-pizza.png' },
  { label: 'Burger', path: './images/zinger-burger.png' },
  { label: 'Rolls', path: './images/cat-rolls.png' },
  { label: 'Fries & Drinks', path: './images/loaded-fries-drink.png' },
  { label: 'Deal Box', path: './images/burger-deal.png' },
  { label: 'Cold Drink', path: './images/cold-drink.png' },
];

export function HomeView({
  categories,
  products,
  deals,
  currencySymbol,
  hideCost,
  cartItemCount,
  onSelectCategory,
  onOpenDeals,
  onOpenWhatsApp,
  onOpenReports,
  onOpenOrderDrawer,
  onAddProduct,
  onAddDeal,
  onRefreshCategories,
  onNotify,
}: HomeViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [catName, setCatName] = useState('');
  const [catSubtitle, setCatSubtitle] = useState('');
  const [catImage, setCatImage] = useState('./images/cat-pizza.png');
  const [savingCat, setSavingCat] = useState(false);
  const [catError, setCatError] = useState<string | null>(null);

  const trimmed = searchQuery.trim().toLowerCase();

  const searchResults = useMemo(() => {
    if (!trimmed) return { products: [] as Product[], deals: [] as Deal[] };
    return {
      products: products.filter(
        (p) =>
          !p.isArchived &&
          (p.name.toLowerCase().includes(trimmed) ||
            p.category.toLowerCase().includes(trimmed) ||
            p.description.toLowerCase().includes(trimmed))
      ),
      deals: deals.filter(
        (d) =>
          !d.isArchived &&
          (d.name.toLowerCase().includes(trimmed) ||
            d.description.toLowerCase().includes(trimmed))
      ),
    };
  }, [products, deals, trimmed]);

  const countForCategory = (catNameVal: string) => {
    return products.filter(
      (p) => !p.isArchived && p.isAvailable && p.category.toLowerCase() === catNameVal.toLowerCase()
    ).length;
  };

  const activeDealsCount = deals.filter((d) => !d.isArchived && d.isAvailable).length;

  const handleCreateCategory = async (e: FormEvent) => {
    e.preventDefault();
    setCatError(null);
    if (catName.trim().length < 2) {
      setCatError('Please enter a category name (at least 2 characters).');
      return;
    }
    try {
      setSavingCat(true);
      await unwrap(
        getPosApi().categories.create({
          name: catName.trim(),
          subtitle: catSubtitle.trim(),
          imagePath: catImage,
        })
      );
      await onRefreshCategories();
      onNotify('success', 'Category added', `"${catName.trim()}" is now available in Home and Products.`);
      setCatName('');
      setCatSubtitle('');
      setCatModalOpen(false);
    } catch (err) {
      setCatError(err instanceof Error ? err.message : 'Unable to add category.');
    } finally {
      setSavingCat(false);
    }
  };

  const handleDeleteCategory = async (cat: CategoryRecord) => {
    try {
      await unwrap(getPosApi().categories.delete(cat.id));
      await onRefreshCategories();
      onNotify('success', 'Category deleted', `"${cat.name}" removed.`);
    } catch (err) {
      onNotify('error', 'Cannot delete category', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <div className="p-5 lg:p-6 max-w-5xl mx-auto animate-fade-in pb-24">
      {/* Global Search + Add Category Action */}
      <div className="flex items-center gap-2.5 mb-5">
        <div className="relative flex-1">
          <Search
            className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: 'var(--text-secondary)' }}
          />
          <input
            type="text"
            className="pos-input pl-10 pr-9 py-2.5 text-sm"
            placeholder="Search any product or deal (e.g. Chicken Fajita, Zinger, Burger Deal)..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded hover:opacity-80 cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            setCatError(null);
            setCatModalOpen(true);
          }}
          className="btn-secondary py-2.5 px-3 text-xs shrink-0"
          title="Add a new custom menu category"
        >
          <FolderPlus className="w-4 h-4" />
          <span className="hidden sm:inline">Add Category</span>
        </button>
      </div>

      {/* Live Global Search Results */}
      {trimmed ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              Search results for &ldquo;{searchQuery.trim()}&rdquo;
            </h2>
            <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              {searchResults.products.length + searchResults.deals.length} match(es)
            </span>
          </div>

          {searchResults.products.length === 0 && searchResults.deals.length === 0 ? (
            <div className="pos-card p-10 text-center">
              <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                No matching products or deals found
              </p>
              <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                Try another keyword or clear search to browse categories.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {searchResults.products.map((p) => (
                <div key={p.id} className="pos-card p-3 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <img
                      src={p.imagePath || './images/cat-pizza.png'}
                      alt={p.name}
                      className="w-16 h-14 rounded-lg object-cover shrink-0 border"
                      style={{ borderColor: 'var(--border-color)' }}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                          {p.name}
                        </span>
                        <span className="badge-neutral">{p.category}</span>
                        {!p.isAvailable && <span className="badge-warning">Unavailable</span>}
                      </div>
                      <div className="flex items-center gap-3 mt-1 text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {formatMoney(p.sellingPrice, currencySymbol)}
                        </span>
                        {!hideCost && (
                          <>
                            <span>Cost: {formatMoney(p.costPrice, currencySymbol)}</span>
                            <span style={{ color: 'var(--success-text)' }}>
                              Profit: {formatMoney(p.estimatedProfit, currencySymbol)} ({p.marginPercent.toFixed(1)}%)
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!p.isAvailable}
                    onClick={() => onAddProduct(p)}
                    className="btn-primary text-xs py-2 px-3 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                </div>
              ))}

              {searchResults.deals.map((d) => (
                <div key={d.id} className="pos-card p-3 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <img
                      src={d.imagePath || './images/burger-deal.png'}
                      alt={d.name}
                      className="w-16 h-14 rounded-lg object-cover shrink-0 border"
                      style={{ borderColor: 'var(--border-color)' }}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                          {d.name}
                        </span>
                        <span className="badge-neutral">Deal &amp; Combo</span>
                        {!d.isAvailable && <span className="badge-warning">Unavailable</span>}
                      </div>
                      <div className="flex items-center gap-3 mt-1 text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {formatMoney(d.sellingPrice, currencySymbol)}
                        </span>
                        {!hideCost && (
                          <>
                            <span>Cost: {formatMoney(d.costPrice, currencySymbol)}</span>
                            <span style={{ color: 'var(--success-text)' }}>
                              Profit: {formatMoney(d.estimatedProfit, currencySymbol)} ({d.marginPercent.toFixed(1)}%)
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!d.isAvailable}
                    onClick={() => onAddDeal(d)}
                    className="btn-primary text-xs py-2 px-3 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Vertically Stacked Main Category Cards (including custom categories!) */}
          <div className="space-y-3">
            {categories.map((cat) => {
              const count = countForCategory(cat.name);
              return (
                <div key={cat.id} className="relative group">
                  <button
                    type="button"
                    onClick={() => onSelectCategory(cat.name)}
                    className="pos-card-interactive w-full p-3.5 flex items-center justify-between gap-4 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-4 min-w-0">
                      <img
                        src={cat.imagePath || './images/cat-pizza.png'}
                        alt={cat.name}
                        className="w-24 h-[72px] rounded-lg object-cover shrink-0 border"
                        style={{ borderColor: 'var(--border-color)' }}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2.5">
                          <h2 className="text-base font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                            {cat.name}
                          </h2>
                          <span className="badge-neutral tabular-nums">{count} active</span>
                          {!cat.isSystem && <span className="badge-neutral text-[10px]">Custom</span>}
                        </div>
                        <p className="text-xs sm:text-sm mt-1 truncate" style={{ color: 'var(--text-secondary)' }}>
                          {cat.subtitle || `${cat.name} menu items`}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 pr-1.5" style={{ color: 'var(--text-primary)' }}>
                      <span className="hidden sm:inline text-sm font-medium">Select</span>
                      <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
                    </div>
                  </button>
                  {!cat.isSystem && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteCategory(cat);
                      }}
                      title={`Delete custom category "${cat.name}"`}
                      className="opacity-0 group-hover:opacity-100 absolute top-2 right-2 p-1.5 rounded-lg border cursor-pointer transition-opacity"
                      style={{
                        backgroundColor: 'var(--bg-card)',
                        borderColor: 'var(--border-color)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}

            {/* Deals & Combos Card */}
            <button
              type="button"
              onClick={onOpenDeals}
              className="pos-card-interactive group w-full p-3.5 flex items-center justify-between gap-4 text-left cursor-pointer"
            >
              <div className="flex items-center gap-4 min-w-0">
                <img
                  src="./images/burger-deal.png"
                  alt="Deals & Combos"
                  className="w-24 h-[72px] rounded-lg object-cover shrink-0 border"
                  style={{ borderColor: 'var(--border-color)' }}
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5">
                    <h2 className="text-base font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                      Deals &amp; Combos
                    </h2>
                    <span className="badge-neutral tabular-nums">{activeDealsCount} active</span>
                  </div>
                  <p className="text-xs sm:text-sm mt-1 truncate" style={{ color: 'var(--text-secondary)' }}>
                    Bundled burger combos, family pizza feasts, and custom meal deals
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-sm font-medium shrink-0 pr-1.5" style={{ color: 'var(--text-primary)' }}>
                <span className="hidden sm:inline">Select</span>
                <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
              </div>
            </button>
          </div>

          {/* Quick Access Row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-5">
            <button
              type="button"
              onClick={onOpenOrderDrawer}
              className="pos-card-interactive p-4 flex items-center justify-between gap-3 text-left cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                  style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)' }}
                >
                  <ShoppingBag className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                    Active Order
                  </div>
                  <div className="text-xs truncate" style={{ color: 'var(--text-secondary)' }}>
                    {cartItemCount > 0 ? `${cartItemCount} item(s) ready` : 'Open order drawer'}
                  </div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 shrink-0" style={{ color: 'var(--text-secondary)' }} />
            </button>

            <button
              type="button"
              onClick={onOpenWhatsApp}
              className="pos-card-interactive p-4 flex items-center justify-between gap-3 text-left cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                  style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)' }}
                >
                  <PhoneCall className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                    WhatsApp Orders
                  </div>
                  <div className="text-xs truncate" style={{ color: 'var(--text-secondary)' }}>
                    Manual phone &amp; delivery entry
                  </div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 shrink-0" style={{ color: 'var(--text-secondary)' }} />
            </button>

            <button
              type="button"
              onClick={onOpenReports}
              className="pos-card-interactive p-4 flex items-center justify-between gap-3 text-left cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                  style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)' }}
                >
                  <ReceiptText className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                    Orders &amp; Reports
                  </div>
                  <div className="text-xs truncate" style={{ color: 'var(--text-secondary)' }}>
                    Unconfirmed tags, reprints &amp; PDF
                  </div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 shrink-0" style={{ color: 'var(--text-secondary)' }} />
            </button>
          </div>
        </>
      )}

      {/* Add Custom Category Modal */}
      {catModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(0,0,0,0.58)' }}
        >
          <div className="pos-card w-full max-w-md p-6 animate-dialog-in">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Add Custom Category
                </h2>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  Example: Pasta, Shakes, Wings, Shawarma, or WhatsApp Specials.
                </p>
              </div>
              <button type="button" onClick={() => setCatModalOpen(false)} className="btn-ghost p-1.5">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateCategory} className="space-y-4">
              <div>
                <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  Category Name *
                </label>
                <input
                  type="text"
                  className="pos-input"
                  placeholder="e.g. Loaded Pasta"
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  autoFocus
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  Short Description
                </label>
                <input
                  type="text"
                  className="pos-input"
                  placeholder="e.g. Alfredo, baked cheese & spicy pastas"
                  value={catSubtitle}
                  onChange={(e) => setCatSubtitle(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  Category Thumbnail
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {CAT_IMAGES.map((img) => (
                    <button
                      key={img.path}
                      type="button"
                      onClick={() => setCatImage(img.path)}
                      className="rounded-lg overflow-hidden border-2 cursor-pointer transition-transform duration-150 hover:scale-[1.02]"
                      style={{
                        borderColor: catImage === img.path ? 'var(--text-primary)' : 'var(--border-color)',
                      }}
                    >
                      <img src={img.path} alt={img.label} className="w-full h-14 object-cover" />
                    </button>
                  ))}
                </div>
              </div>
              {catError && (
                <div
                  className="text-xs px-3 py-2 rounded-lg border"
                  style={{
                    backgroundColor: 'var(--error-bg)',
                    color: 'var(--error-text)',
                    borderColor: 'var(--error-border)',
                  }}
                >
                  {catError}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setCatModalOpen(false)} className="btn-secondary">
                  Cancel
                </button>
                <button type="submit" disabled={savingCat} className="btn-primary">
                  {savingCat ? 'Adding...' : 'Add Category'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
