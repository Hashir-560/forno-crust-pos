import { getDb, makeId, nowIso, roundMoney, withTransaction } from '../db/database';
import { recordMovementTx } from './inventoryService';
import { getBusinessSettings } from './settingsService';
import type {
  CreateOrderInput,
  InventoryDeductionStatus,
  OrderAddonSnapshot,
  OrderFilter,
  OrderItemSnapshot,
  OrderRecord,
  OrderStatus,
  OrderSummaryMetrics,
  OrderType,
  PrintStatus,
  StockShortageItem,
} from '../shared/types';

function roundQty(val: number): number {
  return Math.round((Number.isFinite(val) ? val : 0) * 1000) / 1000;
}

export class InsufficientStockError extends Error {
  shortages: StockShortageItem[];
  constructor(shortages: StockShortageItem[]) {
    const first = shortages[0];
    const summary = shortages
      .map((s) => `${s.name}: need ${s.requiredQty}${s.baseUnit}, have ${s.availableQty}${s.baseUnit} (short ${s.shortageQty}${s.baseUnit})`)
      .join('; ');
    super(`Insufficient stock — ${first ? summary : 'one or more ingredients are out of stock.'}`);
    this.name = 'InsufficientStockError';
    this.shortages = shortages;
  }
}

function loadOrderAddons(orderItemId: string): OrderAddonSnapshot[] {
  const db = getDb();
  return db
    .prepare('SELECT * FROM order_addons WHERE order_item_id = ? ORDER BY rowid ASC')
    .all(orderItemId)
    .map((r) => ({
      id: String(r.id),
      orderItemId: String(r.order_item_id),
      addonId: String(r.addon_id),
      nameSnapshot: String(r.name_snapshot),
      unitPriceSnapshot: roundMoney(Number(r.unit_price_snapshot)),
      unitCostSnapshot: roundMoney(Number(r.unit_cost_snapshot)),
      quantity: Number(r.quantity),
      lineTotal: roundMoney(Number(r.line_total)),
      lineCost: roundMoney(Number(r.line_cost)),
    }));
}

function loadOrderItems(orderId: string): OrderItemSnapshot[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY rowid ASC')
    .all(orderId);

  return rows.map((r) => {
    const itemId = String(r.id);
    return {
      id: itemId,
      orderId: String(r.order_id),
      itemType: r.item_type === 'deal' ? 'deal' : 'product',
      itemId: String(r.item_id),
      nameSnapshot: String(r.name_snapshot),
      categorySnapshot: String(r.category_snapshot ?? ''),
      imageSnapshot: String(r.image_snapshot ?? ''),
      unitPriceSnapshot: roundMoney(Number(r.unit_price_snapshot)),
      unitCostSnapshot: roundMoney(Number(r.unit_cost_snapshot)),
      quantity: Number(r.quantity),
      lineTotal: roundMoney(Number(r.line_total)),
      lineCost: roundMoney(Number(r.line_cost)),
      lineProfit: roundMoney(Number(r.line_profit)),
      addons: loadOrderAddons(itemId),
    };
  });
}

function rowToOrder(row: Record<string, unknown>): OrderRecord {
  const id = String(row.id);
  const total = roundMoney(Number(row.total));
  const totalCost = roundMoney(Number(row.total_cost));
  const estimatedProfit = roundMoney(Number(row.estimated_profit));
  const netSalesExDelivery = Math.max(0, total - roundMoney(Number(row.delivery_charge)));
  const marginPercent =
    netSalesExDelivery > 0 ? roundMoney((estimatedProfit / netSalesExDelivery) * 100) : 0;

  return {
    id,
    orderNumber: String(row.order_number),
    orderType: row.order_type === 'whatsapp' ? 'whatsapp' : 'walk_in',
    status: (['pending', 'completed', 'cancelled'].includes(String(row.status))
      ? String(row.status)
      : 'pending') as OrderStatus,
    printStatus: String(row.print_status) as PrintStatus,
    inventoryDeductionStatus: String(row.inventory_deduction_status ?? 'none') as InventoryDeductionStatus,
    customerName: String(row.customer_name ?? 'Counter Customer'),
    customerPhone: String(row.customer_phone ?? ''),
    deliveryAddress: String(row.delivery_address ?? ''),
    notes: String(row.notes ?? ''),
    subtotal: roundMoney(Number(row.subtotal)),
    addonsTotal: roundMoney(Number(row.addons_total ?? 0)),
    discount: roundMoney(Number(row.discount)),
    deliveryCharge: roundMoney(Number(row.delivery_charge)),
    total,
    totalCost,
    estimatedProfit,
    marginPercent,
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    completedAt: row.completed_at ? String(row.completed_at) : null,
    items: loadOrderItems(id),
    printAttemptCount: Number(row.print_attempt_count ?? 0),
    lastPrintError: row.last_print_error ? String(row.last_print_error) : null,
  };
}

