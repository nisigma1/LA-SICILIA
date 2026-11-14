import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { app, dialog, type BrowserWindow, type NativeImage } from 'electron';
import { inspectDatabase } from '../database/health';
import type { openQaStaff } from '../security/staffSession';
import type { LocalOperationalContext } from './localOperationalContext';
import { staffUiDriver } from './verify-staff-ui';

export async function verifyLaFlow(
  window: BrowserWindow,
  root: string,
  context: LocalOperationalContext,
  staff: ReturnType<typeof openQaStaff>,
  errors: readonly string[],
) {
  assert.equal(context.profile, 'dynamic-v11');
  const db = context.database;
  const ui = staffUiDriver(window);
  const js = (source: string) => window.webContents.executeJavaScript(source);
  const capture = async (name: string) => {
    await js('document.activeElement?.blur(); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const contents = window.webContents;
    const [width, height] = window.getContentSize();
    // The offscreen compositor can deliver an older surface after the DOM commits.
    await new Promise(resolve => setTimeout(resolve, 350));
    const paint = () => new Promise<NativeImage>((resolve, reject) => {
      const onPaint = (_event: unknown, _dirty: unknown, image: NativeImage) => {
        const size = image.getSize();
        if (size.width !== width || size.height !== height) return;
        clearTimeout(timeout);
        contents.removeListener('paint', onPaint);
        resolve(image);
      };
      const timeout = setTimeout(() => {
        contents.removeListener('paint', onPaint);
        reject(Error('Electron did not paint the current screen'));
      }, 5000);
      contents.on('paint', onPaint);
      contents.invalidate();
    });
    await paint();
    await new Promise(resolve => setTimeout(resolve, 350));
    const frame = await paint();
    fs.writeFileSync(path.join(root, name), frame.toPNG());
  };
  const click = async (selector: string) => {
    const element = `document.querySelector(${JSON.stringify(selector)})`;
    await ui.until(`!!${element} && !${element}.disabled`);
    await js(`${element}.click()`);
  };
  async function captureScreenSizes(page: 'tables' | 'stock' | 'reports') {
    const original = window.getContentSize() as [number, number];
    for (const [width, height] of [[1366, 768], [1600, 900], [1920, 1080]] as const) {
      window.setContentSize(width, height);
      await ui.until(`innerWidth === ${width} && innerHeight === ${height}`);
      await capture(width === 1366 ? `la-flow-${page}.png` : `la-flow-${page}-${width}x${height}.png`);
    }
    window.setContentSize(...original);
  }
  const fixture = JSON.parse(fs.readFileSync(path.join(root, 'la-flow-fixture.json'), 'utf8')) as {
    owner: string; waiter: string; table: string; category: string; product: string;
    stock: number; price: number; cost: number;
  };
  const pin = process.env.FOX_QA_OWNER_SECRET;
  assert.ok(pin);
  const proof = path.join(root, 'la-flow-first.json');
  const restart = fs.existsSync(proof);
  if (!restart) {
    await ui.login(fixture.waiter, pin);
    await assert.rejects(js('fox.data.restore()'), /FOX_AUTH_DENIED/);
    await assert.rejects(js('fox.finance.report({period:"ALL"})'), /FOX_AUTH_DENIED/);
    await ui.logout();
  }
  await ui.login(fixture.owner, pin);
  assert.equal(staff.status().state, 'AUTHENTICATED');

  if (!restart) {
    await ui.until('!!document.querySelector(".la-sicilia [data-page=tables]")');
    await click(`[data-position-id="${fixture.table}"]`);
    await ui.until('!!document.querySelector(".la-floor [aria-pressed=true]") && !!document.querySelector(".order-workspace [data-order-product]") && !!document.querySelector(".order-workspace [data-open-reservation]:not(:disabled)")');
    await capture('la-flow-tables-free.png');
    await click('[data-order-category="foods"]');
    await click(`[data-order-category="${fixture.category}"]`);
    await ui.until(`!!document.querySelector('[data-order-product="${fixture.product}"]')`);
    const initialSize = window.getContentSize() as [number, number];
    const initialMinimum = window.getMinimumSize() as [number, number];
    window.setMinimumSize(1, 1);
    for (const [width, height] of [[1366, 768], [1600, 900], [1920, 1080]] as const) {
      for (const scale of [1, 1.25, 1.5]) {
        const size = [Math.floor(width / scale), Math.floor(height / scale)] as const;
        window.setContentSize(...size);
        await ui.until(`innerWidth === ${size[0]} && innerHeight === ${size[1]}`);
        const fits = await js(`(() => {
          const product = document.querySelector('[data-order-product="${fixture.product}"]');
          const submit = document.querySelector('[data-submit-draft]');
          const map = document.querySelector('.la-floor-frame');
          const panel = document.querySelector('.order-workspace');
          if (!product || !submit || !map || !panel) return false;
          const r = submit.getBoundingClientRect();
          const p = panel.getBoundingClientRect();
          return r.width > 0 && r.height >= 40 && r.left >= 0 && r.right <= innerWidth &&
            r.top >= p.top && r.bottom <= p.bottom + 1 && map.clientHeight > 0 && product.clientHeight > 0;
        })()`);
        assert.ok(fits, `Map and order controls at ${width}×${height}, ${scale * 100}%`);
      }
    }
    window.setContentSize(...initialSize);
    window.setMinimumSize(...initialMinimum);
    await click(`[data-order-product="${fixture.product}"]`);
    assert.equal(db.prepare('SELECT count(*) AS n FROM orders').pluck().get(), 0);
    await captureScreenSizes('tables');
    await click('[data-submit-draft]');
    const order = await js(`fox.orders.getForTable(${JSON.stringify(fixture.table)})`);
    if (!order.order) {
      await ui.until(`fox.orders.getForTable(${JSON.stringify(fixture.table)}).then(x => !!x.order)`);
    }
    const saved = (await js(`fox.orders.getForTable(${JSON.stringify(fixture.table)})`)).order;
    assert.equal(saved.totalCents, fixture.price);
    assert.equal(saved.items.length, 1);
    await click('[data-open-checkout]');
    await click('[data-confirm-payment]');
    await ui.until('!document.querySelector("[data-confirm-payment]")');
    const duplicate = await js(`fox.orders.completeOrder(${JSON.stringify({ orderId: saved.id, expectedRevision: saved.revision })})`);
    assert.equal(duplicate.ok, false);
    assert.equal(duplicate.code, 'ALREADY_COMPLETED');
  }

  assert.equal(db.prepare('SELECT count(*) AS n FROM orders').pluck().get(), 1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM order_payments WHERE payment_method='CASH'").pluck().get(), 1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM cash_events WHERE kind='CASH_SALE_IN'").pluck().get(), 1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM inventory_movements WHERE type='SALE'").pluck().get(), 1);
  assert.equal(db.prepare('SELECT quantity FROM inventory_balances WHERE product_id=?').pluck().get(fixture.product), fixture.stock - 1);
  assert.equal(db.prepare('SELECT status FROM cafe_tables WHERE id=?').pluck().get(fixture.table), 'FREE');
  const hashes = db.prepare('SELECT payload_hash FROM receipt_documents').pluck().all();
  assert.equal(hashes.length, 1);
  const report = await js('fox.finance.report({period:"ALL"})');
  assert.equal(report.sales.summary.salesCents, fixture.price);
  assert.equal(report.sales.summary.costCents, fixture.cost);
  assert.equal(report.operatingResultCents, fixture.price - fixture.cost);
  await click('[data-nav="reports"]');
  await ui.until('document.querySelectorAll("[data-page=reports] [data-sale-id]").length===1');
  if (!restart) {
    await captureScreenSizes('reports');
    await click('[data-nav="inventory"]');
    await ui.until('!!document.querySelector("[data-page=inventory] .catalog tbody tr")');
    await captureScreenSizes('stock');
    await ui.until('Array.from(document.querySelectorAll("button")).some(b => b.textContent === "Importo menynë")');
    await js('Array.from(document.querySelectorAll("button")).find(b => b.textContent === "Importo menynë").click()');
    await ui.until('!!document.querySelector("#menu-import-file")');
    const payload = JSON.stringify({
      requestId: crypto.randomUUID(),
      items: [{ name: 'Artikull QA pa çmim', categoryId: fixture.category, sellingPriceCents: null }],
    });
    await js(`(() => {
      const picker = document.querySelector('#menu-import-file');
      const transfer = new DataTransfer();
      transfer.items.add(new File([${JSON.stringify(payload)}], 'menu-qa.json', {type:'application/json'}));
      picker.files = transfer.files;
      picker.dispatchEvent(new Event('change', {bubbles:true}));
    })()`);
    await ui.until('Array.from(document.querySelectorAll("dialog button")).some(b => b.textContent === "Importo" && !b.disabled)');
    await js('Array.from(document.querySelectorAll("dialog button")).find(b => b.textContent === "Importo").click()');
    await ui.until('document.querySelector("[data-page=inventory] .catalog tbody")?.textContent.includes("Artikull QA pa çmim")');
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path.join(root, 'la-flow-backup.sqlite') });
    assert.equal((await js('fox.data.backup()')).ok, true);
  }
  assert.deepEqual(db.prepare("SELECT selling_price_cents AS price,active FROM products WHERE name='Artikull QA pa çmim'").get(), {price:null,active:0});
  assert.equal(inspectDatabase(db, true, 'dynamic-v11'), 11);
  assert.deepEqual(db.pragma('foreign_key_check'), []);
  assert.deepEqual(errors, []);
  const evidence = { passed: true, schema: 11, hashes, salesCents: fixture.price, stock: fixture.stock - 1 };
  if (restart) assert.deepEqual(JSON.parse(fs.readFileSync(proof, 'utf8')), evidence);
  if (!restart) {
    const backup = path.join(root, 'la-flow-backup.sqlite');
    const tampered = path.join(root, 'la-flow-tampered.sqlite');
    fs.copyFileSync(backup, tampered, fs.constants.COPYFILE_EXCL);
    fs.copyFileSync(backup + '.json', tampered + '.json', fs.constants.COPYFILE_EXCL);
    fs.appendFileSync(tampered, 'tampered');
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [tampered] });
    let confirmationReached = false;
    dialog.showMessageBox = async () => {
      confirmationReached = true;
      return { response: 0, checkboxChecked: false };
    };
    assert.equal((await js('fox.data.restore()')).ok, false);
    assert.equal(confirmationReached, false);
    assert.equal(db.prepare('SELECT count(*) FROM receipt_documents').pluck().get(), 1);
    const supply = { requestId: crypto.randomUUID(), productId: fixture.product, quantity: 5 };
    assert.equal((await js(`fox.inventory.addSupply(${JSON.stringify(supply)})`)).ok, true);
    assert.equal(db.prepare('SELECT quantity FROM inventory_balances WHERE product_id=?').pluck().get(fixture.product), fixture.stock + 4);
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [backup] });
    // The runner launches a fresh process after the app exits.
    app.relaunch = () => {};
    assert.equal((await js('fox.data.restore()')).ok, true);
  }
  fs.writeFileSync(restart ? path.join(root, 'la-flow-restart.json') : proof, JSON.stringify(evidence));
}
