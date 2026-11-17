import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { it, vi } from 'vitest';
import { createCheckoutService } from '../electron/database/checkout';
import { createConfigurationService } from '../electron/database/configuration';
import { createFinanceService } from '../electron/database/finance';
import { createPortableOfflineBackup, recoverPortableOfflineProfile } from '../electron/database/laPortableRecovery';
import { createOrderService } from '../electron/database/orders';
import { createRepositories } from '../electron/database/repositories';
import { admitOfflineFiles, openOfflineContext, setupOpenOfflineProfile } from '../electron/main/laOfflineProfile';
import { openQaStaff } from '../electron/security/staffSession';
import { accepted } from './support/reliability';
import type { ActiveOrder, CatalogProduct, SubmitOrderDraft } from '../src/domain/types';

const protector = {
  protect: (value: Buffer) => Buffer.from(value),
  unprotect: (value: Buffer) => Buffer.from(value),
};
const open = (root: string) => openOfflineContext(admitOfflineFiles(root, protector));
const stats = (samples: number[]) => {
  const sorted = [...samples].sort((a, b) => a - b);
  return { count: sorted.length, p50Ms: sorted[Math.ceil(sorted.length * .50) - 1],
    p95Ms: sorted[Math.ceil(sorted.length * .95) - 1], maxMs: sorted.at(-1) };
};