export function previewNextOrderNumber(): string {
  const db = getDb();
  const row = db.prepare("SELECT value FROM application_settings WHERE key = 'order_sequence'").get();
  const next = Number(row?.value ?? 0) + 1;
  const year = new Date().getFullYear();
  return `#ORD-${year}-${String(next).padStart(4, '0')}`;
}

export function createOrder(
  input: CreateOrderInput,
  userId: string | null,
  userName = 'Cashier'
): OrderRecord {
  // Strictly TWO primary order types: walk_in or whatsapp
  const normalizedType: OrderType = input.orderType === 'whatsapp' ? 'whatsapp' : 'walk_in';

  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('Please add at least one product or deal to the order.');
  }

  const discount = roundMoney(input.discount ?? 0);
  const deliveryCharge = roundMoney(input.deliveryCharge ?? 0);
  if (discount < 0) throw new Error('Discount cannot be negative.');
  if (deliveryCharge < 0) throw new Error('Delivery charge cannot be negative.');

  if (normalizedType === 'whatsapp') {
    if (!input.customerName?.trim()) {
      throw new Error('Customer name is required for WhatsApp orders.');
    }
    if (!input.customerPhone?.trim()) {
      throw new Error('Phone number is required for WhatsApp orders.');
    }
  }

  const bizSettings = getBusinessSettings();
  const overrideAllowed = Boolean(input.allowNegativeStockOverride && bizSettings.allowNegativeStockOverride);

  const orderId = makeId('ord');
  const ts = nowIso();

  withTransaction((tx) => {
    const seqRow = tx
      .prepare("SELECT value FROM application_settings WHERE key = 'order_sequence'")
      .get();
    const nextSeq = Number(seqRow?.value ?? 0) + 1;
    tx.prepare(`
      INSERT INTO application_settings (key, value, updated_at)
      VALUES ('order_sequence', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(String(nextSeq), ts);

    const year = new Date().getFullYear();
    const orderNumber = `#ORD-${year}-${String(nextSeq).padStart(4, '0')}`;

    let itemsSubtotal = 0;
    let addonsTotal = 0;
    let totalCost = 0;

    // Track aggregated required inventory in base units split by source (recipe vs addon)
    const requiredRecipeMap = new Map<string, number>();
    const requiredAddonMap = new Map<string, number>();
    const addReq = (map: Map<string, number>, invId: string, qty: number) => {
      if (qty <= 0) return;
      map.set(invId, roundQty((map.get(invId) ?? 0) + qty));
    };

    const snapshots: Array<{
      orderItemId: string;
      itemType: 'product' | 'deal';
      itemId: string;
      name: string;
      category: string;
      image: string;
      unitPrice: number;
      unitCost: number;
      qty: number;
      lineTotal: number;
      lineCost: number;
      lineProfit: number;
      addons: Array<{
        addonId: string;
        name: string;
        unitPrice: number;
        unitCost: number;
        qty: number;
        lineTotal: number;
        lineCost: number;
      }>;
    }> = [];

    for (const line of input.items) {
      if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
        throw new Error('Item quantity must be a positive whole number.');
      }

      const orderItemId = makeId('oi');
      let lineBaseTotal = 0;
      let lineBaseCost = 0;
      let lineAddonsPrice = 0;
      let lineAddonsCost = 0;
      let snapName = '';
      let snapCat = '';
      let snapImg = '';
      let unitPrice = 0;
      let unitCost = 0;

      if (line.itemType === 'product') {
        const p = tx
          .prepare('SELECT * FROM products WHERE id = ? AND is_archived = 0')
          .get(line.itemId);
        if (!p) throw new Error('One of the selected products is archived or no longer exists.');

        unitPrice = roundMoney(Number(p.selling_price));
        unitCost = roundMoney(Number(p.cost_price));
        lineBaseTotal = roundMoney(unitPrice * line.quantity);
        lineBaseCost = roundMoney(unitCost * line.quantity);
        snapName = String(p.name);
        snapCat = String(p.category);
        snapImg = String(p.image_path ?? '');

        // Gather product recipe requirements (× ordered quantity)
        const recipeRows = tx
          .prepare('SELECT inventory_item_id, quantity FROM recipe_ingredients WHERE product_id = ?')
          .all(line.itemId);
        for (const r of recipeRows) {
          addReq(requiredRecipeMap, String(r.inventory_item_id), Number(r.quantity) * line.quantity);
        }
      } else {
        const d = tx
          .prepare('SELECT * FROM deals WHERE id = ? AND is_archived = 0')
          .get(line.itemId);
        if (!d) throw new Error('One of the selected deals is archived or no longer exists.');

        unitPrice = roundMoney(Number(d.selling_price));
        unitCost = roundMoney(Number(d.cost_price));
        lineBaseTotal = roundMoney(unitPrice * line.quantity);
        lineBaseCost = roundMoney(unitCost * line.quantity);
        snapName = String(d.name);
        snapCat = 'Deals & Combos';
        snapImg = String(d.image_path ?? '');

        // Gather deal ingredient requirements from included products' recipes (NO double deduction!)
        const dealRecipeRows = tx
          .prepare(`
            SELECT ri.inventory_item_id, SUM(ri.quantity * di.quantity) as total_qty
            FROM deal_items di
            JOIN recipe_ingredients ri ON ri.product_id = di.product_id
            WHERE di.deal_id = ?
            GROUP BY ri.inventory_item_id
          `)
          .all(line.itemId);
        for (const r of dealRecipeRows) {
          addReq(requiredRecipeMap, String(r.inventory_item_id), Number(r.total_qty) * line.quantity);
        }
      }

      // Process add-ons / extra toppings attached to this line
      const addonSnaps: Array<{
        addonId: string;
        name: string;
        unitPrice: number;
        unitCost: number;
        qty: number;
        lineTotal: number;
        lineCost: number;
      }> = [];

      for (const aLine of line.addons ?? []) {
        if (!aLine.addonId || !Number.isInteger(aLine.quantity) || aLine.quantity <= 0) continue;
        const aRow = tx
          .prepare('SELECT * FROM addons WHERE id = ? AND is_archived = 0')
          .get(aLine.addonId);
        if (!aRow) throw new Error('One of the selected add-ons is archived or unavailable.');

        const ingRows = tx
          .prepare(`
            SELECT ai.inventory_item_id, ai.quantity, i.unit_cost
            FROM addon_ingredients ai
            JOIN inventory_items i ON i.id = ai.inventory_item_id
            WHERE ai.addon_id = ?
          `)
          .all(aLine.addonId);

        let addonUnitCost = 0;
        for (const ing of ingRows) {
          addonUnitCost += Number(ing.quantity) * Number(ing.unit_cost ?? 0);
          addReq(requiredAddonMap, String(ing.inventory_item_id), Number(ing.quantity) * aLine.quantity);
        }
        addonUnitCost = roundMoney(addonUnitCost);
        const addonUnitPrice = roundMoney(Number(aRow.selling_price));
        const aLineTotal = roundMoney(addonUnitPrice * aLine.quantity);
        const aLineCost = roundMoney(addonUnitCost * aLine.quantity);

        lineAddonsPrice += aLineTotal;
        lineAddonsCost += aLineCost;
        addonSnaps.push({
          addonId: aLine.addonId,
          name: String(aRow.name),
          unitPrice: addonUnitPrice,
          unitCost: addonUnitCost,
          qty: aLine.quantity,
          lineTotal: aLineTotal,
          lineCost: aLineCost,
        });
      }

      itemsSubtotal += lineBaseTotal;
      addonsTotal += lineAddonsPrice;
      const combinedLineCost = roundMoney(lineBaseCost + lineAddonsCost);
      totalCost += combinedLineCost;

      snapshots.push({
        orderItemId,
        itemType: line.itemType,
        itemId: line.itemId,
        name: snapName,
        category: snapCat,
        image: snapImg,
        unitPrice,
        unitCost,
        qty: line.quantity,
        lineTotal: lineBaseTotal,
        lineCost: combinedLineCost,
        lineProfit: roundMoney(lineBaseTotal + lineAddonsPrice - combinedLineCost),
        addons: addonSnaps,
      });
    }

    itemsSubtotal = roundMoney(itemsSubtotal);
    addonsTotal = roundMoney(addonsTotal);
    const grossSubtotal = roundMoney(itemsSubtotal + addonsTotal);
    totalCost = roundMoney(totalCost);

    if (discount > grossSubtotal) {
      throw new Error('Discount cannot exceed the order subtotal.');
    }

    // Validate combined stock availability BEFORE creating the order
    const combinedReq = new Map<string, number>();
    for (const [id, q] of requiredRecipeMap.entries()) addReq(combinedReq, id, q);
    for (const [id, q] of requiredAddonMap.entries()) addReq(combinedReq, id, q);

    const shortages: StockShortageItem[] = [];
    for (const [invId, reqQty] of combinedReq.entries()) {
      const inv = tx
        .prepare('SELECT id, name, base_unit, current_qty, reserved_qty FROM inventory_items WHERE id = ?')
        .get(invId);
      if (!inv) continue;
      const availableQty = roundQty(Number(inv.current_qty ?? 0) - Number(inv.reserved_qty ?? 0));
      if (reqQty > availableQty) {
        shortages.push({
          inventoryItemId: invId,
          name: String(inv.name),
          baseUnit: String(inv.base_unit),
          availableQty: Math.max(0, availableQty),
          requiredQty: reqQty,
          shortageQty: roundQty(reqQty - Math.max(0, availableQty)),
        });
      }
    }

    if (shortages.length > 0 && !overrideAllowed) {
      throw new InsufficientStockError(shortages);
    }

    const total = roundMoney(grossSubtotal - discount + deliveryCharge);
    const estimatedProfit = roundMoney(grossSubtotal - discount - totalCost);
    const hasReservations = combinedReq.size > 0;

    tx.prepare(`
      INSERT INTO orders (
        id, order_number, order_type, status, print_status,
        customer_name, customer_phone, delivery_address, notes,
        subtotal, addons_total, discount, delivery_charge, total, total_cost, estimated_profit,
        inventory_deduction_status, created_by_user_id, created_at, updated_at, completed_at
      ) VALUES (?, ?, ?, 'pending', 'awaiting_print', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
    `).run(
      orderId,
      orderNumber,
      normalizedType,
      input.customerName?.trim() || 'Counter Customer',
      input.customerPhone?.trim() || '',
      input.deliveryAddress?.trim() || '',
      input.notes?.trim() || '',
      itemsSubtotal,
      addonsTotal,
      discount,
      deliveryCharge,
      total,
      totalCost,
      estimatedProfit,
      hasReservations ? 'reserved' : 'none',
      userId,
      ts,
      ts
    );

    const insertItem = tx.prepare(`
      INSERT INTO order_items (
        id, order_id, item_type, item_id, name_snapshot, category_snapshot, image_snapshot,
        unit_price_snapshot, unit_cost_snapshot, quantity, line_total, line_cost, line_profit
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertAddon = tx.prepare(`
      INSERT INTO order_addons (
        id, order_item_id, addon_id, name_snapshot, unit_price_snapshot, unit_cost_snapshot,
        quantity, line_total, line_cost
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const s of snapshots) {
      insertItem.run(
        s.orderItemId,
        orderId,
        s.itemType,
        s.itemId,
        s.name,
        s.category,
        s.image,
        s.unitPrice,
        s.unitCost,
        s.qty,
        s.lineTotal,
        s.lineCost,
        s.lineProfit
      );
      for (const a of s.addons) {
        insertAddon.run(
          makeId('oa'),
          s.orderItemId,
          a.addonId,
          a.name,
          a.unitPrice,
          a.unitCost,
          a.qty,
          a.lineTotal,
          a.lineCost
        );
      }
    }

    // Reserve stock safely so double-reservation cannot happen!
    const insRes = tx.prepare(`
      INSERT INTO stock_reservations (
        id, order_id, inventory_item_id, qty_reserved, status, source_type, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'reserved', ?, ?, ?)
    `);

    const reserveGroup = (map: Map<string, number>, sourceType: 'recipe' | 'addon') => {
      for (const [invId, qty] of map.entries()) {
        const inv = tx
          .prepare('SELECT name, base_unit, current_qty, reserved_qty, unit_cost FROM inventory_items WHERE id = ?')
          .get(invId);
        if (!inv) continue;
        const newReserved = roundQty(Number(inv.reserved_qty ?? 0) + qty);
        tx.prepare('UPDATE inventory_items SET reserved_qty = ?, updated_at = ? WHERE id = ?').run(
          newReserved,
          ts,
          invId
        );
        insRes.run(makeId('res'), orderId, invId, qty, sourceType, ts, ts);

        recordMovementTx(tx, {
          inventoryItemId: invId,
          inventoryItemName: String(inv.name),
          baseUnit: String(inv.base_unit),
          movementType: 'reservation',
          qtyDeducted: 0,
          qtyAdded: 0,
          prevQty: Number(inv.current_qty ?? 0),
          newQty: Number(inv.current_qty ?? 0),
          unitCostSnapshot: Number(inv.unit_cost ?? 0),
          orderId,
          orderNumber,
          userName,
          notes: `Reserved ${qty} ${inv.base_unit} (${sourceType})${overrideAllowed && shortages.length > 0 ? ' [ADMIN OVERRIDE]' : ''}`,
        });
      }
    };

    reserveGroup(requiredRecipeMap, 'recipe');
    reserveGroup(requiredAddonMap, 'addon');
  });

  const created = getOrderById(orderId);
  if (!created) throw new Error('Failed to load saved order.');
  return created;
}

