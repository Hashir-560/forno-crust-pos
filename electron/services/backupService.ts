import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { BrowserWindow, dialog, shell } from 'electron';
import {
  CURRENT_SCHEMA_VERSION,
  getDataPaths,
  getDb,
  reopenDatabase,
} from '../db/database';
import { resetActiveSessionOnRestore } from './authService';
import type { BackupInfo, DatabaseHealth } from '../shared/types';

const SQLITE_MAGIC = 'SQLite format 3\u0000';
const REQUIRED_TABLES = [
  'users',
  'business_settings',
  'products',
  'deals',
  'orders',
  'order_items',
  'print_attempts',
  'printer_settings',
];

function stampFileName(prefix: string): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${prefix}-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.sqlite`;
}

export function createBackup(prefix = 'fornopos-backup'): BackupInfo {
  const db = getDb();
  const { databasePath, backupDirectory } = getDataPaths();

  fs.mkdirSync(backupDirectory, { recursive: true });
  db.exec('PRAGMA wal_checkpoint(TRUNCATE);');

  const fileName = stampFileName(prefix);
  const fullPath = path.join(backupDirectory, fileName);
  fs.copyFileSync(databasePath, fullPath);

  // Prune old rolling auto-backups (keep last 20)
  const autoFiles = fs
    .readdirSync(backupDirectory)
    .filter((f) => f.startsWith('fornopos-auto-') && f.endsWith('.sqlite'))
    .sort()
    .reverse();
  for (const old of autoFiles.slice(20)) {
    try {
      fs.unlinkSync(path.join(backupDirectory, old));
    } catch {
      // Ignore cleanup errors
    }
  }

  const stats = fs.statSync(fullPath);
  return {
    fileName,
    fullPath,
    sizeBytes: stats.size,
    createdAt: stats.mtime.toISOString(),
  };
}

export function listBackups(): BackupInfo[] {
  const { backupDirectory } = getDataPaths();
  if (!fs.existsSync(backupDirectory)) return [];

  return fs
    .readdirSync(backupDirectory)
    .filter((f) => f.endsWith('.sqlite'))
    .map((fileName) => {
      const fullPath = path.join(backupDirectory, fileName);
      const stats = fs.statSync(fullPath);
      return {
        fileName,
        fullPath,
        sizeBytes: stats.size,
        createdAt: stats.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function exportBackupToDialog(
  windowRef: BrowserWindow | null
): Promise<{ saved: boolean; filePath?: string }> {
  const db = getDb();
  const { databasePath } = getDataPaths();
  db.exec('PRAGMA wal_checkpoint(TRUNCATE);');

  const result = await dialog.showSaveDialog(windowRef ?? undefined!, {
    title: 'Export Local Database Backup',
    defaultPath: stampFileName('fornopos-export'),
    filters: [{ name: 'SQLite Database', extensions: ['sqlite', 'db'] }],
  });

  if (result.canceled || !result.filePath) {
    return { saved: false };
  }

  fs.copyFileSync(databasePath, result.filePath);
  shell.showItemInFolder(result.filePath);
  return { saved: true, filePath: result.filePath };
}

function validateBackupFile(filePath: string): void {
  if (!fs.existsSync(filePath)) {
    throw new Error('Selected backup file does not exist.');
  }
  const fd = fs.openSync(filePath, 'r');
  const header = Buffer.alloc(16);
  fs.readSync(fd, header, 0, 16, 0);
  fs.closeSync(fd);
  if (header.toString('utf8') !== SQLITE_MAGIC) {
    throw new Error('Selected file is not a valid SQLite database backup.');
  }

  const testDb = new DatabaseSync(filePath, { readOnly: true });
  try {
    const check = testDb.prepare('PRAGMA integrity_check;').get();
    const status = check ? String(Object.values(check)[0]) : '';
    if (status.toLowerCase() !== 'ok') {
      throw new Error(`Backup integrity check failed: ${status}`);
    }
    const tables = testDb
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r) => String(r.name));
    const missing = REQUIRED_TABLES.filter((t) => !tables.includes(t));
    if (missing.length > 0) {
      throw new Error(`Backup is missing required POS tables: ${missing.join(', ')}`);
    }
  } finally {
    testDb.close();
  }
}

export async function restoreBackupFromFile(filePath: string): Promise<{ restored: boolean; safetyBackup: BackupInfo }> {
  validateBackupFile(filePath);
  const safetyBackup = createBackup('fornopos-pre-restore');
  const { databasePath } = getDataPaths();

  // Close current connection, replace db, remove stale wal/shm, reopen cleanly
  const db = getDb();
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // Ignore
  }
  try {
    db.close();
  } catch {
    // Ignore
  }

  for (const suffix of ['-wal', '-shm']) {
    const f = `${databasePath}${suffix}`;
    if (fs.existsSync(f)) {
      try {
        fs.unlinkSync(f);
      } catch {
        // Ignore
      }
    }
  }

  fs.copyFileSync(filePath, databasePath);
  reopenDatabase();
  resetActiveSessionOnRestore();
  return { restored: true, safetyBackup };
}

export async function restoreBackupViaDialog(
  windowRef: BrowserWindow | null
): Promise<{ restored: boolean; filePath?: string; safetyBackup?: BackupInfo }> {
  const result = await dialog.showOpenDialog(windowRef ?? undefined!, {
    title: 'Select SQLite Backup File to Restore',
    properties: ['openFile'],
    filters: [{ name: 'SQLite Database', extensions: ['sqlite', 'db'] }],
  });

  if (result.canceled || result.filePaths.length === 0) {
    return { restored: false };
  }

  const chosen = result.filePaths[0];
  const outcome = await restoreBackupFromFile(chosen);
  return { restored: true, filePath: chosen, safetyBackup: outcome.safetyBackup };
}

export function openBackupFolder(): void {
  const { backupDirectory } = getDataPaths();
  fs.mkdirSync(backupDirectory, { recursive: true });
  shell.openPath(backupDirectory);
}

export function getDatabaseHealth(): DatabaseHealth {
  const db = getDb();
  const paths = getDataPaths();
  const sizeBytes = fs.existsSync(paths.databasePath) ? fs.statSync(paths.databasePath).size : 0;

  const jmRow = db.prepare('PRAGMA journal_mode;').get();
  const journalMode = jmRow ? String(Object.values(jmRow)[0]) : 'unknown';

  const icRow = db.prepare('PRAGMA quick_check;').get();
  const integrityOk = icRow ? String(Object.values(icRow)[0]).toLowerCase() === 'ok' : false;

  const count = (table: string) =>
    Number(db.prepare(`SELECT COUNT(*) as cnt FROM ${table}`).get()?.cnt ?? 0);

  const backups = listBackups();
  const lastAuto = backups.find((b) => b.fileName.startsWith('fornopos-auto-')) ?? backups[0] ?? null;

  return {
    databasePath: paths.databasePath,
    dataDirectory: paths.dataDirectory,
    backupDirectory: paths.backupDirectory,
    sizeBytes,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    journalMode,
    integrityOk,
    lastAutoBackupAt: lastAuto?.createdAt ?? null,
    counts: {
      users: count('users'),
      products: count('products'),
      deals: count('deals'),
      inventoryItems: count('inventory_items'),
      suppliers: count('suppliers'),
      purchases: count('purchases'),
      orders: count('orders'),
      orderItems: count('order_items'),
      printAttempts: count('print_attempts'),
    },
  };
}
