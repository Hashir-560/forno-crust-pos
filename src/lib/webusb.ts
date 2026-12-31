import type { BusinessSettings, OrderRecord, PaperWidth } from '../types';

// Minimal WebUSB types for clean strict TypeScript compilation without extra @types package
interface USBEndpointLike {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: 'bulk' | 'interrupt' | 'isochronous';
}

interface USBAlternateInterfaceLike {
  interfaceClass: number;
  endpoints: USBEndpointLike[];
}

interface USBInterfaceLike {
  interfaceNumber: number;
  alternate: USBAlternateInterfaceLike;
  alternates: USBAlternateInterfaceLike[];
}

interface USBConfigurationLike {
  configurationValue: number;
  interfaces: USBInterfaceLike[];
}

export interface USBDeviceLike {
  vendorId: number;
  productId: number;
  productName?: string;
  manufacturerName?: string;
  opened: boolean;
  configuration: USBConfigurationLike | null;
  open: () => Promise<void>;
  close: () => Promise<void>;
  selectConfiguration: (configurationValue: number) => Promise<void>;
  claimInterface: (interfaceNumber: number) => Promise<void>;
  transferOut: (endpointNumber: number, data: BufferSource) => Promise<{ status: string }>;
}

interface NavigatorWithUSB extends Navigator {
  usb?: {
    getDevices: () => Promise<USBDeviceLike[]>;
    requestDevice: (opts: { filters: Array<Record<string, number>> }) => Promise<USBDeviceLike>;
    addEventListener: (type: 'connect' | 'disconnect', listener: (ev: { device: USBDeviceLike }) => void) => void;
    removeEventListener: (type: 'connect' | 'disconnect', listener: (ev: { device: USBDeviceLike }) => void) => void;
  };
}

let connectedDevice: USBDeviceLike | null = null;
let outEndpointNumber: number | null = null;

export function isWebUsbSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean((navigator as NavigatorWithUSB).usb);
}

export function getConnectedUsbDeviceName(): string | null {
  if (!connectedDevice) return null;
  const label = [connectedDevice.manufacturerName, connectedDevice.productName]
    .filter(Boolean)
    .join(' ')
    .trim();
  return label || `USB Printer (${connectedDevice.vendorId.toString(16)}:${connectedDevice.productId.toString(16)})`;
}

export async function getAuthorizedUsbDevices(): Promise<USBDeviceLike[]> {
  const usb = (navigator as NavigatorWithUSB).usb;
  if (!usb) return [];
  try {
    return await usb.getDevices();
  } catch {
    return [];
  }
}

export async function openUsbPrinter(device: USBDeviceLike): Promise<{
  deviceName: string;
  endpoint: number;
}> {
  if (!device.opened) {
    await device.open();
  }
  if (!device.configuration) {
    await device.selectConfiguration(1);
  }
  const interfaces = device.configuration?.interfaces ?? [];
  let chosenInterface: USBInterfaceLike | null = null;
  let chosenEndpoint: number | null = null;

  for (const iface of interfaces) {
    const outEp = iface.alternate.endpoints.find((e) => e.direction === 'out');
    if (outEp) {
      chosenInterface = iface;
      chosenEndpoint = outEp.endpointNumber;
      break;
    }
  }

  if (!chosenInterface || chosenEndpoint === null) {
    throw new Error('Selected USB device does not expose a writable printer output endpoint.');
  }

  await device.claimInterface(chosenInterface.interfaceNumber);
  connectedDevice = device;
  outEndpointNumber = chosenEndpoint;

  return {
    deviceName: getConnectedUsbDeviceName() ?? 'USB Thermal Printer',
    endpoint: chosenEndpoint,
  };
}

export async function requestAndConnectUsbPrinter(): Promise<{
  deviceName: string;
  endpoint: number;
}> {
  const usb = (navigator as NavigatorWithUSB).usb;
  if (!usb) {
    throw new Error(
      'WebUSB is not available in this browser. Use Google Chrome or Microsoft Edge over HTTPS/localhost, or switch to Browser Printing.'
    );
  }

  // Broad filters cover standard USB printer class (7) plus empty fallback for vendor-specific POS printers
  const device = await usb.requestDevice({ filters: [] });
  return openUsbPrinter(device);
}

export async function sendEscPosBytesViaUsb(data: Uint8Array): Promise<void> {
  if (!connectedDevice || outEndpointNumber === null) {
    const devices = await getAuthorizedUsbDevices();
    if (devices.length === 0) {
      throw new Error('No USB thermal printer is connected. Click "Connect USB Printer" first.');
    }
    await openUsbPrinter(devices[0]);
  }
  const res = await connectedDevice!.transferOut(outEndpointNumber!, data as unknown as BufferSource);
  if (res.status !== 'ok') {
    throw new Error(`USB printer transfer returned status: ${res.status}`);
  }
}