/**
 * Commit reserved stock deductions when order printing is confirmed.
 * Safe & idempotent: NEVER deducts the same reservation twice!
 */
export function commitOrderStockDeduction(orderId: string, userName = 'System'): void {
  withTransaction((tx) => {
    const order = tx
      .prepare('SELECT id, order_number, inventory_deduction_status FROM orders WHERE id = ?')
      .get(orderId);
    if (!order) return;

    if (String(order.inventory_deduction_status) === 'deducted') {
      return; // Idempotent guard — prevent double deduction!
    }

    const reservations = tx
      .prepare("SELECT * FROM stock_reservations WHERE order_id = ? AND status = 'reserved'")
      .all(orderId);

    const ts = nowIso();
    for (const r of reservations) {
      const invId = String(r.inventory_item_id);
      const qty = roundQty(Number(r.qty_reserved));
      const sourceType = String(r.source_type);

      const inv = tx
        .prepare('SELECT name, base_unit, current_qty, reserved_qty, unit_cost FROM inventory_items WHERE id = ?')
        .get(invId);
      if (!inv) continue;

      const prevQty = roundQty(Number(inv.current_qty ?? 0));
      const newQty = roundQty(prevQty - qty);
      const newReserved = Math.max(0, roundQty(Number(inv.reserved_qty ?? 0) - qty));

      tx.prepare(
        'UPDATE inventory_items SET current_qty = ?, reserved_qty = ?, updated_at = ? WHERE id = ?'
      ).run(newQty, newReserved, ts, invId);

      tx.prepare("UPDATE stock_reservations SET status = 'committed', updated_at = ? WHERE id = ?").run(
        ts,
        String(r.id)
      );

      recordMovementTx(tx, {
        inventoryItemId: invId,
        inventoryItemName: String(inv.name),
        baseUnit: String(inv.base_unit),
        movementType: sourceType === 'addon' ? 'addon_consumption' : 'recipe_consumption',
        qtyDeducted: qty,
        prevQty,
        newQty,
        unitCostSnapshot: Number(inv.unit_cost ?? 0),
        orderId,
        orderNumber: String(order.order_number),
        userName,
        notes: `Consumed ${qty} ${inv.base_unit} on completed order ${order.order_number}.`,
      });
    }

    if (reservations.length > 0) {
      tx.prepare("UPDATE orders SET inventory_deduction_status = 'deducted', updated_at = ? WHERE id = ?").run(
        ts,
        orderId
      );
    }
  });
}

