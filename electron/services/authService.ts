import crypto from 'node:crypto';
import { getDb, getDataPaths, makeId, nowIso, withTransaction } from '../db/database';
import type { AuthStatus, UserProfile } from '../shared/types';

let activeToken: string | null = null;
let sessionLocked = false;

const SESSION_DURATION_MS = 1000 * 60 * 60 * 24; // 24 hours
const REMEMBER_DURATION_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

function rowToUser(row: Record<string, unknown>): UserProfile {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    role: row.role === 'cashier' ? 'cashier' : 'admin',
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function getRememberedEmail(): string | null {
  const db = getDb();
  const row = db
    .prepare("SELECT value FROM application_settings WHERE key = 'remembered_email'")
    .get();
  const val = row ? String(row.value).trim() : '';
  return val || null;
}

function setRememberedEmail(email: string | null): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO application_settings (key, value, updated_at)
    VALUES ('remembered_email', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(email ?? '', nowIso());
}

function cleanupExpiredSessions(): void {
  const db = getDb();
  db.prepare('DELETE FROM auth_sessions WHERE expires_at < ?').run(nowIso());
}

export function getActiveUser(): UserProfile | null {
  cleanupExpiredSessions();
  const db = getDb();

  if (activeToken) {
    const row = db
      .prepare(`
        SELECT u.* FROM auth_sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token = ? AND s.expires_at >= ? AND u.is_active = 1
      `)
      .get(activeToken, nowIso());
    if (row) return rowToUser(row);
    activeToken = null;
  }

  // Restore remembered local session on this computer only
  const rememberedRow = db
    .prepare(`
      SELECT s.token, u.* FROM auth_sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.remember_me = 1 AND s.expires_at >= ? AND u.is_active = 1
      ORDER BY s.created_at DESC LIMIT 1
    `)
    .get(nowIso());

  if (rememberedRow) {
    activeToken = String(rememberedRow.token);
    return rowToUser(rememberedRow);
  }

  return null;
}

export function requireAuth(): UserProfile {
  const user = getActiveUser();
  if (!user) {
    throw new Error('Authentication required. Please sign in.');
  }
  if (sessionLocked) {
    throw new Error('Session is locked. Please unlock with your password.');
  }
  return user;
}

export function getAuthStatus(): AuthStatus {
  const db = getDb();
  const adminRow = db.prepare('SELECT COUNT(*) as cnt FROM users WHERE is_active = 1').get();
  const hasAdminAccount = Number(adminRow?.cnt ?? 0) > 0;
  const user = hasAdminAccount ? getActiveUser() : null;
  const paths = getDataPaths();

  return {
    hasAdminAccount,
    isAuthenticated: Boolean(user),
    isLocked: Boolean(user) && sessionLocked,
    user,
    rememberedEmail: getRememberedEmail(),
    dataDirectory: paths.dataDirectory,
    databasePath: paths.databasePath,
  };
}

export function setupInitialAdmin(input: {
  name: string;
  email: string;
  password: string;
  confirmPassword: string;
}): AuthStatus {
  const db = getDb();
  const existing = db.prepare('SELECT COUNT(*) as cnt FROM users').get();
  if (Number(existing?.cnt ?? 0) > 0) {
    throw new Error('Administrator account already exists on this installation.');
  }

  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const password = input.password;

  if (name.length < 2) {
    throw new Error('Please enter a valid administrator name (at least 2 characters).');
  }
  if (!EMAIL_REGEX.test(email)) {
    throw new Error('Please enter a valid email address.');
  }
  if (password.length < 6) {
    throw new Error('Password must be at least 6 characters long.');
  }
  if (password !== input.confirmPassword) {
    throw new Error('Password and confirmation do not match.');
  }

  const ts = nowIso();
  const userId = makeId('usr');
  const passwordHash = hashPassword(password);
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS).toISOString();

  withTransaction((tx) => {
    tx.prepare(`
      INSERT INTO users (id, email, name, password_hash, role, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'admin', 1, ?, ?)
    `).run(userId, email, name, passwordHash, ts, ts);

    tx.prepare(`
      INSERT INTO auth_sessions (token, user_id, remember_me, expires_at, created_at)
      VALUES (?, ?, 0, ?, ?)
    `).run(token, userId, expiresAt, ts);
  });

  activeToken = token;
  sessionLocked = false;
  setRememberedEmail(email);
  return getAuthStatus();
}

