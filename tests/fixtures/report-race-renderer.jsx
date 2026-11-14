import React from 'react';
import { createRoot } from 'react-dom/client';
import { Reports } from '../../src/pages/Reports';

// Controlled reads, real SQLite expense writes through the isolated preload.
const requests = [];
const root = createRoot(document.getElementById('root'));
function report(query, salesCents) {
  return {
    startDate: query.period === 'ALL' ? '' : query.startDate ?? '2026-10-14',
    endDate: query.period === 'ALL' ? '' : query.endDate ?? '2026-10-14',
    completeness: 'COMPLETE', operatingResultCents: salesCents,
    stockLossCents: 0, missingLossCosts: 0,
    expenseCategories: [], expenses: [], expenseCount: 0,
    losses: [], lossCount: 0, closes: [], closeCount: 0,
    sales: {
      period: query,
      summary: { salesCents, costCents: 0, grossProfitCents: salesCents,
        expensesCents: 0, netProfitCents: salesCents,
        completedOrders: 1, productsSold: 1, averageOrderCents: salesCents },
      cashCents: salesCents, cardCents: 0, unknownPaymentCents: 0,
      costCoverage: { knownCostCents: 0, missingCostLines: 0,
        missingCostUnits: 0, salesWithoutCostCents: 0 },
      recentSales: [],
    },
  };
}
window.fox = { finance: {
  report: query => new Promise((resolve, reject) => requests.push({ query, resolve, reject })),
  saveExpense: value => window.auditBackend.saveExpense(value),
  cashPreview: value => window.auditBackend.cashPreview(value),
  closeCash: value => window.auditBackend.closeCash(value),
} };
window.reportAudit = {
  requests,
  resolve(index, cents) { requests[index].resolve(report(requests[index].query, cents)); },
  unmount() { root.render(<p data-outside>Outside reports</p>); },
  mount() { root.render(<Reports/>); },
};
root.render(<Reports/>);
