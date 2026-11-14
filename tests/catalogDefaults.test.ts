import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../electron/database/connection';
import { seed } from '../electron/database/seed';
import { migrations } from '../electron/database/migrations';
import { inspectDatabase } from '../electron/database/health';
import { createBackup } from '../electron/database/backups';
import { replaceDatabase } from '../electron/database/restore';
import { createRepositories } from '../electron/database/repositories';
import { createOrderService } from '../electron/database/orders';
import { createCheckoutService } from '../electron/database/checkout';
import { readSalesReport } from '../electron/database/salesReports';
import { tableDisplayCode } from '../src/presentation/tableIdentity';

let db: Database.Database, directory: string, filename: string;
const catalog = () => ({
  products: db.prepare('SELECT * FROM products ORDER BY id').all(),
  balances: db.prepare('SELECT * FROM inventory_balances ORDER BY product_id').all(),
});
const configure = () => {
  db.prepare(`UPDATE products SET name='Owner coffee',active=0,selling_price_cents=175,
    purchase_cost_cents=65,track_inventory=1,low_stock_threshold=12 WHERE id='KAFE-1'`).run();
  db.prepare("UPDATE inventory_balances SET quantity=37 WHERE product_id='KAFE-1'").run();
  db.prepare("UPDATE products SET name='Owner retained legacy item',active=0 WHERE id='KAFE-2'").run();
};
const restart = () => { seed(db); db.close(); db = openDatabase(filename, '0.7.2-rc.4'); };
beforeEach(() => {
  directory = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'fox-catalog-')));
  filename = path.join(directory, 'fox.sqlite');
  db = openDatabase(filename, '0.7.2-rc.4');
});
afterEach(() => {
  if (db.open) db.close();
  const relative = path.relative(fs.realpathSync.native(os.tmpdir()), fs.realpathSync.native(directory));
  if (!relative.startsWith('fox-catalog-') || relative.includes(path.sep) || path.isAbsolute(relative)) {
    throw Error('Unsafe owned catalog-test cleanup');
  }
  fs.rmSync(directory, { recursive: true });
});

