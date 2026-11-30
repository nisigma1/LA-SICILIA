import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as wait } from 'node:timers/promises';
import { createQaDirectory } from './qa-directory.mjs';
import { verifyOrdering } from './verify-la-ordering-ux.mjs';
import { verifyControls } from './verify-la-controls.mjs';

const sourceQa = process.argv[2] === '--electron';
const confirmedMenu = JSON.parse(fs.readFileSync(new URL('../docs/catalog/la-sicilia-menu.json', import.meta.url), 'utf8'));
const orderingQa = sourceQa && process.argv.includes('--ordering-ux');
const electron = sourceQa ? (await import('electron')).default : undefined;
const controlsQa = sourceQa && process.argv.includes('--controls');
const portableQa = sourceQa && process.argv.includes('--recovery');
const newProfile = () => createQaDirectory('la-installer', { native: true });
const profile = newProfile();
const recoveryFiles = portableQa || controlsQa ? createQaDirectory('la-recovery', { native: true }) : undefined;
if (recoveryFiles) for (const name of ['archive', 'key']) fs.mkdirSync(path.join(recoveryFiles, name));
const root = sourceQa ? path.resolve('outputs/la-offline', path.basename(profile)) : fs.realpathSync.native(path.resolve(process.argv[2] ?? 'release'));
let manifest;
let acceptance = false;
if (sourceQa) fs.mkdirSync(root, { recursive: true });
else {
  const release = fs.realpathSync.native('release');
  assert.equal(path.dirname(root), release, 'Use a direct child of the local release directory');
  assert.match(path.basename(root), /^la-installer-(?:qa|acceptance)-[a-z0-9]+$/i);
  acceptance = path.basename(root).startsWith('la-installer-acceptance-');
  if (acceptance) {
    assert.ok(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted',
      'Acceptance installer smoke test requires a clean GitHub-hosted Windows runner');
  }
  const flavor = acceptance ? 'acceptance' : 'qa';
  manifest = JSON.parse(fs.readFileSync(path.join(root, `la-installer-${flavor}.json`), 'utf8'));
  assert.equal(manifest.edition, acceptance ? 'la-sicilia-offline-acceptance' : 'la-sicilia-offline-installer-qa');
  assert.match(manifest.artifact, acceptance ? /^LA-SICILIA-MALERA-POS-Setup-[0-9A-Za-z.-]+-x64\.exe$/ : /^LA-SICILIA-MALERA-POS-QA-Setup-[0-9A-Za-z.-]+-x64\.exe$/);
  assert.match(manifest.installerGuid, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
}
const hash = filename => createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
const installer = manifest && path.join(root, manifest.artifact);
if (installer) assert.equal(hash(installer), manifest.sha256, 'Unexpected QA artifact');
const install = path.join(profile, 'application');
const profileRoot = acceptance ? path.join(fs.realpathSync.native(process.env.APPDATA), 'LA SICILIA MALERA POS') : profile;
if (acceptance) assert.ok(!fs.existsSync(profileRoot), 'Acceptance profile must start fresh');
const data = path.join(profileRoot, 'offline-v1');
const database = path.join(data, 'profile-v1', 'fox.sqlite');
const staffStore = path.join(data, 'profile-v1', 'fox-staff-security.sqlite');
const exe = path.join(install, acceptance ? 'LA SICILIA MALERA POS.exe' : 'LA SICILIA MALERA POS QA.exe');
const unpacked = path.join(root, 'win-unpacked', path.basename(exe));
const registry = `HKCU\\Software\\${manifest?.installerGuid}`;
const env = { ...process.env };
for (const key of Object.keys(env)) if (/^(FOX_|LA_INSTALLER_|ELECTRON_RUN_AS_NODE$|NODE_OPTIONS$)/i.test(key)) delete env[key];
if (!acceptance) env.LA_INSTALLER_QA_ROOT = profile;
const checks = [];
const evidence = { installer: manifest, checks, profile, physicalDeviceAcceptance: 'NOT RUN', mode: sourceQa ? 'Stock Electron with isolated offline QA build' : acceptance ? 'Installed acceptance artifact' : 'Installed QA artifact' };
const record = value => { checks.push(value); console.log('PASS:', value); };
const resultFile = path.join(root, sourceQa ? 'electron-qa-evidence.json' : 'installed-qa-evidence.json');
const reg = () => spawnSync('reg.exe', ['query', registry, '/v', 'InstallLocation'], { windowsHide: true, encoding: 'utf8', timeout: 10000 });
let installed = false;
function run(filename, args, phase) {
  const startedAt = new Date().toISOString();
  const result = spawnSync(filename, args, { env, windowsHide: true, timeout: 90000, encoding: 'utf8' });
  evidence.lifecycle ??= [];
  evidence.lifecycle.push({ phase, filename, startedAt, exitCode: result.status, signal: result.signal,
    errorCode: result.error?.code ?? null, error: result.error?.message ?? null });
  assert.equal(result.status, 0, result.error?.message ?? `Installer process failed (${phase}, exit ${result.status})`);
}
function installVersion() {
  assert.ok(!fs.existsSync(install) && reg().status === 1, 'Refusing to overwrite an existing install');
  run(installer, ['/S', `/D=${install}`], 'install'); // NSIS requires /D last.
  assert.equal(fs.realpathSync.native(install), install);
  const registered = reg();
  assert.equal(registered.status, 0);
  const registeredPath = registered.stdout.match(/REG_SZ\s+([^\r\n]+)/)?.[1]?.trim();
  assert.ok(registeredPath, 'Missing registered install path');
  assert.equal(path.relative(install, fs.realpathSync.native(registeredPath)), '');
  assert.equal(hash(exe), hash(unpacked));
  installed = true;
}
async function uninstall() {
  assert.equal(fs.realpathSync.native(install), install);
  const entries = fs.readdirSync(install).filter(name => /^Uninstall .*\.exe$/i.test(name));
  assert.equal(entries.length, 1);
  run(path.join(install, entries[0]), ['/currentuser', '/S'], 'uninstall');
  for (let attempt = 0; attempt < 100 && (fs.existsSync(exe) || reg().status === 0); attempt++) await wait(100);
  assert.ok(!fs.existsSync(exe) && reg().status === 1, 'Isolated QA uninstall incomplete');
  installed = false;
}
async function installedRenderer(visit, profileRoot = profile, launchArgs = [], willRestart = false) {
  const port = await new Promise((resolve, reject) => {
    const server = net.createServer().once('error', reject);
    server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
  });
  const entry = recoveryFiles ? path.resolve('scripts/la-recovery-electron-qa.cjs') : '.';
  const child = spawn(sourceQa ? electron : exe, [`--remote-debugging-port=${port}`, ...(sourceQa ? ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', entry] : []), ...launchArgs], {
    env: { ...env, ...(!acceptance ? { LA_INSTALLER_QA_ROOT: profileRoot } : {}), ...(recoveryFiles ? { LA_RECOVERY_QA_FILES: recoveryFiles } : {}) },
    windowsHide: true, stdio: ['ignore','ignore','pipe'],
  });
  let stderr = '';
  child.stderr.on('data', bytes => { if (stderr.length < 16000) stderr += bytes.toString(); });
  let socket;
  let closing = false;
  try {
    const attach = async prefix => {
      let page;
      for (let attempt = 0; attempt < 100 && child.exitCode === null; attempt++) {
        try {
          const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(500) })).json();
          page = pages.find(entry => entry.type === 'page' && entry.url.startsWith(prefix) &&
            (!entry.url.startsWith('file:') || entry.url === pathToFileURL(path.resolve('dist/index.html')).href || !sourceQa));
          if (page) break;
        } catch { /* allow renderer startup */ }
        await wait(150);
      }
      assert.ok(page, `Offline renderer did not start (exit ${child.exitCode}): ${stderr}`);
      socket?.close();
    assert.ok(new URL(page.webSocketDebuggerUrl).hostname === '127.0.0.1');
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Timed out opening QA renderer')), 3000);
      socket.onopen = () => { clearTimeout(timer); resolve(); };
      socket.onerror = () => { clearTimeout(timer); reject(Error('Failed opening QA renderer')); };
    });
    let seq = 0;
    const command = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++seq;
      const finish = () => { clearTimeout(timer); socket.removeEventListener('message', receive); };
      function receive(event) {
        const message = JSON.parse(event.data);
        if (message.id !== id) return;
        finish();
        if (message.error) reject(Error(message.error.message)); else resolve(message.result);
      }
      const timer = setTimeout(() => { finish(); reject(Error(`Timed out: ${method}`)); }, 6000);
      socket.addEventListener('message', receive);
      socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async expression => {
      const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }).catch(error => {
        throw Error(error.message + ' (' + expression.slice(0, 120) + ')', { cause: error });
      });
      assert.ok(!result.exceptionDetails, 'QA renderer evaluation failed');
      return result.result.value;
    };
      return { evaluate, command };
    };
    const { command } = await visit(attach);
    closing = true;
    if (willRestart) return;
    if (process.platform === 'win32') {
      // Exercise the same close request as the title-bar button. Page.close
      // closes the DevTools target directly, bypassing the native close event.
      socket?.close();
      const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `$instance = Get-Process -Id ${child.pid} -ErrorAction SilentlyContinue
         if (!$instance -or $instance.Path -ne $env:LA_QA_CLOSE_EXE) { exit 2 }
         if (!$instance.CloseMainWindow()) { exit 3 }`], {
        env: { ...env, LA_QA_CLOSE_EXE: fs.realpathSync.native(child.spawnfile) },
        windowsHide: true, timeout: 12000, encoding: 'utf8',
      });
      assert.equal(result.status, 0, result.error?.message ?? 'Could not request a native close for the QA window');
    } else {
      // Closing the only window can also close its debugger before the reply.
      try { await command('Page.close'); } catch (error) { if (child.exitCode === null) throw error; }
    }
  } finally {
    socket?.close();
    for (let attempt = 0; attempt < 150 && child.exitCode === null; attempt++) await wait(100);
    if (child.exitCode === null && child.pid) {
      spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 });
      if (closing) throw Error('QA process required forced shutdown');
    } else if (child.exitCode !== 0) {
      evidence.runtimeExit = child.exitCode;
      if (closing) throw Error('QA process did not exit cleanly');
    }
  }
}
const syntheticName = 'Pizza QA Installer';
const pizzaCategory = 'bc7781b8-6ee9-4e51-a75c-1de9cfe60801';
async function poll(evaluate, expression) {
  for (let attempt = 0; attempt < 70; attempt++) {
    if (await evaluate(expression)) return;
    await wait(100);
  }
  throw Error('Expected application state was not reached');
}
async function clickText(evaluate, selector, text) {
  const target = `[...document.querySelectorAll(${JSON.stringify(selector)})].find(element => element.textContent.trim() === ${JSON.stringify(text)})`;
  await poll(evaluate, `Boolean((${target}) && !(${target}).disabled)`);
  await evaluate(`(${target}).click()`);
}
const testPins = {morning:'4063',afternoon:'8195'};
async function openWorkspace(attach) {
  const page = await attach('file:');
  const { evaluate, command } = page;
  await command('Network.enable');
  await command('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await poll(evaluate, 'window.fox?.laOffline === true && Boolean(document.querySelector(".staff-login"))');
  assert.equal(await evaluate('Boolean(fox.governance || fox.onboarding)'), false);
  assert.equal(await evaluate('fox.products.list().then(()=>false,()=>true)'), true);
  const fill = async (selector, value) => evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input),'value').set.call(input,${JSON.stringify(value)});
    input.dispatchEvent(new Event(input.tagName==='SELECT'?'change':'input',{bubbles:true}));
  })()`);
  if ((await evaluate('fox.staff.list()')).length === 0) {
    await poll(evaluate, 'Boolean(document.querySelector("#morning-pin"))');
    await fill('#morning-pin',testPins.morning);
    await fill('#afternoon-pin',testPins.afternoon);
    await clickText(evaluate,'.staff-login button','Ruaj PIN-et');
    await poll(evaluate, 'document.querySelectorAll("#staff-name option").length===2');
  }
  assert.equal(await evaluate(`fox.staff.enrollShifts(${JSON.stringify(testPins)}).then(()=>false,()=>true)`), true);
  const roster = await evaluate('fox.staff.list()');
  assert.deepEqual(roster.map(shift=>shift.name),['Punonjësi paradite','Punonjësi masdite']);
  if (process.argv.includes('--controls')) {
    await fill('#staff-name',roster[1].id);
    await fill('#staff-pin',testPins.morning);
    await clickText(evaluate,'.staff-login button','Hyr');
    await poll(evaluate,'document.querySelector(".staff-login [role=status]")?.textContent.includes("nuk është i saktë")');
    await wait(1100);
    await fill('#staff-pin',testPins.afternoon);
    await clickText(evaluate,'.staff-login button','Hyr');
    await poll(evaluate,'document.querySelector(".staff-operator")?.textContent.includes("Punonjësi masdite")');
    assert.equal(await evaluate(`fox.products.list().then(items=>items.length>=${confirmedMenu.items.length})`), true);
    await clickText(evaluate,'.staff-operator button','Ndërro punonjësin / Dil');
    await poll(evaluate,'Boolean(document.querySelector(".staff-login #staff-pin"))');
    assert.equal(await evaluate('fox.products.list().then(()=>false,()=>true)'), true);
    await wait(1100);
  }
  await poll(evaluate, 'document.querySelectorAll("#staff-name option").length===2');
  await fill('#staff-name',roster[0].id);
  await fill('#staff-pin',testPins.morning);
  await clickText(evaluate,'.staff-login button','Hyr');
  await poll(evaluate,'Boolean(document.querySelector("[data-position-id]"))');
  assert.equal(await evaluate('document.querySelector(".staff-operator span")?.textContent'),roster[0].name);
  assert.equal(await evaluate('Boolean(fox.laReceiptPrinting)'), acceptance);
  assert.equal(await evaluate('Boolean(document.querySelector("[data-nav=printer]"))'), acceptance);
  if (acceptance) {
    await clickText(evaluate, '[data-nav=printer]', 'Printeri');
    await poll(evaluate, 'Boolean(document.querySelector("[data-page=printer] .receipt-settings select"))');
    await clickText(evaluate, '[data-nav=tables]', 'Tavolinat');
  }
  assert.equal(await evaluate('Array.from(document.querySelectorAll("button")).some(button => /aktivizo licencën|abonim/i.test(button.textContent))'), false);
  return page;
}
async function verifySale(attach, create) {
  const page = await openWorkspace(attach);
  const { evaluate, command } = page;
  const capture = async name => {
    try {
      for (const [width, height] of [[1366, 768], [1600, 900], [1920, 1080]]) {
        await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await poll(evaluate, `innerWidth === ${width} && innerHeight === ${height}`);
        await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        const screenshot = await command('Page.captureScreenshot', { format: 'png' });
        const png = Buffer.from(screenshot.data, 'base64');
        assert.equal(png.readUInt32BE(16), width);
        assert.equal(png.readUInt32BE(20), height);
        fs.writeFileSync(path.join(root, `offline-${name}-${width}x${height}.png`), png);
      }
    } finally {
      await command('Emulation.clearDeviceMetricsOverride');
    }
  };
  const name = JSON.stringify(syntheticName), category = JSON.stringify(pizzaCategory);
  if (create) {
    assert.equal(await evaluate('fox.settings.get().then(settings=>settings.businessName)'), 'LA SICILIA');
    const catalog = await evaluate('fox.products.list()');
    const catalogKey = ({name, categoryId, sellingPriceCents}) => JSON.stringify([name,categoryId,sellingPriceCents]);
    assert.deepEqual(catalog.map(catalogKey).sort(), confirmedMenu.items.map(catalogKey).sort());
    assert.ok(catalog.every(item => item.active && item.trackInventory === false && item.stockQuantity === null));
    await clickText(evaluate, '.la-admin summary', 'Administrimi');
    await clickText(evaluate, '.la-admin button', 'Cilësimet e lokalit');
    await poll(evaluate, 'Boolean(document.querySelector("[data-business-form]"))');
    assert.equal(await evaluate('document.querySelectorAll(".settings-grid > section").length'), acceptance ? 2 : 1);
    assert.equal(await evaluate('typeof fox.data.backupPortable'), 'function');
    await clickText(evaluate, '[data-nav=tables]', 'Tavolinat');
    const firstTable = await evaluate('fox.tables.list().then(tables=>tables.find(table=>table.displayLabel==="B1").id)');
    await evaluate(`document.querySelector('[data-position-id="' + ${JSON.stringify(firstTable)} + '"]').click()`);
    await clickText(evaluate, '[data-order-category=foods]', 'Ushqime');
    assert.deepEqual(await evaluate('[...document.querySelectorAll(".la-subcategories button")].map(button=>button.textContent.trim())'), ['Pizza','Pasta','Sanduiça','Antipasta']);
    const foodCount = confirmedMenu.items.filter(item => /6080[1-4]$/.test(item.categoryId)).length;
    assert.equal(await evaluate('document.querySelectorAll("[data-order-product]").length'), foodCount);
    assert.equal(await evaluate(`(async () => {
      if (!(await fox.categories.list()).some(category => category.id === ${category})) return false;
      const result = await fox.products.importMenu({requestId:crypto.randomUUID(),items:[{name:${name},categoryId:${category},sellingPriceCents:650}]});
      if (!result.ok) return false;
      const item = (await fox.products.list()).find(item => item.name === ${name});
      if (!item || item.active) return false;
      const updated = await fox.products.update({id:item.id,name:item.name,categoryId:item.categoryId,purchaseCostCents:220,sellingPriceCents:650,trackInventory:true,lowStockThreshold:1,active:true});
      return updated.ok && (await fox.inventory.addSupply({requestId:crypto.randomUUID(),productId:item.id,quantity:10})).ok;
    })()`), true);
    const { table, product } = await evaluate(`(async () => ({table:(await fox.tables.list()).find(item=>item.displayLabel==="B1").id, product:(await fox.products.list()).find(item=>item.name===${name}).id}))()`);
    const click = async selector => {
      const element = `document.querySelector(${JSON.stringify(selector)})`;
      await poll(evaluate, `Boolean(${element} && !${element}.disabled)`);
      await evaluate(`${element}.click()`);
    };
    // Refresh the initial empty catalog loaded before the synthetic import.
    await click('[data-nav="inventory"]');
    await click('[data-nav="tables"]');
    await click(`[data-position-id="${table}"]`);
    await click('[data-order-category="foods"]');
    await click(`[data-order-category="${pizzaCategory}"]`);
    await click(`[data-order-product="${product}"]`);
    await capture('tavolinat');
    await click('[data-submit-draft]');
    const order = `fox.orders.getForTable(${JSON.stringify(table)})`;
    await poll(evaluate, `${order}.then(result => result.order?.totalCents===650)`);
    await click('[data-nav="inventory"]');
    await click('[data-nav="tables"]');
    await click(`[data-position-id="${table}"]`);
    const { id, revision } = await evaluate(`${order}.then(result => result.order)`);
    await click('[data-open-checkout]');
    if (acceptance) {
      assert.equal(await evaluate('document.querySelector("[data-confirm-payment]").textContent.trim()'), 'Pa printim');
      assert.equal(await evaluate('document.querySelector("[data-confirm-print]").textContent.trim()'), 'Me printim');
    }
    await click('[data-confirm-payment]');
    await poll(evaluate, 'fox.finance.report({period:"ALL"}).then(report => report.sales.cashCents===650)');
    const duplicate = await evaluate(`fox.orders.completeOrder(${JSON.stringify({ orderId: id, expectedRevision: revision })})`);
    assert.equal(duplicate.code, 'ALREADY_COMPLETED');
  }
  const result = await evaluate(`(async () => {
    const report = await fox.finance.report({period:"ALL"}), sale = report.sales.recentSales[0];
    const receipt = await fox.receipts.getState(sale.id), product = (await fox.products.list()).find(item=>item.name===${name});
    return {sales:report.sales.summary.salesCents,cash:report.sales.cashCents,cost:report.sales.summary.costCents,
      count:report.sales.recentSales.length,stock:product.stockQuantity,hasDocument:receipt.ok && receipt.data.hasDocument, printJobs:receipt.ok && receipt.data.jobs.length,
      printerDenied:await fox.receipts.listPrinters().then(()=>false,()=>true)};
  })()`);
  assert.deepEqual(result, { sales: 650, cash: 650, cost: 220, count: 1, stock: 9, hasDocument: true, printJobs: 0, printerDenied: !acceptance });
  if (create) {
    await evaluate('document.querySelector(\'[data-nav="reports"]\').click()');
    await poll(evaluate, 'Boolean(document.querySelector("[data-page=reports] [data-sale-id]"))');
    await capture('raportet');
    await evaluate('document.querySelector(\'[data-nav="inventory"]\').click()');
    await poll(evaluate, 'Boolean(document.querySelector("[data-page=inventory] .catalog tbody tr"))');
    await capture('stoku');
  }
  return page;
}
function financialSnapshot(filename = database) {
  const db = new DatabaseSync(filename, { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(db.prepare("SELECT count(*) AS n FROM schema_migrations WHERE version=11").get().n, 1);
    assert.equal(db.prepare("SELECT count(*) AS n FROM order_payments WHERE payment_method='CASH'").get().n, 1);
    assert.equal(db.prepare("SELECT count(*) AS n FROM inventory_movements WHERE type='SALE'").get().n, 1);
    const { payload_hash: receiptHash } = db.prepare('SELECT payload_hash FROM receipt_documents').get();
    assert.match(receiptHash, /^[0-9a-f]{64}$/);
    return { integrity: 'ok', foreignKeyViolations: 0, schema: 11, receiptHash };
  } finally { db.close(); }
}
try {
  if (!sourceQa) {
    installVersion();
    record('Per-user install and registered QA path match the unpacked QA executable');
  }
  if (controlsQa) {
    await installedRenderer(attach => verifyControls({ attach, openWorkspace, poll, record, afternoonPin: testPins.afternoon }));
    assert.ok(fs.statSync(path.join(recoveryFiles, 'archive', 'synthetic.lasiciliabackup')).size > 512);
    assert.ok(fs.statSync(path.join(recoveryFiles, 'archive', 'synthetic.lasiciliarecovery')).size > 512);
    await installedRenderer(async attach => {
      const page = await openWorkspace(attach);
      const { evaluate } = page;
      await evaluate('void fox.data.restore()');
      return page;
    }, profile, [], true);
    await installedRenderer(async attach => {
      const page = await openWorkspace(attach);
      const { evaluate } = page;
      assert.equal(await evaluate('fox.settings.get().then(s=>s.businessName)'), 'LA SICILIA QA');
      assert.equal(await evaluate('fox.finance.report({period:"ALL"}).then(r=>r.sales.cashCents)'), 650);
      assert.equal(await evaluate('fox.products.list().then(p=>p.some(x=>x.name==="Produkt i papërfunduar QA" && x.archived && x.stockQuantity===5))'), true);
      return page;
    });
    record('Both shift PINs, rejection of a wrong PIN, logout and protected IPC verified');
    record('Local backup restore rolled back the post-backup edit and retained the CASH sale after restart');
    evidence.passed = true;
    fs.writeFileSync(resultFile, JSON.stringify(evidence, null, 2) + '\n');
    console.log('Evidence:', resultFile);
    process.exit(0);
  }
  if (orderingQa) {
    const runOrdering = restart => installedRenderer(attach => verifyOrdering({ attach, openWorkspace, poll, root, pizzaCategory, restart }));
    await runOrdering(false);
    await runOrdering(true);
    const db = new DatabaseSync(database, { readOnly: true });
    try {
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
      assert.equal(db.prepare("SELECT count(*) AS n FROM order_payments WHERE payment_method='CASH'").get().n, 1);
      assert.equal(db.prepare('SELECT count(*) AS n FROM receipt_documents').get().n, 1);
    } finally { db.close(); }
    record('Ordering layout at 3 resolutions, draft and saved orders, single CASH sale, restart and SQLite integrity');
    console.log('Screenshots:', root);
    fs.writeFileSync(resultFile, JSON.stringify(evidence, null, 2) + '\n');
    process.exit(0);
  }
  await installedRenderer(attach => verifySale(attach, true));
  if (manifest?.updateSequence) {
    assert.ok(fs.statSync(path.join(profileRoot,'updates-v1')).isDirectory(), 'Installed updater did not start');
    record('The installed POS initialized its automatic update directory');
  }
  record('The isolated app requires a shift PIN and opens the floor after login');
  record('Synthetic POROSIT and CASH checkout produced one sale, stock movement and internal receipt; duplicate checkout was denied and no print job was queued');
  record(`The ${confirmedMenu.items.length} menu items start active without stock tracking. local backup is supported`);
  assert.equal(fs.realpathSync.native(data), data);
  const before = [hash(database), hash(staffStore)];
  evidence.financial = financialSnapshot();
  if (!sourceQa) {
    const profileFiles = ['fox.sqlite','fox-staff-security.sqlite','la-offline.json','la-profile-key'].map(name => path.join(data,'profile-v1',name));
    const profileBefore = profileFiles.map(hash);
    run(installer, ['/currentuser','/S','--updated',`/D=${install}`], 'in-place update');
    assert.equal(hash(exe), hash(unpacked));
    assert.deepEqual(profileFiles.map(hash),profileBefore);
    await installedRenderer(attach => verifySale(attach, false));
    assert.deepEqual(financialSnapshot(), evidence.financial);
    record('A real silent in-place update preserved both SQLite files, the local identity and key, and retained the sale and stock after reopening');
    const afterUpdate = [hash(database),hash(staffStore)];
    await uninstall();
    assert.deepEqual([hash(database), hash(staffStore)], afterUpdate);
    record('Uninstall removes its executable and preserves both synthetic SQLite files byte for byte');
    installVersion();
    assert.deepEqual([hash(database), hash(staffStore)], afterUpdate);
  } else {
    assert.deepEqual([hash(database), hash(staffStore)], before);
  }
  await installedRenderer(attach => verifySale(attach, false));
  assert.deepEqual(financialSnapshot(), evidence.financial);
  record(`${sourceQa ? 'Restart' : 'Reinstall'} retains the CASH sale after shift login, stock balance and internal receipt`);
  if (portableQa) {
    await installedRenderer(async attach => {
      const page = await openWorkspace(attach);
      const result = await page.evaluate('fox.data.backupPortable()');
      assert.equal(result.ok, true, result.message);
      return page;
    });
    const target = newProfile();
    await installedRenderer(attach => verifySale(attach, false), target, ["--restore-la-sicilia"]);
    const restored = path.join(target, 'offline-v1', 'profile-v1', 'fox.sqlite');
    assert.deepEqual(financialSnapshot(restored), evidence.financial);
    await installedRenderer(attach => verifySale(attach, false), target);
    assert.deepEqual(financialSnapshot(restored), evidence.financial);
    record('Portable archive restored into a new offline profile, retained CASH, stock and receipt hash after restart, after shift PIN login');
    evidence.portableRecovery = { target, differentPhysicalDevice: false, syntheticFileSelections: true };
  }
  evidence.passed = true;
} catch (error) {
  evidence.passed = false;
  evidence.failure = { message: error.message, code: error.code ?? null };
  throw error;
} finally {
  try { if (installed) await uninstall(); }
  catch (error) {
    evidence.passed = false;
    evidence.cleanupFailure = { message: error.message, code: error.code ?? null };
    throw error;
  } finally { fs.writeFileSync(resultFile, JSON.stringify(evidence, null, 2)); console.log('Evidence:', resultFile); }
}
