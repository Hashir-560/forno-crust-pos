import { execFile } from 'node:child_process';
import net from 'node:net';
import { BrowserWindow } from 'electron';
import { getDb, makeId, nowIso } from '../db/database';
import { commitOrderStockDeduction, getOrderById } from './orderService';
import { getBusinessSettings } from './settingsService';
import type {
  BusinessSettings,
  OrderRecord,
  PaperWidth,
  PrintAttempt,
  PrinterConnectionType,
  PrinterSettings,
  PrintResult,
  PrintStatus,
  SystemPrinter,
} from '../shared/types';

let cachedPrinters: SystemPrinter[] = [];

function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatCurrency(val: number, symbol: string): string {
  return `${symbol} ${Math.round(val).toLocaleString('en-US')}`;
}

function formatReceiptDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function formatOrderTypeLabel(type: string): string {
  if (type === 'whatsapp') return 'WHATSAPP';
  return 'WALK-IN';
}

function rowToPrinterSettings(row: Record<string, unknown> | undefined): PrinterSettings {
  if (!row) {
    return {
      printerName: '',
      connectionType: 'windows_driver',
      paperWidth: '80mm',
      tcpHost: '',
      tcpPort: 9100,
      copies: 1,
      autoPrintOnOrder: false,
      cashDrawerEnabled: false,
      updatedAt: nowIso(),
    };
  }
  return {
    printerName: String(row.printer_name ?? ''),
    connectionType:
      row.connection_type === 'network_escpos' ? 'network_escpos' : 'windows_driver',
    paperWidth: row.paper_width === '58mm' ? '58mm' : '80mm',
    tcpHost: String(row.tcp_host ?? ''),
    tcpPort: Number(row.tcp_port ?? 9100) || 9100,
    copies: Math.max(1, Math.min(5, Number(row.copies ?? 1) || 1)),
    autoPrintOnOrder: Number(row.auto_print_on_order) === 1,
    cashDrawerEnabled: Number(row.cash_drawer_enabled) === 1,
    updatedAt: String(row.updated_at),
  };
}

function rowToPrintAttempt(row: Record<string, unknown>): PrintAttempt {
  return {
    id: String(row.id),
    orderId: row.order_id ? String(row.order_id) : null,
    attemptType: String(row.attempt_type) as PrintAttempt['attemptType'],
    printerName: String(row.printer_name),
    paperWidth: row.paper_width === '58mm' ? '58mm' : '80mm',
    status: row.status === 'submitted' ? 'submitted' : 'failed',
    confirmationLevel: String(row.confirmation_level) as PrintAttempt['confirmationLevel'],
    errorMessage: row.error_message ? String(row.error_message) : null,
    details: row.details ? String(row.details) : null,
    createdAt: String(row.created_at),
  };
}

export function getSelectedPrinter(): PrinterSettings {
  const db = getDb();
  const row = db.prepare('SELECT * FROM printer_settings WHERE id = 1').get();
  return rowToPrinterSettings(row);
}

export function savePrinterSettings(input: Partial<PrinterSettings>): PrinterSettings {
  const current = getSelectedPrinter();
  const connectionType: PrinterConnectionType =
    input.connectionType === 'network_escpos' ? 'network_escpos' : input.connectionType === 'windows_driver' ? 'windows_driver' : current.connectionType;
  const paperWidth: PaperWidth =
    input.paperWidth === '58mm' ? '58mm' : input.paperWidth === '80mm' ? '80mm' : current.paperWidth;
  const tcpPort = Number(input.tcpPort ?? current.tcpPort);
  if (connectionType === 'network_escpos') {
    const host = (input.tcpHost ?? current.tcpHost).trim();
    if (!host) {
      throw new Error('Please enter the printer IP address or hostname for network printing.');
    }
    if (!Number.isInteger(tcpPort) || tcpPort < 1 || tcpPort > 65535) {
      throw new Error('Network printer port must be between 1 and 65535.');
    }
  }
  const copies = Math.max(1, Math.min(5, Math.round(Number(input.copies ?? current.copies) || 1)));

  const db = getDb();
  db.prepare(`
    INSERT INTO printer_settings (
      id, printer_name, connection_type, paper_width, tcp_host, tcp_port, copies, auto_print_on_order, cash_drawer_enabled, updated_at
    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      printer_name = excluded.printer_name,
      connection_type = excluded.connection_type,
      paper_width = excluded.paper_width,
      tcp_host = excluded.tcp_host,
      tcp_port = excluded.tcp_port,
      copies = excluded.copies,
      auto_print_on_order = excluded.auto_print_on_order,
      cash_drawer_enabled = excluded.cash_drawer_enabled,
      updated_at = excluded.updated_at
  `).run(
    (input.printerName ?? current.printerName).trim(),
    connectionType,
    paperWidth,
    (input.tcpHost ?? current.tcpHost).trim(),
    tcpPort || 9100,
    copies,
    (input.autoPrintOnOrder ?? current.autoPrintOnOrder) ? 1 : 0,
    (input.cashDrawerEnabled ?? current.cashDrawerEnabled) ? 1 : 0,
    nowIso()
  );

  return getSelectedPrinter();
}

