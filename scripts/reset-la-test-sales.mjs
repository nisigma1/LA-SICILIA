import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { categoryKeyV1 } from '../src/domain/categories.ts';
import { hospitalityGeometryFitsV1, hospitalityLabelKeyV1, hospitalityUuidV1 } from '../src/domain/hospitality.ts';

const sales = "SELECT id FROM orders WHERE status='CLOSED'";
const changes = [
  ['receipt_print_attempts', `job_id IN (SELECT id FROM receipt_print_jobs WHERE sale_id IN (${sales}))`],
  ['receipt_print_jobs', `sale_id IN (${sales})`],
  ['receipt_generation_errors', `sale_id IN (${sales})`],
  ['receipt_documents', `sale_id IN (${sales})`],
  ['cash_events', `kind='CASH_SALE_IN' AND sale_id IN (${sales})`],
  ['inventory_movements', `type='SALE' AND related_order_id IN (${sales})`],
  ['order_payments', `order_id IN (${sales})`],
  ['order_items', `order_id IN (${sales})`],
  ['orders', "status='CLOSED'"],
];

const digest = data => createHash('sha256').update(JSON.stringify(data, (_, v) => typeof v === 'bigint' ? String(v) : v)).digest('hex');
const rows = (db, table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
const stock = db => digest(['categories', 'products', 'inventory_balances'].map(table => rows(db, table)));
const schema = db => db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY type,name").all();

function openDatabase(file, readOnly = false) {
  const db = new DatabaseSync(file, { readOnly });
  db.function('fox_category_key_v1', { deterministic: true }, categoryKeyV1);
  db.function('fox_label_key_v1', { deterministic: true }, hospitalityLabelKeyV1);
  db.function('fox_uuid_v1', { deterministic: true }, hospitalityUuidV1);
  db.function('fox_geometry_fits_v1', { deterministic: true, varargs: true }, hospitalityGeometryFitsV1);
  return db;
}

function checkIntegrity(db) {
  assert.deepEqual(db.prepare('PRAGMA integrity_check').all().map(row => row.integrity_check), ['ok']);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
}

export function reviewTestSales(db) {
  assert.equal(db.prepare("SELECT value FROM settings WHERE key='malera_application_variant_v1'").get()?.value, 'la-sicilia');
  assert.equal(db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get().version, 11);
  const orders = db.prepare(`SELECT id,sale_number,closed_at FROM orders WHERE id IN (${sales}) ORDER BY id`).all();
  const amounts = db.prepare(`SELECT order_id,quantity,unit_price_cents FROM order_items WHERE order_id IN (${sales}) ORDER BY id`);
  amounts.setReadBigInts(true);
  const items = amounts.all();
  const total = items.reduce((sum, item) => sum + item.quantity * item.unit_price_cents, 0n);
  const closedCashSessions = db.prepare(`SELECT COUNT(DISTINCT c.session_id) AS count FROM cash_events e
    JOIN cash_closes c ON c.session_id=e.session_id WHERE e.kind='CASH_SALE_IN' AND e.sale_id IN (${sales})`).get().count;
  return { sales: orders.length, cents: String(total), closedCashSessions, fingerprint: digest([orders,items,stock(db),closedCashSessions]) };
}

export function resetTestSales(filename, expected, backupDirectory) {
  const db = openDatabase(filename);
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000; BEGIN IMMEDIATE');
    const before = reviewTestSales(db);
    assert.equal(before.fingerprint, expected, 'Shitjet ose stoku ndryshuan. Bëje përsëri kontrollin.');
    assert.equal(before.closedCashSessions, 0, 'Disa shitje testuese janë në arka të mbyllura. Duhet verifikuar arkivi i tyre para reset-it.');
    if (!before.sales) {
      db.exec('ROLLBACK');
      return { sales: 0, cents: '0', backup: null };
    }
    checkIntegrity(db);
    const savedStock = stock(db);
    const savedSchema = schema(db);
    fs.mkdirSync(backupDirectory, { recursive: true });
    const backup = path.join(backupDirectory, `para-heqjes-se-provave-${randomUUID()}.sqlite`);
    // The writer lock fixes the reviewed data while a second connection snapshots it.
    const reader = openDatabase(filename, true);
    try { reader.prepare('VACUUM INTO ?').run(backup); }
    finally { reader.close(); }
    const archive = openDatabase(backup, true);
    try {
      checkIntegrity(archive);
      assert.equal(reviewTestSales(archive).fingerprint, expected, 'Kopja rezervë nuk përputhet me kontrollin.');
    } finally { archive.close(); }
    const backupFd = fs.openSync(backup, 'r+');
    try { fs.fsyncSync(backupFd); }
    finally { fs.closeSync(backupFd); }

    const targets = new Set(changes.map(([table]) => table));
    const triggers = savedSchema.filter(entry => entry.type === 'trigger' && targets.has(entry.tbl_name));
    for (const trigger of triggers) db.exec(`DROP TRIGGER "${trigger.name.replaceAll('"', '""')}"`);
    for (const [table, filter] of changes) db.exec(`DELETE FROM ${table} WHERE ${filter}`);
    for (const trigger of triggers) db.exec(trigger.sql);
    db.prepare("DELETE FROM settings WHERE key='la_sales_report_start_v1'").run();
    assert.deepEqual(schema(db), savedSchema);
    assert.equal(stock(db), savedStock, 'Produktet ose gjendja e stokut ndryshuan.');
    checkIntegrity(db);
    const after = reviewTestSales(db);
    assert.equal(after.sales, 0);
    assert.equal(after.cents, '0');
    db.exec('COMMIT');
    return { sales: after.sales, cents: after.cents, backup };
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  } finally { db.close(); }
}

function getDellProfile() {
  assert.equal(process.platform, 'win32');
  const system = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '$ErrorActionPreference="Stop"; (Get-CimInstance Win32_ComputerSystem).Manufacturer; @(Get-Process | Where-Object ProcessName -eq "LA SICILIA MALERA POS").Count',
  ], { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/);
  assert.match(system[0], /\bDell\b/i, 'Kryeje këtë vetëm në Dell-in e LA SICILIA-s.');
  assert.equal(system[1], '0', 'Mbylle LA SICILIA para se të vazhdosh.');
  assert.ok(process.env.APPDATA && process.env.LOCALAPPDATA, 'Mungon profili Windows.');
  const profile = path.join(process.env.APPDATA, 'LA SICILIA MALERA POS', 'offline-v1', 'profile-v1');
  const filename = path.join(profile, 'fox.sqlite');
  assert.ok(fs.lstatSync(filename).isFile() && path.relative(filename, fs.realpathSync.native(filename)) === '');
  return { filename, backupDirectory: path.join(process.env.LOCALAPPDATA, 'LA SICILIA Backups', 'Shitje testuese') };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const [mode, fingerprint, ...extra] = process.argv.slice(2);
    assert.ok(extra.length === 0 && (mode === '--review' && fingerprint === undefined || mode === '--apply' && /^[a-f0-9]{64}$/.test(fingerprint)), 'Përdor --review ose --apply <fingerprint>.');
    const { filename, backupDirectory } = getDellProfile();
    if (mode === '--apply') {
      console.log(JSON.stringify(resetTestSales(filename, fingerprint, backupDirectory)));
    } else {
      const db = openDatabase(filename, true);
      try { console.log(JSON.stringify(reviewTestSales(db))); }
      finally { db.close(); }
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
