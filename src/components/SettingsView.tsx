import { useEffect, useState, type FormEvent } from 'react';
import {
  Printer,
  RefreshCw,
  Store,
  ShieldCheck,
  Palette,
  Database,
  Save,
  Loader2,
  FolderOpen,
  Download,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Lock,
  LogOut,
  UtensilsCrossed,
  Tag,
  ImagePlus,
} from 'lucide-react';
import type {
  AuthStatus,
  BackupInfo,
  BusinessSettings,
  DatabaseHealth,
  PaperWidth,
  PrintAttempt,
  PrinterConnectionType,
  PrinterSettings,
  SystemPrinter,
  ThemeMode,
} from '../types';
import { formatBytes, formatDateTime } from '../lib/format';
import { getPosApi, isElectronRuntime, unwrap } from '../lib/posApi';
import { isWebUsbSupported, requestAndConnectUsbPrinter } from '../lib/webusb';

type SettingsTab = 'printer' | 'business' | 'account' | 'appearance' | 'backup';

interface SettingsViewProps {
  authStatus: AuthStatus;
  business: BusinessSettings;
  theme: ThemeMode;
  printers: SystemPrinter[];
  printerSettings: PrinterSettings;
  onAuthChange: (next: AuthStatus) => void;
  onBusinessChange: (next: BusinessSettings) => void;
  onThemeChange: (next: ThemeMode) => void;
  onPrintersChange: (list: SystemPrinter[]) => void;
  onPrinterSettingsChange: (next: PrinterSettings) => void;
  onOpenManageProducts: () => void;
  onOpenManageDeals: () => void;
  onNotify: (type: 'success' | 'error' | 'warning' | 'info', title: string, description?: string) => void;
}