/**
 * Controlled cancellation:
 * - If pending/reserved: releases stock reservation without touching current_qty.
 * - If already completed/deducted: records a reversal transaction and adds stock back.
 */
export function cancelOrder(orderId: string, reason: string, userName = 'Admin'): OrderRecord {
  withTransaction((tx) => {
    const order = tx
      .prepare('SELECT id, order_number, status, inventory_deduction_status FROM orders WHERE id = ?')
      .get(orderId);
    if (!order) throw new Error('Order not found.');
    if (String(order.status) === 'cancelled') {
      throw new Error('Order is already cancelled.');
    }

    const ts = nowIso();
    const reservations = tx
      .prepare("SELECT * FROM stock_reservations WHERE order_id = ? AND status IN ('reserved', 'committed')")
      .all(orderId);

    let newInvStatus: InventoryDeductionStatus = 'none';
    for (const r of reservations) {
      const invId = String(r.inventory_item_id);
      const qty = roundQty(Number(r.qty_reserved));
      const inv = tx
        .prepare('SELECT name, base_unit, current_qty, reserved_qty, unit_cost FROM inventory_items WHERE id = ?')
        .get(invId);
      if (!inv) continue;

      if (String(r.status) === 'reserved') {
        const newReserved = Math.max(0, roundQty(Number(inv.reserved_qty ?? 0) - qty));
        tx.prepare('UPDATE inventory_items SET reserved_qty = ?, updated_at = ? WHERE id = ?').run(
          newReserved,
          ts,
          invId
        );
        tx.prepare("UPDATE stock_reservations SET status = 'released', updated_at = ? WHERE id = ?").run(
          ts,
          String(r.id)
        );
        recordMovementTx(tx, {
          inventoryItemId: invId,
          inventoryItemName: String(inv.name),
          baseUnit: String(inv.base_unit),
          movementType: 'reservation_release',
          prevQty: Number(inv.current_qty ?? 0),
          newQty: Number(inv.current_qty ?? 0),
          unitCostSnapshot: Number(inv.unit_cost ?? 0),
          orderId,
          orderNumber: String(order.order_number),
          userName,
          notes: `Released reservation on cancelled order (${reason || 'No reason'}).`,
        });
        newInvStatus = 'released';
      } else if (String(r.status) === 'committed') {
        const prevQty = roundQty(Number(inv.current_qty ?? 0));
        const newQty = roundQty(prevQty + qty);
        tx.prepare('UPDATE inventory_items SET current_qty = ?, updated_at = ? WHERE id = ?').run(
          newQty,
          ts,
          invId
        );
        tx.prepare("UPDATE stock_reservations SET status = 'reversed', updated_at = ? WHERE id = ?").run(
          ts,
          String(r.id)
        );
        recordMovementTx(tx, {
          inventoryItemId: invId,
          inventoryItemName: String(inv.name),
          baseUnit: String(inv.base_unit),
          movementType: 'reversal',
          qtyAdded: qty,
          prevQty,
          newQty,
          unitCostSnapshot: Number(inv.unit_cost ?? 0),
          orderId,
          orderNumber: String(order.order_number),
          userName,
          notes: `Reversal on cancelled completed order (${reason || 'No reason'}).`,
        });
        newInvStatus = 'reversed';
      }
    }

    tx.prepare(
      "UPDATE orders SET status = 'cancelled', inventory_deduction_status = ?, updated_at = ? WHERE id = ?"
    ).run(newInvStatus, ts, orderId);
  });

  return getOrderById(orderId)!;
}

