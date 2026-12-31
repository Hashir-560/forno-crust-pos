import { getDb, makeId, nowIso, roundMoney, withTransaction } from '../db/database';
import type {
  AddonInput,
  AddonIngredientMapping,
  AddonRecord,
  BaseUnit,
  CreatePurchaseInput,
  CreateWastageInput,
  InventoryCategoryRecord,
  InventoryDashboardData,
  InventoryItemInput,
  InventoryItemRecord,
  MovementType,
  PurchaseFilter,
  PurchaseItemRecord,
  PurchaseRecord,
  RecipeIngredientLine,
  StockAdjustmentInput,
  StockMovementFilter,
  StockMovementRecord,
  StockStatus,
  SupplierInput,
  SupplierRecord,
  WastageRecord,
} from '../shared/types';

function roundQty(val: number): number {
  return Math.round((Number.isFinite(val) ? val : 0) * 1000) / 1000;
}

export function computeStockStatus(availableQty: number, reorderLevel: number): StockStatus {
  if (availableQty <= 0) return 'out_of_stock';
  if (availableQty <= reorderLevel) return 'low_stock';
  return 'in_stock';
}

export function recordMovementTx(
  tx: ReturnType<typeof getDb>,
  input: {
    inventoryItemId: string;
    inventoryItemName: string;
    baseUnit: string;
    movementType: MovementType;
    qtyAdded?: number;
    qtyDeducted?: number;
    prevQty: number;
    newQty: number;
    unitCostSnapshot: number;
    orderId?: string | null;
    orderNumber?: string | null;
    purchaseId?: string | null;
    purchaseNumber?: string | null;
    userName: string;
    notes?: string;
  }
): void {
  tx.prepare(`
    INSERT INTO stock_movements (
      id, inventory_item_id, inventory_item_name, base_unit, movement_type,
      qty_added, qty_deducted, prev_qty, new_qty, unit_cost_snapshot,
      order_id, order_number, purchase_id, purchase_number, user_name, notes, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    makeId('mov'),
    input.inventoryItemId,
    input.inventoryItemName,
    input.baseUnit,
    input.movementType,
    roundQty(input.qtyAdded ?? 0),
    roundQty(input.qtyDeducted ?? 0),
    roundQty(input.prevQty),
    roundQty(input.newQty),
    roundMoney(input.unitCostSnapshot),
    input.orderId ?? null,
    input.orderNumber ?? null,
    input.purchaseId ?? null,
    input.purchaseNumber ?? null,
    input.userName || 'System',
    input.notes ?? '',
    nowIso()
  );
}

// =============================
// INVENTORY CATEGORIES
// =============================

export function listInventoryCategories(): InventoryCategoryRecord[] {
  const db = getDb();
  return db
    .prepare('SELECT * FROM inventory_categories ORDER BY name ASC')
    .all()
    .map((r) => ({
      id: String(r.id),
      name: String(r.name),
      description: String(r.description ?? ''),
      createdAt: String(r.created_at),
    }));
}

export function createInventoryCategory(name: string, description = ''): InventoryCategoryRecord {
  const trimmed = name.trim();
  if (trimmed.length < 2) throw new Error('Category name must be at least 2 characters.');
  const db = getDb();
  const exists = db
    .prepare('SELECT id FROM inventory_categories WHERE name = ? COLLATE NOCASE')
    .get(trimmed);
  if (exists) throw new Error(`Inventory category "${trimmed}" already exists.`);
  const id = makeId('icat');
  const ts = nowIso();
  db.prepare(
    'INSERT INTO inventory_categories (id, name, description, created_at) VALUES (?, ?, ?, ?)'
  ).run(id, trimmed, description.trim(), ts);
  return { id, name: trimmed, description: description.trim(), createdAt: ts };
}

// =============================
// SUPPLIERS
// =============================

function rowToSupplier(r: Record<string, unknown>): SupplierRecord {
  return {
    id: String(r.id),
    name: String(r.name),
    phone: String(r.phone ?? ''),
    email: String(r.email ?? ''),
    address: String(r.address ?? ''),
    notes: String(r.notes ?? ''),
    isActive: Number(r.is_active) === 1,
    isArchived: Number(r.is_archived) === 1,
    totalPurchases: Number(r.total_purchases ?? 0),
    totalSpent: roundMoney(Number(r.total_spent ?? 0)),
    lastPurchaseDate: r.last_purchase_date ? String(r.last_purchase_date) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function listSuppliers(includeArchived = false): SupplierRecord[] {
  const db = getDb();
  const where = includeArchived ? '' : 'WHERE s.is_archived = 0';
  const rows = db
    .prepare(`
      SELECT s.*,
        (SELECT COUNT(*) FROM purchases p WHERE p.supplier_id = s.id) as total_purchases,
        (SELECT COALESCE(SUM(p.total_amount), 0) FROM purchases p WHERE p.supplier_id = s.id) as total_spent,
        (SELECT MAX(p.purchase_date) FROM purchases p WHERE p.supplier_id = s.id) as last_purchase_date
      FROM suppliers s
      ${where}
      ORDER BY s.is_archived ASC, s.name ASC
    `)
    .all();
  return rows.map(rowToSupplier);
}

export function createSupplier(input: SupplierInput): SupplierRecord {
  const name = input.name.trim();
  if (name.length < 2) throw new Error('Supplier name must be at least 2 characters.');
  const db = getDb();
  const id = makeId('sup');
  const ts = nowIso();
  db.prepare(`
    INSERT INTO suppliers (id, name, phone, email, address, notes, is_active, is_archived, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    id,
    name,
    (input.phone ?? '').trim(),
    (input.email ?? '').trim(),
    (input.address ?? '').trim(),
    (input.notes ?? '').trim(),
    input.isActive === false ? 0 : 1,
    ts,
    ts
  );
  return listSuppliers(true).find((s) => s.id === id)!;
}

export function updateSupplier(input: SupplierInput): SupplierRecord {
  if (!input.id) throw new Error('Supplier ID is required.');
  const name = input.name.trim();
  if (name.length < 2) throw new Error('Supplier name must be at least 2 characters.');
  const db = getDb();
  const existing = db.prepare('SELECT id FROM suppliers WHERE id = ?').get(input.id);
  if (!existing) throw new Error('Supplier not found.');

  db.prepare(`
    UPDATE suppliers SET name = ?, phone = ?, email = ?, address = ?, notes = ?, is_active = ?, updated_at = ?
    WHERE id = ?
  `).run(
    name,
    (input.phone ?? '').trim(),
    (input.email ?? '').trim(),
    (input.address ?? '').trim(),
    (input.notes ?? '').trim(),
    input.isActive === false ? 0 : 1,
    nowIso(),
    input.id
  );
  return listSuppliers(true).find((s) => s.id === input.id)!;
}

export function setSupplierArchived(id: string, archived: boolean): SupplierRecord {
  const db = getDb();
  db.prepare('UPDATE suppliers SET is_archived = ?, updated_at = ? WHERE id = ?').run(
    archived ? 1 : 0,
    nowIso(),
    id
  );
  const found = listSuppliers(true).find((s) => s.id === id);
  if (!found) throw new Error('Supplier not found.');
  return found;
}

// =============================
// INVENTORY ITEMS
// =============================

function rowToInventoryItem(r: Record<string, unknown>): InventoryItemRecord {
  const currentQty = roundQty(Number(r.current_qty ?? 0));
  const reservedQty = roundQty(Number(r.reserved_qty ?? 0));
  const availableQty = roundQty(currentQty - reservedQty);
  const reorderLevel = roundQty(Number(r.reorder_level ?? 0));
  const unitCost = Math.round(Number(r.unit_cost ?? 0) * 10000) / 10000;
  return {
    id: String(r.id),
    name: String(r.name),
    categoryId: r.category_id ? String(r.category_id) : null,
    categoryName: String(r.category_name ?? 'Uncategorized'),
    sku: String(r.sku ?? ''),
    imagePath: String(r.image_path ?? ''),
    purchaseUnit: String(r.purchase_unit ?? 'pkt'),
    baseUnit: String(r.base_unit ?? 'g') as BaseUnit,
    conversionQty: roundQty(Number(r.conversion_qty ?? 1)) || 1,
    currentQty,
    reservedQty,
    availableQty,
    openingQty: roundQty(Number(r.opening_qty ?? 0)),
    reorderLevel,
    unitCost,
    totalStockValue: roundMoney(Math.max(0, currentQty) * unitCost),
    supplierId: r.supplier_id ? String(r.supplier_id) : null,
    supplierName: String(r.supplier_name ?? ''),
    description: String(r.description ?? ''),
    isAvailable: Number(r.is_available) === 1,
    isArchived: Number(r.is_archived) === 1,
    status: computeStockStatus(availableQty, reorderLevel),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function listInventoryItems(options?: {
  includeArchived?: boolean;
  categoryId?: string;
  search?: string;
}): InventoryItemRecord[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: string[] = [];

  if (!options?.includeArchived) clauses.push('i.is_archived = 0');
  if (options?.categoryId && options.categoryId !== 'all') {
    clauses.push('i.category_id = ?');
    params.push(options.categoryId);
  }
  if (options?.search?.trim()) {
    const q = `%${options.search.trim().toLowerCase()}%`;
    clauses.push('(LOWER(i.name) LIKE ? OR LOWER(i.sku) LIKE ? OR LOWER(COALESCE(c.name, \'\')) LIKE ?)');
    params.push(q, q, q);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`
      SELECT i.*, c.name as category_name, s.name as supplier_name
      FROM inventory_items i
      LEFT JOIN inventory_categories c ON c.id = i.category_id
      LEFT JOIN suppliers s ON s.id = i.supplier_id
      ${where}
      ORDER BY i.is_archived ASC, i.name ASC
    `)
    .all(...params);
  return rows.map(rowToInventoryItem);
}

export function getInventoryItemById(id: string): InventoryItemRecord | null {
  const db = getDb();
  const row = db
    .prepare(`
      SELECT i.*, c.name as category_name, s.name as supplier_name
      FROM inventory_items i
      LEFT JOIN inventory_categories c ON c.id = i.category_id
      LEFT JOIN suppliers s ON s.id = i.supplier_id
      WHERE i.id = ?
    `)
    .get(id);
  return row ? rowToInventoryItem(row) : null;
}

export function createInventoryItem(input: InventoryItemInput, userName: string): InventoryItemRecord {
  const name = input.name.trim();
  if (name.length < 2) throw new Error('Inventory item name must be at least 2 characters.');
  if (!Number.isFinite(input.conversionQty) || input.conversionQty <= 0) {
    throw new Error('Conversion quantity must be greater than 0.');
  }
  if (!Number.isFinite(input.unitCost) || input.unitCost < 0) {
    throw new Error('Unit cost cannot be negative.');
  }
  const openingQty = roundQty(input.openingQty ?? input.currentQty ?? 0);
  if (openingQty < 0) throw new Error('Opening quantity cannot be negative.');

  const id = makeId('inv');
  const ts = nowIso();

  withTransaction((tx) => {
    let catId = input.categoryId ?? null;
    if (!catId && input.categoryName?.trim()) {
      const catRow = tx
        .prepare('SELECT id FROM inventory_categories WHERE name = ? COLLATE NOCASE')
        .get(input.categoryName.trim());
      if (catRow) catId = String(catRow.id);
    }

    tx.prepare(`
      INSERT INTO inventory_items (
        id, name, category_id, sku, image_path, purchase_unit, base_unit, conversion_qty,
        current_qty, reserved_qty, opening_qty, reorder_level, unit_cost, supplier_id,
        description, is_available, is_archived, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `).run(
      id,
      name,
      catId,
      (input.sku ?? '').trim(),
      (input.imagePath ?? '').trim(),
      input.purchaseUnit.trim() || input.baseUnit,
      input.baseUnit,
      roundQty(input.conversionQty),
      openingQty,
      openingQty,
      roundQty(Math.max(0, input.reorderLevel || 0)),
      Math.round(input.unitCost * 10000) / 10000,
      input.supplierId || null,
      (input.description ?? '').trim(),
      input.isAvailable === false ? 0 : 1,
      ts,
      ts
    );

    if (openingQty > 0) {
      recordMovementTx(tx, {
        inventoryItemId: id,
        inventoryItemName: name,
        baseUnit: input.baseUnit,
        movementType: 'opening_stock',
        qtyAdded: openingQty,
        prevQty: 0,
        newQty: openingQty,
        unitCostSnapshot: input.unitCost,
        userName,
        notes: 'Initial opening stock recorded on item creation.',
      });
    }
  });

  return getInventoryItemById(id)!;
}

export function updateInventoryItem(input: InventoryItemInput): InventoryItemRecord {
  if (!input.id) throw new Error('Inventory item ID is required.');
  const existing = getInventoryItemById(input.id);
  if (!existing) throw new Error('Inventory item not found.');
  if (!input.name.trim() || input.name.trim().length < 2) {
    throw new Error('Item name must be at least 2 characters.');
  }
  if (!Number.isFinite(input.conversionQty) || input.conversionQty <= 0) {
    throw new Error('Conversion quantity must be greater than 0.');
  }

  const db = getDb();
  const unitCost = Math.round(Math.max(0, input.unitCost) * 10000) / 10000;
  db.prepare(`
    UPDATE inventory_items
    SET name = ?, category_id = ?, sku = ?, image_path = ?, purchase_unit = ?, base_unit = ?,
        conversion_qty = ?, reorder_level = ?, unit_cost = ?, supplier_id = ?, description = ?,
        is_available = ?, updated_at = ?
    WHERE id = ?
  `).run(
    input.name.trim(),
    input.categoryId !== undefined ? input.categoryId : existing.categoryId,
    (input.sku ?? existing.sku).trim(),
    input.imagePath !== undefined ? input.imagePath.trim() : existing.imagePath,
    input.purchaseUnit.trim() || existing.purchaseUnit,
    input.baseUnit || existing.baseUnit,
    roundQty(input.conversionQty),
    roundQty(Math.max(0, input.reorderLevel)),
    unitCost,
    input.supplierId !== undefined ? input.supplierId : existing.supplierId,
    (input.description ?? existing.description).trim(),
    input.isAvailable === false ? 0 : 1,
    nowIso(),
    input.id
  );

  // Sync any products using automatic recipe costing that reference this ingredient
  syncAffectedProductRecipeCosts(input.id);
  return getInventoryItemById(input.id)!;
}

export function setInventoryItemArchived(id: string, archived: boolean): InventoryItemRecord {
  const db = getDb();
  db.prepare('UPDATE inventory_items SET is_archived = ?, updated_at = ? WHERE id = ?').run(
    archived ? 1 : 0,
    nowIso(),
    id
  );
  const found = getInventoryItemById(id);
  if (!found) throw new Error('Inventory item not found.');
  return found;
}

// =============================
// PURCHASES & STOCK ADDITION
// =============================

function loadPurchaseItems(purchaseId: string): PurchaseItemRecord[] {
  const db = getDb();
  return db
    .prepare('SELECT * FROM purchase_items WHERE purchase_id = ? ORDER BY rowid ASC')
    .all(purchaseId)
    .map((r) => ({
      id: String(r.id),
      purchaseId: String(r.purchase_id),
      inventoryItemId: String(r.inventory_item_id),
      itemNameSnapshot: String(r.item_name_snapshot),
      purchaseUnit: String(r.purchase_unit),
      baseUnit: String(r.base_unit),
      quantityPurchased: roundQty(Number(r.quantity_purchased)),
      conversionQtyUsed: roundQty(Number(r.conversion_qty_used)),
      addedBaseQty: roundQty(Number(r.added_base_qty)),
      unitPurchasePrice: roundMoney(Number(r.unit_purchase_price)),
      lineTotal: roundMoney(Number(r.line_total)),
    }));
}

function rowToPurchase(r: Record<string, unknown>): PurchaseRecord {
  const id = String(r.id);
  return {
    id,
    purchaseNumber: String(r.purchase_number),
    supplierId: r.supplier_id ? String(r.supplier_id) : null,
    supplierName: String(r.supplier_name),
    supplierPhone: String(r.supplier_phone ?? ''),
    purchaseDate: String(r.purchase_date),
    invoiceNumber: String(r.invoice_number ?? ''),
    notes: String(r.notes ?? ''),
    totalAmount: roundMoney(Number(r.total_amount)),
    createdByUserName: String(r.created_by_user_name ?? ''),
    createdAt: String(r.created_at),
    items: loadPurchaseItems(id),
  };
}

export function createPurchase(input: CreatePurchaseInput, userName: string): PurchaseRecord {
  if (!input.supplierName.trim()) throw new Error('Supplier name is required.');
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('Please add at least one inventory item to this purchase.');
  }

  const purchaseId = makeId('pur');
  const ts = nowIso();
  const purchaseDate = input.purchaseDate || ts.slice(0, 10);
  const affectedItemIds: string[] = [];

  withTransaction((tx) => {
    const seqRow = tx
      .prepare("SELECT value FROM application_settings WHERE key = 'purchase_sequence'")
      .get();
    const nextSeq = Number(seqRow?.value ?? 0) + 1;
    tx.prepare(`
      INSERT INTO application_settings (key, value, updated_at)
      VALUES ('purchase_sequence', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(String(nextSeq), ts);
    const purchaseNumber = `#PUR-${new Date().getFullYear()}-${String(nextSeq).padStart(4, '0')}`;

    let totalAmount = 0;
    const processed: Array<{
      itemId: string;
      itemName: string;
      purchaseUnit: string;
      baseUnit: string;
      qtyPurchased: number;
      conversion: number;
      addedBaseQty: number;
      unitPurchasePrice: number;
      lineTotal: number;
      prevQty: number;
      newQty: number;
      newUnitCost: number;
    }> = [];

    for (const line of input.items) {
      if (!Number.isFinite(line.quantityPurchased) || line.quantityPurchased <= 0) {
        throw new Error('Quantity purchased must be greater than 0.');
      }
      if (!Number.isFinite(line.conversionQtyUsed) || line.conversionQtyUsed <= 0) {
        throw new Error('Unit conversion must be greater than 0.');
      }
      if (!Number.isFinite(line.unitPurchasePrice) || line.unitPurchasePrice < 0) {
        throw new Error('Unit purchase price cannot be negative.');
      }

      const itemRow = tx
        .prepare('SELECT * FROM inventory_items WHERE id = ?')
        .get(line.inventoryItemId);
      if (!itemRow) throw new Error('Selected inventory item was not found.');

      const addedBaseQty = roundQty(line.quantityPurchased * line.conversionQtyUsed);
      const lineTotal = roundMoney(line.quantityPurchased * line.unitPurchasePrice);
      const prevQty = roundQty(Number(itemRow.current_qty ?? 0));
      const prevCost = Number(itemRow.unit_cost ?? 0);
      const newQty = roundQty(prevQty + addedBaseQty);

      // Weighted average unit cost (per 1 base unit) when adding positive stock
      const incomingBaseCost = lineTotal / addedBaseQty;
      const newUnitCost =
        prevQty > 0 && prevCost > 0
          ? Math.round((((prevQty * prevCost) + lineTotal) / newQty) * 10000) / 10000
          : Math.round(incomingBaseCost * 10000) / 10000;

      totalAmount += lineTotal;
      affectedItemIds.push(line.inventoryItemId);

      processed.push({
        itemId: line.inventoryItemId,
        itemName: String(itemRow.name),
        purchaseUnit: line.purchaseUnit || String(itemRow.purchase_unit),
        baseUnit: String(itemRow.base_unit),
        qtyPurchased: roundQty(line.quantityPurchased),
        conversion: roundQty(line.conversionQtyUsed),
        addedBaseQty,
        unitPurchasePrice: roundMoney(line.unitPurchasePrice),
        lineTotal,
        prevQty,
        newQty,
        newUnitCost,
      });
    }

    totalAmount = roundMoney(totalAmount);

    tx.prepare(`
      INSERT INTO purchases (
        id, purchase_number, supplier_id, supplier_name, supplier_phone, purchase_date,
        invoice_number, notes, total_amount, created_by_user_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      purchaseId,
      purchaseNumber,
      input.supplierId || null,
      input.supplierName.trim(),
      (input.supplierPhone ?? '').trim(),
      purchaseDate,
      (input.invoiceNumber ?? '').trim(),
      (input.notes ?? '').trim(),
      totalAmount,
      userName,
      ts
    );

    const insLine = tx.prepare(`
      INSERT INTO purchase_items (
        id, purchase_id, inventory_item_id, item_name_snapshot, purchase_unit, base_unit,
        quantity_purchased, conversion_qty_used, added_base_qty, unit_purchase_price, line_total
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const p of processed) {
      insLine.run(
        makeId('pi'),
        purchaseId,
        p.itemId,
        p.itemName,
        p.purchaseUnit,
        p.baseUnit,
        p.qtyPurchased,
        p.conversion,
        p.addedBaseQty,
        p.unitPurchasePrice,
        p.lineTotal
      );

      tx.prepare(
        'UPDATE inventory_items SET current_qty = ?, unit_cost = ?, updated_at = ? WHERE id = ?'
      ).run(p.newQty, p.newUnitCost, ts, p.itemId);

      recordMovementTx(tx, {
        inventoryItemId: p.itemId,
        inventoryItemName: p.itemName,
        baseUnit: p.baseUnit,
        movementType: 'purchase',
        qtyAdded: p.addedBaseQty,
        prevQty: p.prevQty,
        newQty: p.newQty,
        unitCostSnapshot: p.newUnitCost,
        purchaseId,
        purchaseNumber,
        userName,
        notes: `Purchased ${p.qtyPurchased} ${p.purchaseUnit} from ${input.supplierName.trim()} (${p.addedBaseQty} ${p.baseUnit}).`,
      });
    }
  });

  for (const id of affectedItemIds) {
    syncAffectedProductRecipeCosts(id);
  }

  const row = getDb().prepare('SELECT * FROM purchases WHERE id = ?').get(purchaseId);
  return rowToPurchase(row!);
}

export function listPurchases(filter?: PurchaseFilter): PurchaseRecord[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: string[] = [];
  const now = new Date();
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  if (filter?.range === 'today') {
    clauses.push('p.purchase_date = ?');
    params.push(fmt(now));
  } else if (filter?.range === 'week') {
    const w = new Date(now);
    w.setDate(now.getDate() - 6);
    clauses.push('p.purchase_date >= ? AND p.purchase_date <= ?');
    params.push(fmt(w), fmt(now));
  } else if (filter?.range === 'month') {
    const m = new Date(now.getFullYear(), now.getMonth(), 1);
    clauses.push('p.purchase_date >= ? AND p.purchase_date <= ?');
    params.push(fmt(m), fmt(now));
  } else if (filter?.range === 'custom' && filter.startDate && filter.endDate) {
    clauses.push('p.purchase_date >= ? AND p.purchase_date <= ?');
    params.push(filter.startDate, filter.endDate);
  }

  if (filter?.supplierId && filter.supplierId !== 'all') {
    clauses.push('p.supplier_id = ?');
    params.push(filter.supplierId);
  }
  if (filter?.search?.trim()) {
    const q = `%${filter.search.trim().toLowerCase()}%`;
    clauses.push(`(
      LOWER(p.purchase_number) LIKE ? OR
      LOWER(p.supplier_name) LIKE ? OR
      LOWER(p.invoice_number) LIKE ? OR
      EXISTS (SELECT 1 FROM purchase_items pi WHERE pi.purchase_id = p.id AND LOWER(pi.item_name_snapshot) LIKE ?)
    )`);
    params.push(q, q, q, q);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return db
    .prepare(`SELECT * FROM purchases p ${where} ORDER BY p.purchase_date DESC, p.created_at DESC`)
    .all(...params)
    .map(rowToPurchase);
}

// =============================
// MANUAL ADJUSTMENTS & WASTAGE
// =============================

export function adjustStock(input: StockAdjustmentInput, userName: string): InventoryItemRecord {
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
    throw new Error('Adjustment quantity must be greater than 0.');
  }

  withTransaction((tx) => {
    const row = tx.prepare('SELECT * FROM inventory_items WHERE id = ?').get(input.inventoryItemId);
    if (!row) throw new Error('Inventory item not found.');

    const conversion = Number(row.conversion_qty) || 1;
    const baseQty = roundQty(input.unit === 'purchase' ? input.quantity * conversion : input.quantity);
    const prevQty = roundQty(Number(row.current_qty ?? 0));
    const unitCost = Number(row.unit_cost ?? 0);

    let newQty = prevQty;
    let qtyAdded = 0;
    let qtyDeducted = 0;

    if (input.direction === 'add') {
      newQty = roundQty(prevQty + baseQty);
      qtyAdded = baseQty;
    } else {
      if (prevQty - baseQty < 0) {
        throw new Error(
          `Cannot deduct ${baseQty} ${row.base_unit}. Only ${prevQty} ${row.base_unit} available.`
        );
      }
      newQty = roundQty(prevQty - baseQty);
      qtyDeducted = baseQty;
    }

    const movementTypeMap: Record<StockAdjustmentInput['reason'], MovementType> = {
      stock_addition: 'manual_addition',
      stock_correction: 'correction',
      opening_stock: 'opening_stock',
      return: 'return',
      wastage: 'wastage',
      damage: 'damage',
      expired: 'expired',
      other: 'correction',
    };

    tx.prepare('UPDATE inventory_items SET current_qty = ?, updated_at = ? WHERE id = ?').run(
      newQty,
      nowIso(),
      input.inventoryItemId
    );

    recordMovementTx(tx, {
      inventoryItemId: input.inventoryItemId,
      inventoryItemName: String(row.name),
      baseUnit: String(row.base_unit),
      movementType: movementTypeMap[input.reason] || 'correction',
      qtyAdded,
      qtyDeducted,
      prevQty,
      newQty,
      unitCostSnapshot: unitCost,
      userName,
      notes: input.notes?.trim() || `Manual ${input.reason.replace('_', ' ')}`,
    });

    // If adjustment reason is wastage/damage/expired, also log a wastage_records row for P&L Loss!
    if (input.direction === 'deduct' && ['wastage', 'damage', 'expired'].includes(input.reason)) {
      const lossCost = roundMoney(baseQty * unitCost);
      tx.prepare(`
        INSERT INTO wastage_records (
          id, inventory_item_id, inventory_item_name, base_unit, quantity, reason,
          unit_cost_snapshot, estimated_loss_cost, date, notes, created_by_user_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        makeId('wst'),
        input.inventoryItemId,
        String(row.name),
        String(row.base_unit),
        baseQty,
        input.reason === 'damage' ? 'damaged_packaging' : input.reason === 'expired' ? 'expiry' : 'other',
        unitCost,
        lossCost,
        input.date || nowIso().slice(0, 10),
        input.notes?.trim() || '',
        userName,
        nowIso()
      );
    }
  });

  return getInventoryItemById(input.inventoryItemId)!;
}

export function createWastageRecord(input: CreateWastageInput, userName: string): WastageRecord {
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
    throw new Error('Wastage quantity must be greater than 0.');
  }

  const wstId = makeId('wst');
  const ts = nowIso();
  const dateStr = input.date || ts.slice(0, 10);

  withTransaction((tx) => {
    const row = tx.prepare('SELECT * FROM inventory_items WHERE id = ?').get(input.inventoryItemId);
    if (!row) throw new Error('Inventory item not found.');

    const conversion = Number(row.conversion_qty) || 1;
    const baseQty = roundQty(input.unit === 'purchase' ? input.quantity * conversion : input.quantity);
    const prevQty = roundQty(Number(row.current_qty ?? 0));
    const reservedQty = roundQty(Number(row.reserved_qty ?? 0));
    const availableQty = roundQty(prevQty - reservedQty);

    if (baseQty > availableQty) {
      throw new Error(
        `Insufficient available stock for wastage. Available: ${availableQty} ${row.base_unit}, Entered: ${baseQty} ${row.base_unit}.`
      );
    }

    const newQty = roundQty(prevQty - baseQty);
    const unitCost = Number(row.unit_cost ?? 0);
    const estimatedLossCost = roundMoney(baseQty * unitCost);

    tx.prepare('UPDATE inventory_items SET current_qty = ?, updated_at = ? WHERE id = ?').run(
      newQty,
      ts,
      input.inventoryItemId
    );

    tx.prepare(`
      INSERT INTO wastage_records (
        id, inventory_item_id, inventory_item_name, base_unit, quantity, reason,
        unit_cost_snapshot, estimated_loss_cost, date, notes, created_by_user_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      wstId,
      input.inventoryItemId,
      String(row.name),
      String(row.base_unit),
      baseQty,
      input.reason,
      unitCost,
      estimatedLossCost,
      dateStr,
      input.notes?.trim() || '',
      userName,
      ts
    );

    const movType: MovementType =
      input.reason === 'expiry'
        ? 'expired'
        : input.reason === 'damaged_packaging'
          ? 'damage'
          : 'wastage';

    recordMovementTx(tx, {
      inventoryItemId: input.inventoryItemId,
      inventoryItemName: String(row.name),
      baseUnit: String(row.base_unit),
      movementType: movType,
      qtyDeducted: baseQty,
      prevQty,
      newQty,
      unitCostSnapshot: unitCost,
      userName,
      notes: `Wastage (${input.reason.replace('_', ' ')}): ${input.notes?.trim() || ''}`.trim(),
    });
  });

  const created = getDb().prepare('SELECT * FROM wastage_records WHERE id = ?').get(wstId)!;
  return {
    id: String(created.id),
    inventoryItemId: String(created.inventory_item_id),
    inventoryItemName: String(created.inventory_item_name),
    baseUnit: String(created.base_unit),
    quantity: roundQty(Number(created.quantity)),
    reason: String(created.reason) as WastageRecord['reason'],
    unitCostSnapshot: Number(created.unit_cost_snapshot),
    estimatedLossCost: roundMoney(Number(created.estimated_loss_cost)),
    date: String(created.date),
    notes: String(created.notes ?? ''),
    createdByUserName: String(created.created_by_user_name ?? ''),
    createdAt: String(created.created_at),
  };
}

export function listWastageRecords(startDate?: string, endDate?: string): WastageRecord[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: string[] = [];
  if (startDate) {
    clauses.push('date >= ?');
    params.push(startDate);
  }
  if (endDate) {
    clauses.push('date <= ?');
    params.push(endDate);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return db
    .prepare(`SELECT * FROM wastage_records ${where} ORDER BY date DESC, created_at DESC`)
    .all(...params)
    .map((r) => ({
      id: String(r.id),
      inventoryItemId: String(r.inventory_item_id),
      inventoryItemName: String(r.inventory_item_name),
      baseUnit: String(r.base_unit),
      quantity: roundQty(Number(r.quantity)),
      reason: String(r.reason) as WastageRecord['reason'],
      unitCostSnapshot: Number(r.unit_cost_snapshot),
      estimatedLossCost: roundMoney(Number(r.estimated_loss_cost)),
      date: String(r.date),
      notes: String(r.notes ?? ''),
      createdByUserName: String(r.created_by_user_name ?? ''),
      createdAt: String(r.created_at),
    }));
}

export function listStockMovements(filter?: StockMovementFilter): StockMovementRecord[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: (string | number)[] = [];

  if (filter?.inventoryItemId && filter.inventoryItemId !== 'all') {
    clauses.push('inventory_item_id = ?');
    params.push(filter.inventoryItemId);
  }
  if (filter?.movementType && filter.movementType !== 'all') {
    clauses.push('movement_type = ?');
    params.push(filter.movementType);
  }
  if (filter?.startDate) {
    clauses.push('created_at >= ?');
    params.push(`${filter.startDate}T00:00:00.000Z`);
  }
  if (filter?.endDate) {
    clauses.push('created_at <= ?');
    params.push(`${filter.endDate}T23:59:59.999Z`);
  }

  const limit = filter?.limit ?? 200;
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return db
    .prepare(`SELECT * FROM stock_movements ${where} ORDER BY created_at DESC LIMIT ?`)
    .all(...params, limit)
    .map((r) => ({
      id: String(r.id),
      inventoryItemId: String(r.inventory_item_id),
      inventoryItemName: String(r.inventory_item_name),
      baseUnit: String(r.base_unit),
      movementType: String(r.movement_type) as MovementType,
      qtyAdded: roundQty(Number(r.qty_added)),
      qtyDeducted: roundQty(Number(r.qty_deducted)),
      prevQty: roundQty(Number(r.prev_qty)),
      newQty: roundQty(Number(r.new_qty)),
      unitCostSnapshot: Number(r.unit_cost_snapshot),
      orderId: r.order_id ? String(r.order_id) : null,
      orderNumber: r.order_number ? String(r.order_number) : null,
      purchaseId: r.purchase_id ? String(r.purchase_id) : null,
      purchaseNumber: r.purchase_number ? String(r.purchase_number) : null,
      userName: String(r.user_name ?? ''),
      notes: String(r.notes ?? ''),
      createdAt: String(r.created_at),
    }));
}

// =============================
// RECIPES (PRODUCT -> INGREDIENTS)
// =============================

export function getProductRecipe(productId: string): RecipeIngredientLine[] {
  const db = getDb();
  return db
    .prepare(`
      SELECT ri.id, ri.inventory_item_id, ri.quantity,
             i.name as item_name, i.base_unit, i.unit_cost
      FROM recipe_ingredients ri
      JOIN inventory_items i ON i.id = ri.inventory_item_id
      WHERE ri.product_id = ?
      ORDER BY i.name ASC
    `)
    .all(productId)
    .map((r) => {
      const qty = roundQty(Number(r.quantity));
      const unitCost = Number(r.unit_cost ?? 0);
      return {
        id: String(r.id),
        inventoryItemId: String(r.inventory_item_id),
        inventoryItemName: String(r.item_name),
        baseUnit: String(r.base_unit),
        unitCost,
        quantity: qty,
        lineCost: roundMoney(qty * unitCost),
      };
    });
}

export function saveProductRecipe(
  productId: string,
  ingredients: Array<{ inventoryItemId: string; quantity: number }>,
  costMode: 'manual' | 'recipe'
): { recipe: RecipeIngredientLine[]; recipeCost: number } {
  let recipeCost = 0;

  withTransaction((tx) => {
    const prod = tx.prepare('SELECT id FROM products WHERE id = ?').get(productId);
    if (!prod) throw new Error('Product not found.');

    tx.prepare('DELETE FROM recipe_ingredients WHERE product_id = ?').run(productId);

    const merged = new Map<string, number>();
    for (const line of ingredients) {
      if (!line.inventoryItemId) continue;
      if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
        throw new Error('Every recipe ingredient quantity must be greater than 0.');
      }
      merged.set(line.inventoryItemId, roundQty((merged.get(line.inventoryItemId) ?? 0) + line.quantity));
    }

    const ins = tx.prepare(
      'INSERT INTO recipe_ingredients (id, product_id, inventory_item_id, quantity) VALUES (?, ?, ?, ?)'
    );
    for (const [invId, qty] of merged.entries()) {
      const inv = tx.prepare('SELECT unit_cost FROM inventory_items WHERE id = ?').get(invId);
      if (!inv) throw new Error('Selected ingredient no longer exists.');
      ins.run(makeId('ri'), productId, invId, qty);
      recipeCost += qty * Number(inv.unit_cost ?? 0);
    }

    recipeCost = roundMoney(recipeCost);

    if (costMode === 'recipe') {
      tx.prepare(
        'UPDATE products SET cost_mode = ?, recipe_cost = ?, cost_price = ?, updated_at = ? WHERE id = ?'
      ).run('recipe', recipeCost, recipeCost, nowIso(), productId);
    } else {
      // Do NOT silently replace manual cost_price!
      tx.prepare(
        'UPDATE products SET cost_mode = ?, recipe_cost = ?, updated_at = ? WHERE id = ?'
      ).run('manual', recipeCost, nowIso(), productId);
    }
  });

  return { recipe: getProductRecipe(productId), recipeCost };
}

export function syncAffectedProductRecipeCosts(inventoryItemId: string): void {
  const db = getDb();
  const rows = db
    .prepare('SELECT DISTINCT product_id FROM recipe_ingredients WHERE inventory_item_id = ?')
    .all(inventoryItemId);

  for (const r of rows) {
    const prodId = String(r.product_id);
    const prod = db.prepare('SELECT cost_mode FROM products WHERE id = ?').get(prodId);
    if (!prod) continue;
    const costRow = db
      .prepare(`
        SELECT COALESCE(SUM(ri.quantity * i.unit_cost), 0) as total
        FROM recipe_ingredients ri
        JOIN inventory_items i ON i.id = ri.inventory_item_id
        WHERE ri.product_id = ?
      `)
      .get(prodId);
    const newRecipeCost = roundMoney(Number(costRow?.total ?? 0));
    if (String(prod.cost_mode) === 'recipe') {
      db.prepare('UPDATE products SET recipe_cost = ?, cost_price = ?, updated_at = ? WHERE id = ?').run(
        newRecipeCost,
        newRecipeCost,
        nowIso(),
        prodId
      );
    } else {
      db.prepare('UPDATE products SET recipe_cost = ?, updated_at = ? WHERE id = ?').run(
        newRecipeCost,
        nowIso(),
        prodId
      );
    }
  }
}

// =============================
// ADD-ONS & EXTRA TOPPINGS
// =============================

function loadAddonIngredients(addonId: string): AddonIngredientMapping[] {
  const db = getDb();
  return db
    .prepare(`
      SELECT ai.inventory_item_id, ai.quantity,
             i.name as item_name, i.base_unit, i.unit_cost
      FROM addon_ingredients ai
      JOIN inventory_items i ON i.id = ai.inventory_item_id
      WHERE ai.addon_id = ?
      ORDER BY i.name ASC
    `)
    .all(addonId)
    .map((r) => {
      const qty = roundQty(Number(r.quantity));
      const unitCost = Number(r.unit_cost ?? 0);
      return {
        inventoryItemId: String(r.inventory_item_id),
        inventoryItemName: String(r.item_name),
        baseUnit: String(r.base_unit),
        unitCost,
        quantity: qty,
        lineCost: roundMoney(qty * unitCost),
      };
    });
}

function rowToAddon(r: Record<string, unknown>): AddonRecord {
  const id = String(r.id);
  const ingredients = loadAddonIngredients(id);
  const costPrice = roundMoney(ingredients.reduce((s, i) => s + (i.lineCost ?? 0), 0));
  const sellingPrice = roundMoney(Number(r.selling_price));
  const estimatedProfit = roundMoney(sellingPrice - costPrice);
  const marginPercent = sellingPrice > 0 ? roundMoney((estimatedProfit / sellingPrice) * 100) : 0;

  return {
    id,
    name: String(r.name),
    imagePath: String(r.image_path ?? ''),
    sellingPrice,
    costPrice,
    estimatedProfit,
    marginPercent,
    description: String(r.description ?? ''),
    isAvailable: Number(r.is_available) === 1,
    isArchived: Number(r.is_archived) === 1,
    ingredients,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function listAddons(includeArchived = false): AddonRecord[] {
  const db = getDb();
  const where = includeArchived ? '' : 'WHERE is_archived = 0';
  return db
    .prepare(`SELECT * FROM addons ${where} ORDER BY is_archived ASC, name ASC`)
    .all()
    .map(rowToAddon);
}

export function createAddon(input: AddonInput): AddonRecord {
  const name = input.name.trim();
  if (name.length < 2) throw new Error('Add-on name must be at least 2 characters.');
  if (!Number.isFinite(input.sellingPrice) || input.sellingPrice < 0) {
    throw new Error('Add-on selling price cannot be negative.');
  }

  const id = makeId('adn');
  const ts = nowIso();
  withTransaction((tx) => {
    tx.prepare(`
      INSERT INTO addons (id, name, image_path, selling_price, description, is_available, is_archived, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
    `).run(
      id,
      name,
      (input.imagePath ?? '').trim(),
      roundMoney(input.sellingPrice),
      (input.description ?? '').trim(),
      input.isAvailable ? 1 : 0,
      ts,
      ts
    );

    const ins = tx.prepare(
      'INSERT INTO addon_ingredients (id, addon_id, inventory_item_id, quantity) VALUES (?, ?, ?, ?)'
    );
    for (const ing of input.ingredients ?? []) {
      if (!ing.inventoryItemId || !Number.isFinite(ing.quantity) || ing.quantity <= 0) continue;
      ins.run(makeId('ai'), id, ing.inventoryItemId, roundQty(ing.quantity));
    }
  });

  return listAddons(true).find((a) => a.id === id)!;
}

export function updateAddon(input: AddonInput): AddonRecord {
  if (!input.id) throw new Error('Add-on ID is required.');
  const name = input.name.trim();
  if (name.length < 2) throw new Error('Add-on name must be at least 2 characters.');

  withTransaction((tx) => {
    tx.prepare(`
      UPDATE addons SET name = ?, image_path = ?, selling_price = ?, description = ?, is_available = ?, updated_at = ?
      WHERE id = ?
    `).run(
      name,
      (input.imagePath ?? '').trim(),
      roundMoney(input.sellingPrice),
      (input.description ?? '').trim(),
      input.isAvailable ? 1 : 0,
      nowIso(),
      input.id!
    );

    tx.prepare('DELETE FROM addon_ingredients WHERE addon_id = ?').run(input.id!);
    const ins = tx.prepare(
      'INSERT INTO addon_ingredients (id, addon_id, inventory_item_id, quantity) VALUES (?, ?, ?, ?)'
    );
    for (const ing of input.ingredients ?? []) {
      if (!ing.inventoryItemId || !Number.isFinite(ing.quantity) || ing.quantity <= 0) continue;
      ins.run(makeId('ai'), input.id!, ing.inventoryItemId, roundQty(ing.quantity));
    }
  });

  const found = listAddons(true).find((a) => a.id === input.id);
  if (!found) throw new Error('Add-on not found.');
  return found;
}

export function setAddonArchived(id: string, archived: boolean): AddonRecord {
  const db = getDb();
  db.prepare('UPDATE addons SET is_archived = ?, updated_at = ? WHERE id = ?').run(
    archived ? 1 : 0,
    nowIso(),
    id
  );
  const found = listAddons(true).find((a) => a.id === id);
  if (!found) throw new Error('Add-on not found.');
  return found;
}

// =============================
// INVENTORY DASHBOARD
// =============================

export function getInventoryDashboard(): InventoryDashboardData {
  const items = listInventoryItems({ includeArchived: false });
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const todayStartIso = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).toISOString();

  const totalStockValue = roundMoney(items.reduce((s, i) => s + i.totalStockValue, 0));
  const lowStockItems = items.filter((i) => i.status === 'low_stock' || i.status === 'out_of_stock');
  const lowStockCount = items.filter((i) => i.status === 'low_stock').length;
  const outOfStockCount = items.filter((i) => i.status === 'out_of_stock').length;

  const todaysPurchases = listPurchases({ range: 'today' });
  const todaysPurchasesTotal = roundMoney(todaysPurchases.reduce((s, p) => s + p.totalAmount, 0));

  const todaysWastage = listWastageRecords(todayStr, todayStr);
  const todaysWastageCost = roundMoney(todaysWastage.reduce((s, w) => s + w.estimatedLossCost, 0));

  const db = getDb();
  const consRow = db
    .prepare(`
      SELECT COALESCE(SUM(qty_deducted * unit_cost_snapshot), 0) as val
      FROM stock_movements
      WHERE movement_type IN ('recipe_consumption', 'addon_consumption')
        AND created_at >= ?
    `)
    .get(todayStartIso);
  const todaysConsumptionValue = roundMoney(Number(consRow?.val ?? 0));

  const topConsumed = db
    .prepare(`
      SELECT inventory_item_id, inventory_item_name, base_unit,
             SUM(qty_deducted) as qty_consumed,
             SUM(qty_deducted * unit_cost_snapshot) as est_cost
      FROM stock_movements
      WHERE movement_type IN ('recipe_consumption', 'addon_consumption')
      GROUP BY inventory_item_id, inventory_item_name, base_unit
      ORDER BY qty_consumed DESC
      LIMIT 6
    `)
    .all()
    .map((r) => ({
      inventoryItemId: String(r.inventory_item_id),
      name: String(r.inventory_item_name),
      baseUnit: String(r.base_unit),
      qtyConsumed: roundQty(Number(r.qty_consumed)),
      estimatedCost: roundMoney(Number(r.est_cost)),
    }));

  return {
    totalItems: items.length,
    totalStockValue,
    lowStockCount,
    outOfStockCount,
    todaysPurchasesTotal,
    todaysPurchasesCount: todaysPurchases.length,
    todaysConsumptionValue,
    todaysWastageCost,
    lowStockItems: lowStockItems.slice(0, 8),
    recentPurchases: listPurchases({ range: 'all' }).slice(0, 6),
    recentMovements: listStockMovements({ limit: 12 }),
    topConsumed,
  };
}