export function onUsbDeviceChange(cb: () => void): () => void {
  const usb = (navigator as NavigatorWithUSB).usb;
  if (!usb) return () => {};
  const handler = () => cb();
  usb.addEventListener('connect', handler);
  usb.addEventListener('disconnect', handler);
  return () => {
    usb.removeEventListener('connect', handler);
    usb.removeEventListener('disconnect', handler);
  };
}

function asciiBytes(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    out.push(code <= 0x7f ? code : 0x3f);
  }
  return out;
}

function formatCur(val: number, symbol: string): string {
  return `${symbol} ${Math.round(val).toLocaleString('en-US')}`;
}

export function buildEscPosReceiptBytes(
  order: OrderRecord,
  business: BusinessSettings,
  paperWidth: PaperWidth,
  isReprint: boolean
): Uint8Array {
  const cols = paperWidth === '58mm' ? 32 : 42;
  const line = '-'.repeat(cols);
  const symbol = business.currencySymbol || 'Rs.';
  const lr = (left: string, right: string) => {
    const gap = Math.max(1, cols - left.length - right.length);
    return `${left}${' '.repeat(gap)}${right}\n`;
  };

  const bytes: number[] = [];
  bytes.push(0x1b, 0x40); // Init
  bytes.push(0x1b, 0x61, 0x01); // Center
  bytes.push(0x1b, 0x45, 0x01, 0x1d, 0x21, 0x01); // Bold + tall
  bytes.push(...asciiBytes(`${business.name}\n`));
  bytes.push(0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00);
  if (business.address) bytes.push(...asciiBytes(`${business.address}\n`));
  if (business.phone) bytes.push(...asciiBytes(`Tel: ${business.phone}\n`));
  if (isReprint) bytes.push(...asciiBytes('*** DUPLICATE / REPRINT ***\n'));
  bytes.push(...asciiBytes(`${line}\n`));

  bytes.push(0x1b, 0x61, 0x00); // Left
  bytes.push(...asciiBytes(lr('Order #:', order.orderNumber)));
  bytes.push(...asciiBytes(lr('Date:', new Date(order.createdAt).toLocaleString('en-GB'))));
  bytes.push(...asciiBytes(lr('Type:', order.orderType === 'whatsapp' ? 'WHATSAPP' : 'WALK-IN')));
  if (order.customerName && order.customerName !== 'Counter Customer') {
    bytes.push(...asciiBytes(`Customer: ${order.customerName}\n`));
  }
  if (order.customerPhone) bytes.push(...asciiBytes(`Phone: ${order.customerPhone}\n`));
  if (order.deliveryAddress) bytes.push(...asciiBytes(`Address: ${order.deliveryAddress}\n`));
  bytes.push(...asciiBytes(`${line}\n`));

  // Strictly NO internal cost or profit on customer receipt
  for (const item of order.items) {
    bytes.push(...asciiBytes(`${item.nameSnapshot}\n`));
    bytes.push(
      ...asciiBytes(
        lr(`  ${item.quantity} x ${formatCur(item.unitPriceSnapshot, symbol)}`, formatCur(item.lineTotal, symbol))
      )
    );
    for (const a of item.addons ?? []) {
      bytes.push(
        ...asciiBytes(
          lr(`  + ${a.quantity}x ${a.nameSnapshot}`, formatCur(a.lineTotal, symbol))
        )
      );
    }
  }
  bytes.push(...asciiBytes(`${line}\n`));
  bytes.push(...asciiBytes(lr('Subtotal', formatCur(order.subtotal, symbol))));
  if (order.addonsTotal > 0) {
    bytes.push(...asciiBytes(lr('Add-ons', formatCur(order.addonsTotal, symbol))));
  }
  if (order.discount > 0) {
    bytes.push(...asciiBytes(lr('Discount', `- ${formatCur(order.discount, symbol)}`)));
  }
  if (order.deliveryCharge > 0) {
    bytes.push(...asciiBytes(lr('Delivery', formatCur(order.deliveryCharge, symbol))));
  }
  bytes.push(0x1b, 0x45, 0x01);
  bytes.push(...asciiBytes(lr('GRAND TOTAL', formatCur(order.total, symbol))));
  bytes.push(0x1b, 0x45, 0x00);

  if (order.notes) bytes.push(...asciiBytes(`${line}\nNotes: ${order.notes}\n`));
  bytes.push(...asciiBytes(`${line}\n`));
  bytes.push(0x1b, 0x61, 0x01);
  bytes.push(...asciiBytes(`${business.receiptFooter || 'Thank you!'}\n\n\n`));
  bytes.push(0x1d, 0x56, 0x42, 0x00); // Partial cut

  return new Uint8Array(bytes);
}

export function buildEscPosTestBytes(business: BusinessSettings, paperWidth: PaperWidth): Uint8Array {
  const bytes: number[] = [];
  bytes.push(0x1b, 0x40, 0x1b, 0x61, 0x01);
  bytes.push(...asciiBytes(`${business.name}\nPRINTER TEST RECEIPT\n`));
  bytes.push(...asciiBytes(`Mode: Direct WebUSB (${paperWidth})\n`));
  bytes.push(...asciiBytes(`${new Date().toLocaleString('en-GB')}\n`));
  bytes.push(...asciiBytes('Test complete.\n\n\n'));
  bytes.push(0x1d, 0x56, 0x42, 0x00);
  return new Uint8Array(bytes);
}

