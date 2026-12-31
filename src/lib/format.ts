import type { OrderType, PrintStatus } from '../types';

export function formatMoney(amount: number, symbol = 'Rs.'): string {
  const val = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${symbol} ${val.toLocaleString('en-US')}`;
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatDateShort(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function orderTypeLabel(type: OrderType): string {
  if (type === 'whatsapp') return 'WhatsApp';
  return 'Walk-in';
}

export function inventoryStatusMeta(status: string): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'deducted':
      return { label: 'Stock Deducted', className: 'badge-success' };
    case 'reserved':
      return { label: 'Stock Reserved', className: 'badge-warning' };
    case 'released':
      return { label: 'Reservation Released', className: 'badge-neutral' };
    case 'reversed':
      return { label: 'Stock Reversed', className: 'badge-neutral' };
    default:
      return { label: 'No Recipe', className: 'badge-neutral' };
  }
}

export function printStatusMeta(status: PrintStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'printed':
      return {
        label: 'Printed',
        className: 'badge-success',
      };
    case 'printing':
      return {
        label: 'Printing...',
        className: 'badge-neutral',
      };
    case 'failed':
      return {
        label: 'Unconfirmed • Print Failed',
        className: 'badge-error',
      };
    default:
      return {
        label: 'Unconfirmed • Not Printed',
        className: 'badge-warning',
      };
  }
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'AD';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}