export function getOrderById(orderId: string): OrderRecord | null {
  const db = getDb();
  const row = db
    .prepare(`
      SELECT o.*,
        (SELECT COUNT(*) FROM print_attempts pa WHERE pa.order_id = o.id) as print_attempt_count,
        (SELECT pa.error_message FROM print_attempts pa WHERE pa.order_id = o.id AND pa.status = 'failed' ORDER BY pa.created_at DESC LIMIT 1) as last_print_error
      FROM orders o
      WHERE o.id = ?
    `)
    .get(orderId);
  return row ? rowToOrder(row) : null;
}

export function resolveDateBounds(filter: OrderFilter): {
  startIso: string | null;
  endIso: string | null;
  label: string;
  startDateInput: string;
  endDateInput: string;
} {
  const now = new Date();
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
  const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
  const fmt = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  if (filter.range === 'today') {
    const s = startOfDay(now);
    const e = endOfDay(now);
    return {
      startIso: s.toISOString(),
      endIso: e.toISOString(),
      label: `Today (${s.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })})`,
      startDateInput: fmt(s),
      endDateInput: fmt(e),
    };
  }
  if (filter.range === 'yesterday') {
    const y = new Date(now);
    y.setDate(now.getDate() - 1);
    const s = startOfDay(y);
    const e = endOfDay(y);
    return {
      startIso: s.toISOString(),
      endIso: e.toISOString(),
      label: `Yesterday (${s.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })})`,
      startDateInput: fmt(s),
      endDateInput: fmt(e),
    };
  }
  if (filter.range === 'week') {
    const w = new Date(now);
    w.setDate(now.getDate() - 6);
    const s = startOfDay(w);
    const e = endOfDay(now);
    return {
      startIso: s.toISOString(),
      endIso: e.toISOString(),
      label: `Last 7 Days (${fmt(s)} to ${fmt(e)})`,
      startDateInput: fmt(s),
      endDateInput: fmt(e),
    };
  }
  if (filter.range === 'month') {
    const s = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const e = endOfDay(now);
    return {
      startIso: s.toISOString(),
      endIso: e.toISOString(),
      label: `This Month (${s.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })})`,
      startDateInput: fmt(s),
      endDateInput: fmt(e),
    };
  }
  if (filter.range === 'custom' && filter.startDate && filter.endDate) {
    const [sy, sm, sd] = filter.startDate.split('-').map(Number);
    const [ey, em, ed] = filter.endDate.split('-').map(Number);
    const s = new Date(sy, (sm || 1) - 1, sd || 1, 0, 0, 0, 0);
    const e = new Date(ey, (em || 1) - 1, ed || 1, 23, 59, 59, 999);
    return {
      startIso: s.toISOString(),
      endIso: e.toISOString(),
      label: `${filter.startDate} to ${filter.endDate}`,
      startDateInput: filter.startDate,
      endDateInput: filter.endDate,
    };
  }

  return {
    startIso: null,
    endIso: null,
    label: 'All Time',
    startDateInput: fmt(new Date(now.getFullYear(), now.getMonth(), 1)),
    endDateInput: fmt(now),
  };
}

