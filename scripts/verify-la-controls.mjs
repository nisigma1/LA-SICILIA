import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const menuSize = JSON.parse(readFileSync(new URL('../docs/catalog/la-sicilia-menu.json', import.meta.url), 'utf8')).items.length;

export async function verifyControls({attach, openWorkspace, poll, record, afternoonPin}) {
  const page = await openWorkspace(attach);
  const {evaluate} = page;
  const ready = expression => poll(evaluate, expression).catch(error => {
    throw Error('UI control did not reach expected state: ' + expression, {cause: error});
  });
  const query = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = async selector => {
    const button = query(selector);
    await ready(`(() => {const el = ${button}; if (!el || el.disabled) return false; el.click(); return true;})()`);
  };
  const text = async (label, scope = 'button') => {
    const button = `[...document.querySelectorAll(${JSON.stringify(scope)})].find(el=>el.textContent.trim()===${JSON.stringify(label)})`;
    await ready(`(() => {const el = ${button}; if (!el || el.disabled) return false; el.click(); return true;})()`);
  };
  const set = async (selector, value) => {
    await ready(`Boolean(${query(selector)})`);
    await evaluate(`(() => {
      const input = ${query(selector)};
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input),'value').set.call(input,${JSON.stringify(value)});
      input.dispatchEvent(new Event(input.tagName==='SELECT'?'change':'input',{bubbles:true}));
    })()`);
  };
  const close = () => click('dialog[open] [aria-label="Mbyll panelin"]');
  const submit = name => click(`button[form="${name}"][type="submit"]`);
  const pizza = 'bc7781b8-6ee9-4e51-a75c-1de9cfe60801';
  const tables = await evaluate('fox.tables.list()');
  assert.equal(tables.length, 13);
  for (const table of tables) {
    await click(`[data-position-id="${table.id}"]`);
    const visibleLabel = table.displayLabel.replace(/^T([1-6])$/, 'J$1');
    await ready(`document.querySelector('#order-heading')?.textContent === ${JSON.stringify('Tavolina ' + visibleLabel)}`);
  }
  const b1 = tables.find(table => table.displayLabel === 'B1');
  await click(`[data-position-id="${b1.id}"]`);
  const reserve = async () => {
    await click('[data-open-reservation]');
    await set('#reservation-name', 'Rezervim sintetik');
    await set('#reservation-guests', '4');
    await submit('reservation-form');
    await ready('document.querySelector("[data-reservation-details]")?.textContent.includes("Rezervim sintetik")');
  };
  await reserve();
  await click('[data-reservation-cancel]');
  await ready('!document.querySelector("[data-reservation-details]")');
  await reserve();
  await click('[data-reservation-arrive]');
  await ready('!document.querySelector("[data-reservation-details]") && Boolean(document.querySelector("[data-order-product]"))');
  record('All 13 tables select their own identity; reserving, cancelling, and marking arrival work');
  await click('[data-nav=inventory]');
  await ready(`document.querySelectorAll(".catalog tbody tr").length===${menuSize}`);
  await text('Pizza','.category-filters button');
  await set('#product-search','Margherita');
  await ready('document.querySelectorAll(".catalog tbody tr").length===1');
  await text('Të gjitha','.category-filters button');
  await set('#product-search','');

  await ready('!document.querySelector("[data-manage-categories], [data-import-menu]")');

  await click('[data-create-product]');
  await set('#create-name','Produkt i papërfunduar QA');
  await set('#create-category',pizza);
  await submit('product-create-form');
  await ready('document.querySelector("#active")?.value==="no" && document.querySelector("#sellingPriceCents")?.value===""');
  await click('[data-remove-product]');
  await click('[data-confirm-remove-product]');
  await ready(`!${query('dialog[open], [aria-label="Edito Produkt i papërfunduar QA"]')}`);
  await ready('fox.products.list().then(p=>p.some(x=>x.name==="Produkt i papërfunduar QA" && x.archived && !x.active))');

  await click('[data-create-product]');
  await set('#create-name','Artikull QA');
  await set('#create-category',pizza);
  await submit('product-create-form');
  await set('#purchaseCostCents','2.00');
  await set('#sellingPriceCents','6.50');
  await set('#trackInventory','no');
  await set('#active','yes');
  await submit('product-form');
  await ready('fox.products.list().then(p=>p.some(x=>x.name==="Artikull QA" && x.active && x.trackInventory===false && x.sellingPriceCents===650))');
  const product = await evaluate('fox.products.list().then(p=>p.find(x=>x.name==="Artikull QA"))');
  const stock = quantity => `fox.products.list().then(p=>p.find(x=>x.id===${JSON.stringify(product.id)})?.stockQuantity===${quantity})`;
  await text('Shto stok','[data-page=inventory] button');
  await set('#productId',product.id);
  await set('#quantity','10');
  await submit('supply-form');
  await ready(stock(10));
  await ready('fox.products.list().then(p=>p.find(x=>x.name==="Artikull QA")?.trackInventory===true)');
  for(const total of [0,10]){
    await text('Shto stok','[data-page=inventory] button');
    await set('#productId',product.id);
    await set('#stock-mode','total');
    await set('#quantity',String(total));
    await submit('supply-form');
    await ready(stock(total));
  }
  await click('[data-stock-loss]');
  await set('#loss-product',product.id);
  await set('#loss-quantity','2');
  await submit('loss-form');
  await ready(stock(8));
  await click('[aria-label="Edito Artikull QA"]');
  await set('#stockCount','12');
  await submit('product-form');
  await ready(stock(12));
  await click('[aria-label="Edito Artikull QA"]');
  await set('#stockCount','8');
  await submit('product-form');
  await ready(stock(8));
  await click('[aria-label="Edito Artikull QA"]');
  await close();
  record('Stock supply activates tracking, total stock can be lowered to zero and raised, and stock editing and loss work');

  await click('[data-nav=tables]');
  await click(`[data-position-id="${b1.id}"]`);
  await click(`[data-order-product="${product.id}"]`);
  await click('[data-submit-draft]');
  await click('[data-open-checkout]');
  await click('[data-cancel-payment]');
  await click('[data-open-checkout]');
  await click('[data-confirm-payment]');
  await ready(stock(7));
  await click('[data-nav=inventory]');
  await click('[aria-label="Edito Artikull QA"]');
  await click('[data-remove-product]');
  await text('Anulo','dialog[open] button');
  await ready('Boolean(document.querySelector("#product-form"))');
  await set('#sellingPriceCents','9.00');
  await click('[data-remove-product]');
  await click('[data-confirm-remove-product]');
  await ready('fox.products.list().then(p=>p.some(x=>x.name==="Artikull QA" && x.archived && !x.active && x.sellingPriceCents===650 && x.stockQuantity===7))');
  await ready(`!${query('[aria-label="Edito Artikull QA"]')}`);
  await click('[data-nav=tables]');
  await click(`[data-position-id="${b1.id}"]`);
  await ready('Boolean(document.querySelector("[data-order-product]"))');
  assert.equal(await evaluate(`Boolean(document.querySelector('[data-order-product="${product.id}"]'))`),false);
  record('Removing a product leaves its price and balance intact and excludes it from new orders');
  await click('[data-nav=reports]');
  const sales = 'fox.finance.report({period:"ALL"})';
  const periodFilter = 'select[aria-label="Periudha e raportit"]';
  await ready(`${sales}.then(r=>r.sales.summary.completedOrders===1 && r.sales.cashCents===650 && r.lossCount===1)`);
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('${periodFilter} option'), option => option.value)`),
    ['TODAY','WEEK','MONTH','CUSTOM','ALL','morning','afternoon']);
  assert.equal(await evaluate('Boolean(document.querySelector(\'select[aria-label="Ndërrimi i shitjeve"]\'))'),false);
  for (const period of ['TODAY','WEEK','MONTH','CUSTOM','ALL']) {
    await set(periodFilter,period);
    if (period==='CUSTOM') await text('Shfaq periudhën','[data-page=reports] button');
    await ready('Boolean(document.querySelector("[data-sale-id]"))');
  }
  await ready('document.querySelector("[data-shift-total=morning]")?.textContent.includes("6.50")');
  await set(periodFilter,'afternoon');
  await ready('document.querySelector("[data-cash-total]")?.textContent.includes("0.00") && !document.querySelector("[data-sale-id]")');
  await set(periodFilter,'morning');
  await ready('document.querySelector("[data-cash-total]")?.textContent.includes("6.50") && Boolean(document.querySelector("[data-sale-id]"))');
  await click('[data-finance-tab=expenses]');
  await ready(`document.querySelector('${periodFilter}')?.value==='ALL' && !document.querySelector('${periodFilter} option[value=morning]')`);
  await click('[data-finance-tab=overview]');
  await ready('Boolean(document.querySelector("[data-sale-id]"))');
  await text('Shiko porosinë','[data-sale-id] button');
  await ready('document.querySelector("[data-sale-item]")?.textContent.includes("Artikull QA")');
  await ready('document.querySelector(".receipt-actions [role=status]")?.textContent.includes("Kuponi")');
  await text('Mbyll','[data-sale-id] button');

  await click('[data-finance-tab=expenses]');
  await click('[data-add-expense]');
  await set('#expense-amount','1.50');
  await set('#expense-description','Shpenzim test');
  await submit('expense-form');
  await ready(`${sales}.then(r=>r.expenseCount===1 && r.sales.summary.expensesCents===150)`);
  await text('Korrigjo','[data-page=reports] button');
  await set('#expense-amount','2.00');
  await submit('expense-form');
  await ready(`${sales}.then(r=>r.expenseCount===1 && r.sales.summary.expensesCents===200)`);
  await text('Historiku','[data-page=reports] button');
  await ready('document.querySelector(".finance-history")?.textContent.includes("Korrigjim")');
  await text('Mbyll','.finance-history button');

  await click('[data-finance-tab=cash]');
  await text('Shto / hiq para','[data-page=reports] button');
  await set('#movement-direction','IN');
  await set('#movement-amount','3');
  await set('#movement-reason','Hyrje test');
  await submit('cash-movement');
  await set('#cash-opening','10');
  await set('#cash-counted','19.50');
  await ready('document.querySelector("[data-expected-cash]")?.textContent.includes("19.50")');
  await click('[data-close-cash]');
  await ready(`${sales}.then(r=>r.closeCount===1 && r.closes[0].differenceCents===0)`);
  await text('Shiko','[data-page=reports] button');
  await ready('document.querySelector("dialog[open] h2")?.textContent==="Mbyllja e ruajtur"');
  await close();
  record('Cancel and confirm CASH; report periods and shift filters, sale detail and receipt; expense create/correction/history; cash movement, close and reconciliation');

  await text('Ndërro punonjësin / Dil','.staff-operator button');
  await ready('Boolean(document.querySelector("#staff-pin"))');
  assert.equal(await evaluate('fox.products.update({id:"unauthorized",archive:true}).then(()=>false,()=>true)'),true);
  const afternoon = await evaluate('fox.staff.list().then(staff=>staff[1].id)');
  await set('#staff-name',afternoon);
  await set('#staff-pin',afternoonPin);
  await text('Hyr','.staff-login button');
  await ready('document.querySelector(".staff-operator")?.textContent.includes("Punonjësi masdite")');
  await click('[data-nav=inventory]');
  await click('[data-archived-products]');
  await click('[aria-label="Hap Produkt i papërfunduar QA"]');
  await click('[data-restore-product]');
  await ready(`!${query('dialog[open], [aria-label="Hap Produkt i papërfunduar QA"]')}`);
  await click('[data-archived-products]');
  await click('[aria-label="Edito Produkt i papërfunduar QA"]');
  await ready('document.querySelector("#active")?.value==="no"');
  await set('#sellingPriceCents','3.50');
  await set('#trackInventory','yes');
  await set('#stockCount','5');
  await set('#active','yes');
  await submit('product-form');
  await ready('fox.products.list().then(p=>p.some(x=>x.name==="Produkt i papërfunduar QA" && x.active && x.stockQuantity===5 && x.sellingPriceCents===350))');
  await click('[aria-label="Edito Produkt i papërfunduar QA"]');
  await click('[data-remove-product]');
  await click('[data-confirm-remove-product]');
  await ready('fox.products.list().then(p=>p.some(x=>x.name==="Produkt i papërfunduar QA" && x.archived && !x.active && x.stockQuantity===5))');
  record('Both shifts can archive products in Stock; afternoon can restore, edit price and count stock; signed-out edits are denied');

  await text('Administrimi','.la-admin summary');
  await text('Cilësimet e lokalit','.la-admin button');
  await set('#business-name','LA SICILIA QA');
  await text('Ruaj emrin','[data-business-form] button');
  await ready('fox.settings.get().then(s=>s.businessName==="LA SICILIA QA")');
  assert.equal(await evaluate('document.querySelectorAll(".settings-grid > section").length'), 1);
  assert.equal(await evaluate('Boolean(document.querySelector(".readiness-panel, .data-protection"))'), false);
  assert.equal(await evaluate('fox.data.copyDiagnostics().then(result=>result.ok)'), true);
  assert.equal(await evaluate('fox.data.backup().then(result=>result.ok)'), true);
  assert.equal(await evaluate('fox.data.backupPortable().then(result=>result.ok)'), true);
  await set('#business-name','Emri pas kopjes');
  await text('Ruaj emrin','[data-business-form] button');
  await ready('fox.settings.get().then(s=>s.businessName==="Emri pas kopjes")');
  record('Settings shows only the business name; diagnostics and both backup operations pass');
  return page;
}
