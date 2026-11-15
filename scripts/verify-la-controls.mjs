import assert from 'node:assert/strict';

export async function verifyControls({attach, openWorkspace, poll, record}) {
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
    await ready(`document.querySelector('#order-heading')?.textContent === ${JSON.stringify('Tavolina ' + table.displayLabel)}`);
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
  await ready('document.querySelectorAll(".catalog tbody tr").length===47');
  await text('Pizza','.category-filters button');
  await set('#product-search','Margherita');
  await ready('document.querySelectorAll(".catalog tbody tr").length===1');
  await text('Të gjitha','.category-filters button');
  await set('#product-search','');

  await click('[data-manage-categories]');
  await set('#category-name','Kategori test');
  await click('#category-form button[type=submit]');
  await ready('fox.categories.list().then(c=>c.some(x=>x.name==="Kategori test" && x.active))');
  await set('#category-name','Kategori e rishikuar test');
  await click('#category-form button[type=submit]');
  await ready('fox.categories.list().then(c=>c.some(x=>x.name==="Kategori e rishikuar test" && x.active))');
  await click('[data-category-status]');
  await ready('fox.categories.list().then(c=>c.some(x=>x.name==="Kategori e rishikuar test" && !x.active))');
  await click('[data-category-status]');
  await ready('fox.categories.list().then(c=>c.some(x=>x.name==="Kategori e rishikuar test" && x.active))');
  await close();

  await click('[data-import-menu]');
  await evaluate(`(() => {
    const input=document.querySelector('#menu-import-file');
    const data=new DataTransfer();
    const menu={requestId:crypto.randomUUID(),items:[{name:'Import test',categoryId:${JSON.stringify(pizza)},sellingPriceCents:510}]};
    data.items.add(new File([JSON.stringify(menu)],'menu.json',{type:'application/json'}));
    input.files=data.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await text('Importo','dialog[open] button');
  await ready('fox.products.list().then(p=>p.some(x=>x.name==="Import test" && !x.active && x.sellingPriceCents===510))');

  await click('[data-create-product]');
  await set('#create-name','Artikull QA');
  await set('#create-category',pizza);
  await submit('product-create-form');
  await set('#purchaseCostCents','2.00');
  await set('#sellingPriceCents','6.50');
  await set('#trackInventory','yes');
  await set('#active','yes');
  await submit('product-form');
  await ready('fox.products.list().then(p=>p.some(x=>x.name==="Artikull QA" && x.active && x.trackInventory && x.sellingPriceCents===650))');
  const product = await evaluate('fox.products.list().then(p=>p.find(x=>x.name==="Artikull QA"))');
  const stock = quantity => `fox.products.list().then(p=>p.find(x=>x.id===${JSON.stringify(product.id)})?.stockQuantity===${quantity})`;
  await text('Shto stok','[data-page=inventory] button');
  await set('#productId',product.id);
  await set('#quantity','10');
  await submit('supply-form');
  await ready(stock(10));
  await click('[data-stock-loss]');
  await set('#loss-product',product.id);
  await set('#loss-quantity','2');
  await submit('loss-form');
  await ready(stock(8));
  await click('[aria-label="Edito Artikull QA"]');
  await close();
  record('Stock search and filters, product creation and edit, stock supply and loss, category create/rename/status, JSON menu import');

  await click('[data-nav=tables]');
  await click(`[data-position-id="${b1.id}"]`);
  await click(`[data-order-product="${product.id}"]`);
  await click('[data-submit-draft]');
  await click('[data-open-checkout]');
  await click('[data-cancel-payment]');
  await click('[data-open-checkout]');
  await click('[data-confirm-payment]');
  await ready(stock(7));
  await click('[data-nav=reports]');
  const sales = 'fox.finance.report({period:"ALL"})';
  await ready(`${sales}.then(r=>r.sales.summary.completedOrders===1 && r.sales.cashCents===650 && r.lossCount===1)`);
  for (const period of ['TODAY','WEEK','MONTH','CUSTOM','ALL']) {
    await set('select[aria-label="Periudha e raportit"]',period);
    if (period==='CUSTOM') await text('Shfaq periudhën','[data-page=reports] button');
    await ready('Boolean(document.querySelector("[data-sale-id]"))');
  }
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
  record('Cancel and confirm CASH; report periods, sale detail and receipt; expense create/correction/history; cash movement, close and reconciliation');

  await text('Administrimi','.la-admin summary');
  await text('Cilësimet e lokalit','.la-admin button');
  await set('#business-name','LA SICILIA QA');
  await text('Ruaj emrin','[data-business-form] button');
  await ready('fox.settings.get().then(s=>s.businessName==="LA SICILIA QA")');
  await text('Gjendja dhe diagnostika','.diagnostics summary');
  await ready('Boolean(document.querySelector(".diagnostics[open]"))');
  await text('Kopjo diagnostikën','.diagnostics button');
  await ready('document.querySelector(".data-protection")?.textContent.includes("Diagnostika u kopjua.")');
  await text('Krijo kopje lokale','.data-protection button');
  await ready('document.querySelector(".data-protection")?.textContent.includes("Kopja u enkriptua")');
  await text('Krijo kopje për pajisje tjetër','.data-protection button');
  await ready('document.querySelector(".data-protection")?.textContent.includes("Kopja për rikuperim u krijua.")');
  await set('#business-name','Emri pas kopjes');
  await text('Ruaj emrin','[data-business-form] button');
  await ready('fox.settings.get().then(s=>s.businessName==="Emri pas kopjes")');
  record('Local settings, diagnostics, local and portable backup buttons work');
  return page;
}
