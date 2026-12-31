import { getDb, makeId, nowIso, roundMoney, withTransaction } from '../db/database';
import type {
  CreateOrderInput,
  OrderFilter,
  OrderItemSnapshot,
  OrderRecord,
  OrderSummaryMetrics,
  OrderType,
  PrintStatus,
} from '../shared/types';

function loadOrderItems(orderId: string): OrderItemSnapshot[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY rowid ASC')
    .all(orderId);

  return rows.map((r) => ({
    id: String(r.id),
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
  }));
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
    orderType: String(row.order_type) as OrderType,
    status: row.status === 'completed' ? 'completed' : 'pending',
    printStatus: String(row.print_status) as PrintStatus,
    customerName: String(row.customer_name ?? 'Counter Customer'),
    customerPhone: String(row.customer_phone ?? ''),
    deliveryAddress: String(row.delivery_address ?? ''),
    notes: String(row.notes ?? ''),
    subtotal: roundMoney(Number(row.subtotal)),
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

export function createOrder(input: CreateOrderInput, userId: string | null): OrderRecord {
  if (!['walk_in', 'whatsapp', 'delivery'].includes(input.orderType)) {
    throw new Error('Invalid order type selected.');
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('Please add at least one product or deal to the order.');
  }

  const discount = roundMoney(input.discount ?? 0);
  const deliveryCharge = roundMoney(input.deliveryCharge ?? 0);
  if (discount < 0) throw new Error('Discount cannot be negative.');
  if (deliveryCharge < 0) throw new Error('Delivery charge cannot be negative.');

  if (input.orderType === 'whatsapp') {
    if (!input.customerName?.trim()) {
      throw new Error('Customer name is required for WhatsApp orders.');
    }
    if (!input.customerPhone?.trim()) {
      throw new Error('Phone number is required for WhatsApp orders.');
    }
  }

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

    let subtotal = 0;
    let totalCost = 0;
    const snapshots: Array<{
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
    }> = [];

    for (const line of input.items) {
      if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
        throw new Error('Item quantity must be a positive whole number.');
      }
      if (line.itemType === 'product') {
        const p = tx
          .prepare('SELECT * FROM products WHERE id = ? AND is_archived = 0')
          .get(line.itemId);
        if (!p) {
          throw new Error('One of the selected products is archived or no longer exists.');
        }
        const unitPrice = roundMoney(Number(p.selling_price));
        const unitCost = roundMoney(Number(p.cost_price));
        const lineTotal = roundMoney(unitPrice * line.quantity);
        const lineCost = roundMoney(unitCost * line.quantity);
        snapshots.push({
          itemType: 'product',
          itemId: String(p.id),
          name: String(p.name),
          category: String(p.category),
          image: String(p.image_path ?? ''),
          unitPrice,
          unitCost,
          qty: line.quantity,
          lineTotal,
          lineCost,
          lineProfit: roundMoney(lineTotal - lineCost),
        });
        subtotal += lineTotal;
        totalCost += lineCost;
      } else {
        const d = tx
          .prepare('SELECT * FROM deals WHERE id = ? AND is_archived = 0')
          .get(line.itemId);
        if (!d) {
          throw new Error('One of the selected deals is archived or no longer exists.');
        }
        const unitPrice = roundMoney(Number(d.selling_price));
        const unitCost = roundMoney(Number(d.cost_price));
        const lineTotal = roundMoney(unitPrice * line.quantity);
        const lineCost = roundMoney(unitCost * line.quantity);
        snapshots.push({
          itemType: 'deal',
          itemId: String(d.id),
          name: String(d.name),
          category: 'Deals & Combos',
          image: String(d.image_path ?? ''),
          unitPrice,
          unitCost,
          qty: line.quantity,
          lineTotal,
          lineCost,
          lineProfit: roundMoney(lineTotal - lineCost),
        });
        subtotal += lineTotal;
        totalCost += lineCost;
      }
    }

    subtotal = roundMoney(subtotal);
    totalCost = roundMoney(totalCost);

    if (discount > subtotal) {
      throw new Error('Discount cannot exceed the order subtotal.');
    }

    const total = roundMoney(subtotal - discount + deliveryCharge);
    // Gross profit is based on net food sales (subtotal - discount) minus configured cost
    const estimatedProfit = roundMoney(subtotal - discount - totalCost);

    tx.prepare(`
      INSERT INTO orders (
        id, order_number, order_type, status, print_status,
        customer_name, customer_phone, delivery_address, notes,
        subtotal, discount, delivery_charge, total, total_cost, estimated_profit,
        created_by_user_id, created_at, updated_at, completed_at
      ) VALUES (?, ?, ?, 'pending', 'awaiting_print', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
    `).run(
      orderId,
      orderNumber,
      input.orderType,
      input.customerName?.trim() || 'Counter Customer',
      input.customerPhone?.trim() || '',
      input.deliveryAddress?.trim() || '',
      input.notes?.trim() || '',
      subtotal,
      discount,
      deliveryCharge,
      total,
      totalCost,
      estimatedProfit,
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

    for (const s of snapshots) {
      insertItem.run(
        makeId('oi'),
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
    }
  });

  const created = getOrderById(orderId);
  if (!created) throw new Error('Failed to load saved order.');
  return created;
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

export function computeOrderSummary(orders: OrderRecord[]): OrderSummaryMetrics {
  let completedOrders = 0;
  let pendingOrders = 0;
  let failedPrintOrders = 0;
  let printedOrders = 0;
  let whatsappOrders = 0;
  let deliveryOrders = 0;
  let walkInOrders = 0;

  let totalCompletedSales = 0;
  let totalDiscounts = 0;
  let totalDeliveryCharges = 0;
  let totalCost = 0;
  let estimatedGrossProfit = 0;
  let netProductSales = 0;
  let walkInSales = 0;
  let whatsappSales = 0;
  let deliverySales = 0;

  for (const o of orders) {
    if (o.orderType === 'whatsapp') whatsappOrders++;
    else if (o.orderType === 'delivery') deliveryOrders++;
    else walkInOrders++;

    if (o.printStatus === 'printed') printedOrders++;
    if (o.printStatus === 'failed') failedPrintOrders++;

    // CRITICAL BUSINESS RULE: Only completed orders count toward completed sales & profit!
    if (o.status === 'completed') {
      completedOrders++;
      totalCompletedSales += o.total;
      totalDiscounts += o.discount;
      totalDeliveryCharges += o.deliveryCharge;
      totalCost += o.totalCost;
      estimatedGrossProfit += o.estimatedProfit;
      netProductSales += Math.max(0, o.subtotal - o.discount);

      if (o.orderType === 'whatsapp') whatsappSales += o.total;
      else if (o.orderType === 'delivery') deliverySales += o.total;
      else walkInSales += o.total;
    } else {
      pendingOrders++;
    }
  }

  return {
    totalOrders: orders.length,
    completedOrders,
    pendingOrders,
    failedPrintOrders,
    printedOrders,
    whatsappOrders,
    deliveryOrders,
    walkInOrders,
    totalCompletedSales: roundMoney(totalCompletedSales),
    totalDiscounts: roundMoney(totalDiscounts),
    totalDeliveryCharges: roundMoney(totalDeliveryCharges),
    totalCost: roundMoney(totalCost),
    estimatedGrossProfit: roundMoney(estimatedGrossProfit),
    estimatedGrossMargin:
      netProductSales > 0 ? roundMoney((estimatedGrossProfit / netProductSales) * 100) : 0,
    walkInSales: roundMoney(walkInSales),
    whatsappSales: roundMoney(whatsappSales),
    deliverySales: roundMoney(deliverySales),
  };
}
