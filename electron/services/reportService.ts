import { getDb, nowIso, roundMoney } from '../db/database';
import { computeOrderSummary, listOrders, resolveDateBounds } from './orderService';
import { listInventoryItems, listPurchases, listWastageRecords } from './inventoryService';
import { getBusinessSettings } from './settingsService';
import type { OrderFilter, ReportData } from '../shared/types';

function roundQty(v: number): number {
  return Math.round((Number.isFinite(v) ? v : 0) * 1000) / 1000;
}

export function buildReportData(filter: OrderFilter, preparedByName: string): ReportData {
  const bounds = resolveDateBounds(filter);
  const orders = listOrders(filter);
  const business = getBusinessSettings();

  // Wastage & Other Loss in selected date range
  const wastageList = listWastageRecords(
    bounds.startIso ? bounds.startDateInput : undefined,
    bounds.endIso ? bounds.endDateInput : undefined
  );
  let totalWastageLoss = 0;
  let totalOtherLoss = 0;
  const wastageAgg = new Map<
    string,
    { name: string; reason: string; baseUnit: string; quantity: number; estimatedLossCost: number }
  >();

  for (const w of wastageList) {
    if (w.reason === 'other') totalOtherLoss += w.estimatedLossCost;
    else totalWastageLoss += w.estimatedLossCost;
    const key = `${w.inventoryItemName}::${w.reason}`;
    const cur = wastageAgg.get(key) ?? {
      name: w.inventoryItemName,
      reason: w.reason,
      baseUnit: w.baseUnit,
      quantity: 0,
      estimatedLossCost: 0,
    };
    cur.quantity = roundQty(cur.quantity + w.quantity);
    cur.estimatedLossCost = roundMoney(cur.estimatedLossCost + w.estimatedLossCost);
    wastageAgg.set(key, cur);
  }

  const summary = computeOrderSummary(orders, totalWastageLoss, totalOtherLoss);

  const productMap = new Map<
    string,
    { name: string; category: string; quantitySold: number; revenue: number; cost: number; estimatedProfit: number }
  >();
  const dealMap = new Map<
    string,
    { name: string; quantitySold: number; revenue: number; cost: number; estimatedProfit: number }
  >();
  const addonMap = new Map<
    string,
    { name: string; quantitySold: number; revenue: number; cost: number; estimatedProfit: number }
  >();

  for (const order of orders) {
    if (order.status !== 'completed') continue;

    for (const item of order.items) {
      const addonRev = item.addons.reduce((s, a) => s + a.lineTotal, 0);
      const addonCost = item.addons.reduce((s, a) => s + a.lineCost, 0);
      const baseCost = roundMoney(item.lineCost - addonCost);
      const baseProfit = roundMoney(item.lineTotal - baseCost);

      if (item.itemType === 'product') {
        const key = `${item.nameSnapshot}::${item.categorySnapshot}`;
        const existing = productMap.get(key) ?? {
          name: item.nameSnapshot,
          category: item.categorySnapshot || 'Product',
          quantitySold: 0,
          revenue: 0,
          cost: 0,
          estimatedProfit: 0,
        };
        existing.quantitySold += item.quantity;
        existing.revenue = roundMoney(existing.revenue + item.lineTotal);
        existing.cost = roundMoney(existing.cost + baseCost);
        existing.estimatedProfit = roundMoney(existing.estimatedProfit + baseProfit);
        productMap.set(key, existing);
      } else {
        const key = item.nameSnapshot;
        const existing = dealMap.get(key) ?? {
          name: item.nameSnapshot,
          quantitySold: 0,
          revenue: 0,
          cost: 0,
          estimatedProfit: 0,
        };
        existing.quantitySold += item.quantity;
        existing.revenue = roundMoney(existing.revenue + item.lineTotal);
        existing.cost = roundMoney(existing.cost + baseCost);
        existing.estimatedProfit = roundMoney(existing.estimatedProfit + baseProfit);
        dealMap.set(key, existing);
      }

      for (const a of item.addons) {
        const cur = addonMap.get(a.nameSnapshot) ?? {
          name: a.nameSnapshot,
          quantitySold: 0,
          revenue: 0,
          cost: 0,
          estimatedProfit: 0,
        };
        cur.quantitySold += a.quantity;
        cur.revenue = roundMoney(cur.revenue + a.lineTotal);
        cur.cost = roundMoney(cur.cost + a.lineCost);
        cur.estimatedProfit = roundMoney(cur.estimatedProfit + (a.lineTotal - a.lineCost));
        addonMap.set(a.nameSnapshot, cur);
      }
      void addonRev;
    }
  }

  // Ingredient Consumption in period from stock_movements
  const db = getDb();
  const consClauses = ["movement_type IN ('recipe_consumption', 'addon_consumption')"];
  const consParams: string[] = [];
  if (bounds.startIso && bounds.endIso) {
    consClauses.push('created_at >= ? AND created_at <= ?');
    consParams.push(bounds.startIso, bounds.endIso);
  }
  const ingredientConsumption = db
    .prepare(`
      SELECT inventory_item_name, base_unit,
             SUM(qty_deducted) as qty_consumed,
             SUM(qty_deducted * unit_cost_snapshot) as est_cost
      FROM stock_movements
      WHERE ${consClauses.join(' AND ')}
      GROUP BY inventory_item_name, base_unit
      ORDER BY est_cost DESC
    `)
    .all(...consParams)
    .map((r) => ({
      name: String(r.inventory_item_name),
      baseUnit: String(r.base_unit),
      qtyConsumed: roundQty(Number(r.qty_consumed)),
      estimatedCost: roundMoney(Number(r.est_cost)),
    }));

  // Supplier purchases summary in period
  const purchases = listPurchases(
    bounds.startIso
      ? { range: 'custom', startDate: bounds.startDateInput, endDate: bounds.endDateInput }
      : { range: 'all' }
  );
  const supMap = new Map<string, { supplierName: string; purchaseCount: number; totalAmount: number }>();
  for (const p of purchases) {
    const cur = supMap.get(p.supplierName) ?? {
      supplierName: p.supplierName,
      purchaseCount: 0,
      totalAmount: 0,
    };
    cur.purchaseCount += 1;
    cur.totalAmount = roundMoney(cur.totalAmount + p.totalAmount);
    supMap.set(p.supplierName, cur);
  }

  const invItems = listInventoryItems({ includeArchived: false });
  const totalStockValuation = roundMoney(invItems.reduce((s, i) => s + i.totalStockValue, 0));

  return {
    periodLabel: bounds.label,
    startDate: bounds.startDateInput,
    endDate: bounds.endDateInput,
    generatedAt: nowIso(),
    preparedBy: preparedByName,
    business,
    summary,
    productBreakdown: Array.from(productMap.values()).sort((a, b) => b.revenue - a.revenue),
    dealBreakdown: Array.from(dealMap.values()).sort((a, b) => b.revenue - a.revenue),
    addonBreakdown: Array.from(addonMap.values()).sort((a, b) => b.revenue - a.revenue),
    ingredientConsumption,
    wastageSummary: Array.from(wastageAgg.values()).sort(
      (a, b) => b.estimatedLossCost - a.estimatedLossCost
    ),
    supplierPurchasesSummary: Array.from(supMap.values()).sort(
      (a, b) => b.totalAmount - a.totalAmount
    ),
    totalStockValuation,
    orders,
  };
}
