import { amountError } from '../domain/operatorInput';
import { useRef, useState } from 'react';
import type { CatalogProduct } from '../domain/types';
import {parseEuro} from '../domain/money';
import { parseQuantity, type FieldErrors } from '../domain/configuration';
import { exactQuantity } from '../domain/quantity';
import { Button, EmptyState, Field, SidePanel, useFieldErrorFocus } from './ui';
export function SupplyPanel({ products, canSetStock = false, onClose, onSaved }: { products: CatalogProduct[]; canSetStock?: boolean; onClose: () => void; onSaved: (product: CatalogProduct) => void }) {
  const eligible = products.filter(p => p.active && (canSetStock || p.trackInventory === true));
  const [productId, setProductId] = useState('');
  const [drawer,setDrawer]=useState(false),[paid,setPaid]=useState('');
  const [quantity, setQuantity] = useState('');
  const [setTotal, setSetTotal] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const clearError = (key: string) => setErrors(current => { if (!current[key]) return current; const next = { ...current }; delete next[key]; return next; });
  const selected = eligible.find(p => p.id === productId);
  useFieldErrorFocus(errors, busy, 'supply-form');
  let amountPreview: number | null = null, nextStock: number | null = null;
  try {
    const value = parseQuantity(quantity);
    if (value !== null && (setTotal || value > 0)) {
      amountPreview = value;
      if (selected) nextStock = setTotal ? value : exactQuantity(selected.stockQuantity ?? 0, value);
    }
  } catch { /* Show no result for invalid input. */ }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (submitting.current) return;
    const nextErrors: FieldErrors = {};
    let amount: number | null = null;
    try { amount = parseQuantity(quantity); if (!setTotal && amount === 0) nextErrors.quantity = 'Sasia duhet të jetë më e madhe se zero.'; }
    catch { nextErrors.quantity = setTotal ? 'Vendos një sasi të vlefshme, zero ose më të madhe.' : 'Vendos një sasi të vlefshme, më të madhe se zero.'; }
    if (!selected) nextErrors.productId = 'Zgjidh produktin.';
    let drawerPaymentCents:number|undefined;
    if(!setTotal&&drawer){const issue=amountError(paid);if(issue)nextErrors.drawerPaymentCents=issue;else drawerPaymentCents=parseEuro(paid)!;}
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length || amount === null || !selected) return;
    submitting.current = true; setBusy(true);
    try {
      const result = await window.fox.inventory.addSupply({
        requestId, productId, quantity: amount,
        ...(canSetStock&&selected.trackInventory!==true?{enableTracking:true}:{}),
        ...(setTotal?{expectedStock:selected.stockQuantity}:drawer?{drawerPaymentCents}:{}),
      });
      if (result.ok) onSaved(result.data); else setErrors(result.errors);
    } catch (error) { console.error('FOX supply failed', error); setErrors({ form: 'Furnizimi nuk u konfirmua. Provo përsëri me të njëjtat të dhëna.' }); }
    finally { submitting.current = false; setBusy(false); }
  }
  return <SidePanel title="Shto stok" subtitle="Regjistro sasinë në stokun e produktit." busy={busy} onClose={onClose} footer={<>
    <Button disabled={busy} onClick={onClose}>Anulo</Button><Button variant="primary" type="submit" form="supply-form" disabled={busy || !eligible.length}>{busy ? 'Duke regjistruar…' : setTotal ? 'Ruaj stokun' : 'Shto stok'}</Button>
  </>}>
    {!eligible.length ? <EmptyState title="Nuk ka produkte me stok aktiv" helper="Te Edito produktin, zgjidh një produkt aktiv dhe vendos Mbaj stok?: Po."/> :
    <form id="supply-form" onSubmit={save} noValidate>
      {errors.form && <p role="alert" className="form-error">{errors.form}</p>}
      <fieldset disabled={busy}>
        <Field id="productId" label="Produkti" error={errors.productId}><select id="productId" value={productId} onChange={e => { setProductId(e.target.value); clearError('productId'); }} data-initial-focus aria-invalid={Boolean(errors.productId)} aria-describedby={errors.productId ? 'productId-error' : undefined}><option value="">Zgjidh produktin</option>{eligible.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}</select></Field>
        {canSetStock&&<Field id="stock-mode" label="Veprimi"><select id="stock-mode" value={setTotal?'total':'add'} onChange={e=>{
          setSetTotal(e.target.value==='total');setQuantity('');setErrors({});
        }}><option value="add">Shto sasi</option><option value="total">Vendos stokun total</option></select></Field>}
        <Field id="quantity" label={setTotal?'Sasia totale e numëruar':canSetStock?'Sasia që shtohet':'Sasia'} error={errors.quantity}><input id="quantity" inputMode="decimal" value={quantity} onChange={e => { setQuantity(e.target.value); clearError('quantity'); }} aria-invalid={Boolean(errors.quantity)} aria-describedby={errors.quantity ? 'quantity-error' : undefined}/></Field>
        {!setTotal&&<><label className="finance-check"><input type="checkbox" checked={drawer} onChange={e=>setDrawer(e.target.checked)}/>Paguar nga arka</label>{drawer&&<Field id="supply-paid" label="Shuma e paguar (€)" error={errors.drawerPaymentCents}><input id="supply-paid" inputMode="decimal" value={paid} onChange={e=>setPaid(e.target.value)}/></Field>}<p className="field-helper">Nëse paguan nga arka, shëno shumën që nxore. Blerja e stokut nuk regjistrohet dy herë si shpenzim.</p></>}
        <section className="supply-summary" aria-labelledby="supply-summary-title"><h3 id="supply-summary-title">Përmbledhja</h3><dl>
          <div><dt>Produkti</dt><dd>{selected?.name ?? '—'}</dd></div>
          <div><dt>Stoku tani</dt><dd>{selected ? selected.stockQuantity ?? 'Pa vendosur' : '—'}</dd></div>
          {!setTotal&&<div><dt>Sasia që shtohet</dt><dd>{amountPreview ?? '—'}</dd></div>}
          <div className="supply-result"><dt>{setTotal?'Stoku pas ruajtjes':'Stoku pas shtimit'}</dt><dd aria-live="polite">{nextStock ?? '—'}</dd></div>
        </dl></section>
        {selected?.stockQuantity === null && <p className="notice warning-notice">Kjo është vendosja fillestare e stokut. Sasia e regjistruar do të bëhet stoku aktual; verifiko sasinë përpara konfirmimit.</p>}
        {selected&&selected.trackInventory!==true&&<p className="notice">Ruajtja aktivizon ndjekjen e stokut për këtë produkt.</p>}
        <p className="field-helper">{setTotal?'Diferenca ruhet si korrigjim i stokut.':'Çdo furnizim ruhet në historikun e lëvizjeve të stokut.'}</p>
      </fieldset>
    </form>}
  </SidePanel>;
}