export function printReceiptViaBrowserDialog(
  order: OrderRecord,
  business: BusinessSettings,
  paperWidth: PaperWidth,
  isReprint: boolean
): void {
  const symbol = business.currencySymbol || 'Rs.';
  const widthMm = paperWidth === '58mm' ? 54 : 74;
  const esc = (s: string) =>
    String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const rows = order.items
    .map((i) => {
      const addonRows = (i.addons ?? [])
        .map(
          (a) =>
            `<tr style="font-size:0.88em;color:#222;"><td style="padding:1px 0 1px 8px;">+ ${a.quantity}× ${esc(a.nameSnapshot)}</td><td style="padding:1px 0;text-align:right;white-space:nowrap;">${formatCur(a.lineTotal, symbol)}</td></tr>`
        )
        .join('');
      return `
      <tr>
        <td style="padding:3px 0;vertical-align:top;">
          <div style="font-weight:600;">${esc(i.nameSnapshot)}</div>
          <div style="font-size:0.9em;color:#333;">${i.quantity} × ${formatCur(i.unitPriceSnapshot, symbol)}</div>
        </td>
        <td style="padding:3px 0;text-align:right;vertical-align:top;white-space:nowrap;font-weight:600;">${formatCur(i.lineTotal, symbol)}</td>
      </tr>${addonRows}`;
    })
    .join('');

  const html = `<!doctype html>
<html><head><meta charset="utf-8" /><title>${esc(order.orderNumber)}</title>
<style>
  @page { margin: 2mm; size: ${paperWidth} auto; }
  body { font-family: Consolas, "Courier New", monospace; width: ${widthMm}mm; margin: 0 auto; padding: 2mm 1mm 6mm 1mm; color: #000; background: #fff; font-size: ${paperWidth === '58mm' ? '10px' : '11.5px'}; line-height: 1.35; }
  .center { text-align: center; }
  .divider { border-top: 1px dashed #000; margin: 5px 0; }
  .solid { border-top: 1.5px solid #000; margin: 5px 0; }
  .row { display: flex; justify-content: space-between; gap: 6px; }
  table { width: 100%; border-collapse: collapse; }
</style></head>
<body>
  <div class="center">
    <div style="font-size:1.3em;font-weight:700;">${esc(business.name)}</div>
    ${business.address ? `<div>${esc(business.address)}</div>` : ''}
    ${business.phone ? `<div>Tel: ${esc(business.phone)}</div>` : ''}
    ${isReprint ? '<div style="border:1px solid #000;display:inline-block;padding:1px 5px;margin-top:4px;font-weight:700;">REPRINT</div>' : ''}
  </div>
  <div class="divider"></div>
  <div class="row"><span>Order #:</span><strong>${esc(order.orderNumber)}</strong></div>
  <div class="row"><span>Date:</span><span>${esc(new Date(order.createdAt).toLocaleString('en-GB'))}</span></div>
  <div class="row"><span>Type:</span><strong>${order.orderType === 'whatsapp' ? 'WHATSAPP' : 'WALK-IN'}</strong></div>
  ${order.customerName && order.customerName !== 'Counter Customer' ? `<div class="divider"></div><div class="row"><span>Customer:</span><strong>${esc(order.customerName)}</strong></div>` : ''}
  ${order.customerPhone ? `<div class="row"><span>Phone:</span><span>${esc(order.customerPhone)}</span></div>` : ''}
  ${order.deliveryAddress ? `<div><strong>Address:</strong> ${esc(order.deliveryAddress)}</div>` : ''}
  <div class="solid"></div>
  <table>${rows}</table>
  <div class="divider"></div>
  <div class="row"><span>Subtotal</span><span>${formatCur(order.subtotal, symbol)}</span></div>
  ${order.addonsTotal > 0 ? `<div class="row"><span>Add-ons / Extras</span><span>${formatCur(order.addonsTotal, symbol)}</span></div>` : ''}
  ${order.discount > 0 ? `<div class="row"><span>Discount</span><span>- ${formatCur(order.discount, symbol)}</span></div>` : ''}
  ${order.deliveryCharge > 0 ? `<div class="row"><span>Delivery</span><span>${formatCur(order.deliveryCharge, symbol)}</span></div>` : ''}
  <div class="solid"></div>
  <div class="row" style="font-size:1.18em;font-weight:700;"><span>GRAND TOTAL</span><span>${formatCur(order.total, symbol)}</span></div>
  ${order.notes ? `<div class="divider"></div><div><strong>Notes:</strong> ${esc(order.notes)}</div>` : ''}
  <div class="divider"></div>
  <div class="center" style="margin-top:6px;">${esc(business.receiptFooter || 'Thank you!')}</div>
</body></html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    throw new Error('Could not open browser print frame.');
  }
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }, 1500);
  }, 150);
}
