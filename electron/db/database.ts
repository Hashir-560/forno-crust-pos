import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

let dbInstance: DatabaseSync | null = null;
let dataDirPath = '';
let dbFilePath = '';
let backupDirPath = '';

export const CURRENT_SCHEMA_VERSION = 4;

export function getDataPaths(): {
  dataDirectory: string;
  databasePath: string;
  backupDirectory: string;
  mediaDirectory: string;
} {
  if (!dataDirPath) {
    throw new Error('Database has not been initialized yet.');
  }
  return {
    dataDirectory: dataDirPath,
    databasePath: dbFilePath,
    backupDirectory: backupDirPath,
    mediaDirectory: path.join(dataDirPath, 'media'),
  };
}

export function initDatabase(userDataDir: string): DatabaseSync {
  const customRoot = process.env.POS_DATA_DIR?.trim();
  const baseRoot = customRoot ? path.resolve(customRoot) : path.join(userDataDir, 'data');

  dataDirPath = baseRoot;
  dbFilePath = path.join(baseRoot, 'fornopos.sqlite');
  backupDirPath = path.join(baseRoot, 'backups');

  fs.mkdirSync(dataDirPath, { recursive: true });
  fs.mkdirSync(backupDirPath, { recursive: true });
  fs.mkdirSync(path.join(dataDirPath, 'media'), { recursive: true });

  const db = new DatabaseSync(dbFilePath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA synchronous = NORMAL;');

  runMigrations(db);
  seedDefaultsIfEmpty(db);

  dbInstance = db;
  return db;
}

export function getDb(): DatabaseSync {
  if (!dbInstance) {
    throw new Error('Database connection is not active.');
  }
  return dbInstance;
}

export function closeDatabase(): void {
  if (dbInstance) {
    try {
      dbInstance.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // Ignore checkpoint error during shutdown
    }
    try {
      dbInstance.close();
    } catch {
      // Ignore close error
    }
    dbInstance = null;
  }
}

export function reopenDatabase(): DatabaseSync {
  if (!dataDirPath || !dbFilePath) {
    throw new Error('Database path not initialized.');
  }
  closeDatabase();
  const db = new DatabaseSync(dbFilePath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA synchronous = NORMAL;');
  runMigrations(db);
  dbInstance = db;
  return db;
}

export function withTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn(db);
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

export function roundMoney(val: number): number {
  return Math.round((Number.isFinite(val) ? val : 0) * 100) / 100;
}

function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all();
  const applied = new Set(appliedRows.map((r) => Number(r.version)));

  if (!applied.has(1)) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE COLLATE NOCASE,
          name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'admin',
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS auth_sessions (
          token TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          remember_me INTEGER NOT NULL DEFAULT 0,
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS business_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          name TEXT NOT NULL,
          address TEXT NOT NULL,
          phone TEXT NOT NULL,
          receipt_footer TEXT NOT NULL,
          logo_data_url TEXT,
          currency_symbol TEXT NOT NULL DEFAULT 'Rs.',
          cashier_hide_cost INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS products (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          category TEXT NOT NULL,
          image_path TEXT NOT NULL DEFAULT '',
          selling_price REAL NOT NULL CHECK (selling_price >= 0),
          cost_price REAL NOT NULL CHECK (cost_price >= 0),
          description TEXT NOT NULL DEFAULT '',
          is_available INTEGER NOT NULL DEFAULT 1,
          is_archived INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
        CREATE INDEX IF NOT EXISTS idx_products_archived ON products(is_archived);

        CREATE TABLE IF NOT EXISTS deals (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          image_path TEXT NOT NULL DEFAULT '',
          selling_price REAL NOT NULL CHECK (selling_price >= 0),
          cost_price REAL NOT NULL CHECK (cost_price >= 0),
          description TEXT NOT NULL DEFAULT '',
          is_available INTEGER NOT NULL DEFAULT 1,
          is_archived INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS deal_items (
          id TEXT PRIMARY KEY,
          deal_id TEXT NOT NULL,
          product_id TEXT NOT NULL,
          quantity INTEGER NOT NULL CHECK (quantity > 0),
          FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE,
          FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT
        );

        CREATE INDEX IF NOT EXISTS idx_deal_items_deal ON deal_items(deal_id);

        CREATE TABLE IF NOT EXISTS orders (
          id TEXT PRIMARY KEY,
          order_number TEXT NOT NULL UNIQUE,
          order_type TEXT NOT NULL CHECK (order_type IN ('walk_in', 'whatsapp', 'delivery')),
          status TEXT NOT NULL CHECK (status IN ('pending', 'completed')) DEFAULT 'pending',
          print_status TEXT NOT NULL CHECK (print_status IN ('awaiting_print', 'printing', 'printed', 'failed')) DEFAULT 'awaiting_print',
          customer_name TEXT NOT NULL DEFAULT 'Counter Customer',
          customer_phone TEXT NOT NULL DEFAULT '',
          delivery_address TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          subtotal REAL NOT NULL DEFAULT 0,
          discount REAL NOT NULL DEFAULT 0,
          delivery_charge REAL NOT NULL DEFAULT 0,
          total REAL NOT NULL DEFAULT 0,
          total_cost REAL NOT NULL DEFAULT 0,
          estimated_profit REAL NOT NULL DEFAULT 0,
          created_by_user_id TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          completed_at TEXT,
          FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at);
        CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
        CREATE INDEX IF NOT EXISTS idx_orders_print_status ON orders(print_status);
        CREATE INDEX IF NOT EXISTS idx_orders_type ON orders(order_type);

        CREATE TABLE IF NOT EXISTS order_items (
          id TEXT PRIMARY KEY,
          order_id TEXT NOT NULL,
          item_type TEXT NOT NULL CHECK (item_type IN ('product', 'deal')),
          item_id TEXT NOT NULL,
          name_snapshot TEXT NOT NULL,
          category_snapshot TEXT NOT NULL DEFAULT '',
          image_snapshot TEXT NOT NULL DEFAULT '',
          unit_price_snapshot REAL NOT NULL,
          unit_cost_snapshot REAL NOT NULL,
          quantity INTEGER NOT NULL CHECK (quantity > 0),
          line_total REAL NOT NULL,
          line_cost REAL NOT NULL,
          line_profit REAL NOT NULL,
          FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);

        CREATE TABLE IF NOT EXISTS print_attempts (
          id TEXT PRIMARY KEY,
          order_id TEXT,
          attempt_type TEXT NOT NULL CHECK (attempt_type IN ('initial', 'retry', 'reprint', 'test')),
          printer_name TEXT NOT NULL,
          paper_width TEXT NOT NULL CHECK (paper_width IN ('58mm', '80mm')),
          status TEXT NOT NULL CHECK (status IN ('submitted', 'failed')),
          confirmation_level TEXT NOT NULL CHECK (confirmation_level IN ('spooler_submitted', 'tcp_sent', 'failed')),
          error_message TEXT,
          details TEXT,
          created_at TEXT NOT NULL,
          FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_print_attempts_order ON print_attempts(order_id);

        CREATE TABLE IF NOT EXISTS printer_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          printer_name TEXT NOT NULL DEFAULT '',
          connection_type TEXT NOT NULL CHECK (connection_type IN ('windows_driver', 'network_escpos')) DEFAULT 'windows_driver',
          paper_width TEXT NOT NULL CHECK (paper_width IN ('58mm', '80mm')) DEFAULT '80mm',
          tcp_host TEXT NOT NULL DEFAULT '',
          tcp_port INTEGER NOT NULL DEFAULT 9100,
          copies INTEGER NOT NULL DEFAULT 1,
          auto_print_on_order INTEGER NOT NULL DEFAULT 0,
          cash_drawer_enabled INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS application_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);

      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        1,
        'initial_pos_schema',
        nowIso()
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  if (!applied.has(2)) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS categories (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL UNIQUE COLLATE NOCASE,
          subtitle TEXT NOT NULL DEFAULT '',
          image_path TEXT NOT NULL DEFAULT './images/cat-pizza.png',
          sort_order INTEGER NOT NULL DEFAULT 0,
          is_system INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);

      const ts = nowIso();
      const defaults = [
        {
          id: 'cat-pizza',
          name: 'Pizza',
          subtitle: 'Classic & specialty pizzas in Small, Medium, and Large',
          image: './images/cat-pizza.png',
          order: 1,
        },
        {
          id: 'cat-zinger',
          name: 'Zinger Burgers',
          subtitle: 'Crispy chicken fillet burgers, double zingers, and grilled options',
          image: './images/zinger-burger.png',
          order: 2,
        },
        {
          id: 'cat-rolls',
          name: 'Rolls',
          subtitle: 'Chicken tikka paratha rolls, garlic mayo rolls, and zinger wraps',
          image: './images/cat-rolls.png',
          order: 3,
        },
        {
          id: 'cat-normal',
          name: 'Normal Items',
          subtitle: 'Crispy fries, garlic dips, loaded boxes, and chilled soft drinks',
          image: './images/loaded-fries-drink.png',
          order: 4,
        },
      ];

      const ins = db.prepare(`
        INSERT OR IGNORE INTO categories (id, name, subtitle, image_path, sort_order, is_system, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 1, ?, ?)
      `);
      for (const c of defaults) {
        ins.run(c.id, c.name, c.subtitle, c.image, c.order, ts, ts);
      }

      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        2,
        'custom_categories',
        ts
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  if (!applied.has(3)) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const addColumnIfMissing = (table: string, col: string, definition: string) => {
        const cols = db.prepare(`PRAGMA table_info(${table})`).all();
        if (!cols.some((c) => String(c.name) === col)) {
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${definition};`);
        }
      };

      // Extend existing tables safely without wiping data
      addColumnIfMissing('business_settings', 'allow_negative_stock_override', 'INTEGER NOT NULL DEFAULT 0');
      addColumnIfMissing('products', 'cost_mode', "TEXT NOT NULL DEFAULT 'manual'");
      addColumnIfMissing('products', 'recipe_cost', 'REAL NOT NULL DEFAULT 0');
      addColumnIfMissing('orders', 'addons_total', 'REAL NOT NULL DEFAULT 0');
      addColumnIfMissing('orders', 'inventory_deduction_status', "TEXT NOT NULL DEFAULT 'none'");

      // Normalize any legacy 'delivery' order_type rows into 'whatsapp'
      db.prepare("UPDATE orders SET order_type = 'whatsapp' WHERE order_type = 'delivery'").run();

      db.exec(`
        CREATE TABLE IF NOT EXISTS inventory_categories (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL UNIQUE COLLATE NOCASE,
          description TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS suppliers (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          phone TEXT NOT NULL DEFAULT '',
          email TEXT NOT NULL DEFAULT '',
          address TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          is_active INTEGER NOT NULL DEFAULT 1,
          is_archived INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS inventory_items (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          category_id TEXT,
          sku TEXT NOT NULL DEFAULT '',
          image_path TEXT NOT NULL DEFAULT '',
          purchase_unit TEXT NOT NULL DEFAULT 'pkt',
          base_unit TEXT NOT NULL DEFAULT 'g',
          conversion_qty REAL NOT NULL DEFAULT 1 CHECK (conversion_qty > 0),
          current_qty REAL NOT NULL DEFAULT 0,
          reserved_qty REAL NOT NULL DEFAULT 0,
          opening_qty REAL NOT NULL DEFAULT 0,
          reorder_level REAL NOT NULL DEFAULT 0,
          unit_cost REAL NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
          supplier_id TEXT,
          description TEXT NOT NULL DEFAULT '',
          is_available INTEGER NOT NULL DEFAULT 1,
          is_archived INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (category_id) REFERENCES inventory_categories(id) ON DELETE SET NULL,
          FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS idx_inv_items_archived ON inventory_items(is_archived);
        CREATE INDEX IF NOT EXISTS idx_inv_items_category ON inventory_items(category_id);

        CREATE TABLE IF NOT EXISTS purchases (
          id TEXT PRIMARY KEY,
          purchase_number TEXT NOT NULL UNIQUE,
          supplier_id TEXT,
          supplier_name TEXT NOT NULL,
          supplier_phone TEXT NOT NULL DEFAULT '',
          purchase_date TEXT NOT NULL,
          invoice_number TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          total_amount REAL NOT NULL DEFAULT 0,
          created_by_user_name TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS idx_purchases_date ON purchases(purchase_date);

        CREATE TABLE IF NOT EXISTS purchase_items (
          id TEXT PRIMARY KEY,
          purchase_id TEXT NOT NULL,
          inventory_item_id TEXT NOT NULL,
          item_name_snapshot TEXT NOT NULL,
          purchase_unit TEXT NOT NULL,
          base_unit TEXT NOT NULL,
          quantity_purchased REAL NOT NULL CHECK (quantity_purchased > 0),
          conversion_qty_used REAL NOT NULL CHECK (conversion_qty_used > 0),
          added_base_qty REAL NOT NULL CHECK (added_base_qty > 0),
          unit_purchase_price REAL NOT NULL CHECK (unit_purchase_price >= 0),
          line_total REAL NOT NULL CHECK (line_total >= 0),
          FOREIGN KEY (purchase_id) REFERENCES purchases(id) ON DELETE CASCADE,
          FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id) ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS recipe_ingredients (
          id TEXT PRIMARY KEY,
          product_id TEXT NOT NULL,
          inventory_item_id TEXT NOT NULL,
          quantity REAL NOT NULL CHECK (quantity > 0),
          UNIQUE (product_id, inventory_item_id),
          FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
          FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id) ON DELETE RESTRICT
        );

        CREATE INDEX IF NOT EXISTS idx_recipe_product ON recipe_ingredients(product_id);

        CREATE TABLE IF NOT EXISTS addons (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          image_path TEXT NOT NULL DEFAULT '',
          selling_price REAL NOT NULL CHECK (selling_price >= 0),
          description TEXT NOT NULL DEFAULT '',
          is_available INTEGER NOT NULL DEFAULT 1,
          is_archived INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS addon_ingredients (
          id TEXT PRIMARY KEY,
          addon_id TEXT NOT NULL,
          inventory_item_id TEXT NOT NULL,
          quantity REAL NOT NULL CHECK (quantity > 0),
          UNIQUE (addon_id, inventory_item_id),
          FOREIGN KEY (addon_id) REFERENCES addons(id) ON DELETE CASCADE,
          FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id) ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS order_addons (
          id TEXT PRIMARY KEY,
          order_item_id TEXT NOT NULL,
          addon_id TEXT NOT NULL,
          name_snapshot TEXT NOT NULL,
          unit_price_snapshot REAL NOT NULL,
          unit_cost_snapshot REAL NOT NULL,
          quantity INTEGER NOT NULL CHECK (quantity > 0),
          line_total REAL NOT NULL,
          line_cost REAL NOT NULL,
          FOREIGN KEY (order_item_id) REFERENCES order_items(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_order_addons_item ON order_addons(order_item_id);

        CREATE TABLE IF NOT EXISTS stock_reservations (
          id TEXT PRIMARY KEY,
          order_id TEXT NOT NULL,
          inventory_item_id TEXT NOT NULL,
          qty_reserved REAL NOT NULL CHECK (qty_reserved > 0),
          status TEXT NOT NULL CHECK (status IN ('reserved', 'committed', 'released', 'reversed')) DEFAULT 'reserved',
          source_type TEXT NOT NULL DEFAULT 'recipe',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
          FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id) ON DELETE RESTRICT
        );

        CREATE INDEX IF NOT EXISTS idx_reservations_order ON stock_reservations(order_id);
        CREATE INDEX IF NOT EXISTS idx_reservations_item ON stock_reservations(inventory_item_id);

        CREATE TABLE IF NOT EXISTS stock_movements (
          id TEXT PRIMARY KEY,
          inventory_item_id TEXT NOT NULL,
          inventory_item_name TEXT NOT NULL,
          base_unit TEXT NOT NULL,
          movement_type TEXT NOT NULL,
          qty_added REAL NOT NULL DEFAULT 0,
          qty_deducted REAL NOT NULL DEFAULT 0,
          prev_qty REAL NOT NULL,
          new_qty REAL NOT NULL,
          unit_cost_snapshot REAL NOT NULL DEFAULT 0,
          order_id TEXT,
          order_number TEXT,
          purchase_id TEXT,
          purchase_number TEXT,
          user_name TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id) ON DELETE RESTRICT
        );

        CREATE INDEX IF NOT EXISTS idx_movements_item ON stock_movements(inventory_item_id);
        CREATE INDEX IF NOT EXISTS idx_movements_created ON stock_movements(created_at);
        CREATE INDEX IF NOT EXISTS idx_movements_type ON stock_movements(movement_type);

        CREATE TABLE IF NOT EXISTS wastage_records (
          id TEXT PRIMARY KEY,
          inventory_item_id TEXT NOT NULL,
          inventory_item_name TEXT NOT NULL,
          base_unit TEXT NOT NULL,
          quantity REAL NOT NULL CHECK (quantity > 0),
          reason TEXT NOT NULL,
          unit_cost_snapshot REAL NOT NULL DEFAULT 0,
          estimated_loss_cost REAL NOT NULL DEFAULT 0,
          date TEXT NOT NULL,
          notes TEXT NOT NULL DEFAULT '',
          created_by_user_name TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id) ON DELETE RESTRICT
        );

        CREATE INDEX IF NOT EXISTS idx_wastage_date ON wastage_records(date);
      `);

      const ts = nowIso();
      const invCats = [
        ['icat-raw', 'Raw Materials', 'General raw restaurant supplies'],
        ['icat-sauces', 'Sauces & Dips', 'Ketchup, mayonnaise, pizza sauce, garlic dips'],
        ['icat-meat', 'Meat & Chicken', 'Chicken fillets, tikka chunks, pepperoni'],
        ['icat-cheese', 'Cheese & Dairy', 'Mozzarella, cheddar, butter, cream'],
        ['icat-veg', 'Vegetables & Toppings', 'Onions, tomatoes, capsicum, jalapenos, olives'],
        ['icat-dough', 'Flour, Bread & Dough', 'Flour, burger buns, tortilla wraps, parathas'],
        ['icat-oil', 'Oil & Spices', 'Cooking oil, seasoning, herbs, salt'],
        ['icat-pkg', 'Packaging & Disposables', 'Pizza boxes, burger wrappers, carry bags, napkins'],
        ['icat-prep', 'Prepared Items', 'Manually managed pre-prepared kitchen items'],
      ];
      const insCat = db.prepare(
        'INSERT OR IGNORE INTO inventory_categories (id, name, description, created_at) VALUES (?, ?, ?, ?)'
      );
      for (const [id, name, desc] of invCats) {
        insCat.run(id, name, desc, ts);
      }

      db.prepare(`
        INSERT OR IGNORE INTO application_settings (key, value, updated_at)
        VALUES ('purchase_sequence', '0', ?)
      `).run(ts);

      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        3,
        'inventory_suppliers_purchases_recipes_addons_wastage',
        ts
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  if (!applied.has(4)) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE orders_v4 (
          id TEXT PRIMARY KEY,
          order_number TEXT NOT NULL UNIQUE,
          order_type TEXT NOT NULL CHECK (order_type IN ('walk_in', 'whatsapp')),
          status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'cancelled')) DEFAULT 'pending',
          print_status TEXT NOT NULL CHECK (print_status IN ('awaiting_print', 'printing', 'printed', 'failed')) DEFAULT 'awaiting_print',
          customer_name TEXT NOT NULL DEFAULT 'Counter Customer',
          customer_phone TEXT NOT NULL DEFAULT '',
          delivery_address TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          subtotal REAL NOT NULL DEFAULT 0,
          addons_total REAL NOT NULL DEFAULT 0,
          discount REAL NOT NULL DEFAULT 0,
          delivery_charge REAL NOT NULL DEFAULT 0,
          total REAL NOT NULL DEFAULT 0,
          total_cost REAL NOT NULL DEFAULT 0,
          estimated_profit REAL NOT NULL DEFAULT 0,
          inventory_deduction_status TEXT NOT NULL DEFAULT 'none',
          created_by_user_id TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          completed_at TEXT,
          FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
        );

        INSERT INTO orders_v4 (
          id, order_number, order_type, status, print_status,
          customer_name, customer_phone, delivery_address, notes,
          subtotal, addons_total, discount, delivery_charge, total, total_cost, estimated_profit,
          inventory_deduction_status, created_by_user_id, created_at, updated_at, completed_at
        )
        SELECT
          id, order_number,
          CASE WHEN order_type = 'whatsapp' OR order_type = 'delivery' THEN 'whatsapp' ELSE 'walk_in' END,
          status, print_status,
          customer_name, customer_phone, delivery_address, notes,
          subtotal, COALESCE(addons_total, 0), discount, delivery_charge, total, total_cost, estimated_profit,
          COALESCE(inventory_deduction_status, 'none'), created_by_user_id, created_at, updated_at, completed_at
        FROM orders;

        DROP TABLE orders;
        ALTER TABLE orders_v4 RENAME TO orders;

        CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at);
        CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
        CREATE INDEX IF NOT EXISTS idx_orders_print_status ON orders(print_status);
        CREATE INDEX IF NOT EXISTS idx_orders_type ON orders(order_type);
      `);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        4,
        'orders_walk_in_whatsapp_cancelled_check',
        nowIso()
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }
}

function seedDefaultsIfEmpty(db: DatabaseSync): void {
  const ts = nowIso();

  const bizRow = db.prepare('SELECT id FROM business_settings WHERE id = 1').get();
  if (!bizRow) {
    db.prepare(`
      INSERT INTO business_settings (id, name, address, phone, receipt_footer, logo_data_url, currency_symbol, cashier_hide_cost, updated_at)
      VALUES (1, ?, ?, ?, ?, NULL, ?, 0, ?)
    `).run(
      'Forno & Crust Pizzeria',
      'Main Boulevard, Gulberg II, Lahore',
      '042-35761290',
      'Thank you for dining with us! Freshly baked to order.',
      'Rs.',
      ts
    );
  }

  const printerRow = db.prepare('SELECT id FROM printer_settings WHERE id = 1').get();
  if (!printerRow) {
    db.prepare(`
      INSERT INTO printer_settings (id, printer_name, connection_type, paper_width, tcp_host, tcp_port, copies, auto_print_on_order, cash_drawer_enabled, updated_at)
      VALUES (1, '', 'windows_driver', '80mm', '', 9100, 1, 0, 0, ?)
    `).run(ts);
  }

  const themeRow = db.prepare("SELECT key FROM application_settings WHERE key = 'theme'").get();
  if (!themeRow) {
    db.prepare('INSERT INTO application_settings (key, value, updated_at) VALUES (?, ?, ?)').run(
      'theme',
      'dark',
      ts
    );
  }

  const seqRow = db.prepare("SELECT key FROM application_settings WHERE key = 'order_sequence'").get();
  if (!seqRow) {
    db.prepare('INSERT INTO application_settings (key, value, updated_at) VALUES (?, ?, ?)').run(
      'order_sequence',
      '0',
      ts
    );
  }

  // Seed initial sample menu catalogue ONLY on a brand-new installation (0 products).
  // Never seed hardcoded user accounts or fake historical orders.
  const prodCountRow = db.prepare('SELECT COUNT(*) as cnt FROM products').get();
  if (Number(prodCountRow?.cnt ?? 0) === 0) {
    const sampleProducts = [
      {
        id: 'prod-fajita-l',
        name: 'Chicken Fajita Pizza (Large)',
        category: 'Pizza',
        image: './images/pizza-fajita.png',
        price: 1450,
        cost: 820,
        desc: 'Spiced fajita chicken, bell peppers, onions, jalapenos, and mozzarella cheese on hand-tossed crust.',
      },
      {
        id: 'prod-tikka-m',
        name: 'Chicken Tikka Pizza (Medium)',
        category: 'Pizza',
        image: './images/pizza-tikka.png',
        price: 1100,
        cost: 640,
        desc: 'Smoky tandoori chicken tikka chunks, red onions, and signature pizza sauce.',
      },
      {
        id: 'prod-pepperoni-l',
        name: 'Double Pepperoni Pizza (Large)',
        category: 'Pizza',
        image: './images/pizza-pepperoni.png',
        price: 1650,
        cost: 990,
        desc: 'Loaded double layer of crisp beef pepperoni with rich mozzarella and oregano.',
      },
      {
        id: 'prod-zinger-classic',
        name: 'Crispy Zinger Burger',
        category: 'Zinger Burgers',
        image: './images/zinger-burger.png',
        price: 500,
        cost: 300,
        desc: 'Golden crispy fried chicken thigh fillet, fresh lettuce, cheese slice, and creamy mayo.',
      },
      {
        id: 'prod-double-zinger',
        name: 'Double Zinger Burger',
        category: 'Zinger Burgers',
        image: './images/double-zinger.png',
        price: 780,
        cost: 460,
        desc: 'Twin crispy zinger fillets stacked with melted cheddar and signature spicy sauce.',
      },
      {
        id: 'prod-tikka-roll',
        name: 'Chicken Tikka Paratha Roll',
        category: 'Rolls',
        image: './images/tikka-paratha-roll.png',
        price: 380,
        cost: 210,
        desc: 'Charcoal-grilled chicken tikka wrapped in flaky paratha with mint chutney and onions.',
      },
      {
        id: 'prod-garlic-roll',
        name: 'Garlic Mayo Roll',
        category: 'Rolls',
        image: './images/cat-rolls.png',
        price: 420,
        cost: 235,
        desc: 'Tender spiced chicken strips with rich garlic mayo sauce in a warm grilled wrap.',
      },
      {
        id: 'prod-fries',
        name: 'Regular Crispy Fries',
        category: 'Normal Items',
        image: './images/crispy-fries.png',
        price: 250,
        cost: 110,
        desc: 'Freshly fried golden potato fries dusted with house seasoning.',
      },
      {
        id: 'prod-drink',
        name: 'Cold Drink 345ml',
        category: 'Normal Items',
        image: './images/cold-drink.png',
        price: 120,
        cost: 70,
        desc: 'Chilled carbonated soft drink bottle.',
      },
      {
        id: 'prod-fries-combo',
        name: 'Loaded Fries & Drink',
        category: 'Normal Items',
        image: './images/loaded-fries-drink.png',
        price: 480,
        cost: 260,
        desc: 'Crispy fries topped with garlic sauce paired with a chilled soft drink.',
      },
    ];

    const insertProduct = db.prepare(`
      INSERT INTO products (id, name, category, image_path, selling_price, cost_price, description, is_available, is_archived, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
    `);

    for (const p of sampleProducts) {
      insertProduct.run(p.id, p.name, p.category, p.image, p.price, p.cost, p.desc, ts, ts);
    }

    const sampleDeals = [
      {
        id: 'deal-burger-duo',
        name: 'Burger Deal',
        image: './images/burger-deal.png',
        price: 1150,
        cost: 720,
        desc: '2 Crispy Zinger Burgers, 1 Regular Fries, and 2 Cold Drinks.',
        items: [
          { productId: 'prod-zinger-classic', qty: 2 },
          { productId: 'prod-fries', qty: 1 },
          { productId: 'prod-drink', qty: 2 },
        ],
      },
      {
        id: 'deal-family-feast',
        name: 'Family Pizza Feast',
        image: './images/pizza-fajita.png',
        price: 2850,
        cost: 1680,
        desc: '1 Large Chicken Fajita Pizza, 1 Medium Tikka Pizza, 1 Fries, and 2 Drinks.',
        items: [
          { productId: 'prod-fajita-l', qty: 1 },
          { productId: 'prod-tikka-m', qty: 1 },
          { productId: 'prod-fries', qty: 1 },
          { productId: 'prod-drink', qty: 2 },
        ],
      },
      {
        id: 'deal-duo-roll',
        name: 'Duo Roll Box',
        image: './images/cat-rolls.png',
        price: 890,
        cost: 515,
        desc: '1 Chicken Tikka Roll, 1 Garlic Mayo Roll, and 2 Chilled Drinks.',
        items: [
          { productId: 'prod-tikka-roll', qty: 1 },
          { productId: 'prod-garlic-roll', qty: 1 },
          { productId: 'prod-drink', qty: 2 },
        ],
      },
    ];

    const insertDeal = db.prepare(`
      INSERT INTO deals (id, name, image_path, selling_price, cost_price, description, is_available, is_archived, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
    `);
    const insertDealItem = db.prepare(`
      INSERT INTO deal_items (id, deal_id, product_id, quantity) VALUES (?, ?, ?, ?)
    `);

    for (const d of sampleDeals) {
      insertDeal.run(d.id, d.name, d.image, d.price, d.cost, d.desc, ts, ts);
      for (const item of d.items) {
        insertDealItem.run(makeId('di'), d.id, item.productId, item.qty);
      }
    }
  }
}
