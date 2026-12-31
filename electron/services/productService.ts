import { getDb, makeId, nowIso, roundMoney } from '../db/database';
import type { Product, ProductCategory, ProductInput } from '../shared/types';

function rowToProduct(row: Record<string, unknown>): Product {
  const sellingPrice = roundMoney(Number(row.selling_price));
  const costPrice = roundMoney(Number(row.cost_price));
  const recipeCost = roundMoney(Number(row.recipe_cost ?? 0));
  const costMode = row.cost_mode === 'recipe' ? 'recipe' : 'manual';
  const estimatedProfit = roundMoney(sellingPrice - costPrice);
  const marginPercent = sellingPrice > 0 ? roundMoney((estimatedProfit / sellingPrice) * 100) : 0;

  return {
    id: String(row.id),
    name: String(row.name),
    category: String(row.category) as ProductCategory,
    imagePath: String(row.image_path ?? ''),
    sellingPrice,
    costPrice,
    costMode,
    recipeCost,
    estimatedProfit,
    marginPercent,
    description: String(row.description ?? ''),
    isAvailable: Number(row.is_available) === 1,
    isArchived: Number(row.is_archived) === 1,
    recipeCount: Number(row.recipe_count ?? 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function validateProductInput(input: ProductInput): void {
  if (!input.name || input.name.trim().length < 2) {
    throw new Error('Product name must be at least 2 characters long.');
  }
  if (!input.category || !input.category.trim()) {
    throw new Error('Please select a valid product category.');
  }
  if (!Number.isFinite(input.sellingPrice) || input.sellingPrice <= 0) {
    throw new Error('Selling price must be a valid amount greater than 0.');
  }
  if (!Number.isFinite(input.costPrice) || input.costPrice < 0) {
    throw new Error('Configured cost must be 0 or greater.');
  }
  if (input.costPrice > input.sellingPrice * 5) {
    throw new Error('Configured cost appears abnormally high. Please double-check the amount.');
  }
}

export function listProducts(options?: {
  includeArchived?: boolean;
  category?: ProductCategory | 'all';
  search?: string;
}): Product[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: (string | number)[] = [];

  if (!options?.includeArchived) {
    clauses.push('is_archived = 0');
  }
  if (options?.category && options.category !== 'all') {
    clauses.push('category = ?');
    params.push(options.category);
  }
  if (options?.search && options.search.trim()) {
    clauses.push('(LOWER(name) LIKE ? OR LOWER(description) LIKE ? OR LOWER(category) LIKE ?)');
    const q = `%${options.search.trim().toLowerCase()}%`;
    params.push(q, q, q);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`
      SELECT p.*,
        (SELECT COUNT(*) FROM recipe_ingredients ri WHERE ri.product_id = p.id) as recipe_count
      FROM products p ${where} ORDER BY p.is_archived ASC, p.category ASC, p.name ASC
    `)
    .all(...params);
  return rows.map(rowToProduct);
}

export function getProductById(id: string): Product | null {
  const db = getDb();
  const row = db
    .prepare(`
      SELECT p.*,
        (SELECT COUNT(*) FROM recipe_ingredients ri WHERE ri.product_id = p.id) as recipe_count
      FROM products p WHERE p.id = ?
    `)
    .get(id);
  return row ? rowToProduct(row) : null;
}

export function createProduct(input: ProductInput): Product {
  validateProductInput(input);
  const db = getDb();
  const id = makeId('prod');
  const ts = nowIso();

  const defaultImageByCategory: Record<string, string> = {
    Pizza: './images/cat-pizza.png',
    'Zinger Burgers': './images/zinger-burger.png',
    Rolls: './images/cat-rolls.png',
    'Normal Items': './images/crispy-fries.png',
  };

  db.prepare(`
    INSERT INTO products (
      id, name, category, image_path, selling_price, cost_price, description, is_available, is_archived, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    id,
    input.name.trim(),
    input.category.trim(),
    input.imagePath?.trim() || defaultImageByCategory[input.category] || './images/cat-pizza.png',
    roundMoney(input.sellingPrice),
    roundMoney(input.costPrice),
    input.description?.trim() ?? '',
    input.isAvailable ? 1 : 0,
    ts,
    ts
  );

  const created = getProductById(id);
  if (!created) throw new Error('Failed to load newly created product.');
  return created;
}

export function updateProduct(input: ProductInput): Product {
  if (!input.id) throw new Error('Product ID is required for updating.');
  validateProductInput(input);
  const db = getDb();
  const existing = getProductById(input.id);
  if (!existing) throw new Error('Product not found.');

  db.prepare(`
    UPDATE products
    SET name = ?, category = ?, image_path = ?, selling_price = ?, cost_price = ?,
        cost_mode = ?, description = ?, is_available = ?, updated_at = ?
    WHERE id = ?
  `).run(
    input.name.trim(),
    input.category,
    input.imagePath?.trim() || existing.imagePath,
    roundMoney(input.sellingPrice),
    roundMoney(input.costPrice),
    input.costMode ?? existing.costMode,
    input.description?.trim() ?? '',
    input.isAvailable ? 1 : 0,
    nowIso(),
    input.id
  );

  const updated = getProductById(input.id);
  if (!updated) throw new Error('Failed to reload updated product.');
  return updated;
}

export function setProductArchived(id: string, archived: boolean): Product {
  const db = getDb();
  const existing = getProductById(id);
  if (!existing) throw new Error('Product not found.');

  db.prepare('UPDATE products SET is_archived = ?, updated_at = ? WHERE id = ?').run(
    archived ? 1 : 0,
    nowIso(),
    id
  );
  const updated = getProductById(id);
  if (!updated) throw new Error('Failed to reload product.');
  return updated;
}
