import { readSalesReport, salesReportStartKey } from './salesReports';
import type Database from 'better-sqlite3';
import type { TableSummary, CatalogProduct, ReportSummary, Settings } from '../../src/domain/types';
import {databaseProfile,createPositionReader} from './positions';

export const productArchivePrefix = 'la_product_archive_v1:';

export function createRepositories(db: Database.Database) {
  const profile=databaseProfile(db),dynamic=profile==='legacy-v6'?undefined:createPositionReader(db,profile);
  const repositories={
    profile,
    getTable(id:string):TableSummary|undefined {return dynamic?dynamic.get(id):repositories.listTables().find(t=>t.id===id);},
    getSalesReport: (period: unknown) => readSalesReport(db, period),
    restartSalesReports(): void {
      db.prepare(`INSERT INTO settings(key,value)
        SELECT ?, CAST(COALESCE(MAX(sale_number), 0) AS TEXT) FROM orders WHERE status='CLOSED'
        ON CONFLICT(key) DO UPDATE SET value=excluded.value`).run(salesReportStartKey);
    },
    listTables(): TableSummary[] {
      if(dynamic)return dynamic.list();
      const rows = db.prepare(`SELECT t.id,t.code,t.area,t.status,t.enabled,t.sort_order AS sortOrder,
        t.created_at AS createdAt,t.updated_at AS updatedAt,
        CASE WHEN o.id IS NULL THEN NULL ELSE COALESCE(SUM(i.quantity*i.unit_price_cents),0) END AS activeOrderTotalCents
        FROM cafe_tables t LEFT JOIN orders o ON o.table_id=t.id AND o.status='OPEN'
        LEFT JOIN order_items i ON i.order_id=o.id GROUP BY t.id ORDER BY t.sort_order`).all() as (Omit<TableSummary, 'enabled'> & { enabled: number })[];
      if (rows.some(row => row.activeOrderTotalCents !== null && !Number.isSafeInteger(row.activeOrderTotalCents))) throw new Error('Active order total exceeds safe integer cents');
      return rows.map(row => ({ ...row, enabled: row.enabled === 1 }));
    },
    listProducts(includeArchiveState = false): CatalogProduct[] {
      const archiveState = includeArchiveState
        ? `, EXISTS(SELECT 1 FROM settings s WHERE s.key='${productArchivePrefix}' || p.id) AS archived`
        : '';
      const rows = db.prepare(`SELECT p.id,p.name,p.category_id AS categoryId,c.name AS categoryName,
        p.selling_price_cents AS sellingPriceCents,p.purchase_cost_cents AS purchaseCostCents,
        p.track_inventory AS trackInventory,p.low_stock_threshold AS lowStockThreshold,p.active,
        p.created_at AS createdAt,p.updated_at AS updatedAt,b.quantity AS stockQuantity${archiveState}
        FROM products p JOIN categories c ON c.id=p.category_id
        LEFT JOIN inventory_balances b ON b.product_id=p.id ORDER BY c.sort_order,p.rowid`).all() as (Omit<CatalogProduct, 'active' | 'trackInventory' | 'archived'> & { active: number; trackInventory: number | null; archived?: number })[];
      return rows.map(({archived, ...row}) => ({ ...row, active: row.active === 1, trackInventory: row.trackInventory === null ? null : row.trackInventory === 1, ...(archived === 1 ? {archived: true as const} : {}) }));
    },
    getSettings(): Settings {
      const row = db.prepare("SELECT value FROM settings WHERE key='business_name'").get() as { value: string } | undefined;
      if (!row) throw new Error('Business name is missing');
      return { businessName: row.value };
    },
    getSummary(): ReportSummary {
      // Both IPC entry points use the same historical accounting and overflow checks.
      return readSalesReport(db, 'ALL').summary;
    },
  };return repositories;
}
