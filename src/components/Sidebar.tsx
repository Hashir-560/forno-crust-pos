import {
  Home,
  UtensilsCrossed,
  Tag,
  Boxes,
  PhoneCall,
  ReceiptText,
  Settings,
  Printer,
  Lock,
  LogOut,
  Pizza,
} from 'lucide-react';
import type { NavSection, PrinterSettings, SystemPrinter, UserProfile } from '../types';
import { getInitials } from '../lib/format';

interface SidebarProps {
  activeSection: NavSection;
  onNavigate: (section: NavSection) => void;
  businessName: string;
  user: UserProfile;
  printerSettings: PrinterSettings | null;
  printers: SystemPrinter[];
  pendingOrderCount: number;
  onLock: () => void;
  onLogout: () => void;
}

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof Home }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'products', label: 'Normal Products', icon: UtensilsCrossed },
  { id: 'deals', label: 'Deals', icon: Tag },
  { id: 'inventory', label: 'Inventory', icon: Boxes },
  { id: 'whatsapp', label: 'WhatsApp Orders', icon: PhoneCall },
  { id: 'reports', label: 'Orders & Reports', icon: ReceiptText },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function Sidebar({
  activeSection,
  onNavigate,
  businessName,
  user,
  printerSettings,
  printers,
  pendingOrderCount,
  onLock,
  onLogout,
}: SidebarProps) {
  // Truthful printer status (never pretend connected!)
  const matchedPrinter =
    printerSettings?.connectionType === 'windows_driver' && printerSettings.printerName
      ? printers.find((p) => p.name === printerSettings.printerName)
      : undefined;

  let printerLabel = 'No Printer Selected';
  let printerSub = 'Configure in Settings';
  let dotColor = '#A1A1AA';

  if (printerSettings?.connectionType === 'browser_print') {
    printerLabel = 'Browser Printing';
    printerSub = `${printerSettings.paperWidth} • OS Print Dialog`;
    dotColor = '#60A5FA';
  } else if (printerSettings?.connectionType === 'webusb') {
    if (printerSettings.printerName && printerSettings.printerName !== 'Browser Printing') {
      printerLabel = printerSettings.printerName;
      printerSub = `${printerSettings.paperWidth} • Direct WebUSB`;
      dotColor = '#4ADE80';
    } else {
      printerLabel = 'WebUSB Printer';
      printerSub = 'Click to connect USB';
      dotColor = '#FCD34D';
    }
  } else if (printerSettings?.connectionType === 'network_escpos') {
    if (printerSettings.tcpHost) {
      printerLabel = `${printerSettings.tcpHost}:${printerSettings.tcpPort}`;
      printerSub = `${printerSettings.paperWidth} • Network ESC/POS`;
      dotColor = '#FCD34D';
    } else {
      printerLabel = 'Network Printer';
      printerSub = 'IP not configured';
      dotColor = '#F87171';
    }
  } else if (printerSettings?.printerName) {
    if (matchedPrinter && !matchedPrinter.isOffline) {
      printerLabel = matchedPrinter.displayName;
      printerSub = `${printerSettings.paperWidth} • ${matchedPrinter.statusText}`;
      dotColor = '#4ADE80';
    } else if (matchedPrinter && matchedPrinter.isOffline) {
      printerLabel = matchedPrinter.displayName;
      printerSub = `${matchedPrinter.statusText} • Check USB`;
      dotColor = '#F87171';
    } else {
      printerLabel = printerSettings.printerName;
      printerSub = 'Driver not detected';
      dotColor = '#F87171';
    }
  }

  return (
    <aside
      className="h-full flex flex-col shrink-0 border-r select-none w-[72px] lg:w-[238px] transition-all duration-200"
      style={{
        backgroundColor: 'var(--bg-sidebar)',
        borderColor: 'var(--border-color)',
      }}
    >
      {/* Brand */}
      <div className="px-3 lg:px-4 h-16 flex items-center gap-3 border-b" style={{ borderColor: 'var(--border-color)' }}>
        <div
          className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 mx-auto lg:mx-0"
          style={{ backgroundColor: 'var(--accent-bg)', color: 'var(--accent-text)' }}
        >
          <Pizza className="w-5 h-5" />
        </div>
        <div className="hidden lg:block min-w-0">
          <div className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
            {businessName}
          </div>
          <div className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>
            Counter POS
          </div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 p-2.5 lg:p-3 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              title={item.label}
              className="w-full flex items-center justify-center lg:justify-between gap-2.5 px-2.5 lg:px-3 py-2.5 rounded-[9px] text-sm font-medium cursor-pointer transition-all duration-150"
              style={{
                backgroundColor: active ? 'var(--accent-bg)' : 'transparent',
                color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
              }}
              onMouseEnter={(e) => {
                if (!active) {
                  e.currentTarget.style.backgroundColor = 'var(--hover-tint)';
                  e.currentTarget.style.color = 'var(--text-primary)';
                }
              }}
              onMouseLeave={(e) => {
                if (!active) {
                  e.currentTarget.style.backgroundColor = 'transparent';
                  e.currentTarget.style.color = 'var(--text-secondary)';
                }
              }}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className="w-[18px] h-[18px] shrink-0" />
                <span className="hidden lg:inline truncate">{item.label}</span>
              </span>
              {item.id === 'reports' && pendingOrderCount > 0 && (
                <span
                  className="hidden lg:inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-semibold tabular-nums"
                  style={{
                    backgroundColor: active ? 'var(--bg-surface)' : 'var(--warning-bg)',
                    color: active ? 'var(--text-primary)' : 'var(--warning-text)',
                  }}
                >
                  {pendingOrderCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom Printer Status & Profile */}
      <div className="p-2.5 lg:p-3 space-y-2 border-t" style={{ borderColor: 'var(--border-color)' }}>
        <button
          type="button"
          onClick={() => onNavigate('settings')}
          title={`${printerLabel} — ${printerSub}`}
          className="w-full flex items-center justify-center lg:justify-between gap-2.5 p-2.5 rounded-[10px] border cursor-pointer transition-colors duration-150 text-left"
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-color)',
          }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: dotColor }}
            />
            <div className="hidden lg:block min-w-0">
              <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                {printerLabel}
              </div>
              <div className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>
                {printerSub}
              </div>
            </div>
          </div>
          <Printer className="hidden lg:block w-4 h-4 shrink-0" style={{ color: 'var(--text-secondary)' }} />
        </button>

        <div className="flex items-center justify-center lg:justify-between gap-2 px-1 pt-1">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold shrink-0"
              style={{
                backgroundColor: 'var(--bg-surface)',
                color: 'var(--text-primary)',
                border: '1px solid var(--border-color)',
              }}
            >
              {getInitials(user.name)}
            </div>
            <div className="hidden lg:block min-w-0">
              <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                {user.name}
              </div>
              <div className="text-[11px] capitalize truncate" style={{ color: 'var(--text-secondary)' }}>
                {user.role} • Local
              </div>
            </div>
          </div>

          <div className="hidden lg:flex items-center gap-0.5">
            <button
              type="button"
              onClick={onLock}
              className="p-1.5 rounded-lg cursor-pointer hover:opacity-80"
              style={{ color: 'var(--text-secondary)' }}
              title="Lock Session"
              aria-label="Lock Session"
            >
              <Lock className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="p-1.5 rounded-lg cursor-pointer hover:opacity-80"
              style={{ color: 'var(--text-secondary)' }}
              title="Logout"
              aria-label="Logout"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