export function listOrders(filter: OrderFilter): OrderRecord[] {
  const db = getDb();
  const bounds = resolveDateBounds(filter);
  const clauses: string[] = [];
  const params: string[] = [];

  if (bounds.startIso && bounds.endIso) {
    clauses.push('o.created_at >= ? AND o.created_at <= ?');
    params.push(bounds.startIso, bounds.endIso);
  }
  if (filter.orderType && filter.orderType !== 'all') {
    clauses.push('o.order_type = ?');
    params.push(filter.orderType);
  }
  if (filter.printStatus && filter.printStatus !== 'all') {
    clauses.push('o.print_status = ?');
    params.push(filter.printStatus);
  }
  if (filter.search && filter.search.trim()) {
    const q = `%${filter.search.trim().toLowerCase()}%`;
    clauses.push(`(
      LOWER(o.order_number) LIKE ? OR
      LOWER(o.customer_name) LIKE ? OR
      LOWER(o.customer_phone) LIKE ? OR
      LOWER(o.delivery_address) LIKE ? OR
      EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND LOWER(oi.name_snapshot) LIKE ?)
    )`);
    params.push(q, q, q, q, q);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`
      SELECT o.*,
        (SELECT COUNT(*) FROM print_attempts pa WHERE pa.order_id = o.id) as print_attempt_count,
        (SELECT pa.error_message FROM print_attempts pa WHERE pa.order_id = o.id AND pa.status = 'failed' ORDER BY pa.created_at DESC LIMIT 1) as last_print_error
      FROM orders o
      ${where}
      ORDER BY o.created_at DESC
    `)
    .all(...params);

  return rows.map(rowToOrder);
}