export function SettingsView({
  authStatus,
  business,
  theme,
  printers,
  printerSettings,
  onAuthChange,
  onBusinessChange,
  onThemeChange,
  onPrintersChange,
  onPrinterSettingsChange,
  onOpenManageProducts,
  onOpenManageDeals,
  onNotify,
}: SettingsViewProps) {
  const [tab, setTab] = useState<SettingsTab>('printer');

  // Printer draft state
  const [pName, setPName] = useState(printerSettings.printerName);
  const [pConn, setPConn] = useState<PrinterConnectionType>(printerSettings.connectionType);
  const [pWidth, setPWidth] = useState<PaperWidth>(printerSettings.paperWidth);
  const [pHost, setPHost] = useState(printerSettings.tcpHost);
  const [pPort, setPPort] = useState(String(printerSettings.tcpPort));
  const [pCopies, setPCopies] = useState(String(printerSettings.copies));
  const [pAutoPrint, setPAutoPrint] = useState(printerSettings.autoPrintOnOrder);
  const [pDrawer, setPDrawer] = useState(printerSettings.cashDrawerEnabled);
  const [connectingUsb, setConnectingUsb] = useState(false);
  const [refreshingPrinters, setRefreshingPrinters] = useState(false);
  const electronMode = isElectronRuntime();
  const webUsbOk = isWebUsbSupported();
  const [savingPrinter, setSavingPrinter] = useState(false);
  const [testingPrint, setTestingPrint] = useState(false);
  const [recentAttempts, setRecentAttempts] = useState<PrintAttempt[]>([]);

  // Business draft state
  const [bName, setBName] = useState(business.name);
  const [bAddress, setBAddress] = useState(business.address);
  const [bPhone, setBPhone] = useState(business.phone);
  const [bFooter, setBFooter] = useState(business.receiptFooter);
  const [bCurrency, setBCurrency] = useState(business.currencySymbol);
  const [bLogo, setBLogo] = useState<string | null>(business.logoDataUrl);
  const [bHideCost, setBHideCost] = useState(business.cashierHideCost);
  const [bAllowNeg, setBAllowNeg] = useState(business.allowNegativeStockOverride);
  const [savingBiz, setSavingBiz] = useState(false);

  // Account forms
  const [newEmail, setNewEmail] = useState('');
  const [emailCurrPass, setEmailCurrPass] = useState('');
  const [pwCurrent, setPwCurrent] = useState('');
  const [pwNew, setPwNew] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [trCurrPass, setTrCurrPass] = useState('');
  const [trName, setTrName] = useState('');
  const [trEmail, setTrEmail] = useState('');
  const [trPass, setTrPass] = useState('');
  const [trConfirm, setTrConfirm] = useState('');
  const [accountBusy, setAccountBusy] = useState(false);

  // Backup state
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [health, setHealth] = useState<DatabaseHealth | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);

  useEffect(() => {
    setPName(printerSettings.printerName);
    setPConn(printerSettings.connectionType);
    setPWidth(printerSettings.paperWidth);
    setPHost(printerSettings.tcpHost);
    setPPort(String(printerSettings.tcpPort));
    setPCopies(String(printerSettings.copies));
    setPAutoPrint(printerSettings.autoPrintOnOrder);
    setPDrawer(printerSettings.cashDrawerEnabled);
  }, [printerSettings]);

  const loadAttempts = async () => {
    try {
      const list = await unwrap(getPosApi().printer.getPrintAttempts(null));
      setRecentAttempts(list.slice(0, 15));
    } catch {
      // ignore
    }
  };

  const loadBackupData = async () => {
    try {
      const api = getPosApi();
      const [list, h] = await Promise.all([
        unwrap(api.backup.list()),
        unwrap(api.backup.health()),
      ]);
      setBackups(list);
      setHealth(h);
    } catch (err) {
      onNotify('error', 'Failed to load backup details', err instanceof Error ? err.message : undefined);
    }
  };

  useEffect(() => {
    if (tab === 'printer') loadAttempts();
    if (tab === 'backup') loadBackupData();
  }, [tab]);

  const handleRefreshPrinters = async () => {
    try {
      setRefreshingPrinters(true);
      const list = await unwrap(getPosApi().printer.refreshPrinters());
      onPrintersChange(list);
      onNotify('info', 'Printers refreshed', `Detected ${list.length} installed Windows printer(s).`);
    } catch (err) {
      onNotify('error', 'Printer refresh failed', err instanceof Error ? err.message : undefined);
    } finally {
      setRefreshingPrinters(false);
    }
  };

  const handleSavePrinter = async () => {
    try {
      setSavingPrinter(true);
      const saved = await unwrap(
        getPosApi().printer.savePrinterSettings({
          printerName: pName,
          connectionType: pConn,
          paperWidth: pWidth,
          tcpHost: pHost.trim(),
          tcpPort: Number(pPort) || 9100,
          copies: Number(pCopies) || 1,
          autoPrintOnOrder: pAutoPrint,
          cashDrawerEnabled: pDrawer,
        })
      );
      onPrinterSettingsChange(saved);
      onNotify('success', 'Printer settings saved', 'Configuration persisted locally.');
    } catch (err) {
      onNotify('error', 'Invalid printer settings', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingPrinter(false);
    }
  };

  const handleOneClickConnect = async (printer: SystemPrinter) => {
    try {
      setPConn('windows_driver');
      setPName(printer.name);
      const saved = await unwrap(
        getPosApi().printer.savePrinterSettings({
          printerName: printer.name,
          connectionType: 'windows_driver',
          paperWidth: pWidth,
          copies: Number(pCopies) || 1,
          autoPrintOnOrder: pAutoPrint,
          cashDrawerEnabled: pDrawer,
        })
      );
      onPrinterSettingsChange(saved);
      onNotify(
        'success',
        `Connected to ${printer.displayName}`,
        `Driver: ${printer.driverName || 'Windows Standard'} • Status: ${printer.statusText}`
      );
    } catch (err) {
      onNotify('error', 'Could not connect printer', err instanceof Error ? err.message : undefined);
    }
  };

  const handleConnectWebUsb = async () => {
    try {
      setConnectingUsb(true);
      const info = await requestAndConnectUsbPrinter();
      setPConn('webusb');
      setPName(info.deviceName);
      const saved = await unwrap(
        getPosApi().printer.savePrinterSettings({
          printerName: info.deviceName,
          connectionType: 'webusb',
          paperWidth: pWidth,
          copies: Number(pCopies) || 1,
          autoPrintOnOrder: pAutoPrint,
          cashDrawerEnabled: pDrawer,
        })
      );
      onPrinterSettingsChange(saved);
      onNotify('success', `USB Printer Connected: ${info.deviceName}`, 'Ready for direct ESC/POS printing in Chrome/Edge.');
    } catch (err) {
      onNotify('warning', 'USB connection cancelled or failed', err instanceof Error ? err.message : undefined);
    } finally {
      setConnectingUsb(false);
    }
  };

  const handleTestPrint = async () => {
    try {
      setTestingPrint(true);
      // Save current selection first so test uses what the user sees
      const saved = await unwrap(
        getPosApi().printer.savePrinterSettings({
          printerName: pName,
          connectionType: pConn,
          paperWidth: pWidth,
          tcpHost: pHost.trim(),
          tcpPort: Number(pPort) || 9100,
          copies: Number(pCopies) || 1,
          autoPrintOnOrder: pAutoPrint,
          cashDrawerEnabled: pDrawer,
        })
      );
      onPrinterSettingsChange(saved);

      const res = await unwrap(getPosApi().printer.testPrint());
      if (res.success) {
        onNotify('success', res.message, res.confirmationNote);
      } else {
        onNotify('warning', res.message, res.confirmationNote);
      }
      await loadAttempts();
    } catch (err) {
      onNotify('error', 'Test print failed', err instanceof Error ? err.message : undefined);
    } finally {
      setTestingPrint(false);
    }
  };

  const handleSaveBusiness = async (e: FormEvent) => {
    e.preventDefault();
    try {
      setSavingBiz(true);
      const saved = await unwrap(
        getPosApi().settings.saveBusiness({
          name: bName,
          address: bAddress,
          phone: bPhone,
          receiptFooter: bFooter,
          currencySymbol: bCurrency,
          logoDataUrl: bLogo,
          cashierHideCost: bHideCost,
          allowNegativeStockOverride: bAllowNeg,
        })
      );
      onBusinessChange(saved);
      onNotify('success', 'Business profile saved', 'Receipts and headers updated.');
    } catch (err) {
      onNotify('error', 'Could not save business settings', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingBiz(false);
    }
  };

  const handlePickLogo = async () => {
    try {
      const dataUrl = await unwrap(getPosApi().settings.pickImage());
      if (dataUrl) setBLogo(dataUrl);
    } catch (err) {
      onNotify('error', 'Logo pick failed', err instanceof Error ? err.message : undefined);
    }
  };

  const handleChangeEmail = async (e: FormEvent) => {
    e.preventDefault();
    try {
      setAccountBusy(true);
      const next = await unwrap(
        getPosApi().auth.changeEmail({ newEmail, currentPassword: emailCurrPass })
      );
      onAuthChange(next);
      setNewEmail('');
      setEmailCurrPass('');
      onNotify(
        'success',
        'Login email updated',
        'The old email can no longer sign in. All orders, products, and reports remain intact.'
      );
    } catch (err) {
      onNotify('error', 'Email update failed', err instanceof Error ? err.message : undefined);
    } finally {
      setAccountBusy(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    try {
      setAccountBusy(true);
      const next = await unwrap(
        getPosApi().auth.changePassword({
          currentPassword: pwCurrent,
          newPassword: pwNew,
          confirmPassword: pwConfirm,
        })
      );
      onAuthChange(next);
      setPwCurrent('');
      setPwNew('');
      setPwConfirm('');
      onNotify('success', 'Password updated', 'Use your new password next time you sign in.');
    } catch (err) {
      onNotify('error', 'Password update failed', err instanceof Error ? err.message : undefined);
    } finally {
      setAccountBusy(false);
    }
  };

  const handleTransferOwnership = async (e: FormEvent) => {
    e.preventDefault();
    try {
      setAccountBusy(true);
      const next = await unwrap(
        getPosApi().auth.transferOwnership({
          currentPassword: trCurrPass,
          newOwnerName: trName,
          newOwnerEmail: trEmail,
          newPassword: trPass,
          confirmPassword: trConfirm,
        })
      );
      onAuthChange(next);
      setTrCurrPass('');
      setTrName('');
      setTrEmail('');
      setTrPass('');
      setTrConfirm('');
      onNotify(
        'success',
        'Account ownership transferred',
        'Previous credentials and sessions have been invalidated. Local restaurant records remain preserved.'
      );
    } catch (err) {
      onNotify('error', 'Ownership transfer failed', err instanceof Error ? err.message : undefined);
    } finally {
      setAccountBusy(false);
    }
  };

  const handleCreateBackup = async () => {
    try {
      setBackupBusy(true);
      const info = await unwrap(getPosApi().backup.create());
      await loadBackupData();
      onNotify('success', 'Local backup created', info.fileName);
    } catch (err) {
      onNotify('error', 'Backup failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBackupBusy(false);
    }
  };

  const handleExportBackup = async () => {
    try {
      setBackupBusy(true);
      const res = await unwrap(getPosApi().backup.export());
      if (res.saved) {
        onNotify('success', 'Backup exported', `Saved to ${res.filePath}`);
      }
    } catch (err) {
      onNotify('error', 'Export failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreDialog = async () => {
    const ok = window.confirm(
      'Restoring a backup replaces the current local SQLite database. A safety backup will be created first and you will be asked to sign in again. Continue?'
    );
    if (!ok) return;
    try {
      setBackupBusy(true);
      const res = await unwrap(getPosApi().backup.restoreDialog());
      if (res.restored) {
        onNotify('success', 'Database restored', 'Please sign in with the restored account credentials.');
        const status = await unwrap(getPosApi().auth.status());
        onAuthChange(status);
      }
    } catch (err) {
      onNotify('error', 'Restore failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreFromList = async (backup: BackupInfo) => {
    const ok = window.confirm(
      `Restore "${backup.fileName}"? A safety backup of the current database will be created first.`
    );
    if (!ok) return;
    try {
      setBackupBusy(true);
      await unwrap(getPosApi().backup.restore(backup.fullPath));
      onNotify('success', 'Database restored', `Restored from ${backup.fileName}. Please sign in again.`);
      const status = await unwrap(getPosApi().auth.status());
      onAuthChange(status);
    } catch (err) {
      onNotify('error', 'Restore failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBackupBusy(false);
    }
  };

  const matchedPrinter = printers.find((p) => p.name === pName);

  const TABS: Array<{ id: SettingsTab; label: string; icon: typeof Printer }> = [
    { id: 'printer', label: 'Printer Configuration', icon: Printer },
    { id: 'business', label: 'Business Profile', icon: Store },
    { id: 'account', label: 'Account Management', icon: ShieldCheck },
    { id: 'appearance', label: 'Appearance', icon: Palette },
    { id: 'backup', label: 'Data & Backup', icon: Database },
  ];

  return (
    <div className="p-5 lg:p-6 max-w-6xl mx-auto animate-fade-in space-y-5">
      {/* Settings Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b pb-3" style={{ borderColor: 'var(--border-color)' }}>
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={tab === t.id ? 'btn-primary py-2 px-3 text-xs' : 'btn-secondary py-2 px-3 text-xs'}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
        <div className="ml-auto flex items-center gap-1.5">
          <button type="button" onClick={onOpenManageProducts} className="btn-ghost text-xs">
            <UtensilsCrossed className="w-3.5 h-3.5" />
            Manage Products
          </button>
          <button type="button" onClick={onOpenManageDeals} className="btn-ghost text-xs">
            <Tag className="w-3.5 h-3.5" />
            Manage Deals
          </button>
        </div>
      </div>

      {/* PRINTER CONFIGURATION TAB */}
      {tab === 'printer' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 pos-card p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Thermal Receipt Printer
                </h2>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  Primary mode uses the installed Windows printer driver via Electron. Optional Network ESC/POS is available for LAN printers.
                </p>
              </div>
              {pConn === 'windows_driver' ? (
                matchedPrinter && !matchedPrinter.isOffline ? (
                  <span className="badge-success">Driver Ready</span>
                ) : matchedPrinter && matchedPrinter.isOffline ? (
                  <span className="badge-error">{matchedPrinter.statusText}</span>
                ) : (
                  <span className="badge-neutral">No Printer Selected</span>
                )
              ) : pHost ? (
                <span className="badge-warning">Network Configured</span>
              ) : (
                <span className="badge-neutral">IP Required</span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  Connection Type
                </label>
                <select
                  className="pos-input"
                  value={pConn}
                  onChange={(e) => setPConn(e.target.value as PrinterConnectionType)}
                >
                  {electronMode ? (
                    <>
                      <option value="windows_driver">Windows Driver Printing (Primary / USB)</option>
                      <option value="network_escpos">Network ESC/POS (LAN TCP/IP)</option>
                    </>
                  ) : (
                    <>
                      <option value="browser_print">Browser Print Dialog (All Installed Printers)</option>
                      <option value="webusb">Direct WebUSB Thermal Printer (Chrome/Edge ESC/POS)</option>
                    </>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  Paper Width
                </label>
                <select
                  className="pos-input"
                  value={pWidth}
                  onChange={(e) => setPWidth(e.target.value as PaperWidth)}
                >
                  <option value="80mm">80mm Thermal Roll</option>
                  <option value="58mm">58mm Thermal Roll</option>
                </select>
              </div>
            </div>

            {pConn === 'windows_driver' ? (
              <div className="space-y-3">
                <div className="flex items-end gap-2">
                  <div className="flex-1 min-w-0">
                    <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                      Installed Windows Printer ({printers.length} detected)
                    </label>
                    <select
                      className="pos-input"
                      value={pName}
                      onChange={(e) => setPName(e.target.value)}
                    >
                      <option value="">-- Select a Windows printer --</option>
                      {printers.map((pr) => (
                        <option key={pr.name} value={pr.name}>
                          {pr.displayName} {pr.isDefault ? '(Default)' : ''} — {pr.statusText}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={handleRefreshPrinters}
                    disabled={refreshingPrinters}
                    className="btn-secondary py-2.5 px-3"
                  >
                    <RefreshCw className={`w-4 h-4 ${refreshingPrinters ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>

                {matchedPrinter && (
                  <div
                    className="p-3.5 rounded-xl border text-xs grid grid-cols-1 sm:grid-cols-3 gap-3"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}
                  >
                    <div>
                      <div style={{ color: 'var(--text-secondary)' }}>Availability</div>
                      <div
                        className="font-semibold mt-0.5"
                        style={{ color: matchedPrinter.isOffline ? 'var(--error-text)' : 'var(--success-text)' }}
                      >
                        {matchedPrinter.statusText}
                      </div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--text-secondary)' }}>Driver</div>
                      <div className="font-medium mt-0.5 truncate" style={{ color: 'var(--text-primary)' }}>
                        {matchedPrinter.driverName || 'Windows Standard'}
                      </div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--text-secondary)' }}>Port</div>
                      <div className="font-mono-num mt-0.5 truncate" style={{ color: 'var(--text-primary)' }}>
                        {matchedPrinter.portName || 'Local Port'}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : pConn === 'network_escpos' ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                    Printer IP Address / Hostname
                  </label>
                  <input
                    type="text"
                    className="pos-input font-mono-num"
                    placeholder="e.g. 192.168.1.200"
                    value={pHost}
                    onChange={(e) => setPHost(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                    TCP Port
                  </label>
                  <input
                    type="number"
                    className="pos-input font-mono-num"
                    placeholder="9100"
                    value={pPort}
                    onChange={(e) => setPPort(e.target.value)}
                  />
                </div>
              </div>
            ) : pConn === 'browser_print' ? (
              <div
                className="p-3.5 rounded-xl border text-xs leading-relaxed"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}
              >
                <strong style={{ color: 'var(--text-primary)' }}>Browser Printing Mode:</strong> Uses your computer&rsquo;s installed printer dialog formatted for <strong>{pWidth}</strong> thermal paper. For silent one-click printing without a dialog, connect a compatible printer using <strong>Direct WebUSB</strong> (Chrome/Edge) or launch the Windows Desktop app.
              </div>
            ) : null}

            {/* Auto-Detected USB / Installed Printers — 1-Click Connect */}
            {electronMode && printers.filter((pr) => pr.isAvailable).length > 0 && (
              <div className="p-3.5 rounded-xl border space-y-2.5" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}>
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Auto-Detected Printers ({printers.filter((pr) => pr.isAvailable).length} ready)
                  </div>
                  <button
                    type="button"
                    onClick={handleRefreshPrinters}
                    disabled={refreshingPrinters}
                    className="btn-ghost py-1 px-2 text-[11px]"
                  >
                    <RefreshCw className={`w-3 h-3 ${refreshingPrinters ? 'animate-spin' : ''}`} />
                    Scan USB
                  </button>
                </div>
                <div className="space-y-1.5">
                  {printers.map((pr) => {
                    const isSelected = pConn === 'windows_driver' && pName === pr.name;
                    return (
                      <div
                        key={pr.name}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs"
                        style={{ backgroundColor: 'var(--bg-card)', borderColor: isSelected ? 'var(--success-border)' : 'var(--border-color)' }}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                            <span>{pr.displayName}</span>
                            {pr.isThermalLikely && <span className="badge-success text-[10px]">Recommended</span>}
                            {pr.isUsb && <span className="badge-neutral text-[10px]">USB</span>}
                            {pr.driverInstalled === false && <span className="badge-error text-[10px]">Driver Missing</span>}
                          </div>
                          <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                            Driver: {pr.driverName || 'Unknown'} • Port: {pr.portName || 'Local'} • Status: {pr.statusText}
                          </div>
                        </div>
                        {isSelected ? (
                          <span className="badge-success">Connected</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleOneClickConnect(pr)}
                            className="btn-primary py-1.5 px-3 text-[11px]"
                          >
                            One-Click Connect
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* WebUSB 1-Click Connect for Browser / Vercel mode */}
            {!electronMode && pConn === 'webusb' && (
              <div className="p-4 rounded-xl border space-y-3" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}>
                <div className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  Connect a USB thermal printer directly in <strong style={{ color: 'var(--text-primary)' }}>Chrome or Edge</strong> (works on HTTPS Vercel deployments &amp; localhost) for instant one-click ESC/POS printing without popups.
                </div>
                <button
                  type="button"
                  disabled={connectingUsb || !webUsbOk}
                  onClick={handleConnectWebUsb}
                  className="btn-primary text-xs py-2 px-4"
                >
                  {connectingUsb ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" />}
                  {webUsbOk ? 'Auto-Detect & Connect USB Printer' : 'WebUSB Not Supported in This Browser'}
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              <div>
                <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  Receipt Copies
                </label>
                <input
                  type="number"
                  min="1"
                  max="5"
                  className="pos-input w-28 tabular-nums"
                  value={pCopies}
                  onChange={(e) => setPCopies(e.target.value)}
                />
              </div>
              <div className="space-y-2 mt-2 sm:mt-4">
                <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--text-primary)' }}>
                  <input
                    type="checkbox"
                    checked={pAutoPrint}
                    onChange={(e) => setPAutoPrint(e.target.checked)}
                    className="w-4 h-4 rounded accent-neutral-700"
                  />
                  Auto-print receipt immediately when placing an order
                </label>
                {pConn === 'network_escpos' && (
                  <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--text-primary)' }}>
                    <input
                      type="checkbox"
                      checked={pDrawer}
                      onChange={(e) => setPDrawer(e.target.checked)}
                      className="w-4 h-4 rounded accent-neutral-700"
                    />
                    Kick cash drawer on initial ESC/POS print
                  </label>
                )}
              </div>
            </div>

            <div className="p-3 rounded-xl border text-xs leading-relaxed" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}>
              <strong style={{ color: 'var(--text-primary)' }}>Honest Print Confirmation:</strong> Windows drivers confirm when a receipt job is accepted by the Windows print spooler. Internal product cost and profit are <strong>never</strong> printed on customer receipts. Failed print jobs never delete orders or mark sales as completed.
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={savingPrinter}
                onClick={handleSavePrinter}
                className="btn-primary text-xs py-2.5 px-4"
              >
                {savingPrinter ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                Save Settings
              </button>
              <button
                type="button"
                disabled={testingPrint}
                onClick={handleTestPrint}
                className="btn-secondary text-xs py-2.5 px-4"
              >
                {testingPrint ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" />}
                Test Print
              </button>
            </div>
          </div>

          {/* Print Attempts Log */}
          <div className="pos-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                Recent Print Attempts
              </h3>
              <button type="button" onClick={loadAttempts} className="btn-ghost p-1">
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="space-y-2 max-h-[390px] overflow-y-auto pr-1">
              {recentAttempts.length === 0 ? (
                <p className="text-xs py-6 text-center" style={{ color: 'var(--text-secondary)' }}>
                  No print attempts recorded on this computer yet.
                </p>
              ) : (
                recentAttempts.map((pa) => (
                  <div
                    key={pa.id}
                    className="p-2.5 rounded-lg border text-[11px] space-y-1"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold capitalize flex items-center gap-1" style={{ color: 'var(--text-primary)' }}>
                        {pa.status === 'submitted' ? (
                          <CheckCircle2 className="w-3 h-3" style={{ color: 'var(--success-text)' }} />
                        ) : (
                          <AlertTriangle className="w-3 h-3" style={{ color: 'var(--error-text)' }} />
                        )}
                        {pa.attemptType} • {pa.paperWidth}
                      </span>
                      <span style={{ color: 'var(--text-secondary)' }}>
                        {formatDateTime(pa.createdAt)}
                      </span>
                    </div>
                    <div className="truncate" style={{ color: 'var(--text-secondary)' }}>
                      {pa.printerName}
                    </div>
                    {pa.errorMessage && (
                      <div style={{ color: 'var(--error-text)' }}>{pa.errorMessage}</div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* BUSINESS PROFILE TAB */}
      {tab === 'business' && (
        <form onSubmit={handleSaveBusiness} className="pos-card p-6 max-w-2xl space-y-4">
          <h2 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
            Business Profile &amp; Receipt Branding
          </h2>

          <div className="flex items-center gap-4">
            <div
              className="w-16 h-16 rounded-xl border flex items-center justify-center overflow-hidden shrink-0"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}
            >
              {bLogo ? (
                <img src={bLogo} alt="Logo" className="w-full h-full object-cover" />
              ) : (
                <Store className="w-6 h-6" style={{ color: 'var(--text-secondary)' }} />
              )}
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={handlePickLogo} className="btn-secondary text-xs py-1.5 px-3">
                <ImagePlus className="w-3.5 h-3.5" />
                Upload Logo
              </button>
              {bLogo && (
                <button type="button" onClick={() => setBLogo(null)} className="btn-ghost text-xs">
                  Remove
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                Restaurant / Business Name
              </label>
              <input
                type="text"
                className="pos-input"
                value={bName}
                onChange={(e) => setBName(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                Currency Symbol
              </label>
              <input
                type="text"
                className="pos-input"
                value={bCurrency}
                onChange={(e) => setBCurrency(e.target.value)}
                placeholder="Rs."
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
              Business Address
            </label>
            <input
              type="text"
              className="pos-input"
              value={bAddress}
              onChange={(e) => setBAddress(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
              Contact Phone
            </label>
            <input
              type="text"
              className="pos-input font-mono-num"
              value={bPhone}
              onChange={(e) => setBPhone(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
              Receipt Footer Message
            </label>
            <input
              type="text"
              className="pos-input"
              value={bFooter}
              onChange={(e) => setBFooter(e.target.value)}
            />
          </div>

          <label className="flex items-center gap-2.5 text-sm cursor-pointer" style={{ color: 'var(--text-primary)' }}>
            <input
              type="checkbox"
              checked={bHideCost}
              onChange={(e) => setBHideCost(e.target.checked)}
              className="w-4 h-4 rounded accent-neutral-700"
            />
            Hide cost &amp; profit info by default (Cashier Mode)
          </label>

          <label className="flex items-center gap-2.5 text-sm cursor-pointer" style={{ color: 'var(--text-primary)' }}>
            <input
              type="checkbox"
              checked={bAllowNeg}
              onChange={(e) => setBAllowNeg(e.target.checked)}
              className="w-4 h-4 rounded accent-neutral-700"
            />
            Allow admin override for insufficient stock (logged in audit movements)
          </label>

          <button type="submit" disabled={savingBiz} className="btn-primary text-xs py-2.5 px-4">
            {savingBiz ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            Save Business Profile
          </button>
        </form>
      )}

      {/* ACCOUNT MANAGEMENT TAB */}
      {tab === 'account' && (
        <div className="space-y-5 max-w-4xl">
          <div className="pos-card p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-xs uppercase tracking-wider font-medium" style={{ color: 'var(--text-secondary)' }}>
                Active Local Account
              </div>
              <div className="text-base font-semibold mt-0.5" style={{ color: 'var(--text-primary)' }}>
                {authStatus.user?.name} ({authStatus.user?.role})
              </div>
              <div className="text-xs font-mono-num mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                {authStatus.user?.email}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  const next = await unwrap(getPosApi().auth.lock());
                  onAuthChange(next);
                }}
                className="btn-secondary text-xs"
              >
                <Lock className="w-3.5 h-3.5" />
                Lock Session
              </button>
              <button
                type="button"
                onClick={async () => {
                  const next = await unwrap(getPosApi().auth.logout());
                  onAuthChange(next);
                }}
                className="btn-danger text-xs"
              >
                <LogOut className="w-3.5 h-3.5" />
                Logout
              </button>
            </div>
          </div>

          <div
            className="p-3.5 rounded-xl border text-xs leading-relaxed"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}
          >
            This installation uses <strong style={{ color: 'var(--text-primary)' }}>local offline authentication</strong> (scrypt password hashing stored in this computer&rsquo;s SQLite database). There is no remote email verification service configured, so no verification email is sent. Changing your email or password never erases orders, products, deals, or reports.
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Change Email */}
            <form onSubmit={handleChangeEmail} className="pos-card p-5 space-y-3.5">
              <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                Change Login Email
              </h3>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                After updating, the previous email can no longer log in to this installation.
              </p>
              <input
                type="email"
                className="pos-input"
                placeholder="New email address"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                required
              />
              <input
                type="password"
                className="pos-input"
                placeholder="Current password to confirm"
                value={emailCurrPass}
                onChange={(e) => setEmailCurrPass(e.target.value)}
                required
              />
              <button type="submit" disabled={accountBusy} className="btn-primary text-xs w-full py-2">
                Update Email Address
              </button>
            </form>

            {/* Change Password */}
            <form onSubmit={handleChangePassword} className="pos-card p-5 space-y-3.5">
              <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                Change Password
              </h3>
              <input
                type="password"
                className="pos-input"
                placeholder="Current password"
                value={pwCurrent}
                onChange={(e) => setPwCurrent(e.target.value)}
                required
              />
              <input
                type="password"
                className="pos-input"
                placeholder="New password (min 6 characters)"
                value={pwNew}
                onChange={(e) => setPwNew(e.target.value)}
                required
              />
              <input
                type="password"
                className="pos-input"
                placeholder="Confirm new password"
                value={pwConfirm}
                onChange={(e) => setPwConfirm(e.target.value)}
                required
              />
              <button type="submit" disabled={accountBusy} className="btn-primary text-xs w-full py-2">
                Update Password
              </button>
            </form>
          </div>

          {/* Ownership Transfer */}
          <form onSubmit={handleTransferOwnership} className="pos-card p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                Account Ownership Transfer
              </h3>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                Hand this installation over to a new owner/client. Replaces owner name, email, and password while preserving all restaurant data.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                className="pos-input"
                placeholder="New owner full name"
                value={trName}
                onChange={(e) => setTrName(e.target.value)}
                required
              />
              <input
                type="email"
                className="pos-input"
                placeholder="New owner email"
                value={trEmail}
                onChange={(e) => setTrEmail(e.target.value)}
                required
              />
              <input
                type="password"
                className="pos-input"
                placeholder="New owner password"
                value={trPass}
                onChange={(e) => setTrPass(e.target.value)}
                required
              />
              <input
                type="password"
                className="pos-input"
                placeholder="Confirm new password"
                value={trConfirm}
                onChange={(e) => setTrConfirm(e.target.value)}
                required
              />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="password"
                className="pos-input flex-1 min-w-[200px]"
                placeholder="Current password to authorize transfer"
                value={trCurrPass}
                onChange={(e) => setTrCurrPass(e.target.value)}
                required
              />
              <button type="submit" disabled={accountBusy} className="btn-secondary text-xs py-2.5 px-4">
                Transfer Ownership
              </button>
            </div>
          </form>
        </div>
      )}

      {/* APPEARANCE TAB */}
      {tab === 'appearance' && (
        <div className="pos-card p-6 max-w-xl space-y-4">
          <div>
            <h2 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
              Appearance Theme
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              Neutral monochrome commercial design optimized for bright or dim counter environments.
            </p>
          </div>
          <div className="grid grid-cols-3 gap-3">
            {(
              [
                { id: 'dark', label: 'Dark Mode', desc: '#171717 Charcoal' },
                { id: 'light', label: 'Light Mode', desc: '#F5F5F3 Neutral' },
                { id: 'system', label: 'System', desc: 'Follow Windows' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onThemeChange(opt.id)}
                className={
                  theme === opt.id
                    ? 'btn-primary flex-col py-4 gap-1'
                    : 'btn-secondary flex-col py-4 gap-1'
                }
              >
                <span className="text-sm font-semibold">{opt.label}</span>
                <span className="text-[11px] opacity-75">{opt.desc}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* DATA & BACKUP TAB */}
      {tab === 'backup' && (
        <div className="space-y-5 max-w-4xl">
          {health && (
            <div className="pos-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Local SQLite Database Health
                  </h2>
                  <p className="text-[11px] font-mono-num mt-0.5 break-all" style={{ color: 'var(--text-secondary)' }}>
                    {health.databasePath}
                  </p>
                </div>
                <span className={health.integrityOk ? 'badge-success' : 'badge-error'}>
                  {health.integrityOk ? 'Integrity OK' : 'Check Failed'}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
                <div className="p-3 rounded-lg border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}>
                  <div style={{ color: 'var(--text-secondary)' }}>DB File Size</div>
                  <div className="font-semibold mt-0.5">{formatBytes(health.sizeBytes)}</div>
                </div>
                <div className="p-3 rounded-lg border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}>
                  <div style={{ color: 'var(--text-secondary)' }}>Schema / Mode</div>
                  <div className="font-semibold mt-0.5 uppercase">v{health.schemaVersion} • {health.journalMode}</div>
                </div>
                <div className="p-3 rounded-lg border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}>
                  <div style={{ color: 'var(--text-secondary)' }}>Products / Deals</div>
                  <div className="font-semibold mt-0.5">{health.counts.products} / {health.counts.deals}</div>
                </div>
                <div className="p-3 rounded-lg border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-color)' }}>
                  <div style={{ color: 'var(--text-secondary)' }}>Orders / Print Logs</div>
                  <div className="font-semibold mt-0.5">{health.counts.orders} / {health.counts.printAttempts}</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button type="button" disabled={backupBusy} onClick={handleCreateBackup} className="btn-primary text-xs">
                  <Save className="w-3.5 h-3.5" />
                  Create Backup Now
                </button>
                <button type="button" disabled={backupBusy} onClick={handleExportBackup} className="btn-secondary text-xs">
                  <Download className="w-3.5 h-3.5" />
                  Export Backup File...
                </button>
                <button type="button" disabled={backupBusy} onClick={handleRestoreDialog} className="btn-secondary text-xs">
                  <Upload className="w-3.5 h-3.5" />
                  Restore From File...
                </button>
                <button
                  type="button"
                  onClick={() => getPosApi().backup.openFolder()}
                  className="btn-ghost text-xs"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Open Backup Folder
                </button>
              </div>
            </div>
          )}

          <div className="pos-card p-5 space-y-3">
            <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              Local Backups ({backups.length})
            </h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Automatic rolling backups run <strong>every 5 minutes</strong> while the app is open
              {health?.lastAutoBackupAt ? ` — last backup: ${formatDateTime(health.lastAutoBackupAt)}` : ''}.
              Each computer/browser keeps completely separate local data.
            </p>
            {backups.length === 0 ? (
              <div className="text-xs py-6 text-center" style={{ color: 'var(--text-secondary)' }}>
                No local backup snapshots created yet. Click &ldquo;Create Backup Now&rdquo; above.
              </div>
            ) : (
              <div className="divide-y" style={{ borderColor: 'var(--border-color)' }}>
                {backups.map((b) => (
                  <div key={b.fullPath} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-mono-num font-medium" style={{ color: 'var(--text-primary)' }}>
                        {b.fileName}
                      </div>
                      <div style={{ color: 'var(--text-secondary)' }}>
                        {formatDateTime(b.createdAt)} • {formatBytes(b.sizeBytes)}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={backupBusy}
                      onClick={() => handleRestoreFromList(b)}
                      className="btn-secondary py-1 px-2.5 text-xs"
                    >
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
