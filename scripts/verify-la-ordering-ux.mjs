import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const fixtures = [
  ['Margherita',590,3], ['Bresaola',750,12], ['Roma',750,2], ['Napoli',690,1],
  ...Array.from({length: 34}, (_, i) => [i === 0 ? 'Pizza con mozzarella, pomodorini e prosciutto della casa e basilico fresco' : 'Pizza fixture ' + i, 700, 1])
];
const sizes = [[1366,768],[1600,900],[1920,1080]];
function geometry() {
  const list = document.querySelector('.la-product-list');
  const order = document.querySelector('.la-order-sections');
  const browser = document.querySelector('.la-product-browser');
  const body = document.querySelector('.order-body');
  const footer = document.querySelector('.order-footer');
  const workspace = document.querySelector('.order-workspace');
  const rect = element => element.getBoundingClientRect();
  const overlap = Math.min(rect(list).bottom, rect(order).bottom) - Math.max(rect(list).top, rect(order).top);
  const elementObscured = [...document.querySelectorAll('.la-product-row button, .current-order button')].some(button => {
    const b = rect(button), x = (b.left + b.right)/2, y = (b.top + b.bottom)/2;
    const region = rect(button.closest('.current-order') ? (document.querySelector('.la-order-sections') || body) : list);
    if (y < region.top || y > region.bottom || y < rect(body).top || y > rect(body).bottom) return false;
    return !button.contains(document.elementFromPoint(x,y));
  });
  return { overlap, elementObscured, listOverflow: list.scrollHeight > list.clientHeight, browserOverflow: rect(list).bottom - rect(browser).bottom,
    horizontalOverflow: [list, order, body, footer, workspace].some(el => el.scrollWidth > el.clientWidth + 1),
    footerVisible: rect(footer).bottom <= Math.min(innerHeight, rect(workspace).bottom) + 1 &&
      [...footer.querySelectorAll('button')].every(button => rect(button).bottom <= innerHeight) };
}
export async function verifyOrdering({ attach, openWorkspace, poll, root, pizzaCategory, restart = false }) {
  const page = await openWorkspace(attach);
  const {evaluate,command} = page;
  const click = async (selector, within) => {
    const el = within ? `document.querySelector(${JSON.stringify(within)}).querySelector(${JSON.stringify(selector)})` : `document.querySelector(${JSON.stringify(selector)})`;
    await poll(evaluate, `Boolean(${el} && !${el}.disabled)`);
    await evaluate(`{ const button = ${el}; button.scrollIntoView({block:'nearest'}); button.click(); }`);
  };
  const report = 'fox.finance.report({period:"ALL"}).then(r=>({cash:r.sales.cashCents,count:r.sales.recentSales.length}))';
  if (restart) {
    assert.deepEqual(await evaluate(report), {cash:12960,count:1});
    return page;
  }
  const items = fixtures.map(([name,sellingPriceCents]) => ({name,sellingPriceCents,categoryId:pizzaCategory}));
  const imported = await evaluate(`(async () => {
    const fixtures = ${JSON.stringify(items)};
    const existing = await fox.products.list();
    const items = fixtures.filter(entry => !existing.some(product => product.name === entry.name && product.categoryId === entry.categoryId));
    const result = await fox.products.importMenu({ requestId:crypto.randomUUID(),items });
    if (!result.ok) return result;
    const products = await fox.products.list();
    for (const product of products.filter(p => fixtures.some(entry => entry.name === p.name && entry.categoryId === p.categoryId))) {
      const result = await fox.products.update({id:product.id,name:product.name,categoryId:product.categoryId,
        sellingPriceCents:product.sellingPriceCents,purchaseCostCents:100,lowStockThreshold:0,trackInventory:false,active:true});
      if (!result.ok) return result;
    }
    return products.map(({id,name})=>[name,id]);
  })()`);
  assert.ok(Array.isArray(imported), JSON.stringify(imported));
  const ids = new Map(imported);
  const table = await evaluate('fox.tables.list().then(tables=>tables.find(t=>t.displayLabel==="B1").id)');
  const order = `fox.orders.getForTable(${JSON.stringify(table)}).then(r=>r.order)`;
  const product = name => `[data-order-product="${ids.get(name)}"]`;
  const draft = name => `[data-draft-product="${ids.get(name)}"]`;
  const assertItems = (saved, expected, total) => {
    assert.equal(saved.totalCents,total);
    assert.deepEqual(saved.items.map(i=>[i.name,i.quantity]).sort(), expected.map(([name,,quantity])=>[name,quantity]).sort());
  };
  await click('[data-nav=inventory]');
  await click('[data-nav=tables]');
  await click(`[data-position-id="${table}"]`);
  await poll(evaluate, 'Boolean(document.querySelector("[data-order-category=foods]"))');
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('[aria-label="Grupet e produkteve"] button'), button => button.textContent.trim())`),
    ['Ushqime', 'Pije', 'Alkool']);
  assert.equal(await evaluate(`document.querySelector('[data-order-category=foods]').getAttribute('aria-pressed')`), 'true');
  await click(`[data-order-category="${pizzaCategory}"]`);
  for (const [name,,quantity] of fixtures.slice(0,3)) {
    await click(product(name));
    for (let n=1;n<quantity;n++) await click('[aria-label^="Rrit"]', draft(name));
  }
  assert.match(await evaluate('document.querySelector("[data-order-total]").textContent'), /122[.,]70/);
  const capture = async phase => {
    for (const [width,height] of sizes) {
      await command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      await poll(evaluate,`innerWidth === ${width} && innerHeight === ${height}`);
      await evaluate('document.querySelector(".order-body").scrollTop=0; document.querySelector(".la-product-list").scrollTop=0; document.querySelector(".la-order-sections").scrollTop=0; new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      const layout = await evaluate(`(${geometry})()`);
      const {data} = await command('Page.captureScreenshot',{format:'png'});
      const png = Buffer.from(data,'base64');
      assert.equal(png.readUInt32BE(16),width);
      assert.equal(png.readUInt32BE(20),height);
      fs.writeFileSync(path.join(root,`${phase}-${width}x${height}.png`),png);
      assert.ok(layout.overlap <= 0 && layout.browserOverflow <= 1 && !layout.elementObscured && layout.listOverflow && !layout.horizontalOverflow && layout.footerVisible, JSON.stringify({ phase, width, height, ...layout }));
      assert.ok(await evaluate(`(() => {const el = document.querySelector('.la-product-list'); el.scrollTop=el.scrollHeight; return el.scrollTop>0 && document.querySelector('.order-body').scrollTop===0;})()`));
    }
  };
  await capture('before-porosit');
  await command('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  const split = await evaluate(`(() => {
    const handle = document.querySelector('.la-order-resize').getBoundingClientRect();
    return { x: (handle.left + handle.right) / 2, y: (handle.top + handle.bottom) / 2 };
  })()`);
  const orderHeight = () => evaluate('document.querySelector(".la-order-sections").clientHeight');
  const initialHeight = await orderHeight();
  const drag = async (startY, endY) => {
    await command('Input.dispatchMouseEvent', { type: 'mousePressed', x: split.x, y: startY, button: 'left', buttons: 1, clickCount: 1 });
    await wait(50);
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: split.x, y: endY, buttons: 1 });
    await wait(50);
    await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x: split.x, y: endY, button: 'left', clickCount: 1 });
  };
  await drag(split.y, split.y - 110);
  await poll(evaluate, `document.querySelector(".la-order-sections").clientHeight > ${initialHeight}`);
  const taller = await orderHeight();
  assert.ok(await evaluate('document.querySelector(".la-product-list").clientHeight >= 50 && document.querySelector(".order-body").scrollHeight === document.querySelector(".order-body").clientHeight'));
  const expandedY = await evaluate('document.querySelector(".la-order-resize").getBoundingClientRect().top + 10');
  await drag(expandedY, expandedY + 110);
  await poll(evaluate, `document.querySelector(".la-order-sections").clientHeight < ${taller}`);
  const smaller = await orderHeight();
  assert.ok(await evaluate(`(() => {
    const list = document.querySelector('.la-product-list').getBoundingClientRect();
    const catalog = document.querySelector('.la-product-browser').getBoundingClientRect();
    const order = document.querySelector('.la-order-sections').getBoundingClientRect();
    return Math.abs(catalog.bottom - list.bottom) < 1 && list.height >= 100 && order.height >= 108;
  })()`), 'The catalog must fill the extra space when the divider moves down');
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowUp', windowsVirtualKeyCode: 38 });
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowUp', windowsVirtualKeyCode: 38 });
  await poll(evaluate, `document.querySelector(".la-order-sections").clientHeight > ${smaller}`);
  assert.match(await evaluate('document.querySelector("[data-order-total]").textContent'), /122[.,]70/);
  const search = async value => evaluate(`(() => {const el=document.querySelector('.la-product-browser input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)}); el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await search('bresaola');
  await poll(evaluate, `document.querySelectorAll('[data-order-product]').length===1 && Boolean(document.querySelector(${JSON.stringify(product('Bresaola'))}))`);
  await click('[data-order-category=drinks]');
  await poll(evaluate,'document.querySelectorAll("[data-order-product]").length===0');
  await click('[data-order-category=foods]');
  await search('');
  await poll(evaluate, `document.querySelectorAll('[data-order-product]').length >= ${fixtures.length}`);
  await click(product('Napoli'));
  await click('[aria-label^="Hiq"]',draft('Napoli'));
  await click('[aria-label^="Ul"]',draft('Bresaola'));
  assert.match(await evaluate('document.querySelector("[data-order-total]").textContent'), /115[.,]20/);
  await click('[aria-label^="Rrit"]',draft('Bresaola'));
  assert.match(await evaluate('document.querySelector("[data-order-total]").textContent'), /122[.,]70/);
  await click('[data-submit-draft]');
  await poll(evaluate, `${order}.then(o=>o?.totalCents===12270)`);
  await poll(evaluate, 'document.querySelectorAll("[data-order-item]").length===3 && !document.querySelector("[data-draft-product]")');
  const saved = await evaluate(order);
  assertItems(saved,fixtures.slice(0,3),12270);
  const orderId = saved.id;
  assert.deepEqual(await evaluate(report),{cash:0,count:0});
  await capture('after-porosit');
  await click('[aria-label="Mbyll panelin e tavolinës"]');
  await click(`[data-position-id="${table}"]`);
  await click(product('Napoli'));
  assert.equal(await evaluate('document.querySelectorAll("[data-order-item]").length'),3);
  assert.equal(await evaluate('document.querySelectorAll(".la-order-sections .current-order").length'),2);
  await click('[data-submit-draft]');
  await poll(evaluate, `${order}.then(o=>o?.totalCents===12960)`);
  const updated = await evaluate(order);
  assert.equal(updated.id,orderId);
  assertItems(updated,fixtures.slice(0,4),12960);
  assert.deepEqual(await evaluate(report),{cash:0,count:0});
  await click('[data-open-checkout]');
  await click('[data-confirm-payment]');
  await poll(evaluate,`${report}.then(r=>r.cash===12960 && r.count===1)`);
  const duplicate = await evaluate(`fox.orders.completeOrder(${JSON.stringify({orderId,expectedRevision:updated.revision})})`);
  assert.equal(duplicate.code,'ALREADY_COMPLETED');
  return page;
}
