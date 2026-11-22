import { amountError } from '../domain/operatorInput';
import { useRef, useState } from 'react';
import type { CatalogProduct, CategoryCode } from '../domain/types';
import {useCategories} from '../app/useCategories';
import { parseEuro, moneyInput, formatMoney } from '../domain/money';
import { parseQuantity, stockState, unitProfit, validateProductUpdate, type FieldErrors, type ProductArchive, type ProductUpdate } from '../domain/configuration';
import { Button, Field, SidePanel, StockBadge, useFieldErrorFocus } from './ui';
export function ProductEditor({ product, allowRemove = false, allowStockCount = false, onClose, onSaved }: { product: CatalogProduct; allowRemove?: boolean; allowStockCount?: boolean; onClose: () => void; onSaved: (product: CatalogProduct) => void }) {
  const categories=useCategories();
  const [name, setName] = useState(product.name);
  const [category, setCategory] = useState(product.categoryId);
  const [cost, setCost] = useState(moneyInput(product.purchaseCostCents));
  const [price, setPrice] = useState(moneyInput(product.sellingPriceCents));
  const [tracking, setTracking] = useState(product.trackInventory === null ? '' : product.trackInventory ? 'yes' : 'no');
  const [threshold, setThreshold] = useState(product.lowStockThreshold === null ? '' : String(product.lowStockThreshold));
  const [stockCount, setStockCount] = useState('');
  const [active, setActive] = useState(product.active);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const canArchive = allowRemove && window.fox.laOffline === true;
  const submitting = useRef(false);
  const clearError = (key: string) => setErrors(current => { if (!current[key]) return current; const next = { ...current }; delete next[key]; return next; });
  useFieldErrorFocus(errors, busy, 'product-form');
  let currentThreshold: number | null = null;
  try { currentThreshold = parseQuantity(threshold, true); } catch { /* Invalid thresholds do not predict a warning. */ }
  const currentStock = stockState({ ...product, trackInventory: tracking === '' ? null : tracking === 'yes', lowStockThreshold: currentThreshold });
  let profit: number | null = null;
  try { profit = unitProfit({ purchaseCostCents: parseEuro(cost), sellingPriceCents: parseEuro(price) }); } catch { /* Invalid input has no calculated value. */ }
  // A display-only typo review cue, not a FOX business limit or save validation.
  const needsReview = (text: string) => { try { return (parseEuro(text) ?? 0) >= 10_000; } catch { return false; } };
  const warnings: Record<string, boolean> = { purchaseCostCents: needsReview(cost), sellingPriceCents: needsReview(price) };
  const invalid = (key: string) => ({ 'aria-invalid': Boolean(errors[key]), 'aria-describedby': [errors[key] ? `${key}-error` : '', warnings[key] ? `${key}-review` : ''].filter(Boolean).join(' ') || undefined });
  const review = (key: string) => warnings[key] && <p id={`${key}-review`} className="price-review">Kontrollo vlerën para ruajtjes — çmimi duket i pazakontë.</p>;
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (submitting.current) return;
    const nextErrors: FieldErrors = {};
    const parse = (key: string, value: string, kind: 'money' | 'quantity') => {
      try { if(kind==='money'&&value.trim()){const issue=amountError(value,true);if(issue){nextErrors[key]=issue;return null;}}return kind === 'money' ? parseEuro(value) : parseQuantity(value, true); }
      catch (error) { nextErrors[key] = error instanceof Error ? error.message : 'Vlera nuk është e vlefshme.'; return null; }
    };
    const input: ProductUpdate = { id: product.id, name, categoryId: category, purchaseCostCents: parse('purchaseCostCents', cost, 'money'),
      sellingPriceCents: parse('sellingPriceCents', price, 'money'), trackInventory: tracking === '' ? null : tracking === 'yes',
      lowStockThreshold: tracking === 'yes' ? parse('lowStockThreshold', threshold, 'quantity') : product.lowStockThreshold, active };
    if (allowStockCount && tracking==='yes' && stockCount.trim()) {
      const quantity = parse('stockCount', stockCount, 'quantity');
      if (quantity !== null) input.stockCount = {expected:product.stockQuantity,quantity};
    }
    Object.assign(nextErrors, validateProductUpdate(input,categories.data??[],allowStockCount));
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    await updateProduct(() => input);
  }
  async function remove() {
    if (!allowRemove || !confirmRemoval) return;
    if (canArchive) {
      await updateProduct(() => ({id: product.id, archive: true}));
      return;
    }
    await updateProduct(async () => {
      const current = (await window.fox.products.list()).find(item => item.id === product.id);
      if (!current) throw Error('Product missing');
      return { ...current, active: false };
    });
  }
  async function updateProduct(getInput: () => ProductUpdate | ProductArchive | Promise<ProductUpdate>) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setErrors({});
    try {
      const result = await window.fox.products.update(await getInput());
      if (result.ok) onSaved(result.data);
      else if (confirmRemoval || product.archived) setErrors({ form: result.errors.form ?? result.message });
      else setErrors(result.errors);
    } catch (error) {
      console.error('FOX product save failed', error);
      setErrors({ form: 'Ruajtja nuk u konfirmua. Kontrollo produktin te Stoku para se ta provosh përsëri.' });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  if (canArchive && product.archived) return <SidePanel title="Produkti i arkivuar" subtitle={product.name} busy={busy} onClose={onClose} footer={<>
    <Button onClick={onClose} disabled={busy}>Anulo</Button>
    <Button variant="primary" data-restore-product onClick={() => void updateProduct(() => ({id: product.id, archive: false}))} disabled={busy}>Kthe në Stok</Button>
  </>}>
    <p className="notice">Produkti kthehet në Stok si joaktiv. Mund ta aktivizosh kur të duhet për shitje.</p>
    {errors.form && <p role="alert" className="form-error">{errors.form}</p>}
  </SidePanel>;
  return <SidePanel title="Edito produktin" subtitle={`${product.name} · ${product.categoryName} · ${product.active ? 'Aktiv' : 'Joaktiv'}`} busy={busy} onClose={onClose} footer={confirmRemoval ? <>
    <Button autoFocus onClick={() => { setConfirmRemoval(false); setErrors({}); }} disabled={busy}>Anulo</Button>
    <Button variant="danger" data-confirm-remove-product onClick={() => void remove()} disabled={busy}>{busy ? 'Duke hequr…' : 'Po, hiqe'}</Button>
  </> : <>
    {allowRemove && (product.active || canArchive) && <Button variant="danger" className="product-remove-action" data-remove-product
      disabled={busy} onClick={() => { setErrors({}); setConfirmRemoval(true); }}>Hiq produktin</Button>}
    <Button onClick={onClose} disabled={busy}>Anulo</Button><Button variant="primary" type="submit" form="product-form" disabled={busy||!categories.data}>{busy ? 'Duke ruajtur…' : 'Ruaj ndryshimet'}</Button>
  </>}>
    {confirmRemoval ? <div>
      <p className="notice">{canArchive ? `Hiq “${product.name}” nga Stoku dhe menyja e porosive? Mund ta kthesh nga «Të arkivuara».` : `Hiq “${product.name}” nga menyja e porosive? Produktin mund ta aktivizosh përsëri te Stoku.`}</p>
      {errors.form && <p role="alert" className="form-error">{errors.form}</p>}
    </div> : <form id="product-form" onSubmit={save} noValidate>
      {categories.error&&<p role="alert" className="form-error">Kategoritë nuk u lexuan. <Button onClick={categories.retry}>Provo përsëri</Button></p>}
      {errors.form && <p role="alert" className="form-error">{errors.form}</p>}
      <fieldset disabled={busy}>
        <section className="form-section" aria-labelledby="product-section"><h3 id="product-section">Produkti</h3>
        <Field id="name" label="Emri" error={errors.name}><input id="name" value={name} onChange={e => { setName(e.target.value); clearError('name'); }} maxLength={200} data-initial-focus {...invalid('name')}/></Field>
        <div className="form-columns">
        <Field id="categoryId" label="Kategoria" error={errors.categoryId}><select id="categoryId" value={category} onChange={e => { setCategory(e.target.value as CategoryCode); clearError('categoryId'); }} {...invalid('categoryId')}>{categories.data?.map(c => <option value={c.id} key={c.id} disabled={c.active===false&&c.id!==product.categoryId}>{c.name}{c.active===false?' (joaktive)':''}</option>)}</select></Field>
        <Field id="active" label="Statusi" error={errors.active}><select id="active" value={active ? 'yes' : 'no'} onChange={e => { setActive(e.target.value === 'yes'); clearError('active'); }} {...invalid('active')}><option value="yes">Aktiv</option><option value="no">Joaktiv</option></select></Field>
        </div></section>
        <section className="form-section" aria-labelledby="price-section"><h3 id="price-section">Çmimet</h3>
        <div className="form-columns">
          <Field id="purchaseCostCents" label="Çmimi i blerjes (€)" error={errors.purchaseCostCents}><input id="purchaseCostCents" inputMode="decimal" value={cost} onChange={e => { setCost(e.target.value); clearError('purchaseCostCents'); }} placeholder="Pa vendosur" {...invalid('purchaseCostCents')}/>{review('purchaseCostCents')}</Field>
          <Field id="sellingPriceCents" label="Çmimi i shitjes (€)" error={errors.sellingPriceCents}><input id="sellingPriceCents" inputMode="decimal" value={price} onChange={e => { setPrice(e.target.value); clearError('sellingPriceCents'); }} placeholder="Pa vendosur" {...invalid('sellingPriceCents')}/>{review('sellingPriceCents')}</Field>
        </div>
        <p className="field-helper price-helper">Lëri bosh çmimet që nuk janë vendosur.</p>
        <div className="calculated-value"><span>Fitimi për copë</span><output aria-live="polite" aria-label="Fitimi për copë">{profit === null ? '—' : formatMoney(profit)}</output></div>
        </section>
        <section className="form-section" aria-labelledby="stock-section"><h3 id="stock-section">Stoku</h3>
          <div className="form-columns"><Field id="trackInventory" label="Mbaj stok?" error={errors.trackInventory}><select id="trackInventory" value={tracking} onChange={e => { setTracking(e.target.value); clearError('trackInventory'); if (e.target.value !== 'yes') { setThreshold(product.lowStockThreshold === null ? '' : String(product.lowStockThreshold)); clearError('lowStockThreshold'); } }} {...invalid('trackInventory')}><option value="" disabled>Pa konfiguruar</option><option value="yes">Po</option><option value="no">Jo</option></select></Field>
          <Field id="lowStockThreshold" label="Njofto kur mbeten" error={tracking === 'yes' ? errors.lowStockThreshold : undefined}><input id="lowStockThreshold" inputMode="decimal" value={threshold} onChange={e => { setThreshold(e.target.value); clearError('lowStockThreshold'); }} placeholder="Pa vendosur" disabled={tracking !== 'yes'} {...(tracking === 'yes' ? invalid('lowStockThreshold') : {})}/></Field></div>
          <p className="field-helper">{tracking === '' ? 'Zgjidh Po ose Jo për të konfiguruar stokun.' : tracking === 'no' ? 'Sasia nuk ulet pas shitjes.' : 'Njoftimi shfaqet kur stoku bie në këtë sasi.'}</p>
          <div className="current-stock"><span>Stoku tani</span><div>{tracking === 'yes' && product.stockQuantity !== null && <strong>{product.stockQuantity}</strong>}<StockBadge state={currentStock}/></div></div>
          {allowStockCount && tracking==='yes' && <Field id="stockCount" label="Sasia e numëruar" error={errors.stockCount}>
            <input id="stockCount" inputMode="decimal" value={stockCount} onChange={e=>{setStockCount(e.target.value);clearError('stockCount');}} {...invalid('stockCount')}/>
            <p className="field-helper">Shkruaj sasinë totale që ke në stok. Lëre bosh për të ruajtur sasinë aktuale.</p>
          </Field>}
        </section>
      </fieldset>
    </form>}
  </SidePanel>;
}
