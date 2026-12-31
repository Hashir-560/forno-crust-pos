import { getDb, makeId, nowIso, roundMoney, withTransaction } from '../db/database';
import type { Deal, DealInput, DealItem } from '../shared/types';

function loadDealItems(dealId: string): DealItem[] {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT di.product_id, di.quantity, p.name as product_name, p.selling_price, p.cost_price
      FROM deal_items di
      JOIN products p ON p.id = di.product_id
      WHERE di.deal_id = ?
      ORDER BY p.name ASC
    `)
    .all(dealId);

  return rows.map((r) => ({
    productId: String(r.product_id),
    productName: String(r.product_name),
    productPrice: roundMoney(Number(r.selling_price)),
    productCost: roundMoney(Number(r.cost_price)),
    quantity: Number(r.quantity),
  }));
}

function loadDealRecipeSummary(dealId: string) {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT ri.inventory_item_id, i.name as item_name, i.base_unit, i.unit_cost,
             SUM(ri.quantity * di.quantity) as total_qty
      FROM deal_items di
      JOIN recipe_ingredients ri ON ri.product_id = di.product_id
      JOIN inventory_items i ON i.id = ri.inventory_item_id
      WHERE di.deal_id = ?
      GROUP BY ri.inventory_item_id, i.name, i.base_unit, i.unit_cost
      ORDER BY i.name ASC
    `)
    .all(dealId);

  return rows.map((r) => {
    const qty = Math.round(Number(r.total_qty) * 1000) / 1000;
    const cost = Number(r.unit_cost ?? 0);
    return {
      inventoryItemId: String(r.inventory_item_id),
      inventoryItemName: String(r.item_name),
      baseUnit: String(r.base_unit),
      quantity: qty,
      estimatedCost: roundMoney(qty * cost),
    };
  });
}

function rowToDeal(row: Record<string, unknown>): Deal {
  const id = String(row.id);
  const sellingPrice = roundMoney(Number(row.selling_price));
  const costPrice = roundMoney(Number(row.cost_price));
  const estimatedProfit = roundMoney(sellingPrice - costPrice);
  const marginPercent = sellingPrice > 0 ? roundMoney((estimatedProfit / sellingPrice) * 100) : 0;

  return {
    id,
    name: String(row.name),
    imagePath: String(row.image_path ?? ''),
    sellingPrice,
    costPrice,
    estimatedProfit,
    marginPercent,
    description: String(row.description ?? ''),
    isAvailable: Number(row.is_available) === 1,
    isArchived: Number(row.is_archived) === 1,
    items: loadDealItems(id),
    recipeIngredientsSummary: loadDealRecipeSummary(id),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function validateDealInput(input: DealInput): void {
  if (!input.name || input.name.trim().length < 2) {
    throw new Error('Deal name must be at least 2 characters long.');
  }
  if (!Number.isFinite(input.sellingPrice) || input.sellingPrice <= 0) {
    throw new Error('Deal selling price must be greater than 0.');
  }
  if (!Number.isFinite(input.costPrice) || input.costPrice < 0) {
    throw new Error('Deal configured cost must be 0 or greater.');
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('Please include at least one product in this deal.');
  }
  for (const item of input.items) {
    if (!item.productId) {
      throw new Error('Every deal line must reference a valid product.');
    }
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new Error('Each included product quantity must be a positive whole number.');
    }
  }
}

export function listDeals(options?: {
  includeArchived?: boolean;
  search?: string;
}): Deal[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: string[] = [];

  if (!options?.includeArchived) {
    clauses.push('is_archived = 0');
  }
  if (options?.search && options.search.trim()) {
    clauses.push('(LOWER(name) LIKE ? OR LOWER(description) LIKE ?)');
    const q = `%${options.search.trim().toLowerCase()}%`;
    params.push(q, q);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM deals ${where} ORDER BY is_archived ASC, name ASC`)
    .all(...params);
  return rows.map(rowToDeal);
}

export function getDealById(id: string): Deal | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM deals WHERE id = ?').get(id);
  return row ? rowToDeal(row) : null;
}

export function createDeal(input: DealInput): Deal {
  validateDealInput(input);
  const id = makeId('deal');
  const ts = nowIso();

  withTransaction((tx) => {
    tx.prepare(`
      INSERT INTO deals (
        id, name, image_path, selling_price, cost_price, description, is_available, is_archived, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `).run(
      id,
      input.name.trim(),
      input.imagePath?.trim() || './images/burger-deal.png',
      roundMoney(input.sellingPrice),
      roundMoney(input.costPrice),
      input.description?.trim() ?? '',
      input.isAvailable ? 1 : 0,
      ts,
      ts
    );

    const merged = new Map<string, number>();
    for (const item of input.items) {
      merged.set(item.productId, (merged.get(item.productId) ?? 0) + item.quantity);
    }

    const insertItem = tx.prepare(
      'INSERT INTO deal_items (id, deal_id, product_id, quantity) VALUES (?, ?, ?, ?)'
    );
    for (const [productId, qty] of merged.entries()) {
      const exists = tx.prepare('SELECT id FROM products WHERE id = ?').get(productId);
      if (!exists) throw new Error('One of the selected deal products no longer exists.');
      insertItem.run(makeId('di'), id, productId, qty);
    }
  });

  const created = getDealById(id);
  if (!created) throw new Error('Failed to load newly created deal.');
  return created;
}

export function updateDeal(input: DealInput): Deal {
  if (!input.id) throw new Error('Deal ID is required for updating.');
  validateDealInput(input);
  const existing = getDealById(input.id);
  if (!existing) throw new Error('Deal not found.');

  withTransaction((tx) => {
    tx.prepare(`
      UPDATE deals
      SET name = ?, image_path = ?, selling_price = ?, cost_price = ?, description = ?,
          is_available = ?, updated_at = ?
      WHERE id = ?
    `).run(
      input.name.trim(),
      input.imagePath?.trim() || existing.imagePath,
      roundMoney(input.sellingPrice),
      roundMoney(input.costPrice),
      input.description?.trim() ?? '',
      input.isAvailable ? 1 : 0,
      nowIso(),
      input.id!
    );

    tx.prepare('DELETE FROM deal_items WHERE deal_id = ?').run(input.id!);

    const merged = new Map<string, number>();
    for (const item of input.items) {
      merged.set(item.productId, (merged.get(item.productId) ?? 0) + item.quantity);
    }

    const insertItem = tx.prepare(
      'INSERT INTO deal_items (id, deal_id, product_id, quantity) VALUES (?, ?, ?, ?)'
    );
    for (const [productId, qty] of merged.entries()) {
      const exists = tx.prepare('SELECT id FROM products WHERE id = ?').get(productId);
      if (!exists) throw new Error('One of the selected deal products no longer exists.');
      insertItem.run(makeId('di'), input.id!, productId, qty);
    }
  });

  const updated = getDealById(input.id);
  if (!updated) throw new Error('Failed to reload updated deal.');
  return updated;
}

export function setDealArchived(id: string, archived: boolean): Deal {
  const db = getDb();
  const existing = getDealById(id);
  if (!existing) throw new Error('Deal not found.');

  db.prepare('UPDATE deals SET is_archived = ?, updated_at = ? WHERE id = ?').run(
    archived ? 1 : 0,
    nowIso(),
    id
  );
  const updated = getDealById(id);
  if (!updated) throw new Error('Failed to reload deal.');
  return updated;
}