export function computeOrderSummary(
  orders: OrderRecord[],
  wastageLoss = 0,
  otherLoss = 0
): OrderSummaryMetrics {
  let completedOrders = 0;
  let pendingOrders = 0;
  let cancelledOrders = 0;
  let failedPrintOrders = 0;
  let printedOrders = 0;
  let whatsappOrders = 0;
  let walkInOrders = 0;

  let totalCompletedSales = 0;
  let totalDiscounts = 0;
  let totalDeliveryCharges = 0;
  let totalCost = 0;
  let estimatedGrossProfit = 0;
  let netProductSales = 0;
  let walkInSales = 0;
  let whatsappSales = 0;

  for (const o of orders) {
    if (o.orderType === 'whatsapp') whatsappOrders++;
    else walkInOrders++;

    if (o.printStatus === 'printed') printedOrders++;
    if (o.printStatus === 'failed' && o.status !== 'cancelled') failedPrintOrders++;

    if (o.status === 'cancelled') {
      cancelledOrders++;
      continue;
    }

    if (o.status === 'completed') {
      completedOrders++;
      totalCompletedSales += o.total;
      totalDiscounts += o.discount;
      totalDeliveryCharges += o.deliveryCharge;
      totalCost += o.totalCost;
      estimatedGrossProfit += o.estimatedProfit;
      netProductSales += Math.max(0, o.subtotal + o.addonsTotal - o.discount);

      if (o.orderType === 'whatsapp') whatsappSales += o.total;
      else walkInSales += o.total;
    } else {
      pendingOrders++;
    }
  }

  const grossProf = roundMoney(estimatedGrossProfit);
  const wLoss = roundMoney(wastageLoss);
  const oLoss = roundMoney(otherLoss);

  return {
    totalOrders: orders.length,
    completedOrders,
    pendingOrders,
    cancelledOrders,
    failedPrintOrders,
    printedOrders,
    whatsappOrders,
    walkInOrders,
    totalCompletedSales: roundMoney(totalCompletedSales),
    totalDiscounts: roundMoney(totalDiscounts),
    totalDeliveryCharges: roundMoney(totalDeliveryCharges),
    totalCost: roundMoney(totalCost),
    estimatedGrossProfit: grossProf,
    estimatedGrossMargin:
      netProductSales > 0 ? roundMoney((grossProf / netProductSales) * 100) : 0,
    totalWastageLoss: wLoss,
    totalOtherLoss: oLoss,
    estimatedOperatingResult: roundMoney(grossProf - wLoss - oLoss),
    walkInSales: roundMoney(walkInSales),
    whatsappSales: roundMoney(whatsappSales),
  };
}
