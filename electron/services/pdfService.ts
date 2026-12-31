import fs from 'node:fs';
import { BrowserWindow, dialog, shell } from 'electron';
import PDFDocument from 'pdfkit';
import type { ReportData } from '../shared/types';

function money(val: number, symbol: string): string {
  return `${symbol} ${Math.round(val).toLocaleString('en-US')}`;
}

export async function generateReportPdf(
  report: ReportData,
  windowRef: BrowserWindow | null
): Promise<{ saved: boolean; filePath?: string }> {
  const defaultName = `Sales-Report-${report.startDate}-to-${report.endDate}.pdf`;
  const saveResult = await dialog.showSaveDialog(windowRef ?? undefined!, {
    title: 'Export Consolidated PDF Report',
    defaultPath: defaultName,
    filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
  });

  if (saveResult.canceled || !saveResult.filePath) {
    return { saved: false };
  }

  const outPath = saveResult.filePath;
  const symbol = report.business.currencySymbol || 'Rs.';

  await new Promise<void>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 42 });
    const stream = fs.createWriteStream(outPath);

    stream.on('finish', () => resolve());
    stream.on('error', reject);
    doc.on('error', reject);
    doc.pipe(stream);

    const pageWidth = doc.page.width - 84;

    // Header
    doc.fontSize(9).fillColor('#71717A').text('CONSOLIDATED SALES & PROFIT REPORT', 42, 42);
    doc.fontSize(20).fillColor('#171717').font('Helvetica-Bold').text(report.business.name, 42, 56);
    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor('#52525B')
      .text(
        [report.business.address, report.business.phone ? `Tel: ${report.business.phone}` : '']
          .filter(Boolean)
          .join(' • '),
        42,
        80
      );

    doc
      .fontSize(9.5)
      .fillColor('#171717')
      .font('Helvetica-Bold')
      .text(`Period: ${report.periodLabel}`, 320, 42, { align: 'right', width: 233 });
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor('#71717A')
      .text(
        `Generated: ${new Date(report.generatedAt).toLocaleString('en-GB')}\nPrepared by: ${report.preparedBy}`,
        320,
        58,
        { align: 'right', width: 233 }
      );

    doc.moveTo(42, 102).lineTo(42 + pageWidth, 102).strokeColor('#E5E5E2').lineWidth(1).stroke();

    // KPI Cards Grid (2 rows x 4 cols) — P&L & Revenue honest labels
    const kpis = [
      { label: 'Total Orders', value: String(report.summary.totalOrders), sub: `${report.summary.completedOrders} completed` },
      { label: 'Walk-in Sales', value: money(report.summary.walkInSales, symbol), sub: `${report.summary.walkInOrders} orders` },
      { label: 'WhatsApp Sales', value: money(report.summary.whatsappSales, symbol), sub: `${report.summary.whatsappOrders} orders` },
      { label: 'Completed Sales', value: money(report.summary.totalCompletedSales, symbol), sub: `Disc ${money(report.summary.totalDiscounts, symbol)} • Del ${money(report.summary.totalDeliveryCharges, symbol)}` },
      { label: 'Est. COGS (Cost)', value: money(report.summary.totalCost, symbol), sub: 'Historical snapshots' },
      { label: `Est. Gross Profit (${report.summary.estimatedGrossMargin.toFixed(1)}%)`, value: money(report.summary.estimatedGrossProfit, symbol), sub: 'Before wastage/expenses', highlight: true },
      { label: 'Recorded Wastage/Loss', value: money(report.summary.totalWastageLoss + report.summary.totalOtherLoss, symbol), sub: 'Excluded from sales' },
      { label: 'Operating Result*', value: money(report.summary.estimatedOperatingResult, symbol), sub: '*Before rent/salaries/bills' },
    ];

    const colGap = 8;
    const cardW = (pageWidth - colGap * 3) / 4;
    const cardH = 52;
    let y = 116;

    kpis.forEach((k, idx) => {
      const col = idx % 4;
      const row = Math.floor(idx / 4);
      const x = 42 + col * (cardW + colGap);
      const cy = y + row * (cardH + colGap);

      doc
        .roundedRect(x, cy, cardW, cardH, 6)
        .fillAndStroke(k.highlight ? '#DCFCE7' : '#F5F5F3', k.highlight ? '#86EFAC' : '#E5E5E2');

      doc
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor(k.highlight ? '#166534' : '#71717A')
        .text(k.label, x + 8, cy + 8, { width: cardW - 16, ellipsis: true });
      doc
        .font('Helvetica-Bold')
        .fontSize(12.5)
        .fillColor(k.highlight ? '#14532D' : '#171717')
        .text(k.value, x + 8, cy + 21, { width: cardW - 16 });
      doc
        .font('Helvetica')
        .fontSize(7)
        .fillColor(k.highlight ? '#166534' : '#71717A')
        .text(k.sub, x + 8, cy + 38, { width: cardW - 16 });
    });

    y = 116 + 2 * (cardH + colGap) + 12;

    if (report.summary.pendingOrders > 0 || report.summary.failedPrintOrders > 0) {
      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor('#92400E')
        .text(
          `Note: ${report.summary.pendingOrders} pending order(s) (${report.summary.failedPrintOrders} with failed print) are excluded from completed sales and profit totals above.`,
          42,
          y,
          { width: pageWidth }
        );
      y += 20;
    }

    const drawTable = (
      title: string,
      headers: string[],
      colWidths: number[],
      rows: string[][],
      totalRow?: string[]
    ) => {
      if (y > doc.page.height - 120) {
        doc.addPage();
        y = 48;
      }

      doc.font('Helvetica-Bold').fontSize(11).fillColor('#171717').text(title, 42, y);
      y += 18;

      // Header bar
      doc.rect(42, y, pageWidth, 20).fill('#EEEEEB');
      let hx = 48;
      headers.forEach((h, i) => {
        const align = i >= headers.length - 3 ? 'right' : 'left';
        doc
          .font('Helvetica-Bold')
          .fontSize(8.2)
          .fillColor('#52525B')
          .text(h, hx, y + 6, { width: colWidths[i] - 10, align });
        hx += colWidths[i];
      });
      y += 20;

      if (rows.length === 0) {
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor('#71717A')
          .text('No completed sales recorded in this period.', 48, y + 8);
        y += 26;
        return;
      }

      rows.forEach((r, rowIdx) => {
        if (y > doc.page.height - 64) {
          doc.addPage();
          y = 48;
        }
        if (rowIdx % 2 === 1) {
          doc.rect(42, y, pageWidth, 18).fill('#FAFAFA');
        }
        let rx = 48;
        r.forEach((cell, i) => {
          const align = i >= headers.length - 3 ? 'right' : 'left';
          doc
            .font('Helvetica')
            .fontSize(8.3)
            .fillColor('#202020')
            .text(cell, rx, y + 5, { width: colWidths[i] - 10, align, ellipsis: true });
          rx += colWidths[i];
        });
        doc.moveTo(42, y + 18).lineTo(42 + pageWidth, y + 18).strokeColor('#E5E5E2').lineWidth(0.5).stroke();
        y += 18;
      });

      if (totalRow) {
        doc.rect(42, y, pageWidth, 20).fill('#F5F5F3');
        let tx = 48;
        totalRow.forEach((cell, i) => {
          const align = i >= headers.length - 3 ? 'right' : 'left';
          doc
            .font('Helvetica-Bold')
            .fontSize(8.6)
            .fillColor('#171717')
            .text(cell, tx, y + 6, { width: colWidths[i] - 10, align });
          tx += colWidths[i];
        });
        y += 24;
      } else {
        y += 12;
      }
    };

    // Product breakdown table
    const prodRows = report.productBreakdown.map((p) => [
      p.name,
      p.category,
      String(p.quantitySold),
      money(p.revenue, symbol),
      money(p.estimatedProfit, symbol),
    ]);
    drawTable(
      'Product-wise Sales Breakdown',
      ['Product Name', 'Category', 'Qty Sold', 'Revenue', 'Est. Profit'],
      [195, 105, 58, 76, 77],
      prodRows
    );

    // Deal breakdown table
    const dealRows = report.dealBreakdown.map((d) => [
      d.name,
      'Deal / Combo',
      String(d.quantitySold),
      money(d.revenue, symbol),
      money(d.estimatedProfit, symbol),
    ]);
    const totalQty =
      report.productBreakdown.reduce((s, p) => s + p.quantitySold, 0) +
      report.dealBreakdown.reduce((s, d) => s + d.quantitySold, 0);
    const totalRev =
      report.productBreakdown.reduce((s, p) => s + p.revenue, 0) +
      report.dealBreakdown.reduce((s, d) => s + d.revenue, 0);
    const totalProf =
      report.productBreakdown.reduce((s, p) => s + p.estimatedProfit, 0) +
      report.dealBreakdown.reduce((s, d) => s + d.estimatedProfit, 0);

    drawTable(
      'Deal-wise Sales Breakdown',
      ['Deal Title', 'Type', 'Qty Sold', 'Revenue', 'Est. Profit'],
      [195, 105, 58, 76, 77],
      dealRows,
      ['Grand Total (Products + Deals)', '', String(totalQty), money(totalRev, symbol), money(totalProf, symbol)]
    );

    if (report.addonBreakdown.length > 0) {
      drawTable(
        'Add-ons / Extra Toppings Sales',
        ['Add-on', 'Type', 'Qty Sold', 'Revenue', 'Est. Profit'],
        [195, 105, 58, 76, 77],
        report.addonBreakdown.map((a) => [
          a.name,
          'Add-on',
          String(a.quantitySold),
          money(a.revenue, symbol),
          money(a.estimatedProfit, symbol),
        ])
      );
    }

    if (report.ingredientConsumption.length > 0) {
      drawTable(
        'Ingredient Consumption (Completed Orders)',
        ['Ingredient', 'Unit', 'Qty Used', 'Est. Cost', ''],
        [205, 70, 80, 90, 66],
        report.ingredientConsumption.map((c) => [
          c.name,
          c.baseUnit,
          String(c.qtyConsumed),
          money(c.estimatedCost, symbol),
          '',
        ])
      );
    }

    if (report.wastageSummary.length > 0) {
      drawTable(
        'Wastage & Recorded Loss',
        ['Inventory Item', 'Reason', 'Qty', 'Est. Loss', ''],
        [195, 110, 75, 85, 46],
        report.wastageSummary.map((w) => [
          w.name,
          w.reason.replace('_', ' '),
          `${w.quantity} ${w.baseUnit}`,
          money(w.estimatedLossCost, symbol),
          '',
        ])
      );
    }

    if (report.supplierPurchasesSummary.length > 0) {
      drawTable(
        'Supplier Purchases Summary',
        ['Supplier', 'Records', 'Total Purchased', '', ''],
        [220, 75, 120, 48, 48],
        report.supplierPurchasesSummary.map((s) => [
          s.supplierName,
          String(s.purchaseCount),
          money(s.totalAmount, symbol),
          '',
          '',
        ])
      );
    }

    doc
      .font('Helvetica')
      .fontSize(7.5)
      .fillColor('#71717A')
      .text(
        'Generated locally from the installation SQLite database. Historical order snapshots are preserved independently of current menu prices.',
        42,
        doc.page.height - 32,
        { align: 'center', width: pageWidth }
      );

    doc.end();
  });

  shell.showItemInFolder(outPath);
  return { saved: true, filePath: outPath };
}
