import { useCallback, useEffect, useState } from 'react';
import {
  FileText,
  Printer,
  RotateCcw,
  Search,
  Eye,
  X,
  Download,
  ArrowLeft,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import type {
  OrderFilter,
  OrderRecord,
  OrderSummaryMetrics,
  OrderType,
  PrintAttempt,
  PrintStatus,
  ReportData,
} from '../types';
import {
  formatDateTime,
  formatMoney,
  inventoryStatusMeta,
  orderTypeLabel,
  printStatusMeta,
} from '../lib/format';
import { getPosApi, unwrap } from '../lib/posApi';

interface ReportsViewProps {
  currencySymbol: string;
  onRefreshGlobalPending: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'warning', title: string, description?: string) => void;
}

const DEFAULT_SUMMARY: OrderSummaryMetrics = {
  totalOrders: 0,
  completedOrders: 0,
  pendingOrders: 0,
  cancelledOrders: 0,
  failedPrintOrders: 0,
  printedOrders: 0,
  whatsappOrders: 0,
  walkInOrders: 0,
  totalCompletedSales: 0,
  totalDiscounts: 0,
  totalDeliveryCharges: 0,
  totalCost: 0,
  estimatedGrossProfit: 0,
  estimatedGrossMargin: 0,
  totalWastageLoss: 0,
  totalOtherLoss: 0,
  estimatedOperatingResult: 0,
  walkInSales: 0,
  whatsappSales: 0,
};