interface WinPrinterMeta {
  Name?: string;
  DriverName?: string;
  PortName?: string;
  PrinterStatus?: number;
  WorkOffline?: boolean;
  Default?: boolean;
}

function queryWindowsPrinterMetadata(): Promise<Map<string, WinPrinterMeta>> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve(new Map());
      return;
    }

    const psCmd =
      'Get-CimInstance Win32_Printer | Select-Object Name, DriverName, PortName, PrinterStatus, WorkOffline, Default | ConvertTo-Json -Compress';

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psCmd],
      { timeout: 6000, windowsHide: true },
      (err, stdout) => {
        const map = new Map<string, WinPrinterMeta>();
        if (err || !stdout || !stdout.trim()) {
          resolve(map);
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim());
          const list: WinPrinterMeta[] = Array.isArray(parsed) ? parsed : [parsed];
          for (const item of list) {
            if (item && item.Name) {
              map.set(item.Name.toLowerCase(), item);
            }
          }
        } catch {
          // Ignore JSON parse failure
        }
        resolve(map);
      }
    );
  });
}

function describeWinStatus(statusCode: number | undefined, workOffline: boolean): { text: string; isOffline: boolean } {
  if (workOffline) {
    return { text: 'Offline', isOffline: true };
  }
  switch (statusCode) {
    case 0:
    case undefined:
      return { text: 'Ready', isOffline: false };
    case 1:
      return { text: 'Paused', isOffline: true };
    case 2:
      return { text: 'Error', isOffline: true };
    case 3:
      return { text: 'Pending Deletion', isOffline: true };
    case 4:
      return { text: 'Paper Jam', isOffline: true };
    case 5:
      return { text: 'Out of Paper', isOffline: true };
    case 7:
      return { text: 'Offline', isOffline: true };
    case 10:
      return { text: 'Printing', isOffline: false };
    case 11:
      return { text: 'Processing', isOffline: false };
    case 14:
      return { text: 'Unavailable', isOffline: true };
    case 15:
      return { text: 'Not Available', isOffline: true };
    default:
      return { text: `Status ${statusCode}`, isOffline: false };
  }
}

export async function refreshPrinters(windowRef: BrowserWindow | null): Promise<SystemPrinter[]> {
  let electronPrinters: Electron.PrinterInfo[] = [];
  if (windowRef && !windowRef.isDestroyed()) {
    try {
      electronPrinters = await windowRef.webContents.getPrintersAsync();
    } catch {
      electronPrinters = [];
    }
  }

  const winMeta = await queryWindowsPrinterMetadata();

  const list: SystemPrinter[] = electronPrinters.map((p) => {
    const meta = winMeta.get(p.name.toLowerCase());
    const workOffline = Boolean(meta?.WorkOffline);
    const statusInfo = describeWinStatus(meta?.PrinterStatus, workOffline);
    const portName = meta?.PortName || '';
    const driverName = meta?.DriverName || '';
    const isUsb =
      /usb/i.test(portName) ||
      /usb/i.test(p.description || '') ||
      /usb|pos|thermal|epson|xprinter|bixolon|star|rongta|hprt/i.test(p.name);

    const isThermalLikely =
      /pos|thermal|receipt|epson|tm-|xprinter|bixolon|star|tsp|rongta|hprt|munbyn|zebra|58mm|80mm|citizen/i.test(
        `${p.name} ${driverName} ${p.description || ''}`
      );
    const isVirtualOffice =
      /pdf|onenote|xps|fax|wps|adobe|cutepdf|foxit/i.test(`${p.name} ${driverName}`);

    return {
      name: p.name,
      displayName: p.displayName || p.name,
      description: p.description || '',
      isDefault: Boolean(meta?.Default),
      statusText: statusInfo.text,
      isOffline: statusInfo.isOffline,
      isAvailable: !statusInfo.isOffline,
      driverName,
      portName,
      isUsb,
      isThermalLikely: isThermalLikely && !isVirtualOffice,
      driverInstalled: Boolean(driverName.trim()),
    };
  });

  // Sort default printer first, then alphabetically
  list.sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return a.displayName.localeCompare(b.displayName);
  });

  cachedPrinters = list;
  return list;
}

export async function getPrinters(windowRef: BrowserWindow | null): Promise<SystemPrinter[]> {
  if (cachedPrinters.length === 0) {
    return refreshPrinters(windowRef);
  }
  return cachedPrinters;
}

