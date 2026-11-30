import { formatMoney } from '../../src/domain/money';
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
  const metadata = payload.kind === 'TEST'
    ? '<strong>TEST PRINTERI</strong><p>ë Ë ç Ç · 0123456789 · 1.20 €</p>'
    : `<p>Shitja ${formatSaleNumber(payload.saleNumber!)}</p><p>Tavolina ${escape(payload.tableDisplayCode ?? payload.tableCode!)}</p>`;
  const items = payload.items.map(item => `
    <div class="line">
      <div class="name">${escape(item.name)}</div>
      <div class="amounts">
        <span>${item.quantity} × ${formatMoney(item.unitPriceCents)}</span>
        <strong>${formatMoney(item.lineTotalCents)}</strong>
      </div>
    </div>`).join('');
  const payment = payload.paymentMethod === null ? 'Pa metodë të regjistruar'
    : payload.paymentMethod === 'CASH' ? 'Para të gatshme' : 'Kartelë historike';
  const total = payload.kind === 'SALE' ? `
    <div class="total"><span>TOTALI</span><strong>${formatMoney(payload.totalCents)}</strong></div>
    <p>Pagesa: ${payment}</p>` : '';

  return `<!doctype html><html lang="sq"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>LA SICILIA</title><style>
@page{margin:0}
*{box-sizing:border-box}
html,body{margin:0;background:white;color:black}
body{width:${RECEIPT_PROFILE.paperWidthMm}mm;padding:3mm 6mm;font:13px/1.35 Arial,sans-serif;font-variant-numeric:tabular-nums}
main{width:100%;max-width:48mm}
h1,.copy,.footer{text-align:center}
h1{font-size:19px;margin:0 0 2mm;overflow-wrap:anywhere}
.copy{font-weight:bold}
p{margin:1mm 0;overflow-wrap:anywhere}
.meta{margin:3mm 0}
.line{break-inside:avoid;padding:2mm 0;border-bottom:1px dashed black}
.name{overflow-wrap:anywhere}
.amounts,.total{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:2mm;align-items:baseline}
.amounts span{overflow-wrap:anywhere}
.amounts strong,.total strong{white-space:nowrap;text-align:right}
.total{break-inside:avoid;font-size:16px;font-weight:bold;margin-top:3mm}
.footer{margin-top:3mm}
</style></head><body><main>
<h1>${escape(payload.businessDisplayName)}</h1>
${copy ? '<p class="copy">KOPJE</p>' : ''}
<div class="meta">${metadata}<p>${escape(formatLocalDateTime(payload.completedAt))}</p></div>
${items}${total}<p class="footer">Faleminderit!</p>
</main></body></html>`;
}
