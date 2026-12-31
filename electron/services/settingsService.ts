import fs from 'node:fs';
import path from 'node:path';
import { dialog, BrowserWindow } from 'electron';
import { getDb, nowIso } from '../db/database';
import type { BusinessSettings, ThemeMode } from '../shared/types';

export function getBusinessSettings(): BusinessSettings {
  const db = getDb();
  const row = db.prepare('SELECT * FROM business_settings WHERE id = 1').get();
  if (!row) {
    return {
      name: 'Forno & Crust Pizzeria',
      address: '',
      phone: '',
      receiptFooter: 'Thank you for your order!',
      logoDataUrl: null,
      currencySymbol: 'Rs.',
      cashierHideCost: false,
      allowNegativeStockOverride: false,
      updatedAt: nowIso(),
    };
  }
  return {
    name: String(row.name),
    address: String(row.address),
    phone: String(row.phone),
    receiptFooter: String(row.receipt_footer),
    logoDataUrl: row.logo_data_url ? String(row.logo_data_url) : null,
    currencySymbol: String(row.currency_symbol || 'Rs.'),
    cashierHideCost: Number(row.cashier_hide_cost) === 1,
    allowNegativeStockOverride: Number(row.allow_negative_stock_override ?? 0) === 1,
    updatedAt: String(row.updated_at),
  };
}

export function saveBusinessSettings(input: Partial<BusinessSettings>): BusinessSettings {
  const current = getBusinessSettings();
  const name = (input.name ?? current.name).trim();
  if (name.length < 2) {
    throw new Error('Business name must be at least 2 characters.');
  }

  const db = getDb();
  db.prepare(`
    UPDATE business_settings
    SET name = ?, address = ?, phone = ?, receipt_footer = ?, logo_data_url = ?,
        currency_symbol = ?, cashier_hide_cost = ?, allow_negative_stock_override = ?, updated_at = ?
    WHERE id = 1
  `).run(
    name,
    (input.address ?? current.address).trim(),
    (input.phone ?? current.phone).trim(),
    (input.receiptFooter ?? current.receiptFooter).trim(),
    input.logoDataUrl === undefined ? current.logoDataUrl : input.logoDataUrl,
    (input.currencySymbol ?? current.currencySymbol).trim() || 'Rs.',
    (input.cashierHideCost ?? current.cashierHideCost) ? 1 : 0,
    (input.allowNegativeStockOverride ?? current.allowNegativeStockOverride) ? 1 : 0,
    nowIso()
  );

  return getBusinessSettings();
}

export function getThemeMode(): ThemeMode {
  const db = getDb();
  const row = db.prepare("SELECT value FROM application_settings WHERE key = 'theme'").get();
  const val = row ? String(row.value) : 'dark';
  if (val === 'light' || val === 'system' || val === 'dark') return val;
  return 'dark';
}

export function saveThemeMode(theme: ThemeMode): ThemeMode {
  if (!['dark', 'light', 'system'].includes(theme)) {
    throw new Error('Invalid theme mode.');
  }
  const db = getDb();
  db.prepare(`
    INSERT INTO application_settings (key, value, updated_at)
    VALUES ('theme', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(theme, nowIso());
  return theme;
}

export async function pickImageAsDataUrl(parentWindow: BrowserWindow | null): Promise<string | null> {
  const result = await dialog.showOpenDialog(parentWindow ?? undefined!, {
    title: 'Select Image',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
  });
  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  const filePath = result.filePaths[0];
  const stats = fs.statSync(filePath);
  if (stats.size > 5 * 1024 * 1024) {
    throw new Error('Selected image is too large (max 5 MB). Please choose a smaller image.');
  }

  const ext = path.extname(filePath).toLowerCase();
  const mime =
    ext === '.png'
      ? 'image/png'
      : ext === '.webp'
        ? 'image/webp'
        : 'image/jpeg';

  const buffer = fs.readFileSync(filePath);
  return `data:${mime};base64,${buffer.toString('base64')}`;
}