function recordPrintAttempt(input: {
  orderId: string | null;
  attemptType: PrintAttempt['attemptType'];
  printerName: string;
  paperWidth: PaperWidth;
  status: 'submitted' | 'failed';
  confirmationLevel: PrintAttempt['confirmationLevel'];
  errorMessage?: string | null;
  details?: string | null;
}): PrintAttempt {
  const db = getDb();
  const id = makeId('pa');
  const ts = nowIso();
  db.prepare(`
    INSERT INTO print_attempts (
      id, order_id, attempt_type, printer_name, paper_width, status, confirmation_level, error_message, details, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.orderId,
    input.attemptType,
    input.printerName || 'Unselected Printer',
    input.paperWidth,
    input.status,
    input.confirmationLevel,
    input.errorMessage ?? null,
    input.details ?? null,
    ts
  );

  const row = db.prepare('SELECT * FROM print_attempts WHERE id = ?').get(id);
  return rowToPrintAttempt(row!);
}

export function getPrintAttempts(orderId?: string | null): PrintAttempt[] {
  const db = getDb();
  if (orderId) {
    return db
      .prepare('SELECT * FROM print_attempts WHERE order_id = ? ORDER BY created_at DESC')
      .all(orderId)
      .map(rowToPrintAttempt);
  }
  return db
    .prepare('SELECT * FROM print_attempts ORDER BY created_at DESC LIMIT 100')
    .all()
    .map(rowToPrintAttempt);
}

export function getPrintStatus(orderId: string): {
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  printStatus: PrintStatus;
  attempts: PrintAttempt[];
} {
  const order = getOrderById(orderId);
  if (!order) throw new Error('Order not found.');
  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    orderStatus: order.status,
    printStatus: order.printStatus,
    attempts: getPrintAttempts(orderId),
  };
}

// Customer Receipt HTML — strictly ZERO cost or profit data allowed!
export function buildReceiptHtml(
  order: OrderRecord,
  business: BusinessSettings,
  paperWidth: PaperWidth,
  isReprint: boolean
): string {
  const widthMm = paperWidth === '58mm' ? 54 : 74;
  const fontSize = paperWidth === '58mm' ? '10px' : '11.5px';
  const symbol = business.currencySymbol || 'Rs.';

  const itemRows = order.items
    .map((item) => {
      const addonHtml = (item.addons ?? [])
        .map(
          (a) => `
          <tr style="font-size:0.88em;color:#222;">
            <td style="padding:1px 0 1px 8px;">+ ${a.quantity}× ${escapeHtml(a.nameSnapshot)}</td>
            <td style="padding:1px 0;text-align:right;white-space:nowrap;">${formatCurrency(a.lineTotal, symbol)}</td>
          </tr>`
        )
        .join('');
      return `
      <tr>
        <td style="padding:3px 0;vertical-align:top;">
          <div style="font-weight:600;">${escapeHtml(item.nameSnapshot)}</div>
          <div style="font-size:0.9em;color:#333;">${item.quantity} × ${formatCurrency(item.unitPriceSnapshot, symbol)}</div>
        </td>
        <td style="padding:3px 0;text-align:right;vertical-align:top;white-space:nowrap;font-weight:600;">
          ${formatCurrency(item.lineTotal, symbol)}
        </td>
      </tr>
      ${addonHtml}
    `;
    })
    .join('');

  const customerBlock =
    order.orderType !== 'walk_in' || (order.customerName && order.customerName !== 'Counter Customer')
      ? `
      <div class="divider"></div>
      <div class="meta-row"><span>Customer:</span><strong>${escapeHtml(order.customerName || 'Walk-in')}</strong></div>
      ${order.customerPhone ? `<div class="meta-row"><span>Phone:</span><span>${escapeHtml(order.customerPhone)}</span></div>` : ''}
      ${order.deliveryAddress ? `<div style="margin-top:2px;"><strong>Address:</strong> ${escapeHtml(order.deliveryAddress)}</div>` : ''}
    `
      : '';

  const notesBlock = order.notes
    ? `
      <div class="divider"></div>
      <div><strong>Notes:</strong> ${escapeHtml(order.notes)}</div>
    `
    : '';

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  @page {
    margin: 2mm;
    size: ${paperWidth === '58mm' ? '58mm' : '80mm'} auto;
  }
  * { box-sizing: border-box; }
  body {
    font-family: "Consolas", "Courier New", monospace;
    width: ${widthMm}mm;
    margin: 0 auto;
    padding: 2mm 1mm 6mm 1mm;
    color: #000;
    background: #fff;
    font-size: ${fontSize};
    line-height: 1.35;
  }
  .center { text-align: center; }
  .biz-name { font-size: 1.35em; font-weight: 700; margin-bottom: 2px; }
  .divider { border-top: 1px dashed #000; margin: 5px 0; }
  .solid-divider { border-top: 1.5px solid #000; margin: 5px 0; }
  .meta-row { display: flex; justify-content: space-between; gap: 6px; }
  table { width: 100%; border-collapse: collapse; }
  .total-row { font-size: 1.2em; font-weight: 700; margin-top: 3px; }
  .badge { display: inline-block; border: 1px solid #000; padding: 1px 5px; font-size: 0.85em; font-weight: 700; margin-top: 4px; }
  .footer { text-align: center; margin-top: 8px; font-size: 0.92em; }
</style>
</head>
<body>
  <div class="center">
    <div class="biz-name">${escapeHtml(business.name)}</div>
    ${business.address ? `<div>${escapeHtml(business.address)}</div>` : ''}
    ${business.phone ? `<div>Tel: ${escapeHtml(business.phone)}</div>` : ''}
    ${isReprint ? '<div class="badge">DUPLICATE / REPRINT</div>' : ''}
  </div>
  <div class="divider"></div>
  <div class="meta-row"><span>Order #:</span><strong>${escapeHtml(order.orderNumber)}</strong></div>
  <div class="meta-row"><span>Date:</span><span>${escapeHtml(formatReceiptDate(order.createdAt))}</span></div>
  <div class="meta-row"><span>Type:</span><strong>${escapeHtml(formatOrderTypeLabel(order.orderType))}</strong></div>
  ${customerBlock}
  <div class="solid-divider"></div>
  <table>
    <thead>
      <tr style="border-bottom:1px dashed #000;">
        <th style="text-align:left;padding-bottom:3px;">Item</th>
        <th style="text-align:right;padding-bottom:3px;">Amount</th>
      </tr>
    </thead>
    <tbody>
      ${itemRows}
    </tbody>
  </table>
  <div class="divider"></div>
  <div class="meta-row"><span>Subtotal</span><span>${formatCurrency(order.subtotal, symbol)}</span></div>
  ${order.addonsTotal > 0 ? `<div class="meta-row"><span>Add-ons / Extras</span><span>${formatCurrency(order.addonsTotal, symbol)}</span></div>` : ''}
  ${order.discount > 0 ? `<div class="meta-row"><span>Discount</span><span>- ${formatCurrency(order.discount, symbol)}</span></div>` : ''}
  ${order.deliveryCharge > 0 ? `<div class="meta-row"><span>Delivery Charges</span><span>${formatCurrency(order.deliveryCharge, symbol)}</span></div>` : ''}
  <div class="solid-divider"></div>
  <div class="meta-row total-row"><span>GRAND TOTAL</span><span>${formatCurrency(order.total, symbol)}</span></div>
  ${notesBlock}
  <div class="divider"></div>
  <div class="footer">
    ${escapeHtml(business.receiptFooter || 'Thank you for your order!')}
    <div style="margin-top:4px;font-size:0.85em;">Powered by Forno &amp; Crust POS</div>
  </div>
</body>
</html>`;
}

export function buildTestPrintHtml(
  business: BusinessSettings,
  printerName: string,
  paperWidth: PaperWidth
): string {
  const widthMm = paperWidth === '58mm' ? 54 : 74;
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  @page { margin: 2mm; size: ${paperWidth === '58mm' ? '58mm' : '80mm'} auto; }
  body {
    font-family: "Consolas", "Courier New", monospace;
    width: ${widthMm}mm;
    margin: 0 auto;
    padding: 3mm 1mm 6mm 1mm;
    color: #000;
    background: #fff;
    font-size: 11px;
    line-height: 1.4;
    text-align: center;
  }
  .divider { border-top: 1px dashed #000; margin: 6px 0; }
  .left { text-align: left; }
</style>
</head>
<body>
  <div style="font-size:14px;font-weight:700;">${escapeHtml(business.name)}</div>
  <div>PRINTER TEST RECEIPT</div>
  <div class="divider"></div>
  <div class="left">
    <div><strong>Printer:</strong> ${escapeHtml(printerName)}</div>
    <div><strong>Paper Width:</strong> ${escapeHtml(paperWidth)}</div>
    <div><strong>Time:</strong> ${escapeHtml(formatReceiptDate(nowIso()))}</div>
    <div><strong>Mode:</strong> Windows Driver</div>
  </div>
  <div class="divider"></div>
  <div>If you can read this line clearly,</div>
  <div>receipt formatting is properly aligned.</div>
  <div style="margin-top:6px;">0123456789 ABCDEFGHIJ</div>
  <div class="divider"></div>
  <div><strong>Test Complete</strong></div>
</body>
</html>`;
}

function buildEscPosOrderBuffer(
  order: OrderRecord,
  business: BusinessSettings,
  paperWidth: PaperWidth,
  isReprint: boolean,
  openDrawer: boolean
): Buffer {
  const cols = paperWidth === '58mm' ? 32 : 42;
  const line = '-'.repeat(cols);
  const symbol = business.currencySymbol || 'Rs.';

  const lr = (left: string, right: string) => {
    const gap = Math.max(1, cols - left.length - right.length);
    return `${left}${' '.repeat(gap)}${right}\n`;
  };

  const parts: Buffer[] = [];
  // Initialize ESC @
  parts.push(Buffer.from([0x1b, 0x40]));
  // Center align
  parts.push(Buffer.from([0x1b, 0x61, 0x01]));
  // Bold on + double height
  parts.push(Buffer.from([0x1b, 0x45, 0x01, 0x1d, 0x21, 0x01]));
  parts.push(Buffer.from(`${business.name}\n`, 'ascii'));
  parts.push(Buffer.from([0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00]));
  if (business.address) parts.push(Buffer.from(`${business.address}\n`, 'ascii'));
  if (business.phone) parts.push(Buffer.from(`Tel: ${business.phone}\n`, 'ascii'));
  if (isReprint) parts.push(Buffer.from('*** DUPLICATE / REPRINT ***\n', 'ascii'));
  parts.push(Buffer.from(`${line}\n`, 'ascii'));
  // Left align
  parts.push(Buffer.from([0x1b, 0x61, 0x00]));
  parts.push(Buffer.from(lr('Order #:', order.orderNumber), 'ascii'));
  parts.push(Buffer.from(lr('Date:', formatReceiptDate(order.createdAt)), 'ascii'));
  parts.push(Buffer.from(lr('Type:', formatOrderTypeLabel(order.orderType)), 'ascii'));
  if (order.customerName && order.customerName !== 'Counter Customer') {
    parts.push(Buffer.from(`Customer: ${order.customerName}\n`, 'ascii'));
  }
  if (order.customerPhone) parts.push(Buffer.from(`Phone: ${order.customerPhone}\n`, 'ascii'));
  if (order.deliveryAddress) parts.push(Buffer.from(`Address: ${order.deliveryAddress}\n`, 'ascii'));
  parts.push(Buffer.from(`${line}\n`, 'ascii'));
  for (const item of order.items) {
    parts.push(Buffer.from(`${item.nameSnapshot}\n`, 'ascii'));
    parts.push(
      Buffer.from(
        lr(`  ${item.quantity} x ${formatCurrency(item.unitPriceSnapshot, symbol)}`, formatCurrency(item.lineTotal, symbol)),
        'ascii'
      )
    );
    for (const a of item.addons ?? []) {
      parts.push(
        Buffer.from(
          lr(`  + ${a.quantity}x ${a.nameSnapshot}`, formatCurrency(a.lineTotal, symbol)),
          'ascii'
        )
      );
    }
  }
  parts.push(Buffer.from(`${line}\n`, 'ascii'));
  parts.push(Buffer.from(lr('Subtotal', formatCurrency(order.subtotal, symbol)), 'ascii'));
  if (order.addonsTotal > 0) {
    parts.push(Buffer.from(lr('Add-ons', formatCurrency(order.addonsTotal, symbol)), 'ascii'));
  }
  if (order.discount > 0) {
    parts.push(Buffer.from(lr('Discount', `- ${formatCurrency(order.discount, symbol)}`), 'ascii'));
  }
  if (order.deliveryCharge > 0) {
    parts.push(Buffer.from(lr('Delivery', formatCurrency(order.deliveryCharge, symbol)), 'ascii'));
  }
  parts.push(Buffer.from([0x1b, 0x45, 0x01]));
  parts.push(Buffer.from(lr('GRAND TOTAL', formatCurrency(order.total, symbol)), 'ascii'));
  parts.push(Buffer.from([0x1b, 0x45, 0x00]));
  if (order.notes) {
    parts.push(Buffer.from(`${line}\nNotes: ${order.notes}\n`, 'ascii'));
  }
  parts.push(Buffer.from(`${line}\n`, 'ascii'));
  parts.push(Buffer.from([0x1b, 0x61, 0x01]));
  parts.push(Buffer.from(`${business.receiptFooter || 'Thank you!'}\n\n\n`, 'ascii'));
  if (openDrawer) {
    // ESC p m t1 t2 (kick cash drawer)
    parts.push(Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa]));
  }
  // Partial cut GS V 66 0
  parts.push(Buffer.from([0x1d, 0x56, 0x42, 0x00]));

  return Buffer.concat(parts);
}

function sendRawTcp(host: string, port: number, payload: Buffer, timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(err);
    };

    socket.setTimeout(timeoutMs);
    socket.on('timeout', () => fail(new Error(`Connection timed out reaching printer at ${host}:${port}.`)));
    socket.on('error', (err) => fail(new Error(`Network printer error (${host}:${port}): ${err.message}`)));
    socket.connect(port, host, () => {
      socket.write(payload, (writeErr) => {
        if (writeErr) {
          fail(new Error(`Failed writing print data: ${writeErr.message}`));
          return;
        }
        if (!settled) {
          settled = true;
          socket.end();
          resolve();
        }
      });
    });
  });
}

async function printHtmlSilently(
  html: string,
  deviceName: string,
  paperWidth: PaperWidth,
  copies: number
): Promise<{ success: boolean; failureReason?: string }> {
  const widthMicrons = paperWidth === '58mm' ? 58000 : 80000;
  const printWin = new BrowserWindow({
    show: false,
    width: paperWidth === '58mm' ? 280 : 380,
    height: 600,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  try {
    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
    await printWin.loadURL(dataUrl);
    await new Promise((r) => setTimeout(r, 120));

    return await new Promise((resolve) => {
      const timeout = setTimeout(() => {
        resolve({
          success: false,
          failureReason: 'Print job timed out waiting for the Windows print spooler.',
        });
      }, 15000);

      printWin.webContents.print(
        {
          silent: true,
          printBackground: true,
          deviceName,
          copies,
          margins: { marginType: 'none' },
          pageSize: {
            width: widthMicrons,
            height: 297000,
          },
        },
        (success, failureReason) => {
          clearTimeout(timeout);
          resolve({ success, failureReason });
        }
      );
    });
  } catch (err) {
    return {
      success: false,
      failureReason: err instanceof Error ? err.message : 'Unexpected printing error.',
    };
  } finally {
    if (!printWin.isDestroyed()) {
      printWin.close();
    }
  }
}

export async function testPrint(windowRef: BrowserWindow | null): Promise<PrintResult> {
  const settings = getSelectedPrinter();
  const business = getBusinessSettings();

  if (settings.connectionType === 'network_escpos') {
    if (!settings.tcpHost) {
      const attempt = recordPrintAttempt({
        orderId: null,
        attemptType: 'test',
        printerName: 'Network Printer (Not Configured)',
        paperWidth: settings.paperWidth,
        status: 'failed',
        confirmationLevel: 'failed',
        errorMessage: 'No network printer IP address configured.',
      });
      return {
        success: false,
        attempt,
        message: 'Network printer IP address is not configured.',
        confirmationNote: 'Configure IP address and port under Printer Settings.',
      };
    }

    const label = `${settings.tcpHost}:${settings.tcpPort}`;
    try {
      const payload = Buffer.concat([
        Buffer.from([0x1b, 0x40, 0x1b, 0x61, 0x01]),
        Buffer.from(`${business.name}\nPRINTER TEST RECEIPT\n`, 'ascii'),
        Buffer.from(`Width: ${settings.paperWidth} | ${formatReceiptDate(nowIso())}\n`, 'ascii'),
        Buffer.from('Test complete.\n\n\n', 'ascii'),
        Buffer.from([0x1d, 0x56, 0x42, 0x00]),
      ]);
      await sendRawTcp(settings.tcpHost, settings.tcpPort, payload);
      const attempt = recordPrintAttempt({
        orderId: null,
        attemptType: 'test',
        printerName: label,
        paperWidth: settings.paperWidth,
        status: 'submitted',
        confirmationLevel: 'tcp_sent',
        details: 'ESC/POS test bytes transmitted over TCP socket.',
      });
      return {
        success: true,
        attempt,
        message: `Test receipt sent to network printer ${label}.`,
        confirmationNote:
          'TCP data transmission succeeded. Check the printer physically to verify paper output.',
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Network print failed.';
      const attempt = recordPrintAttempt({
        orderId: null,
        attemptType: 'test',
        printerName: label,
        paperWidth: settings.paperWidth,
        status: 'failed',
        confirmationLevel: 'failed',
        errorMessage: errMsg,
      });
      return {
        success: false,
        attempt,
        message: errMsg,
        confirmationNote: 'Confirm the printer is powered on, on the same network, and listening on the configured port.',
      };
    }
  }

  // Windows Driver printing
  const printers = await refreshPrinters(windowRef);
  if (!settings.printerName) {
    const attempt = recordPrintAttempt({
      orderId: null,
      attemptType: 'test',
      printerName: 'None Selected',
      paperWidth: settings.paperWidth,
      status: 'failed',
      confirmationLevel: 'failed',
      errorMessage: 'No Windows printer selected. Please choose an installed printer and save settings.',
    });
    return {
      success: false,
      attempt,
      message: 'No Windows printer selected.',
      confirmationNote: 'Select an installed printer from the dropdown and click Save Settings.',
    };
  }

  const matched = printers.find((p) => p.name === settings.printerName);
  if (!matched) {
    const attempt = recordPrintAttempt({
      orderId: null,
      attemptType: 'test',
      printerName: settings.printerName,
      paperWidth: settings.paperWidth,
      status: 'failed',
      confirmationLevel: 'failed',
      errorMessage: `Selected printer "${settings.printerName}" is not currently installed or its driver is missing.`,
    });
    return {
      success: false,
      attempt,
      message: `Printer "${settings.printerName}" is unavailable or missing.`,
      confirmationNote: 'Check USB connection and Windows printer drivers, then click Refresh.',
    };
  }
  if (matched.isOffline) {
    const attempt = recordPrintAttempt({
      orderId: null,
      attemptType: 'test',
      printerName: settings.printerName,
      paperWidth: settings.paperWidth,
      status: 'failed',
      confirmationLevel: 'failed',
      errorMessage: `Printer "${settings.printerName}" reports status: ${matched.statusText}.`,
    });
    return {
      success: false,
      attempt,
      message: `Printer is currently ${matched.statusText}.`,
      confirmationNote: 'Reconnect power/USB or clear the printer queue in Windows Settings.',
    };
  }

  const html = buildTestPrintHtml(business, matched.displayName, settings.paperWidth);
  const res = await printHtmlSilently(html, settings.printerName, settings.paperWidth, 1);

  if (!res.success) {
    const errMsg = res.failureReason || 'Windows print driver rejected the test print job.';
    const attempt = recordPrintAttempt({
      orderId: null,
      attemptType: 'test',
      printerName: settings.printerName,
      paperWidth: settings.paperWidth,
      status: 'failed',
      confirmationLevel: 'failed',
      errorMessage: errMsg,
    });
    return {
      success: false,
      attempt,
      message: `Test print failed: ${errMsg}`,
      confirmationNote: 'No confirmation was received from the Windows print spooler.',
    };
  }

  const attempt = recordPrintAttempt({
    orderId: null,
    attemptType: 'test',
    printerName: settings.printerName,
    paperWidth: settings.paperWidth,
    status: 'submitted',
    confirmationLevel: 'spooler_submitted',
    details: 'Submitted to Windows print spooler via installed driver.',
  });
  return {
    success: true,
    attempt,
    message: `Test job submitted to "${matched.displayName}".`,
    confirmationNote:
      'Windows print spooler accepted the job. Physical paper output depends on the printer hardware (Windows cannot verify paper exit directly).',
  };
}

async function executeOrderPrint(
  orderId: string,
  attemptType: 'initial' | 'retry' | 'reprint',
  windowRef: BrowserWindow | null
): Promise<PrintResult> {
  const order = getOrderById(orderId);
  if (!order) {
    throw new Error('Order not found in local database.');
  }

  const db = getDb();
  const settings = getSelectedPrinter();
  const business = getBusinessSettings();
  const isReprint = attemptType === 'reprint';

  // Mark printing state temporarily (does NOT change order.status to completed!)
  db.prepare("UPDATE orders SET print_status = 'printing', updated_at = ? WHERE id = ?").run(
    nowIso(),
    orderId
  );

  // Network ESC/POS mode
  if (settings.connectionType === 'network_escpos') {
    const label = settings.tcpHost ? `${settings.tcpHost}:${settings.tcpPort}` : 'Network Printer (Unconfigured)';
    if (!settings.tcpHost) {
      const attempt = recordPrintAttempt({
        orderId,
        attemptType,
        printerName: label,
        paperWidth: settings.paperWidth,
        status: 'failed',
        confirmationLevel: 'failed',
        errorMessage: 'No network printer IP address configured in Settings.',
      });
      if (!isReprint) {
        db.prepare("UPDATE orders SET print_status = 'failed', updated_at = ? WHERE id = ?").run(
          nowIso(),
          orderId
        );
      } else {
        db.prepare("UPDATE orders SET print_status = ?, updated_at = ? WHERE id = ?").run(
          order.printStatus,
          nowIso(),
          orderId
        );
      }
      return {
        success: false,
        attempt,
        order: getOrderById(orderId)!,
        message: 'No network printer configured. Order remains safely saved.',
        confirmationNote: 'Configure your printer in Settings → Printer Configuration, then retry.',
      };
    }

    try {
      const payload = buildEscPosOrderBuffer(
        order,
        business,
        settings.paperWidth,
        isReprint,
        !isReprint && settings.cashDrawerEnabled
      );
      for (let i = 0; i < settings.copies; i++) {
        await sendRawTcp(settings.tcpHost, settings.tcpPort, payload);
      }
      const attempt = recordPrintAttempt({
        orderId,
        attemptType,
        printerName: label,
        paperWidth: settings.paperWidth,
        status: 'submitted',
        confirmationLevel: 'tcp_sent',
        details: `Sent ${settings.copies} ESC/POS copy(ies) over TCP.`,
      });
      const ts = nowIso();
      if (isReprint) {
        db.prepare("UPDATE orders SET print_status = 'printed', updated_at = ? WHERE id = ?").run(
          ts,
          orderId
        );
      } else {
        db.prepare(
          "UPDATE orders SET status = 'completed', print_status = 'printed', completed_at = COALESCE(completed_at, ?), updated_at = ? WHERE id = ?"
        ).run(ts, ts, orderId);
        // Commit reserved stock deduction atomically (idempotent — never double-deducts!)
        commitOrderStockDeduction(orderId, 'Printer Service (Network)');
      }
      return {
        success: true,
        attempt,
        order: getOrderById(orderId)!,
        message: isReprint
          ? `Reprint sent to ${label}. No duplicate sale was created.`
          : `Order ${order.orderNumber} sent to ${label}.`,
        confirmationNote:
          'Receipt data transmitted over TCP. Check physical paper output on the printer.',
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Network print failed.';
      const attempt = recordPrintAttempt({
        orderId,
        attemptType,
        printerName: label,
        paperWidth: settings.paperWidth,
        status: 'failed',
        confirmationLevel: 'failed',
        errorMessage: errMsg,
      });
      db.prepare("UPDATE orders SET print_status = ?, updated_at = ? WHERE id = ?").run(
        isReprint ? order.printStatus : 'failed',
        nowIso(),
        orderId
      );
      return {
        success: false,
        attempt,
        order: getOrderById(orderId)!,
        message: `Print failed: ${errMsg}`,
        confirmationNote: 'Order is preserved and NOT marked as completed.',
      };
    }
  }

  // Primary: Windows Installed Driver printing
  if (!settings.printerName) {
    const attempt = recordPrintAttempt({
      orderId,
      attemptType,
      printerName: 'None Selected',
      paperWidth: settings.paperWidth,
      status: 'failed',
      confirmationLevel: 'failed',
      errorMessage: 'No Windows printer selected in Settings.',
    });
    db.prepare("UPDATE orders SET print_status = ?, updated_at = ? WHERE id = ?").run(
      isReprint ? order.printStatus : 'failed',
      nowIso(),
      orderId
    );
    return {
      success: false,
      attempt,
      order: getOrderById(orderId)!,
      message: 'No printer selected. Go to Settings → Printer Configuration to select a Windows printer.',
      confirmationNote: 'Order remains safely saved as pending/failed print.',
    };
  }

  const printers = await refreshPrinters(windowRef);
  const matched = printers.find((p) => p.name === settings.printerName);

  if (!matched || matched.isOffline) {
    const reason = !matched
      ? `Printer "${settings.printerName}" is disconnected or missing its Windows driver.`
      : `Printer "${settings.printerName}" is currently ${matched.statusText}.`;
    const attempt = recordPrintAttempt({
      orderId,
      attemptType,
      printerName: settings.printerName,
      paperWidth: settings.paperWidth,
      status: 'failed',
      confirmationLevel: 'failed',
      errorMessage: reason,
    });
    db.prepare("UPDATE orders SET print_status = ?, updated_at = ? WHERE id = ?").run(
      isReprint ? order.printStatus : 'failed',
      nowIso(),
      orderId
    );
    return {
      success: false,
      attempt,
      order: getOrderById(orderId)!,
      message: reason,
      confirmationNote:
        'Order is safely saved and NOT marked as a completed sale. Fix the printer connection and click Retry.',
    };
  }

  const html = buildReceiptHtml(order, business, settings.paperWidth, isReprint);
  const res = await printHtmlSilently(
    html,
    settings.printerName,
    settings.paperWidth,
    settings.copies
  );

  if (!res.success) {
    const errMsg = res.failureReason || 'Windows print driver failed to accept the receipt job.';
    const attempt = recordPrintAttempt({
      orderId,
      attemptType,
      printerName: settings.printerName,
      paperWidth: settings.paperWidth,
      status: 'failed',
      confirmationLevel: 'failed',
      errorMessage: errMsg,
    });
    db.prepare("UPDATE orders SET print_status = ?, updated_at = ? WHERE id = ?").run(
      isReprint ? order.printStatus : 'failed',
      nowIso(),
      orderId
    );
    return {
      success: false,
      attempt,
      order: getOrderById(orderId)!,
      message: `Print failed: ${errMsg}`,
      confirmationNote:
        'Order was NOT deleted and NOT marked as completed. Use Retry Print once the printer is ready.',
    };
  }

  const attempt = recordPrintAttempt({
    orderId,
    attemptType,
    printerName: settings.printerName,
    paperWidth: settings.paperWidth,
    status: 'submitted',
    confirmationLevel: 'spooler_submitted',
    details: `Submitted ${settings.copies} copy(ies) to Windows print spooler (${settings.paperWidth}).`,
  });

  const ts = nowIso();
  if (isReprint) {
    // CRITICAL: Reprinting never creates a new sale or alters original completion timestamp.
    db.prepare("UPDATE orders SET print_status = 'printed', updated_at = ? WHERE id = ?").run(
      ts,
      orderId
    );
  } else {
    db.prepare(
      "UPDATE orders SET status = 'completed', print_status = 'printed', completed_at = COALESCE(completed_at, ?), updated_at = ? WHERE id = ?"
    ).run(ts, ts, orderId);
    // Commit reserved stock deduction atomically (idempotent — never double-deducts!)
    commitOrderStockDeduction(orderId, 'Printer Service (Windows Driver)');
  }

  return {
    success: true,
    attempt,
    order: getOrderById(orderId)!,
    message: isReprint
      ? `Reprint submitted to "${matched.displayName}" (no duplicate sale created).`
      : `Receipt for ${order.orderNumber} submitted to "${matched.displayName}".`,
    confirmationNote:
      'Job submission confirmed by Windows print spooler. Physical paper output cannot be verified directly by Windows.',
  };
}

export function printOrder(orderId: string, windowRef: BrowserWindow | null): Promise<PrintResult> {
  return executeOrderPrint(orderId, 'initial', windowRef);
}

export function retryPrint(orderId: string, windowRef: BrowserWindow | null): Promise<PrintResult> {
  return executeOrderPrint(orderId, 'retry', windowRef);
}

export function reprintOrder(orderId: string, windowRef: BrowserWindow | null): Promise<PrintResult> {
  return executeOrderPrint(orderId, 'reprint', windowRef);
}
