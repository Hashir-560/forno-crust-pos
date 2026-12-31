import { Minus, Plus, Trash2, Printer, CheckCircle2, X, AlertTriangle, Loader2, RotateCcw } from 'lucide-react';
import type { OrderRecord, OrderType } from '../types';
import { formatMoney, printStatusMeta } from '../lib/format';

export interface CartItem {
  key: string; // `${itemType}:${itemId}`
  itemType: 'product' | 'deal';
  itemId: string;
  name: string;
  imagePath: string;
  unitPrice: number;
  quantity: number;
}

interface OrderDrawerProps {
  open: boolean;
  onClose: () => void;
  nextOrderNumber: string;
  orderType: OrderType;
  onOrderTypeChange: (type: OrderType) => void;
  cart: CartItem[];
  discount: number;
  deliveryCharge: number;
  notes: string;
  onDiscountChange: (val: number) => void;
  onDeliveryChargeChange: (val: number) => void;
  onNotesChange: (val: string) => void;
  onUpdateQty: (key: string, delta: number) => void;
  onRemoveItem: (key: string) => void;
  onClearCart: () => void;
  activeSavedOrder: OrderRecord | null;
  currencySymbol: string;
  busyAction: 'none' | 'place' | 'print' | 'retry';
  onPlaceOrder: () => void;
  onPrintOrder: () => void;
  onRetryPrint: () => void;
  onStartNewOrder: () => void;
}