function todayInputDate(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function ReportsView({
  currencySymbol,
  onRefreshGlobalPending,
  onNotify,
}: ReportsViewProps) {
  const [range, setRange] = useState<OrderFilter['range']>('today');
  const [startDate, setStartDate] = useState(todayInputDate());
  const [endDate, setEndDate] = useState(todayInputDate());
  const [orderType, setOrderType] = useState<OrderType | 'all'>('all');
  const [printStatus, setPrintStatus] = useState<PrintStatus | 'all'>('all');
  const [search, setSearch] = useState('');

  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [summary, setSummary] = useState<OrderSummaryMetrics>(DEFAULT_SUMMARY);
  const [loading, setLoading] = useState(false);

  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [selectedAttempts, setSelectedAttempts] = useState<PrintAttempt[]>([]);
  const [printingOrderId, setPrintingOrderId] = useState<string | null>(null);

  // PDF Report Preview mode
  const [pdfPreviewMode, setPdfPreviewMode] = useState(false);
  const [reportData, setReportData] = useState<ReportData | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  const currentFilter: OrderFilter = {
    range,
    startDate: range === 'custom' ? startDate : undefined,
    endDate: range === 'custom' ? endDate : undefined,
    orderType,
    printStatus,
    search,
  };

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const api = getPosApi();
      const baseFilter: OrderFilter = {
        range,
        startDate: range === 'custom' ? startDate : undefined,
        endDate: range === 'custom' ? endDate : undefined,
        orderType,
        printStatus,
        search,
      };
      const [rows, metrics] = await Promise.all([
        unwrap(api.orders.list(baseFilter)),
        unwrap(api.orders.summary({ ...baseFilter, printStatus: 'all' })),
      ]);
      setOrders(rows);
      setSummary(metrics);
    } catch (err) {
      onNotify('error', 'Failed to load orders', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [range, startDate, endDate, orderType, printStatus, search, onNotify]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openOrderDetails = async (order: OrderRecord) => {
    setSelectedOrder(order);
    try {
      const attempts = await unwrap(getPosApi().printer.getPrintAttempts(order.id));
      setSelectedAttempts(attempts);
    } catch {
      setSelectedAttempts([]);
    }
  };

  const handlePrintAction = async (
    order: OrderRecord,
    mode: 'initial' | 'retry' | 'reprint'
  ) => {
    try {
      setPrintingOrderId(order.id);
      const api = getPosApi();
      const res =
        mode === 'reprint'
          ? await unwrap(api.printer.reprintOrder(order.id))
          : mode === 'retry'
            ? await unwrap(api.printer.retryPrint(order.id))
            : await unwrap(api.printer.printOrder(order.id));

      if (res.success) {
        onNotify(
          'success',
          mode === 'reprint'
            ? `Reprint sent for ${order.orderNumber}`
            : `Receipt submitted for ${order.orderNumber}`,
          res.confirmationNote
        );
      } else {
        onNotify('warning', `Print failed for ${order.orderNumber}`, res.message);
      }

      await loadData();
      await onRefreshGlobalPending();

      if (res.order && selectedOrder?.id === order.id) {
        setSelectedOrder(res.order);
        const attempts = await unwrap(api.printer.getPrintAttempts(order.id));
        setSelectedAttempts(attempts);
      }
    } catch (err) {
      onNotify('error', 'Print error', err instanceof Error ? err.message : undefined);
    } finally {
      setPrintingOrderId(null);
    }
  };

  const openPdfPreview = async () => {
    try {
      setLoading(true);
      const report = await unwrap(
        getPosApi().reports.get({
          ...currentFilter,
          orderType: 'all',
          printStatus: 'all',
          search: '',
        })
      );
      setReportData(report);
      setPdfPreviewMode(true);
    } catch (err) {
      onNotify('error', 'Could not build report preview', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  };

  const handleExportPdf = async () => {
    try {
      setExportingPdf(true);
      const res = await unwrap(
        getPosApi().reports.exportPdf({
          ...currentFilter,
          orderType: 'all',
          printStatus: 'all',
          search: '',
        })
      );
      if (res.saved) {
        onNotify('success', 'PDF report exported', `Saved to ${res.filePath}`);
      }
    } catch (err) {
      onNotify('error', 'PDF export failed', err instanceof Error ? err.message : undefined);
    } finally {
      setExportingPdf(false);
    }
  };

  // Consolidated PDF Preview Screen
  if (pdfPreviewMode && reportData) {
    const prodQty = reportData.productBreakdown.reduce((s, p) => s + p.quantitySold, 0);
    const dealQty = reportData.dealBreakdown.reduce((s, d) => s + d.quantitySold, 0);
    const prodRev = reportData.productBreakdown.reduce((s, p) => s + p.revenue, 0);
    const dealRev = reportData.dealBreakdown.reduce((s, d) => s + d.revenue, 0);
    const prodProf = reportData.productBreakdown.reduce((s, p) => s + p.estimatedProfit, 0);
    const dealProf = reportData.dealBreakdown.reduce((s, d) => s + d.estimatedProfit, 0);

    return (
      <div className="p-5 lg:p-6 max-w-5xl mx-auto animate-fade-in space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setPdfPreviewMode(false)}
            className="btn-secondary text-xs"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Orders &amp; Reports
          </button>

          <div className="flex items-center gap-2">
            <button type="button" onClick={openPdfPreview} className="btn-secondary text-xs">
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh Preview
            </button>
            <button
              type="button"
              disabled={exportingPdf}
              onClick={handleExportPdf}
              className="btn-primary text-xs"
            >
              {exportingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              Export / Download PDF
            </button>
          </div>
        </div>

        {/* Date Range Bar */}
        <div className="pos-card p-3.5 flex flex-wrap items-center gap-3 text-xs">
          <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
            Report Period:
          </span>
          <select
            className="pos-input w-auto py-1.5 text-xs"
            value={range}
            onChange={(e) => setRange(e.target.value as OrderFilter['range'])}
          >
            <option value="today">Today</option>
            <option value="yesterday">Yesterday</option>
            <option value="week">This Week (Last 7 Days)</option>
            <option value="month">This Month</option>
            <option value="custom">Custom Date Range</option>
            <option value="all">All Time</option>
          </select>
          {range === 'custom' && (
            <>
              <input
                type="date"
                className="pos-input w-auto py-1.5 text-xs"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
              <span style={{ color: 'var(--text-secondary)' }}>to</span>
              <input
                type="date"
                className="pos-input w-auto py-1.5 text-xs"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </>
          )}
          <button type="button" onClick={openPdfPreview} className="btn-primary py-1.5 px-3 text-xs ml-auto">
            Generate Preview
          </button>
        </div>

        {/* Paper Preview Sheet (always crisp light document look) */}
        <div className="rounded-xl border p-7 bg-white text-[#171717] space-y-6" style={{ borderColor: 'var(--border-color)' }}>
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5E5E2] pb-4">
            <div>
              <div className="text-[11px] font-semibold tracking-wider text-[#71717A] uppercase">
                Consolidated Sales &amp; Profit Report
              </div>
              <h2 className="text-2xl font-bold mt-1 text-[#171717]">
                {reportData.business.name}
              </h2>
              <div className="text-xs text-[#52525B] mt-0.5">
                {[reportData.business.address, reportData.business.phone ? `Tel: ${reportData.business.phone}` : '']
                  .filter(Boolean)
                  .join(' • ')}
              </div>
            </div>
            <div className="text-right text-xs text-[#52525B]">
              <div className="font-semibold text-[#171717]">Period: {reportData.periodLabel}</div>
              <div className="mt-0.5">Generated: {formatDateTime(reportData.generatedAt)}</div>
              <div>Prepared by: {reportData.preparedBy}</div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {[
              { label: 'Total Orders', value: String(reportData.summary.totalOrders), sub: `${reportData.summary.completedOrders} completed` },
              { label: 'Walk-in Sales', value: formatMoney(reportData.summary.walkInSales, currencySymbol), sub: `${reportData.summary.walkInOrders} orders` },
              { label: 'WhatsApp Sales', value: formatMoney(reportData.summary.whatsappSales, currencySymbol), sub: `${reportData.summary.whatsappOrders} orders` },
              { label: 'Completed Sales', value: formatMoney(reportData.summary.totalCompletedSales, currencySymbol), sub: `Disc ${formatMoney(reportData.summary.totalDiscounts, currencySymbol)} • Del ${formatMoney(reportData.summary.totalDeliveryCharges, currencySymbol)}` },
              { label: 'Est. COGS (Cost)', value: formatMoney(reportData.summary.totalCost, currencySymbol), sub: 'Historical snapshots' },
              {
                label: `Est. Gross Profit (${reportData.summary.estimatedGrossMargin.toFixed(1)}%)`,
                value: formatMoney(reportData.summary.estimatedGrossProfit, currencySymbol),
                sub: 'Before wastage/expenses',
                highlight: true,
              },
              { label: 'Recorded Wastage/Loss', value: formatMoney(reportData.summary.totalWastageLoss + reportData.summary.totalOtherLoss, currencySymbol), sub: 'Stock losses' },
              { label: 'Operating Result*', value: formatMoney(reportData.summary.estimatedOperatingResult, currencySymbol), sub: '*Before rent/salaries/bills' },
            ].map((k) => (
              <div
                key={k.label}
                className="p-3 rounded-lg border"
                style={{
                  backgroundColor: k.highlight ? '#DCFCE7' : '#F5F5F3',
                  borderColor: k.highlight ? '#86EFAC' : '#E5E5E2',
                }}
              >
                <div className="text-[11px]" style={{ color: k.highlight ? '#166534' : '#71717A' }}>
                  {k.label}
                </div>
                <div className="text-lg font-bold tabular-nums mt-0.5" style={{ color: k.highlight ? '#14532D' : '#171717' }}>
                  {k.value}
                </div>
                {k.sub && <div className="text-[10px] text-[#71717A]">{k.sub}</div>}
              </div>
            ))}
          </div>

          {/* Product-wise breakdown */}
          <div>
            <h3 className="text-sm font-semibold mb-2 text-[#171717]">Product-wise Sales Breakdown</h3>
            <table className="w-full text-xs border border-[#E5E5E2] rounded-lg overflow-hidden">
              <thead className="bg-[#EEEEEB] text-[#52525B]">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold">Product Name</th>
                  <th className="text-left px-3 py-2 font-semibold">Category</th>
                  <th className="text-right px-3 py-2 font-semibold">Qty Sold</th>
                  <th className="text-right px-3 py-2 font-semibold">Revenue</th>
                  <th className="text-right px-3 py-2 font-semibold">Est. Profit</th>
                </tr>
              </thead>
              <tbody>
                {reportData.productBreakdown.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-4 text-center text-[#71717A]">
                      No completed product sales in this period.
                    </td>
                  </tr>
                ) : (
                  reportData.productBreakdown.map((p) => (
                    <tr key={`${p.name}-${p.category}`} className="border-t border-[#E5E5E2] tabular-nums">
                      <td className="px-3 py-2 font-medium">{p.name}</td>
                      <td className="px-3 py-2 text-[#52525B]">{p.category}</td>
                      <td className="px-3 py-2 text-right">{p.quantitySold}</td>
                      <td className="px-3 py-2 text-right">{formatMoney(p.revenue, currencySymbol)}</td>
                      <td className="px-3 py-2 text-right">{formatMoney(p.estimatedProfit, currencySymbol)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Deal-wise breakdown */}
          <div>
            <h3 className="text-sm font-semibold mb-2 text-[#171717]">Deal-wise Sales Breakdown</h3>
            <table className="w-full text-xs border border-[#E5E5E2] rounded-lg overflow-hidden">
              <thead className="bg-[#EEEEEB] text-[#52525B]">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold">Deal Title</th>
                  <th className="text-right px-3 py-2 font-semibold">Qty Sold</th>
                  <th className="text-right px-3 py-2 font-semibold">Revenue</th>
                  <th className="text-right px-3 py-2 font-semibold">Est. Profit</th>
                </tr>
              </thead>
              <tbody>
                {reportData.dealBreakdown.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-3 py-4 text-center text-[#71717A]">
                      No completed deal sales in this period.
                    </td>
                  </tr>
                ) : (
                  reportData.dealBreakdown.map((d) => (
                    <tr key={d.name} className="border-t border-[#E5E5E2] tabular-nums">
                      <td className="px-3 py-2 font-medium">{d.name}</td>
                      <td className="px-3 py-2 text-right">{d.quantitySold}</td>
                      <td className="px-3 py-2 text-right">{formatMoney(d.revenue, currencySymbol)}</td>
                      <td className="px-3 py-2 text-right">{formatMoney(d.estimatedProfit, currencySymbol)}</td>
                    </tr>
                  ))
                )}
                <tr className="border-t border-[#CFCFCA] bg-[#F5F5F3] font-bold tabular-nums">
                  <td className="px-3 py-2">Grand Total (Products + Deals)</td>
                  <td className="px-3 py-2 text-right">{prodQty + dealQty}</td>
                  <td className="px-3 py-2 text-right">{formatMoney(prodRev + dealRev, currencySymbol)}</td>
                  <td className="px-3 py-2 text-right">{formatMoney(prodProf + dealProf, currencySymbol)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex overflow-hidden animate-fade-in">
      {/* Main Orders & Reports pane */}
      <div className="flex-1 overflow-y-auto p-5 lg:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>
              Sales Summary &amp; Order Records
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              Only printed/completed orders count toward completed sales &amp; profit. Pending and failed prints stay separate.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={loadData} className="btn-secondary text-xs py-2 px-3">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button type="button" onClick={openPdfPreview} className="btn-primary text-xs py-2 px-3">
              <FileText className="w-3.5 h-3.5" />
              Generate PDF Report
            </button>
          </div>
        </div>

        {/* Summary P&L KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
          <div className="pos-card p-3.5">
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>Total Orders</div>
            <div className="text-xl font-bold tabular-nums mt-1" style={{ color: 'var(--text-primary)' }}>
              {summary.totalOrders}
            </div>
            <div className="text-[10px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              {summary.completedOrders} done • {summary.pendingOrders} unconf • {summary.cancelledOrders} canc
            </div>
          </div>
          <div className="pos-card p-3.5">
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>Completed Revenue</div>
            <div className="text-xl font-bold tabular-nums mt-1" style={{ color: 'var(--text-primary)' }}>
              {formatMoney(summary.totalCompletedSales, currencySymbol)}
            </div>
            <div className="text-[10px] mt-0.5 tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              Disc {formatMoney(summary.totalDiscounts, currencySymbol)} • Del {formatMoney(summary.totalDeliveryCharges, currencySymbol)}
            </div>
          </div>
          <div className="pos-card p-3.5">
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>Walk-in / WhatsApp</div>
            <div className="text-xl font-bold tabular-nums mt-1" style={{ color: 'var(--text-primary)' }}>
              {summary.walkInOrders} / {summary.whatsappOrders}
            </div>
            <div className="text-[10px] mt-0.5 tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              {formatMoney(summary.walkInSales, currencySymbol)} / {formatMoney(summary.whatsappSales, currencySymbol)}
            </div>
          </div>
          <div className="pos-card p-3.5">
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>Est. Gross Profit</div>
            <div className="text-xl font-bold tabular-nums mt-1" style={{ color: 'var(--success-text)' }}>
              {formatMoney(summary.estimatedGrossProfit, currencySymbol)}
            </div>
            <div className="text-[10px] mt-0.5 tabular-nums" style={{ color: 'var(--success-text)' }}>
              Margin: {summary.estimatedGrossMargin.toFixed(1)}% (COGS {formatMoney(summary.totalCost, currencySymbol)})
            </div>
          </div>
          <div className="pos-card p-3.5">
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>Wastage / Loss</div>
            <div className="text-xl font-bold tabular-nums mt-1" style={{ color: summary.totalWastageLoss + summary.totalOtherLoss > 0 ? 'var(--error-text)' : 'var(--text-primary)' }}>
              {formatMoney(summary.totalWastageLoss + summary.totalOtherLoss, currencySymbol)}
            </div>
            <div className="text-[10px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              Recorded stock loss
            </div>
          </div>
          <div className="pos-card p-3.5">
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>Operating Result*</div>
            <div className="text-xl font-bold tabular-nums mt-1" style={{ color: 'var(--text-primary)' }}>
              {formatMoney(summary.estimatedOperatingResult, currencySymbol)}
            </div>
            <div className="text-[10px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              *Before rent/salaries/bills
            </div>
          </div>
        </div>

        {/* Pending / Failed Print Banner */}
        {(summary.pendingOrders > 0 || summary.failedPrintOrders > 0) && (
          <div
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl border text-xs"
            style={{
              backgroundColor: summary.failedPrintOrders > 0 ? 'var(--error-bg)' : 'var(--warning-bg)',
              borderColor: summary.failedPrintOrders > 0 ? 'var(--error-border)' : 'var(--warning-border)',
              color: summary.failedPrintOrders > 0 ? 'var(--error-text)' : 'var(--warning-text)',
            }}
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                <strong>{summary.pendingOrders} unconfirmed order(s)</strong> (not printed yet /{' '}
                <strong>{summary.failedPrintOrders} failed print</strong>) are excluded from Completed Sales and Profit until printed.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPrintStatus(summary.failedPrintOrders > 0 ? 'failed' : 'awaiting_print')}
              className="underline font-semibold cursor-pointer"
            >
              Show these orders
            </button>
          </div>
        )}

        {/* Filters */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: 'yesterday', label: 'Yesterday' },
                { id: 'week', label: 'This Week' },
                { id: 'month', label: 'This Month' },
                { id: 'custom', label: 'Custom Range' },
                { id: 'all', label: 'All Time' },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setRange(btn.id)}
                className={
                  range === btn.id ? 'btn-primary py-1.5 px-3 text-xs' : 'btn-secondary py-1.5 px-3 text-xs'
                }
              >
                {btn.label}
              </button>
            ))}
          </div>

          {range === 'custom' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="date"
                className="pos-input w-auto py-1.5 text-xs"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
              <span style={{ color: 'var(--text-secondary)' }}>to</span>
              <input
                type="date"
                className="pos-input w-auto py-1.5 text-xs"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              className="pos-input w-auto py-1.5 text-xs"
              value={orderType}
              onChange={(e) => setOrderType(e.target.value as OrderType | 'all')}
            >
              <option value="all">All Order Types</option>
              <option value="walk_in">Walk-in</option>
              <option value="whatsapp">WhatsApp</option>
            </select>

            <select
              className="pos-input w-auto py-1.5 text-xs"
              value={printStatus}
              onChange={(e) => setPrintStatus(e.target.value as PrintStatus | 'all')}
            >
              <option value="all">All Print Statuses</option>
              <option value="printed">Printed (Confirmed Sale)</option>
              <option value="awaiting_print">Unconfirmed (Not Printed)</option>
              <option value="failed">Unconfirmed (Print Failed)</option>
            </select>

            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search
                className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: 'var(--text-secondary)' }}
              />
              <input
                type="text"
                className="pos-input pl-8 py-1.5 text-xs"
                placeholder="Search #ORD, customer, phone, or item..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>
        </div>

        {/* Orders Table */}
        <div className="pos-card overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr
                className="border-b uppercase tracking-wider text-[11px]"
                style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}
              >
                <th className="text-left font-medium px-3.5 py-3">Order #</th>
                <th className="text-left font-medium px-3.5 py-3">Date / Time</th>
                <th className="text-left font-medium px-3.5 py-3">Type</th>
                <th className="text-left font-medium px-3.5 py-3">Customer</th>
                <th className="text-left font-medium px-3.5 py-3">Items Summary</th>
                <th className="text-right font-medium px-3.5 py-3">Total</th>
                <th className="text-left font-medium px-3.5 py-3">Print Status</th>
                <th className="text-left font-medium px-3.5 py-3">Inventory</th>
                <th className="text-right font-medium px-3.5 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {orders.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center" style={{ color: 'var(--text-secondary)' }}>
                    {loading ? 'Loading orders...' : 'No orders found for the selected filter.'}
                  </td>
                </tr>
              ) : (
                orders.map((order) => {
                  const statusInfo = printStatusMeta(order.printStatus);
                  const isBusy = printingOrderId === order.id;
                  const summaryText = order.items
                    .map((i) => `${i.quantity}× ${i.nameSnapshot}`)
                    .join(', ');
                  return (
                    <tr
                      key={order.id}
                      className="border-b last:border-b-0 transition-colors"
                      style={{
                        borderColor: 'var(--border-color)',
                        backgroundColor:
                          selectedOrder?.id === order.id ? 'var(--bg-surface)' : 'transparent',
                      }}
                    >
                      <td className="px-3.5 py-3 font-mono-num font-semibold whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
                        {order.orderNumber}
                      </td>
                      <td className="px-3.5 py-3 whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                        {formatDateTime(order.createdAt)}
                      </td>
                      <td className="px-3.5 py-3 whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
                        {orderTypeLabel(order.orderType)}
                      </td>
                      <td className="px-3.5 py-3">
                        <div className="font-medium truncate max-w-[140px]" style={{ color: 'var(--text-primary)' }}>
                          {order.customerName}
                        </div>
                        {order.customerPhone && (
                          <div className="font-mono-num text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                            {order.customerPhone}
                          </div>
                        )}
                      </td>
                      <td className="px-3.5 py-3 max-w-[200px] truncate" style={{ color: 'var(--text-secondary)' }}>
                        {summaryText}
                      </td>
                      <td className="px-3.5 py-3 text-right font-semibold tabular-nums whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
                        {formatMoney(order.total, currencySymbol)}
                      </td>
                      <td className="px-3.5 py-3 whitespace-nowrap">
                        <span className={statusInfo.className}>{statusInfo.label}</span>
                      </td>
                      <td className="px-3.5 py-3 whitespace-nowrap">
                        <span className={inventoryStatusMeta(order.inventoryDeductionStatus).className}>
                          {inventoryStatusMeta(order.inventoryDeductionStatus).label}
                        </span>
                      </td>
                      <td className="px-3.5 py-3">
                        <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openOrderDetails(order)}
                            className="btn-ghost py-1 px-2 text-xs"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            View
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              handlePrintAction(
                                order,
                                order.printStatus === 'printed'
                                  ? 'reprint'
                                  : order.printStatus === 'failed'
                                    ? 'retry'
                                    : 'initial'
                              )
                            }
                            className="btn-secondary py-1 px-2 text-xs"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : order.printStatus === 'failed' ? (
                              <RotateCcw className="w-3 h-3" />
                            ) : (
                              <Printer className="w-3 h-3" />
                            )}
                            {order.printStatus === 'printed'
                              ? 'Reprint'
                              : order.printStatus === 'failed'
                                ? 'Retry'
                                : 'Print'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Right Order Details & Print History Inspector */}
      {selectedOrder && (
        <aside
          className="w-[340px] lg:w-[375px] shrink-0 border-l flex flex-col h-full animate-drawer-in"
          style={{ backgroundColor: 'var(--bg-sidebar)', borderColor: 'var(--border-color)' }}
        >
          <div className="p-4 border-b flex items-center justify-between gap-2" style={{ borderColor: 'var(--border-color)' }}>
            <div>
              <div className="font-mono-num text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                Order {selectedOrder.orderNumber}
              </div>
              <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                {orderTypeLabel(selectedOrder.orderType)} • {formatDateTime(selectedOrder.createdAt)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedOrder(null)}
              className="btn-ghost p-1.5"
              aria-label="Close details"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <div className="flex items-center justify-between">
              <span className={printStatusMeta(selectedOrder.printStatus).className}>
                {printStatusMeta(selectedOrder.printStatus).label}
              </span>
              <span className="badge-neutral capitalize">
                Sale: {selectedOrder.status}
              </span>
            </div>

            {/* Customer */}
            <div className="p-3 rounded-xl border text-xs space-y-1" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-color)' }}>
              <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                Customer
              </div>
              <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                {selectedOrder.customerName}
              </div>
              {selectedOrder.customerPhone && (
                <div className="font-mono-num" style={{ color: 'var(--text-secondary)' }}>
                  {selectedOrder.customerPhone}
                </div>
              )}
              {selectedOrder.deliveryAddress && (
                <div style={{ color: 'var(--text-secondary)' }}>{selectedOrder.deliveryAddress}</div>
              )}
              {selectedOrder.notes && (
                <div className="pt-1 italic" style={{ color: 'var(--text-secondary)' }}>
                  Note: {selectedOrder.notes}
                </div>
              )}
            </div>

            {/* Item Snapshots */}
            <div className="p-3 rounded-xl border text-xs space-y-2" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-color)' }}>
              <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                Item Snapshots
              </div>
              {selectedOrder.items.map((item) => (
                <div key={item.id} className="space-y-0.5">
                  <div className="flex justify-between gap-2 tabular-nums">
                    <span style={{ color: 'var(--text-primary)' }}>
                      {item.quantity}× {item.nameSnapshot}
                    </span>
                    <span className="font-semibold shrink-0" style={{ color: 'var(--text-primary)' }}>
                      {formatMoney(item.lineTotal, currencySymbol)}
                    </span>
                  </div>
                  {(item.addons ?? []).map((a) => (
                    <div key={a.id} className="flex justify-between gap-2 pl-3 text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                      <span>+ {a.quantity}× {a.nameSnapshot}</span>
                      <span>{formatMoney(a.lineTotal, currencySymbol)}</span>
                    </div>
                  ))}
                </div>
              ))}
              <div className="border-t pt-2 space-y-1 tabular-nums" style={{ borderColor: 'var(--border-color)' }}>
                <div className="flex justify-between" style={{ color: 'var(--text-secondary)' }}>
                  <span>Subtotal</span>
                  <span>{formatMoney(selectedOrder.subtotal, currencySymbol)}</span>
                </div>
                {selectedOrder.addonsTotal > 0 && (
                  <div className="flex justify-between" style={{ color: 'var(--text-secondary)' }}>
                    <span>Add-ons / Extras</span>
                    <span>{formatMoney(selectedOrder.addonsTotal, currencySymbol)}</span>
                  </div>
                )}
                {selectedOrder.discount > 0 && (
                  <div className="flex justify-between" style={{ color: 'var(--text-secondary)' }}>
                    <span>Discount</span>
                    <span>- {formatMoney(selectedOrder.discount, currencySymbol)}</span>
                  </div>
                )}
                {selectedOrder.deliveryCharge > 0 && (
                  <div className="flex justify-between" style={{ color: 'var(--text-secondary)' }}>
                    <span>Delivery</span>
                    <span>{formatMoney(selectedOrder.deliveryCharge, currencySymbol)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-sm pt-1" style={{ color: 'var(--text-primary)' }}>
                  <span>Total</span>
                  <span>{formatMoney(selectedOrder.total, currencySymbol)}</span>
                </div>
                <div className="flex justify-between text-[11px] pt-1" style={{ color: 'var(--success-text)' }}>
                  <span>Internal Est. Profit (hidden on receipt)</span>
                  <span>{formatMoney(selectedOrder.estimatedProfit, currencySymbol)}</span>
                </div>
              </div>
            </div>

            {/* Print Attempt History */}
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                Print &amp; Reprint History ({selectedAttempts.length})
              </div>
              {selectedAttempts.length === 0 ? (
                <div className="text-xs p-3 rounded-xl border" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}>
                  No print attempts recorded yet.
                </div>
              ) : (
                selectedAttempts.map((pa) => (
                  <div
                    key={pa.id}
                    className="p-2.5 rounded-xl border text-[11px] space-y-1"
                    style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-color)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold capitalize flex items-center gap-1" style={{ color: 'var(--text-primary)' }}>
                        {pa.status === 'submitted' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" style={{ color: 'var(--success-text)' }} />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5" style={{ color: 'var(--error-text)' }} />
                        )}
                        {pa.attemptType} ({pa.paperWidth})
                      </span>
                      <span style={{ color: 'var(--text-secondary)' }}>
                        {formatDateTime(pa.createdAt)}
                      </span>
                    </div>
                    <div style={{ color: 'var(--text-secondary)' }}>
                      Printer: {pa.printerName}
                    </div>
                    <div className="font-mono-num text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                      Attempt ID: {pa.id}
                    </div>
                    {pa.errorMessage && (
                      <div style={{ color: 'var(--error-text)' }}>{pa.errorMessage}</div>
                    )}
                    {pa.details && (
                      <div style={{ color: 'var(--text-secondary)' }}>{pa.details}</div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="p-4 border-t space-y-2" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-card)' }}>
            {selectedOrder.status !== 'cancelled' && (
              <button
                type="button"
                disabled={printingOrderId === selectedOrder.id}
                onClick={() =>
                  handlePrintAction(
                    selectedOrder,
                    selectedOrder.printStatus === 'printed'
                      ? 'reprint'
                      : selectedOrder.printStatus === 'failed'
                        ? 'retry'
                        : 'initial'
                  )
                }
                className="btn-primary w-full text-xs py-2.5"
              >
                {printingOrderId === selectedOrder.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Printer className="w-3.5 h-3.5" />
                )}
                {selectedOrder.printStatus === 'printed'
                  ? 'Reprint Receipt (No Duplicate Sale)'
                  : selectedOrder.printStatus === 'failed'
                    ? 'Retry Print Job'
                    : 'Print Receipt Now'}
              </button>
            )}
            {selectedOrder.status !== 'cancelled' && (
              <button
                type="button"
                onClick={async () => {
                  const ok = window.confirm(
                    selectedOrder.status === 'completed'
                      ? `Cancel completed order ${selectedOrder.orderNumber}? Stock deduction will be reversed with an audit entry.`
                      : `Cancel unconfirmed order ${selectedOrder.orderNumber}? Reserved stock will be released.`
                  );
                  if (!ok) return;
                  try {
                    const updated = await unwrap(getPosApi().orders.cancel(selectedOrder.id, 'Admin cancelled from Reports'));
                    setSelectedOrder(updated);
                    await loadData();
                    await onRefreshGlobalPending();
                    onNotify('warning', `Order ${updated.orderNumber} cancelled`, 'Inventory reservation/deduction updated safely.');
                  } catch (err) {
                    onNotify('error', 'Cancel failed', err instanceof Error ? err.message : undefined);
                  }
                }}
                className="btn-danger w-full text-xs py-2"
              >
                {selectedOrder.status === 'completed' ? 'Cancel & Reverse Stock' : 'Cancel & Release Reservation'}
              </button>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
