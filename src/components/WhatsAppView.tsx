import { useMemo, useState } from 'react';
import { Plus, Minus, Trash2, Printer, CheckCircle2, Loader2, Search } from 'lucide-react';
import type { Deal, OrderRecord, Product } from '../types';
import { formatMoney } from '../lib/format';
import { getPosApi, unwrap } from '../lib/posApi';

interface WhatsAppViewProps {
  products: Product[];
  deals: Deal[];
  currencySymbol: string;
  onOrderCreated: (order: OrderRecord) => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'warning', title: string, description?: string) => void;
}

interface LineItem {
  key: string;
  itemType: 'product' | 'deal';
  itemId: string;
  name: string;
  unitPrice: number;
  quantity: number;
}

export function WhatsAppView({
  products,
  deals,
  currencySymbol,
  onOrderCreated,
  onNotify,
}: WhatsAppViewProps) {
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [instructions, setInstructions] = useState('');
  const [discount, setDiscount] = useState('0');
  const [deliveryCharge, setDeliveryCharge] = useState('150');
  const [items, setItems] = useState<LineItem[]>([]);
  const [pickerSearch, setPickerSearch] = useState('');
  const [showPicker, setShowPicker] = useState(false);
  const [busy, setBusy] = useState<'none' | 'place' | 'print'>('none');
  const [error, setError] = useState<string | null>(null);

  const catalog = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    const pList = products
      .filter((p) => !p.isArchived && p.isAvailable)
      .map((p) => ({
        key: `product:${p.id}`,
        itemType: 'product' as const,
        itemId: p.id,
        name: p.name,
        category: p.category,
        unitPrice: p.sellingPrice,
      }));
    const dList = deals
      .filter((d) => !d.isArchived && d.isAvailable)
      .map((d) => ({
        key: `deal:${d.id}`,
        itemType: 'deal' as const,
        itemId: d.id,
        name: d.name,
        category: 'Deals & Combos',
        unitPrice: d.sellingPrice,
      }));
    const combined = [...dList, ...pList];
    if (!q) return combined;
    return combined.filter(
      (i) => i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q)
    );
  }, [products, deals, pickerSearch]);

  const addItem = (entry: (typeof catalog)[number]) => {
    setItems((prev) => {
      const existing = prev.find((i) => i.key === entry.key);
      if (existing) {
        return prev.map((i) => (i.key === entry.key ? { ...i, quantity: i.quantity + 1 } : i));
      }
      return [
        ...prev,
        {
          key: entry.key,
          itemType: entry.itemType,
          itemId: entry.itemId,
          name: entry.name,
          unitPrice: entry.unitPrice,
          quantity: 1,
        },
      ];
    });
  };

  const subtotal = items.reduce((s, i) => s + i.unitPrice * i.quantity, 0);
  const discVal = Math.max(0, Number(discount) || 0);
  const delVal = Math.max(0, Number(deliveryCharge) || 0);
  const total = Math.max(0, subtotal - discVal + delVal);

  const resetForm = () => {
    setCustomerName('');
    setPhone('');
    setAddress('');
    setInstructions('');
    setDiscount('0');
    setDeliveryCharge('150');
    setItems([]);
    setError(null);
  };

  const submitOrder = async (shouldPrint: boolean) => {
    setError(null);
    if (!customerName.trim()) {
      setError('Customer name is required.');
      return;
    }
    if (!phone.trim()) {
      setError('Phone number is required.');
      return;
    }
    if (items.length === 0) {
      setError('Please add at least one product or deal.');
      return;
    }

    try {
      setBusy(shouldPrint ? 'print' : 'place');
      const api = getPosApi();
      const created = await unwrap(
        api.orders.create({
          orderType: 'whatsapp',
          customerName: customerName.trim(),
          customerPhone: phone.trim(),
          deliveryAddress: address.trim(),
          notes: instructions.trim(),
          discount: discVal,
          deliveryCharge: delVal,
          items: items.map((i) => ({
            itemType: i.itemType,
            itemId: i.itemId,
            quantity: i.quantity,
          })),
        })
      );

      if (shouldPrint) {
        const printRes = await unwrap(api.printer.printOrder(created.id));
        if (printRes.success) {
          onNotify('success', `WhatsApp order ${created.orderNumber} printed`, printRes.confirmationNote);
        } else {
          onNotify('warning', `Order ${created.orderNumber} saved — print failed`, printRes.message);
        }
        await onOrderCreated(printRes.order ?? created);
      } else {
        onNotify(
          'success',
          `WhatsApp order ${created.orderNumber} placed`,
          'Saved as awaiting print. You can print it from Orders & Reports.'
        );
        await onOrderCreated(created);
      }
      resetForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save WhatsApp order.');
    } finally {
      setBusy('none');
    }
  };

  return (
    <div className="p-5 lg:p-6 max-w-6xl mx-auto animate-fade-in">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Left: Customer & Items Form */}
        <div className="lg:col-span-2 pos-card p-5 space-y-5">
          <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: 'var(--border-color)' }}>
            <div>
              <h2 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
                Customer &amp; Delivery Details
              </h2>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                Manual entry — no WhatsApp API required. Saved directly to SQLite.
              </p>
            </div>
            <span className="badge-neutral">Source: WhatsApp</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                Customer Name *
              </label>
              <input
                type="text"
                className="pos-input"
                placeholder="e.g. Hamza Qureshi"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                Phone Number *
              </label>
              <input
                type="tel"
                className="pos-input font-mono-num"
                placeholder="e.g. 0300-4582910"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
              Delivery Address
            </label>
            <input
              type="text"
              className="pos-input"
              placeholder="House / Street / Block / Area"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
              Special Instructions
            </label>
            <input
              type="text"
              className="pos-input"
              placeholder="e.g. Ring bell twice, call on arrival"
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </div>

          {/* Order Items */}
          <div className="space-y-3 pt-2 border-t" style={{ borderColor: 'var(--border-color)' }}>
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                Order Items
              </h3>
              <button
                type="button"
                onClick={() => setShowPicker((v) => !v)}
                className="btn-secondary text-xs py-1.5 px-3"
              >
                <Plus className="w-3.5 h-3.5" />
                {showPicker ? 'Hide Item Picker' : 'Add Product / Deal'}
              </button>
            </div>

            {showPicker && (
              <div
                className="p-3 rounded-xl border space-y-2.5 animate-fade-in"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}
              >
                <div className="relative">
                  <Search
                    className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2"
                    style={{ color: 'var(--text-secondary)' }}
                  />
                  <input
                    type="text"
                    className="pos-input pl-8 py-1.5 text-xs"
                    placeholder="Filter menu items..."
                    value={pickerSearch}
                    onChange={(e) => setPickerSearch(e.target.value)}
                  />
                </div>
                <div className="max-h-48 overflow-y-auto space-y-1">
                  {catalog.map((entry) => (
                    <button
                      key={entry.key}
                      type="button"
                      onClick={() => addItem(entry)}
                      className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-left text-xs cursor-pointer transition-colors"
                      style={{ backgroundColor: 'var(--bg-card)' }}
                    >
                      <span className="truncate">
                        <strong style={{ color: 'var(--text-primary)' }}>{entry.name}</strong>{' '}
                        <span style={{ color: 'var(--text-secondary)' }}>• {entry.category}</span>
                      </span>
                      <span className="font-semibold tabular-nums ml-2 shrink-0" style={{ color: 'var(--text-primary)' }}>
                        + {formatMoney(entry.unitPrice, currencySymbol)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {items.length === 0 ? (
              <div
                className="p-6 text-center rounded-xl border border-dashed text-xs"
                style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}
              >
                No items added yet. Click &ldquo;Add Product / Deal&rdquo; to select menu items.
              </div>
            ) : (
              <div className="space-y-2">
                {items.map((item) => (
                  <div
                    key={item.key}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                        {item.name}
                      </div>
                      <div className="text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        {formatMoney(item.unitPrice, currencySymbol)} each
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setItems((prev) =>
                            prev
                              .map((i) =>
                                i.key === item.key ? { ...i, quantity: i.quantity - 1 } : i
                              )
                              .filter((i) => i.quantity > 0)
                          )
                        }
                        className="w-7 h-7 rounded-md border flex items-center justify-center cursor-pointer"
                        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-color)' }}
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-6 text-center text-sm font-semibold tabular-nums">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setItems((prev) =>
                            prev.map((i) =>
                              i.key === item.key ? { ...i, quantity: i.quantity + 1 } : i
                            )
                          )
                        }
                        className="w-7 h-7 rounded-md border flex items-center justify-center cursor-pointer"
                        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-color)' }}
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <span className="text-sm font-semibold tabular-nums w-20 text-right">
                        {formatMoney(item.unitPrice * item.quantity, currencySymbol)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setItems((prev) => prev.filter((i) => i.key !== item.key))}
                        className="p-1.5 cursor-pointer hover:opacity-80"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Billing Summary */}
        <div className="pos-card p-5 flex flex-col justify-between gap-5 h-fit sticky top-5">
          <div className="space-y-4">
            <h2 className="text-base font-semibold border-b pb-3" style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}>
              Billing Summary
            </h2>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  Delivery ({currencySymbol})
                </label>
                <input
                  type="number"
                  min="0"
                  className="pos-input tabular-nums"
                  value={deliveryCharge}
                  onChange={(e) => setDeliveryCharge(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  Discount ({currencySymbol})
                </label>
                <input
                  type="number"
                  min="0"
                  className="pos-input tabular-nums"
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2 text-sm tabular-nums pt-2">
              <div className="flex justify-between" style={{ color: 'var(--text-secondary)' }}>
                <span>Items Subtotal</span>
                <span>{formatMoney(subtotal, currencySymbol)}</span>
              </div>
              <div className="flex justify-between" style={{ color: 'var(--text-secondary)' }}>
                <span>Discount</span>
                <span>- {formatMoney(discVal, currencySymbol)}</span>
              </div>
              <div className="flex justify-between" style={{ color: 'var(--text-secondary)' }}>
                <span>Delivery Charges</span>
                <span>{formatMoney(delVal, currencySymbol)}</span>
              </div>
              <div
                className="flex justify-between items-baseline pt-3 border-t text-lg font-bold"
                style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
              >
                <span>Total Amount</span>
                <span>{formatMoney(total, currencySymbol)}</span>
              </div>
            </div>

            {error && (
              <div
                className="text-xs px-3 py-2 rounded-lg border"
                style={{
                  backgroundColor: 'var(--error-bg)',
                  color: 'var(--error-text)',
                  borderColor: 'var(--error-border)',
                }}
              >
                {error}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={busy !== 'none'}
              onClick={() => submitOrder(false)}
              className="btn-primary py-2.5 text-xs"
            >
              {busy === 'place' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )}
              Place Order
            </button>
            <button
              type="button"
              disabled={busy !== 'none'}
              onClick={() => submitOrder(true)}
              className="btn-secondary py-2.5 text-xs"
            >
              {busy === 'print' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Printer className="w-3.5 h-3.5" />
              )}
              Print Order
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
