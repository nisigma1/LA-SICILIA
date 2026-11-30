import { formatMoney, moneyInput } from '../../src/domain/money';
import { NON_FISCAL_NOTICE, RECEIPT_PROFILE, type ReceiptPayload } from '../../src/domain/receipts';
import { formatLocalDateTime, formatSaleNumber } from '../../src/domain/display';
const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const money = (cents: number) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')} €`;
export function renderReceipt(payload: ReceiptPayload, copy = false): string {
  return `<!doctype html><html lang="sq"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>FOX — Kupon jo-fiskal</title><style>
@page{margin:0}*{box-sizing:border-box}html,body{margin:0;background:white;color:black}body{width:${RECEIPT_PROFILE.paperWidthMm}mm;padding:4mm;font-family:Arial,sans-serif;font-size:12px;line-height:1.4}main{width:${RECEIPT_PROFILE.contentWidthMm}mm}h1{font-size:20px;margin:0 0 2mm;text-align:center}h2{font-size:15px;margin:0;text-align:center}.copy{text-align:center;font-weight:bold;font-size:17px}.meta{margin:4mm 0}.line{break-inside:avoid;padding:2mm 0;border-bottom:1px dashed #666}.name{overflow-wrap:anywhere}.amounts,.total{display:flex;justify-content:space-between;gap:4mm}.amounts span{white-space:nowrap}.total{font-size:18px;font-weight:bold;margin:4mm 0}.notice{font-weight:bold;text-align:center;margin:4mm 0;font-size:13px}.footer{text-align:center;margin-top:3mm}p{margin:1mm 0}
</style></head><body><main><h1>${escape(payload.businessDisplayName)}</h1><h2>KUPON JO-FISKAL</h2>${copy ? '<p class="copy">KOPJE</p>' : ''}<div class="meta">${payload.kind === 'TEST' ? '<strong>TEST PRINTERI</strong><p>ë Ë ç Ç · 0123456789 · 1.20 €</p>' : `<p>Shitja ${formatSaleNumber(payload.saleNumber!)}</p><p>Tavolina ${escape(payload.tableDisplayCode ?? payload.tableCode!)}</p>`}<p>${escape(formatLocalDateTime(payload.completedAt))}</p></div>${payload.items.map(item => `<div class="line"><div class="name">${item.quantity} × ${escape(item.name)}</div><div class="amounts"><span>${money(item.unitPriceCents)} / njësi</span><strong>${money(item.lineTotalCents)}</strong></div></div>`).join('')}${payload.kind === 'SALE' ? `<div class="total"><span>TOTALI</span><span>${money(payload.totalCents)}</span></div><p>Pagesa: ${payload.paymentMethod === null ? 'Pa metodë të regjistruar' : payload.paymentMethod === 'CASH' ? 'Para të gatshme' : 'Kartelë historike'}</p>` : ''}<p class="notice">${escape(NON_FISCAL_NOTICE)}</p><p class="footer">Faleminderit!</p></main></body></html>`;
}

// Leave extra room on the right for thermal drivers that clip the page edge.
export function renderLaReceipt(payload: ReceiptPayload, copy = false): string {
  const isTest = payload.kind === 'TEST';
  const testPriceCents = 120;
  const items = isTest
    ? [{ name: 'Artikull provë · ë ç', quantity: 1, unitPriceCents: testPriceCents, lineTotalCents: testPriceCents }]
    : payload.items;
  const metadata = isTest
    ? '<p class="test">TEST PRINTERI</p>'
    : `<p>Kuponi nr. ${payload.saleNumber}</p><p>Tavolina ${escape(payload.tableDisplayCode ?? payload.tableCode!)}</p>`;
  const rows = items.map(item => `
    <tr>
      <td>${escape(item.name)}</td>
      <td class="number">${item.quantity}</td>
      <td class="number">${moneyInput(item.unitPriceCents)}</td>
      <td class="number">${moneyInput(item.lineTotalCents)}</td>
    </tr>`).join('');
  const payment = payload.paymentMethod === null ? 'Pa metodë të regjistruar'
    : payload.paymentMethod === 'CASH' ? 'Para të gatshme' : 'Kartelë historike';

  return `<!doctype html><html lang="sq"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>LA SICILIA</title><style>
@page{margin:0}
*{box-sizing:border-box}
html,body{margin:0;background:white;color:black}
body{width:${RECEIPT_PROFILE.paperWidthMm}mm;padding:3mm 6mm 3mm 2mm;font:11px/1.3 Arial,sans-serif;font-variant-numeric:tabular-nums}
main{width:100%;max-width:48mm}
h1,p,td,th{overflow-wrap:anywhere}
h1{font-size:14px;margin:0}
p{margin:0}
.header,.total{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:1mm;align-items:start}
.header time,.total strong{text-align:right}
.meta{margin:2mm 0}
.copy,.test{font-weight:bold}
.items{width:100%;table-layout:fixed;border-collapse:collapse}
.items .quantity{width:7mm}
.items .price,.items .value{width:12mm}
th,td{padding:0.6mm 0;vertical-align:top;text-align:left}
th{font-size:9px;font-weight:normal;border-bottom:1px solid black}
th small{display:block;font-size:inherit}
th.number{white-space:nowrap}
td+td,th+th{padding-left:0.5mm}
.number{text-align:right}
tr{break-inside:avoid}
.total{margin-top:1mm;border-top:1px solid black;padding-top:1mm;break-inside:avoid;font-size:12px}
.total strong{max-width:25mm;overflow-wrap:anywhere}
.payment{margin-top:1mm}
.footer{margin-top:3mm;text-align:center}
</style></head><body><main>
<div class="header">
  <h1>${escape(payload.businessDisplayName)}</h1>
  <time datetime="${escape(payload.completedAt)}">${escape(formatLocalDateTime(payload.completedAt))}</time>
</div>
${copy ? '<p class="copy">KOPJE</p>' : ''}
<div class="meta">${metadata}</div>
<table class="items">
  <colgroup><col><col class="quantity"><col class="price"><col class="value"></colgroup>
  <thead><tr>
    <th scope="col">Përshkrimi<small lang="en">Description</small></th>
    <th scope="col" class="number">Sasia<small lang="en">Qty</small></th>
    <th scope="col" class="number">Çmimi<small lang="en">Price</small></th>
    <th scope="col" class="number">Vlera<small lang="en">Value</small></th>
  </tr></thead>
  <tbody>${rows}</tbody>
</table>
<div class="total"><span>Gjithsej / <span lang="en">Total</span></span><strong>${formatMoney(isTest ? testPriceCents : payload.totalCents)}</strong></div>
${isTest ? '' : `<p class="payment">Pagesa: ${payment}</p>`}
<p class="footer">Ju faleminderit! / <span lang="en">Thank you!</span></p>
</main></body></html>`;
}
