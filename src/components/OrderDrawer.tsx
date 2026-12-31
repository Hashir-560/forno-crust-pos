import { useState } from 'react';
import {
  Minus,
  Plus,
  Trash2,
  Printer,
  CheckCircle2,
  X,
  AlertTriangle,
  Loader2,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import type { AddonRecord, OrderRecord, OrderType, StockShortageItem } from '../types';
import { formatMoney, printStatusMeta } from '../lib/format';

export interface CartAddonItem {
  addonId: string;
  name: string;
  unitPrice: number;
  quantity: number;
}

export interface CartItem {
  key: string; // `${itemType}:${itemId}`
  itemType: 'product' | 'deal';
  itemId: string;
  name: string;
  imagePath: string;
  unitPrice: number;
  quantity: number;
  addons: CartAddonItem[];
}

interface OrderDrawerProps {
  open: boolean;
  onClose: () => void;
  nextOrderNumber: string;
  orderType: OrderType;
  onOrderTypeChange: (type: OrderType) => void;
  cart: CartItem[];
  availableAddons: AddonRecord[];
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  onCustomerNameChange: (val: string) => void;
  onCustomerPhoneChange: (val: string) => void;
  onDeliveryAddressChange: (val: string) => void;
  discount: number;
  deliveryCharge: number;
  notes: string;
  onDiscountChange: (val: number) => void;
  onDeliveryChargeChange: (val: number) => void;
  onNotesChange: (val: string) => void;
  onUpdateQty: (key: string, delta: number) => void;
  onUpdateItemAddon: (itemKey: string, addon: AddonRecord, delta: number) => void;
  onRemoveItem: (key: string) => void;
  onClearCart: () => void;
  activeSavedOrder: OrderRecord | null;
  stockShortages: StockShortageItem[];
  allowNegativeOverride: boolean;
  onOverridePlaceOrder: () => void;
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
  availableAddons,
  customerName,
  customerPhone,
  deliveryAddress,
  onCustomerNameChange,
  onCustomerPhoneChange,
  onDeliveryAddressChange,
  discount,
  deliveryCharge,
  notes,
  onDiscountChange,
  onDeliveryChargeChange,
  onNotesChange,
  onUpdateQty,
  onUpdateItemAddon,
  onRemoveItem,
  onClearCart,
  activeSavedOrder,
  stockShortages,
  allowNegativeOverride,
  onOverridePlaceOrder,
  currencySymbol,
  busyAction,
  onPlaceOrder,
  onPrintOrder,
  onRetryPrint,
  onStartNewOrder,
}: OrderDrawerProps) {
  const [expandedAddonKey, setExpandedAddonKey] = useState<string | null>(null);

  if (!open) return null;

  const activeAddons = availableAddons.filter((a) => !a.isArchived && a.isAvailable);

  const itemsSubtotal = activeSavedOrder
    ? activeSavedOrder.subtotal
    : cart.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);
  const addonsSubtotal = activeSavedOrder
    ? activeSavedOrder.addonsTotal
    : cart.reduce(
        (sum, i) =>
          sum + (i.addons ?? []).reduce((aSum, a) => aSum + a.unitPrice * a.quantity, 0),
        0
      );
  const effectiveDiscount = activeSavedOrder ? activeSavedOrder.discount : Math.max(0, discount);
  const effectiveDelivery = activeSavedOrder
    ? activeSavedOrder.deliveryCharge
    : Math.max(0, deliveryCharge);
  const total = Math.max(0, itemsSubtotal + addonsSubtotal - effectiveDiscount + effectiveDelivery);

  const badge = activeSavedOrder
    ? printStatusMeta(activeSavedOrder.printStatus)
    : { label: 'Draft Order', className: 'badge-neutral' };

  const isBusy = busyAction !== 'none';

  return (
    <aside
      className="h-full w-full sm:w-[370px] lg:w-[405px] shrink-0 border-l flex flex-col animate-drawer-in z-20"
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

      {/* Strictly TWO primary order types: Walk-in & WhatsApp */}
      {!activeSavedOrder && (
        <div
          className="px-4 py-2.5 border-b grid grid-cols-2 gap-1.5 shrink-0"
          style={{ borderColor: 'var(--border-color)' }}
        >
          {(
            [
              { id: 'walk_in', label: 'Walk-in' },
              { id: 'whatsapp', label: 'WhatsApp' },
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

      {/* Insufficient Stock Alert */}
      {stockShortages.length > 0 && !activeSavedOrder && (
        <div
          className="mx-4 mt-3 px-3 py-2.5 rounded-lg border text-xs space-y-1.5 shrink-0"
          style={{
            backgroundColor: 'var(--error-bg)',
            borderColor: 'var(--error-border)',
            color: 'var(--error-text)',
          }}
        >
          <div className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            Insufficient Stock
          </div>
          {stockShortages.map((s) => (
            <div key={s.inventoryItemId} className="text-[11px] font-mono-num">
              • {s.name}: Need {s.requiredQty} {s.baseUnit}, Avail {s.availableQty} {s.baseUnit} (Short {s.shortageQty} {s.baseUnit})
            </div>
          ))}
          {allowNegativeOverride && (
            <button
              type="button"
              onClick={onOverridePlaceOrder}
              className="btn-secondary py-1 px-2.5 text-[11px] mt-1"
            >
              Admin Override &amp; Place Order
            </button>
          )}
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
              <span>
                Order completed &amp; print submitted.
                {activeSavedOrder.inventoryDeductionStatus === 'deducted' && ' Recipe & add-on stock deducted.'}
              </span>
            )}
            {activeSavedOrder.printStatus === 'awaiting_print' && (
              <span>
                Order saved as <strong>Unconfirmed</strong>.
                {activeSavedOrder.inventoryDeductionStatus === 'reserved' && ' Required stock is reserved.'}
              </span>
            )}
            {activeSavedOrder.printStatus === 'failed' && (
              <span>
                <strong>Print Failed.</strong> Order &amp; stock reservation preserved. {activeSavedOrder.lastPrintError || ''}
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
              className="p-2.5 rounded-xl border space-y-1.5"
              style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-color)' }}
            >
              <div className="flex items-center gap-3">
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
              {item.addons?.length > 0 && (
                <div className="pl-14 space-y-0.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  {item.addons.map((a) => (
                    <div key={a.id} className="flex justify-between tabular-nums">
                      <span>+ {a.quantity}× {a.nameSnapshot}</span>
                      <span>{formatMoney(a.lineTotal, currencySymbol)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))
        ) : cart.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-12">
            <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
              No items selected
            </p>
            <p className="text-xs mt-1 max-w-[220px]" style={{ color: 'var(--text-secondary)' }}>
              Add products or deals from the menu to build an order.
            </p>
          </div>
        ) : (
          <>
            {cart.map((item) => {
              const isOpen = expandedAddonKey === item.key;
              return (
                <div
                  key={item.key}
                  className="p-2.5 rounded-xl border space-y-2"
                  style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-color)' }}
                >
                  <div className="flex items-center gap-3">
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

                  {/* Selected Add-ons summary */}
                  {item.addons?.length > 0 && (
                    <div className="pl-2 space-y-1 border-l-2" style={{ borderColor: 'var(--border-strong)' }}>
                      {item.addons.map((a) => (
                        <div key={a.addonId} className="flex items-center justify-between text-[11px] tabular-nums">
                          <span style={{ color: 'var(--text-primary)' }}>
                            + {a.quantity}× {a.name} ({formatMoney(a.unitPrice * a.quantity, currencySymbol)})
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                const found = activeAddons.find((x) => x.id === a.addonId);
                                if (found) onUpdateItemAddon(item.key, found, -1);
                              }}
                              className="px-1.5 rounded border cursor-pointer"
                              style={{ borderColor: 'var(--border-color)' }}
                            >
                              -
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const found = activeAddons.find((x) => x.id === a.addonId);
                                if (found) onUpdateItemAddon(item.key, found, 1);
                              }}
                              className="px-1.5 rounded border cursor-pointer"
                              style={{ borderColor: 'var(--border-color)' }}
                            >
                              +
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Add-ons / Extra Toppings toggle */}
                  {activeAddons.length > 0 && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setExpandedAddonKey(isOpen ? null : item.key)}
                        className="text-[11px] font-medium flex items-center gap-1 cursor-pointer hover:opacity-80"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <Sparkles className="w-3 h-3" />
                        {isOpen ? 'Hide Add-ons / Extras' : '+ Add Extra Toppings / Add-ons'}
                      </button>
                      {isOpen && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {activeAddons.map((addon) => (
                            <button
                              key={addon.id}
                              type="button"
                              onClick={() => onUpdateItemAddon(item.key, addon, 1)}
                              className="btn-secondary py-1 px-2 text-[11px]"
                            >
                              + {addon.name} ({formatMoney(addon.sellingPrice, currencySymbol)})
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Optional Customer Details when WhatsApp or Walk-in */}
            <div className="pt-2 space-y-2 border-t" style={{ borderColor: 'var(--border-color)' }}>
              {orderType === 'whatsapp' && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      className="pos-input py-1.5 text-xs"
                      placeholder="Customer Name *"
                      value={customerName}
                      onChange={(e) => onCustomerNameChange(e.target.value)}
                    />
                    <input
                      type="tel"
                      className="pos-input py-1.5 text-xs font-mono-num"
                      placeholder="Phone *"
                      value={customerPhone}
                      onChange={(e) => onCustomerPhoneChange(e.target.value)}
                    />
                  </div>
                  <input
                    type="text"
                    className="pos-input py-1.5 text-xs"
                    placeholder="Delivery address (optional)"
                    value={deliveryAddress}
                    onChange={(e) => onDeliveryAddressChange(e.target.value)}
                  />
                </div>
              )}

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
                    Delivery Charge ({currencySymbol})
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

      {/* Footer Totals & Actions */}
      <div
        className="p-4 border-t space-y-3 shrink-0"
        style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-card)' }}
      >
        <div className="space-y-1 text-xs tabular-nums">
          <div className="flex justify-between" style={{ color: 'var(--text-secondary)' }}>
            <span>Items Subtotal</span>
            <span>{formatMoney(itemsSubtotal, currencySymbol)}</span>
          </div>
          {addonsSubtotal > 0 && (
            <div className="flex justify-between" style={{ color: 'var(--text-secondary)' }}>
              <span>Add-ons / Extras</span>
              <span>{formatMoney(addonsSubtotal, currencySymbol)}</span>
            </div>
          )}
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