export function OrderDrawer({
  open,
  onClose,
  nextOrderNumber,
  orderType,
  onOrderTypeChange,
  cart,
  discount,
  deliveryCharge,
  notes,
  onDiscountChange,
  onDeliveryChargeChange,
  onNotesChange,
  onUpdateQty,
  onRemoveItem,
  onClearCart,
  activeSavedOrder,
  currencySymbol,
  busyAction,
  onPlaceOrder,
  onPrintOrder,
  onRetryPrint,
  onStartNewOrder,
}: OrderDrawerProps) {
  if (!open) return null;

  const subtotal = activeSavedOrder
    ? activeSavedOrder.subtotal
    : cart.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);
  const effectiveDiscount = activeSavedOrder ? activeSavedOrder.discount : Math.max(0, discount);
  const effectiveDelivery = activeSavedOrder
    ? activeSavedOrder.deliveryCharge
    : Math.max(0, deliveryCharge);
  const total = Math.max(0, subtotal - effectiveDiscount + effectiveDelivery);

  const badge = activeSavedOrder
    ? printStatusMeta(activeSavedOrder.printStatus)
    : { label: 'Draft Order', className: 'badge-neutral' };

  const isBusy = busyAction !== 'none';

  return (
    <aside
      className="h-full w-full sm:w-[360px] lg:w-[395px] shrink-0 border-l flex flex-col animate-drawer-in z-20"
      style={{
        backgroundColor: 'var(--bg-sidebar)',
        borderColor: 'var(--border-color)',
      }}
    >
      {/* Header */}
      <div
        className="px-4 py-3.5 border-b flex items-center justify-between gap-2 shrink-0"
        style={{ borderColor: 'var(--border-color)' }}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              Current Order
            </h2>
            <span className={badge.className}>{badge.label}</span>
          </div>
          <div className="font-mono-num text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
            {activeSavedOrder ? activeSavedOrder.orderNumber : nextOrderNumber}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="btn-ghost p-1.5"
          title="Collapse Order Drawer"
          aria-label="Collapse Order Drawer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Order Type Selector (when drafting) */}
      {!activeSavedOrder && (
        <div
          className="px-4 py-2.5 border-b grid grid-cols-3 gap-1.5 shrink-0"
          style={{ borderColor: 'var(--border-color)' }}
        >
          {(
            [
              { id: 'walk_in', label: 'Walk-in' },
              { id: 'whatsapp', label: 'WhatsApp' },
              { id: 'delivery', label: 'Delivery' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onOrderTypeChange(t.id)}
              className={
                orderType === t.id
                  ? 'btn-primary py-1.5 px-2 text-xs'
                  : 'btn-secondary py-1.5 px-2 text-xs'
              }
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {/* Saved Order State Notice */}
      {activeSavedOrder && (
        <div
          className="mx-4 mt-3 px-3 py-2.5 rounded-lg border text-xs flex items-start gap-2 shrink-0"
          style={{
            backgroundColor:
              activeSavedOrder.printStatus === 'printed'
                ? 'var(--success-bg)'
                : activeSavedOrder.printStatus === 'failed'
                  ? 'var(--error-bg)'
                  : 'var(--warning-bg)',
            borderColor:
              activeSavedOrder.printStatus === 'printed'
                ? 'var(--success-border)'
                : activeSavedOrder.printStatus === 'failed'
                  ? 'var(--error-border)'
                  : 'var(--warning-border)',
            color:
              activeSavedOrder.printStatus === 'printed'
                ? 'var(--success-text)'
                : activeSavedOrder.printStatus === 'failed'
                  ? 'var(--error-text)'
                  : 'var(--warning-text)',
          }}
        >
          {activeSavedOrder.printStatus === 'printed' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <div>
            {activeSavedOrder.printStatus === 'printed' && (
              <span>Order saved &amp; print job submitted to Windows spooler.</span>
            )}
            {activeSavedOrder.printStatus === 'awaiting_print' && (
              <span>Order placed and saved locally. Click <strong>Print Order</strong> to submit receipt.</span>
            )}
            {activeSavedOrder.printStatus === 'failed' && (
              <span>
                <strong>Print Failed.</strong> Order is preserved and NOT marked as completed.{' '}
                {activeSavedOrder.lastPrintError || ''}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Scrollable Items List */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5">
        {activeSavedOrder ? (
          activeSavedOrder.items.map((item) => (
            <div
              key={item.id}
              className="flex items-center gap-3 p-2.5 rounded-xl border"
              style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-color)' }}
            >
              <img
                src={item.imageSnapshot || './images/cat-pizza.png'}
                alt={item.nameSnapshot}
                className="w-11 h-11 rounded-lg object-cover shrink-0 border"
                style={{ borderColor: 'var(--border-color)' }}
              />
              <div className="flex-1 min-w-0">
                <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                  {item.nameSnapshot}
                </div>
                <div className="text-[11px] tabular-nums mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  {item.quantity} × {formatMoney(item.unitPriceSnapshot, currencySymbol)}
                </div>
              </div>
              <div className="text-xs font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                {formatMoney(item.lineTotal, currencySymbol)}
              </div>
            </div>
          ))
        ) : cart.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-12">
            <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
              No items selected
            </p>
            <p className="text-xs mt-1 max-w-[220px]" style={{ color: 'var(--text-secondary)' }}>
              Select any product or deal from the catalogue to start building an order.
            </p>
          </div>
        ) : (
          <>
            {cart.map((item) => (
              <div
                key={item.key}
                className="flex items-center gap-3 p-2.5 rounded-xl border"
                style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-color)' }}
              >
                <img
                  src={item.imagePath || './images/cat-pizza.png'}
                  alt={item.name}
                  className="w-11 h-11 rounded-lg object-cover shrink-0 border"
                  style={{ borderColor: 'var(--border-color)' }}
                />
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                    {item.name}
                  </div>
                  <div className="text-[11px] tabular-nums mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                    {formatMoney(item.unitPrice, currencySymbol)} each
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onUpdateQty(item.key, -1)}
                    className="w-6 h-6 rounded-md border flex items-center justify-center cursor-pointer hover:opacity-80"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}
                    aria-label="Decrease quantity"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="w-6 text-center text-xs font-semibold tabular-nums">
                    {item.quantity}
                  </span>
                  <button
                    type="button"
                    onClick={() => onUpdateQty(item.key, 1)}
                    className="w-6 h-6 rounded-md border flex items-center justify-center cursor-pointer hover:opacity-80"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}
                    aria-label="Increase quantity"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveItem(item.key)}
                    className="p-1 ml-0.5 rounded hover:opacity-80 cursor-pointer"
                    style={{ color: 'var(--text-secondary)' }}
                    aria-label="Remove item"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}

            {/* Notes, Discount, Delivery */}
            <div className="pt-2 space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>
                    Discount ({currencySymbol})
                  </label>
                  <input
                    type="number"
                    min="0"
                    className="pos-input py-1.5 text-xs tabular-nums"
                    value={discount === 0 ? '' : discount}
                    placeholder="0"
                    onChange={(e) => onDiscountChange(Math.max(0, Number(e.target.value) || 0))}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>
                    Delivery ({currencySymbol})
                  </label>
                  <input
                    type="number"
                    min="0"
                    className="pos-input py-1.5 text-xs tabular-nums"
                    value={deliveryCharge === 0 ? '' : deliveryCharge}
                    placeholder="0"
                    onChange={(e) => onDeliveryChargeChange(Math.max(0, Number(e.target.value) || 0))}
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>
                  Order Notes (Optional)
                </label>
                <input
                  type="text"
                  className="pos-input py-1.5 text-xs"
                  placeholder="e.g. Extra garlic mayo sachet"
                  value={notes}
                  onChange={(e) => onNotesChange(e.target.value)}
                />
              </div>
            </div>
          </>
        )}
      </div>

      {/* Footer Totals & Actions — Always visible */}
      <div
        className="p-4 border-t space-y-3 shrink-0"
        style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-card)' }}
      >
        <div className="space-y-1.5 text-xs tabular-nums">
          <div className="flex justify-between" style={{ color: 'var(--text-secondary)' }}>
            <span>Subtotal</span>
            <span>{formatMoney(subtotal, currencySymbol)}</span>
          </div>
          <div className="flex justify-between" style={{ color: 'var(--text-secondary)' }}>
            <span>Discount</span>
            <span>- {formatMoney(effectiveDiscount, currencySymbol)}</span>
          </div>
          <div className="flex justify-between" style={{ color: 'var(--text-secondary)' }}>
            <span>Delivery Charges</span>
            <span>{formatMoney(effectiveDelivery, currencySymbol)}</span>
          </div>
          <div
            className="flex justify-between items-baseline pt-2 border-t text-base font-bold"
            style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
          >
            <span>Final Total</span>
            <span>{formatMoney(total, currencySymbol)}</span>
          </div>
        </div>

        {activeSavedOrder ? (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={onStartNewOrder}
              className="btn-secondary text-xs py-2.5"
            >
              New Order
            </button>
            {activeSavedOrder.printStatus === 'failed' ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={onRetryPrint}
                className="btn-primary text-xs py-2.5"
              >
                {busyAction === 'retry' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5" />
                )}
                Retry Print
              </button>
            ) : (
              <button
                type="button"
                disabled={isBusy}
                onClick={onPrintOrder}
                className="btn-primary text-xs py-2.5"
              >
                {busyAction === 'print' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Printer className="w-3.5 h-3.5" />
                )}
                {activeSavedOrder.printStatus === 'printed' ? 'Reprint' : 'Print Order'}
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={cart.length === 0 || isBusy}
                onClick={onPlaceOrder}
                className="btn-primary text-xs py-2.5"
              >
                {busyAction === 'place' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Place Order
              </button>
              <button
                type="button"
                disabled={cart.length === 0 || isBusy}
                onClick={onPrintOrder}
                className="btn-secondary text-xs py-2.5"
              >
                {busyAction === 'print' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Printer className="w-3.5 h-3.5" />
                )}
                Print Order
              </button>
            </div>
            {cart.length > 0 && (
              <button
                type="button"
                disabled={isBusy}
                onClick={onClearCart}
                className="btn-ghost w-full py-1 text-[11px]"
              >
                Clear Draft Items
              </button>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
