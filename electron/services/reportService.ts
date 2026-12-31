import { nowIso, roundMoney } from '../db/database';
import { computeOrderSummary, listOrders, resolveDateBounds } from './orderService';
import { getBusinessSettings } from './settingsService';
import type { OrderFilter, ReportData } from '../shared/types';

export function buildReportData(filter: OrderFilter, preparedByName: string): ReportData {
  const bounds = resolveDateBounds(filter);
  const orders = listOrders(filter);
  const summary = computeOrderSummary(orders);
  const business = getBusinessSettings();

  const productMap = new Map<
    string,
    { name: string; category: string; quantitySold: number; revenue: number; cost: number; estimatedProfit: number }
  >();
  const dealMap = new Map<
    string,
    { name: string; quantitySold: number; revenue: number; cost: number; estimatedProfit: number }
  >();

  // Only COMPLETED orders contribute to sales & profit breakdowns
  for (const order of orders) {
    if (order.status !== 'completed') continue;

    for (const item of order.items) {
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
        existing.cost = roundMoney(existing.cost + item.lineCost);
        existing.estimatedProfit = roundMoney(existing.estimatedProfit + item.lineProfit);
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
        existing.cost = roundMoney(existing.cost + item.lineCost);
        existing.estimatedProfit = roundMoney(existing.estimatedProfit + item.lineProfit);
        dealMap.set(key, existing);
      }
    }
  }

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
    orders,
  };
}
