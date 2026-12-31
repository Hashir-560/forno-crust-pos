import { getDb, makeId, nowIso } from '../db/database';
import type { CategoryInput, CategoryRecord } from '../shared/types';

function rowToCategory(row: Record<string, unknown>): CategoryRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    subtitle: String(row.subtitle ?? ''),
    imagePath: String(row.image_path ?? './images/cat-pizza.png'),
    sortOrder: Number(row.sort_order ?? 0),
    isSystem: Number(row.is_system) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listCategories(): CategoryRecord[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM categories ORDER BY sort_order ASC, name ASC')
    .all();
  return rows.map(rowToCategory);
}

export function createCategory(input: CategoryInput): CategoryRecord {
  const name = (input.name ?? '').trim();
  if (name.length < 2) {
    throw new Error('Category name must be at least 2 characters long.');
  }
  if (name.toLowerCase() === 'deals' || name.toLowerCase() === 'deals & combos') {
    throw new Error('Deals already has its own dedicated section.');
  }

  const db = getDb();
  const dup = db
    .prepare('SELECT id FROM categories WHERE name = ? COLLATE NOCASE')
    .get(name);
  if (dup) {
    throw new Error(`Category "${name}" already exists.`);
  }

  const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM categories').get();
  const sortOrder = Number(maxRow?.m ?? 0) + 1;
  const id = makeId('cat');
  const ts = nowIso();

  db.prepare(`
    INSERT INTO categories (id, name, subtitle, image_path, sort_order, is_system, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    id,
    name,
    (input.subtitle ?? '').trim() || `Custom ${name} menu items`,
    (input.imagePath ?? '').trim() || './images/cat-pizza.png',
    sortOrder,
    ts,
    ts
  );

  const created = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
  return rowToCategory(created!);
}

export function updateCategory(input: CategoryInput): CategoryRecord {
  if (!input.id) throw new Error('Category ID is required.');
  const name = (input.name ?? '').trim();
  if (name.length < 2) {
    throw new Error('Category name must be at least 2 characters long.');
  }

  const db = getDb();
  const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(input.id);
  if (!existing) throw new Error('Category not found.');

  const oldName = String(existing.name);
  const dup = db
    .prepare('SELECT id FROM categories WHERE name = ? COLLATE NOCASE AND id != ?')
    .get(name, input.id);
  if (dup) {
    throw new Error(`Another category named "${name}" already exists.`);
  }

  const ts = nowIso();
  db.prepare(`
    UPDATE categories
    SET name = ?, subtitle = ?, image_path = ?, updated_at = ?
    WHERE id = ?
  `).run(
    name,
    input.subtitle !== undefined ? input.subtitle.trim() : String(existing.subtitle ?? ''),
    input.imagePath !== undefined ? input.imagePath.trim() : String(existing.image_path ?? ''),
    ts,
    input.id
  );

  if (oldName !== name) {
    db.prepare('UPDATE products SET category = ?, updated_at = ? WHERE category = ?').run(
      name,
      ts,
      oldName
    );
  }

  const updated = db.prepare('SELECT * FROM categories WHERE id = ?').get(input.id);
  return rowToCategory(updated!);
}

export function deleteCategory(id: string): boolean {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
  if (!existing) throw new Error('Category not found.');
  if (Number(existing.is_system) === 1) {
    throw new Error('Built-in categories cannot be deleted. You can edit them instead.');
  }

  const countRow = db
    .prepare('SELECT COUNT(*) as cnt FROM products WHERE category = ? AND is_archived = 0')
    .get(String(existing.name));
  if (Number(countRow?.cnt ?? 0) > 0) {
    throw new Error(
      `Cannot delete "${existing.name}" because it still has active products. Move or archive them first.`
    );
  }

  db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  return true;
}