describe('BUG-02 fresh defaults and existing catalog preservation', () => {
  it('seeds the four approved names on a truly fresh database', () => {
    const names = db.prepare("SELECT id,name FROM products WHERE id IN ('KAFE-1','KAFE-4','KAFE-5','KAFE-8') ORDER BY id").all();
    expect(names).toEqual([
      { id: 'KAFE-1', name: 'Ekspreso' }, { id: 'KAFE-4', name: 'Makiato e vogël' },
      { id: 'KAFE-5', name: 'Makiato e madhe' }, { id: 'KAFE-8', name: 'Kafe Amerikane' },
    ]);
  });
  it('keeps KAFE-2 as an inactive fresh record without inventing configuration', () => {
    expect(createRepositories(db).listProducts().find(p => p.id === 'KAFE-2')).toMatchObject({
      name: 'Espresso pa plum', active: false, sellingPriceCents: null,
      purchaseCostCents: null, stockQuantity: null, trackInventory: null, lowStockThreshold: null,
    });
    expect(db.prepare("SELECT COUNT(*) n FROM products WHERE active=1").get()).toEqual({ n: 20 });
  });
  it('preserves an owner name through reseed and real close/reopen', () => {
    configure(); const before = catalog(); restart(); expect(catalog()).toEqual(before);
    expect(createRepositories(db).listProducts().find(p => p.id === 'KAFE-1')?.name).toBe('Owner coffee');
  });
  it('does not reactivate an existing inactive product on startup', () => {
    configure(); const before = catalog(); restart(); expect(catalog()).toEqual(before);
    expect(createRepositories(db).listProducts().find(p => p.id === 'KAFE-2')?.active).toBe(false);
  });
  it('does not disable an existing explicitly active KAFE-2', () => {
    db.prepare("UPDATE products SET active=1,name='Owner enabled item' WHERE id='KAFE-2'").run();
    const before = catalog(); restart(); expect(catalog()).toEqual(before);
    expect(createRepositories(db).listProducts().find(p => p.id === 'KAFE-2')?.active).toBe(true);
  });
  it('preserves a configured selling price through restart', () => {
    configure(); const before = catalog(); restart(); expect(catalog()).toEqual(before);
    expect(createRepositories(db).listProducts().find(p => p.id === 'KAFE-1')?.sellingPriceCents).toBe(175);
  });
  it('preserves a configured purchase cost through restart', () => {
    configure(); const before = catalog(); restart(); expect(catalog()).toEqual(before);
    expect(createRepositories(db).listProducts().find(p => p.id === 'KAFE-1')?.purchaseCostCents).toBe(65);
  });
  it('preserves tracking, quantity and threshold through restart', () => {
    configure(); const before = catalog(); restart(); expect(catalog()).toEqual(before);
    expect(createRepositories(db).listProducts().find(p => p.id === 'KAFE-1')).toMatchObject({
      trackInventory: true, stockQuantity: 37, lowStockThreshold: 12,
    });
  });
  it('restores exact customized catalog values after backup, mutation and replacement', async () => {
    configure(); const before = catalog(), backup = path.join(directory, 'approved.sqlite');
    await createBackup(db, backup, '0.7.2-rc.4');
    db.prepare("UPDATE products SET name='Later change',active=1,selling_price_cents=999,purchase_cost_cents=99,track_inventory=0,low_stock_threshold=NULL WHERE id='KAFE-1'").run();
    db.prepare("UPDATE inventory_balances SET quantity=4 WHERE product_id='KAFE-1'").run();
    await replaceDatabase(db, backup, directory, '0.7.2-rc.4', () => {});
    db = openDatabase(filename, '0.7.2-rc.4');
    expect(catalog()).toEqual(before); expect(inspectDatabase(db, true)).toBe(6);
  });
  it('upgrades a representative schema-5 customized catalog without normalization', () => {
    db.close();
    const oldFile = path.join(directory, 'legacy.sqlite');
    db = new Database(oldFile);
    db.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,applied_at TEXT NOT NULL) STRICT');
    for (const migration of migrations.filter(m => m.version <= 5)) {
      db.exec(migration.sql);
      db.prepare('INSERT INTO schema_migrations VALUES (?,?)').run(migration.version, '2026-01-01T00:00:00Z');
    }
    seed(db); configure();
    db.prepare("UPDATE products SET name='Espresso',active=1 WHERE id='KAFE-1'").run();
    db.prepare("UPDATE products SET name='Amerikano',active=1 WHERE id='KAFE-8'").run();
    db.prepare("UPDATE products SET active=1 WHERE id='KAFE-2'").run();
    const before = catalog(); db.close(); db = openDatabase(oldFile, '0.7.2-rc.4');
    expect(catalog()).toEqual(before); expect(inspectDatabase(db, true)).toBe(6);
    expect(db.pragma('foreign_key_check')).toEqual([]);
  });
  it('leaves a fresh setup clean with all stable IDs and bijective table presentation', () => {
    const repo = createRepositories(db);
    const expectedCodes = [...Array.from({ length: 13 }, (_, i) => `M${i + 1}`),
      ...Array.from({ length: 4 }, (_, i) => `SH${i + 1}`), ...Array.from({ length: 10 }, (_, i) => `T${i + 1}`)];
    expect(repo.listTables().map(t => t.code)).toEqual(expectedCodes);
    expect(new Set(expectedCodes.map(tableDisplayCode)).size).toBe(27);
    expect(tableDisplayCode('M13')).toBe('J11');
    expect(repo.listProducts()).toHaveLength(21);
    expect(repo.listProducts().map(p => p.id)).toEqual([
      ...Array.from({ length: 8 }, (_, i) => `KAFE-${i + 1}`),
      ...Array.from({ length: 3 }, (_, i) => `CAJ-${i + 1}`),
      ...Array.from({ length: 4 }, (_, i) => `PIJE-${i + 1}`),
      ...Array.from({ length: 2 }, (_, i) => `UJE-${i + 1}`),
      ...Array.from({ length: 4 }, (_, i) => `ALKOOL-${i + 1}`),
    ]);
    expect(db.prepare('SELECT COUNT(*) n FROM categories').get()).toEqual({ n: 5 });
    expect(repo.listProducts().every(p => p.purchaseCostCents === null && p.sellingPriceCents === null
      && p.stockQuantity === null && p.trackInventory === null && p.lowStockThreshold === null)).toBe(true);
    for (const table of ['orders','order_items','order_payments','expenses','expense_revisions','stock_losses',
      'inventory_movements','cash_events','cash_sessions','cash_closes','table_reservations',
      'receipt_documents','receipt_print_jobs','receipt_print_attempts','receipt_generation_errors']) {
      expect(db.prepare(`SELECT COUNT(*) n FROM ${table}`).get(), table).toEqual({ n: 0 });
    }
    expect(inspectDatabase(db, true)).toBe(6);
  });
  it('preserves completed sale rows, historical receipt bytes/hash, money and inventory during reseed', () => {
    configure(); db.prepare("UPDATE products SET active=1,name='Legacy sale name' WHERE id='KAFE-1'").run();
    const orders = createOrderService(db, createRepositories(db));
    const added = orders.addProduct({ tableId: 'M5', productId: 'KAFE-1' });
    expect(added.ok).toBe(true); if (!added.ok) throw Error(added.message);
    expect(createCheckoutService(db, orders).completeOrder({ orderId: added.data.order!.id }).ok).toBe(true);
    const tables = ['orders','order_items','order_payments','receipt_documents','inventory_balances','inventory_movements','cash_events'];
    const history = () => tables.map(t => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all());
    const before = history(), report = readSalesReport(db, 'ALL');
    db.prepare("UPDATE products SET name='Owner changed later' WHERE id='KAFE-1'").run();
    restart(); expect(history()).toEqual(before); expect(readSalesReport(db, 'ALL')).toEqual(report);
    expect(report.recentSales[0]!.items[0]).toMatchObject({ name: 'Legacy sale name', unitPriceCents: 175, unitCostCents: 65 });
  });
});