it('reconciles and restores 15,000 real LA SICILIA order-service checkouts on disk', async () => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'fox-qa-la-load-')));
  const subdir = (name: string) => {
    const directory = path.join(root, name);
    fs.mkdirSync(directory);
    return directory;
  };
  const source = subdir('source');
  const target = subdir('restored');
  const archive = path.join(subdir('archive'), 'synthetic.lasiciliarecovery');
  const key = path.join(subdir('key'), 'synthetic.lasiciliakey');
  const out = 'outputs/la-sicilia-load';
  fs.mkdirSync(out, { recursive: true });
  const resultPath = path.join(out, path.basename(root) + '.json');
  const started = performance.now();
  const ordersMs: number[] = [], cashMs: number[] = [], burstCashMs: number[] = [];
  const daily: { day: number; count: number; cents: number }[] = [];
  let context: ReturnType<typeof open> | undefined;
  let completed: number = 0;
  let duplicateDrafts = 0, duplicateCash = 0, total = 0, trackedUnits = 0;
  const fixtureDate = new Date(2026, 5, 28, 12);
  const periods = ['TODAY', 'WEEK', 'MONTH', 'ALL'] as const;
  const initialStock = 40_000;
  let reportMs: Record<string, number> = {};
  let backupMs: number | undefined, restoreMs: number | undefined, restartMs: number | undefined;
  let databaseBytes: number | undefined, archiveBytes: number | undefined;
  try {
    setupOpenOfflineProfile(source, protector);
    context = open(source);
    const db = context.database;
    const repositories = createRepositories(db);
    const configuration = createConfigurationService(db, repositories, true);
    const catalog = repositories.listProducts();
    assert.equal(catalog.length, 61);
    assert.ok(catalog.every(product => product.active && !product.trackInventory));
    const tableIds = repositories.listTables().map(table => table.id);
    assert.equal(tableIds.length, 13);
    const tracked = catalog[0]!;
    accepted(configuration.updateProduct({ ...tracked, purchaseCostCents: 100, trackInventory: true }));
    accepted(configuration.addSupply({requestId: randomUUID(), productId: tracked.id, quantity: initialStock}));
    const orders = createOrderService(db, repositories);
    const checkout = createCheckoutService(db, orders, {internalOnly: true});
    const usedTables = new Set<string>();
    vi.useFakeTimers({ toFake: ['Date'] });
    for (let day = 1; day <= 28; day++) {
      const count = day === 28 ? 1000 : day >= 22 ? 500 : day === 21 ? 520 : 524;
      let cents = 0;
      vi.setSystemTime(new Date(2026, 5, day, 12));
      for (let n = 0; n < count; n++) {
        const product: CatalogProduct = catalog[1 + completed % (catalog.length - 1)]!;
        const tableId: string = tableIds[completed % tableIds.length]!;
        const quantity = 1 + (completed % 3);
        const items = [
          {productId: tracked.id, expectedUnitPriceCents: tracked.sellingPriceCents!, quantity},
          {productId: product.id, expectedUnitPriceCents: product.sellingPriceCents!, quantity: 1},
        ];
        const expected: number = tracked.sellingPriceCents! * quantity + product.sellingPriceCents!;
        const request: SubmitOrderDraft = {requestId: randomUUID(), tableId, expectedRevision: null, items};
        const orderStarted = performance.now();
        const order: ActiveOrder = accepted(orders.submitDraft(request)).order!;
        ordersMs.push(performance.now() - orderStarted);
        assert.equal(order.totalCents, expected);
        if (n % 100 === 0) {
          assert.equal(accepted(orders.submitDraft(request)).order?.id, order.id);
          duplicateDrafts++;
        }
        const payment = {orderId: order.id, expectedRevision: order.revision};
        const cashStarted = performance.now();
        const paid = accepted(checkout.completeOrder(payment));
        const elapsed = performance.now() - cashStarted;
        cashMs.push(elapsed);
        if (day === 28) burstCashMs.push(elapsed);
        assert.equal(paid.totalCents, expected);
        assert.equal(paid.saleNumber, completed + 1);
        assert.equal(Boolean(paid.receiptWarning), false);
        if (n % 100 === 0) {
          const retry = checkout.completeOrder(payment);
          assert.equal(retry.ok, false);
          if (!retry.ok) assert.equal(retry.code, 'ALREADY_COMPLETED');
          duplicateCash++;
        }
        usedTables.add(tableId);
        trackedUnits += quantity;
        cents += expected;
        completed++;
      }
      daily.push({day, count, cents});
      if (day % 7 === 0) console.info('LA_LOAD', JSON.stringify({day, completed, elapsedMs: performance.now() - started}));
      total += cents;
    }
    vi.useRealTimers();
    assert.equal(usedTables.size, 13);
    assert.equal(completed, 15_000);
    const month = { count: completed, cents: total };
    const week = { count: 4000, cents: daily.slice(-7).reduce((sum, day) => sum + day.cents, 0) };
    const day = { count: 1000, cents: daily.at(-1)!.cents };
    const expectedByPeriod = { TODAY: day, WEEK: week, MONTH: month, ALL: month };
    const verifyDatabase = (current: ReturnType<typeof open>) => {
      const data = current.database;
      assert.equal(data.pragma('integrity_check', {simple: true}), 'ok');
      assert.deepEqual(data.pragma('foreign_key_check'), []);
      assert.deepEqual(data.prepare('SELECT COUNT(*) AS n FROM orders WHERE status = ?').get('CLOSED'), {n: completed});
      assert.deepEqual(data.prepare("SELECT COUNT(*) AS n FROM order_payments WHERE payment_method = 'CASH'").get(), {n: completed});
      assert.deepEqual(data.prepare('SELECT COUNT(*) AS n FROM receipt_documents').get(), {n: completed});
      assert.deepEqual(data.prepare("SELECT COUNT(*) AS n FROM orders WHERE status = 'OPEN'").get(), {n: 0});
      assert.deepEqual(data.prepare("SELECT COUNT(*) AS n, SUM(quantity_delta) AS units FROM inventory_movements WHERE type = 'SALE'").get(), {n: completed, units: -trackedUnits});
      assert.deepEqual(data.prepare('SELECT quantity FROM inventory_balances WHERE product_id = ?').get(tracked.id), {quantity: initialStock - trackedUnits});
      const finance = createFinanceService(data, () => fixtureDate);
      const timings: Record<string, number> = {};
      for (const period of periods) {
        const before = performance.now();
        const report = finance.report({period});
        timings[period] = performance.now() - before;
        assert.equal(report.sales.summary.completedOrders, expectedByPeriod[period].count);
        assert.equal(report.sales.summary.salesCents, expectedByPeriod[period].cents);
        assert.equal(report.sales.cashCents, expectedByPeriod[period].cents);
      }
      const hashes = data.prepare('SELECT payload_hash FROM receipt_documents ORDER BY sale_id').all();
      return {timings, digest: createHash('sha256').update(JSON.stringify(hashes)).digest('hex')};
    };
    const baseline = verifyDatabase(context);
    reportMs = baseline.timings;
    const loadEvidence = { completed, tables: usedTables.size, expectedByPeriod, duplicateDrafts, duplicateCash,
      totalCents: total, trackedUnits, order: stats(ordersMs), cash: stats(cashMs),
      thousandOrderDayCash: stats(burstCashMs), reportMs, writeAndReconcileMs: performance.now() - started };
    fs.writeFileSync(resultPath, JSON.stringify({phase: 'load verified; recovery pending', ...loadEvidence}, null, 2));
    const staff = openQaStaff(context, { localOpenAccess: true });
    try {
      const authority = staff.authorization.admit('fox:data:backup-portable', []);
      const start = performance.now();
      await createPortableOfflineBackup(context, archive, key, () => authority.assertCurrent());
      backupMs = performance.now() - start;
    } finally { staff.close(); }
    databaseBytes = fs.statSync(db.name).size;
    archiveBytes = fs.statSync(archive).size;
    context.close();
    context = undefined;
    const restoreStarted = performance.now();
    await recoverPortableOfflineProfile(target, protector, archive, key, null);
    restoreMs = performance.now() - restoreStarted;
    const reopenStarted = performance.now();
    context = open(target);
    restartMs = performance.now() - reopenStarted;
    assert.equal(verifyDatabase(context).digest, baseline.digest);
    fs.writeFileSync(resultPath, JSON.stringify({passed: true, ...loadEvidence, simulatedDates: '2026-06-01 to 2026-06-28',
      backupMs, restoreMs, restartMs, databaseBytes, archiveBytes, elapsedMs: performance.now() - started,
      note: 'Sequential real services, on-disk SQLite. Simulated dates and test-only key protector. Multi-device not tested.'}, null, 2));
  } catch (error) {
    fs.writeFileSync(resultPath, JSON.stringify({passed: false, completed, daily, error: String(error)}, null, 2));
    throw error;
  } finally {
    if (vi.isFakeTimers()) vi.useRealTimers();
    context?.close();
    assert.ok(path.dirname(root) === fs.realpathSync.native(os.tmpdir()) && path.basename(root).startsWith('fox-qa-la-load-'));
    fs.rmSync(root, {recursive:true, force:true});
  }
}, 900_000);
