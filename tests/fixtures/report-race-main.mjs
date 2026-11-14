import { app, BrowserWindow, ipcMain } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { openDatabase } from '../../electron/database/connection';
import { createFinanceService } from '../../electron/database/finance';

const directory = process.argv[2];
assert(directory && fs.existsSync(path.join(directory, '.fox-qa.json')));
app.setPath('userData', directory);
const results = [];
let db, finance, window, writeCalls;
const deadline = setTimeout(() => app.exit(2), 30000);
app.whenReady().then(async () => {
  window = new BrowserWindow({ show: false, width: 1366, height: 768,
    webPreferences: { preload: path.join(directory, 'preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, offscreen: true,
      backgroundThrottling: false } });
  ipcMain.handle('audit:save-expense', (event, value) => {
    assert.equal(event.sender, window.webContents);
    assert.equal(event.senderFrame, window.webContents.mainFrame);
    writeCalls++;
    return finance.saveExpense(value);
  });
  for (const [channel, action] of [['audit:cash-preview', 'cashPreview'], ['audit:close-cash', 'closeCash']]) {
    ipcMain.handle(channel, (event, value) => {
      assert.equal(event.sender, window.webContents);
      assert.equal(event.senderFrame, window.webContents.mainFrame);
      return finance[action](value);
    });
  }
  const js = code => window.webContents.executeJavaScript(code);
  const until = async code => {
    const limit = Date.now() + 4000;
    while (Date.now() < limit) {
      if (await js(code)) return;
      await new Promise(resolve => setTimeout(resolve, 15));
    }
    throw Error('UI condition deadline: ' + code);
  };
  const requestCount = () => js('window.reportAudit.requests.length');
  const settle = async (index, cents) => {
    await js(`window.reportAudit.resolve(${index},${cents})`);
    // A task/frame boundary observes React updates, never delays production reads.
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  };
  const selectPeriod = async value => {
    const before = await requestCount();
    await js(`(()=>{const el=document.querySelector('.report-filter select');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,${JSON.stringify(value)});
      el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await until(`window.reportAudit.requests.length===${before + 1}`);
    return before;
  };
  const tab = async id => {
    await js(`document.querySelector('[data-finance-tab=${id}]').click()`);
    await until(`document.querySelector('[data-finance-tab=${id}]').getAttribute('aria-pressed')==='true'`);
  };
  const saveExpense = async double => {
    await tab('expenses');
    await js("document.querySelector('[data-add-expense]').click()");
    await until("Boolean(document.querySelector('#expense-amount'))");
    await js(`(()=>{const el=document.querySelector('#expense-amount');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'1');
      el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await js('new Promise(resolve=>requestAnimationFrame(resolve))');
    const before = await requestCount();
    await js(`(()=>{const button=document.querySelector('button[form=expense-form]');button.click();${double ? 'button.click();' : ''}})()`);
    await until(`window.reportAudit.requests.length===${before + 1}`);
    assert.equal(writeCalls, 1);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM expenses').get().n, 1);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM expense_revisions').get().n, 1);
    return before;
  };
  const cases = ['ALL_TODAY', 'TODAY_CUSTOM', 'TAB_CONTEXT', 'UNMOUNT', 'EXPENSE_ONCE', 'CASH_FEEDBACK'];
  for (const name of cases) {
    db = openDatabase(':memory:'); finance = createFinanceService(db); writeCalls = 0;
    try {
      await window.loadFile(path.join(directory, 'index.html'));
      await until('window.reportAudit?.requests.length===1');
      await settle(0, 10000);
      await until('Boolean(document.querySelector(".report-kpis"))');
      if (name === 'CASH_FEEDBACK') {
        await tab('cash');
        await until('Boolean(document.querySelector("#cash-opening"))');
        const field = async (id, value) => {
          await js(`(()=>{const el=document.getElementById(${JSON.stringify(id)});
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});
            el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        };
        await field('cash-opening', '50');
        await until('document.querySelector("[data-expected-cash]")?.textContent==="50.00 €"');
        await field('cash-counted', '50');
        await until('Boolean(document.querySelector("[data-close-cash]"))');
        await js('document.querySelector("[data-close-cash]").click()');
        await until('window.reportAudit.requests.length===2');
        assert(await js('document.querySelector(".cash-form")?.textContent.includes("Arka u mbyll")'),
          'Same-period report refresh discarded the cash-close confirmation');
        await settle(1, 10000);
        assert(await js('document.querySelector(".cash-form")?.textContent.includes("Arka u mbyll")'));
        assert.equal(db.prepare('SELECT COUNT(*) n FROM cash_closes').get().n, 1);
        assert.equal(writeCalls, 0);
        results.push({ name, passed: true, expenseWrites: 0, cashCloses: 1 });
        continue;
      }
      if (name === 'TODAY_CUSTOM') {
        const first = await selectPeriod('TODAY'); await settle(first, 3000);
        await until('document.querySelector(".report-kpis dd")?.textContent==="30.00 €"');
      }
      const old = await saveExpense(name === 'EXPENSE_ONCE');
      if (name === 'UNMOUNT') {
        await js('window.reportAudit.unmount()');
        await until('Boolean(document.querySelector("[data-outside]"))');
        await js('window.reportAudit.mount()');
        await until(`window.reportAudit.requests.length===${old + 2}`);
        await settle(old + 1, 4200); await settle(old, 10000);
        assert.equal(await js('document.querySelector(".report-kpis dd").textContent'), '42.00 €');
      } else if (name === 'TAB_CONTEXT' || name === 'EXPENSE_ONCE') {
        // Tabs share the same finance query: changing view must retain valid
        // period data and must not resubmit the committed expense.
        await tab('overview'); await settle(old, 7500);
        await until('document.querySelector(".report-kpis dd")?.textContent==="75.00 €"');
        assert.equal(await js('document.querySelector(".report-filter select").value'), 'ALL');
      } else {
        const expectedPeriod = name === 'TODAY_CUSTOM' ? 'CUSTOM' : 'TODAY';
        const current = await selectPeriod(expectedPeriod);
        const cents = expectedPeriod === 'CUSTOM' ? 7000 : 3000;
        await settle(current, cents); await tab('overview');
        const expectedText = (cents / 100).toFixed(2) + ' €';
        await until(`document.querySelector('.report-kpis dd')?.textContent===${JSON.stringify(expectedText)}`);
        await settle(old, name === 'TODAY_CUSTOM' ? 3000 : 10000);
        assert.equal(await js('document.querySelector(".report-filter select").value'), expectedPeriod);
        assert.equal(await js('document.querySelector(".report-kpis dd").textContent'), expectedText);
      }
      assert.equal(writeCalls, 1);
      assert.equal(db.prepare('SELECT COUNT(*) n FROM expenses').get().n, 1);
      assert.equal(db.pragma('quick_check', { simple: true }), 'ok');
      assert.deepEqual(db.pragma('foreign_key_check'), []);
      results.push({ name, passed: true, expenseWrites: writeCalls });
    } catch (error) {
      results.push({ name, passed: false, error: String(error.stack) });
    } finally { db.close(); }
  }
  fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify(results, null, 2));
  clearTimeout(deadline); window.destroy(); app.quit();
}).catch(error => {
  fs.writeFileSync(path.join(directory, 'runner-error.txt'), String(error.stack));
  clearTimeout(deadline); app.exit(1);
});