export function login(input: {
  email: string;
  password: string;
  rememberMe: boolean;
}): AuthStatus {
  const email = input.email.trim().toLowerCase();
  const password = input.password;

  if (!EMAIL_REGEX.test(email)) {
    throw new Error('Please enter a valid email address.');
  }
  if (!password) {
    throw new Error('Please enter your password.');
  }

  const db = getDb();
  const row = db
    .prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE AND is_active = 1')
    .get(email);

  if (!row || !verifyPassword(password, String(row.password_hash))) {
    throw new Error('Invalid email address or password.');
  }

  const token = crypto.randomBytes(32).toString('hex');
  const duration = input.rememberMe ? REMEMBER_DURATION_MS : SESSION_DURATION_MS;
  const expiresAt = new Date(Date.now() + duration).toISOString();

  db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(String(row.id));
  db.prepare(`
    INSERT INTO auth_sessions (token, user_id, remember_me, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(token, String(row.id), input.rememberMe ? 1 : 0, expiresAt, nowIso());

  setRememberedEmail(input.rememberMe ? email : null);
  activeToken = token;
  sessionLocked = false;
  return getAuthStatus();
}

export function logout(): AuthStatus {
  const db = getDb();
  if (activeToken) {
    db.prepare('DELETE FROM auth_sessions WHERE token = ?').run(activeToken);
  }
  db.prepare('DELETE FROM auth_sessions WHERE remember_me = 1').run();
  activeToken = null;
  sessionLocked = false;
  return getAuthStatus();
}

export function lockSession(): AuthStatus {
  const user = getActiveUser();
  if (!user) throw new Error('No active session to lock.');
  sessionLocked = true;
  return getAuthStatus();
}

export function unlockSession(password: string): AuthStatus {
  const user = getActiveUser();
  if (!user) throw new Error('Session expired. Please sign in again.');
  const db = getDb();
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
  if (!row || !verifyPassword(password, String(row.password_hash))) {
    throw new Error('Incorrect password. Unable to unlock session.');
  }
  sessionLocked = false;
  return getAuthStatus();
}

export function changeEmail(input: {
  newEmail: string;
  currentPassword: string;
}): AuthStatus {
  const user = requireAuth();
  const newEmail = input.newEmail.trim().toLowerCase();

  if (!EMAIL_REGEX.test(newEmail)) {
    throw new Error('Please enter a valid new email address.');
  }
  if (newEmail === user.email.toLowerCase()) {
    throw new Error('New email address must be different from the current email.');
  }

  const db = getDb();
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
  if (!row || !verifyPassword(input.currentPassword, String(row.password_hash))) {
    throw new Error('Current password is incorrect.');
  }

  const conflict = db
    .prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE AND id != ?')
    .get(newEmail, user.id);
  if (conflict) {
    throw new Error('Another local account already uses that email address.');
  }

  db.prepare('UPDATE users SET email = ?, updated_at = ? WHERE id = ?').run(
    newEmail,
    nowIso(),
    user.id
  );
  setRememberedEmail(newEmail);
  return getAuthStatus();
}

export function changePassword(input: {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}): AuthStatus {
  const user = requireAuth();
  if (input.newPassword.length < 6) {
    throw new Error('New password must be at least 6 characters long.');
  }
  if (input.newPassword !== input.confirmPassword) {
    throw new Error('New password and confirmation do not match.');
  }

  const db = getDb();
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
  if (!row || !verifyPassword(input.currentPassword, String(row.password_hash))) {
    throw new Error('Current password is incorrect.');
  }

  const newHash = hashPassword(input.newPassword);
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
    newHash,
    nowIso(),
    user.id
  );
  return getAuthStatus();
}

export function transferOwnership(input: {
  currentPassword: string;
  newOwnerName: string;
  newOwnerEmail: string;
  newPassword: string;
  confirmPassword: string;
}): AuthStatus {
  const user = requireAuth();
  const newName = input.newOwnerName.trim();
  const newEmail = input.newOwnerEmail.trim().toLowerCase();

  if (newName.length < 2) {
    throw new Error('New owner name must be at least 2 characters.');
  }
  if (!EMAIL_REGEX.test(newEmail)) {
    throw new Error('Please enter a valid new owner email address.');
  }
  if (input.newPassword.length < 6) {
    throw new Error('New owner password must be at least 6 characters long.');
  }
  if (input.newPassword !== input.confirmPassword) {
    throw new Error('New password and confirmation do not match.');
  }

  const db = getDb();
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
  if (!row || !verifyPassword(input.currentPassword, String(row.password_hash))) {
    throw new Error('Current password is incorrect.');
  }

  const newHash = hashPassword(input.newPassword);
  const ts = nowIso();
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS).toISOString();

  withTransaction((tx) => {
    tx.prepare(`
      UPDATE users SET name = ?, email = ?, password_hash = ?, updated_at = ? WHERE id = ?
    `).run(newName, newEmail, newHash, ts, user.id);

    // Invalidate all previous sessions so the old credentials cannot remain active.
    tx.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(user.id);
    tx.prepare(`
      INSERT INTO auth_sessions (token, user_id, remember_me, expires_at, created_at)
      VALUES (?, ?, 0, ?, ?)
    `).run(token, user.id, expiresAt, ts);
  });

  activeToken = token;
  sessionLocked = false;
  setRememberedEmail(newEmail);
  return getAuthStatus();
}

export function resetActiveSessionOnRestore(): void {
  activeToken = null;
  sessionLocked = false;
}
