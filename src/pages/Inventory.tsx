import { useData } from '../app/useData';
import { useEffect, useState } from 'react';
import { DataState } from '../components/DataState';
import { formatMoney } from '../domain/money';
import {useCategories} from '../app/useCategories';
import { inventorySummary, stockState, unitProfit } from '../domain/configuration';
import type { CatalogProduct, CategoryCode } from '../domain/types';
import { Button, EmptyState, Icon, PageHeader, StockBadge } from '../components/ui';
import { ProductEditor } from '../components/ProductEditor';
import { SupplyPanel } from '../components/SupplyPanel';
import {StockLossPanel} from '../components/StockLossPanel';
import {ProductCreate} from '../components/ProductCreate';
import {CategoryManager} from '../components/CategoryManager';
const load = () => window.fox.products.list();
export function Inventory({laSicilia=false,permissions}:{laSicilia?:boolean;permissions?:readonly string[]}={}) {
  const { data, error, retry, refresh, setData } = useData(load);
  const categories=useCategories();
  const [managingCategories,setManagingCategories]=useState(false);
  const [category, setCategory] = useState<CategoryCode | ''>('');
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [editor, setEditor] = useState<CatalogProduct>();
  const [supply, setSupply] = useState(false);
  const [loss,setLoss]=useState(false);
  const [feedback, setFeedback] = useState('');
  const [creating,setCreating]=useState(false),[verifiedOwner,setVerifiedOwner]=useState(false);
  const has = (permission: string) => !permissions || permissions.includes(permission);
  const localCatalog = laSicilia && window.fox.laOffline === true;
  const canCreate = Boolean(window.fox.products.create) && ((laSicilia && window.fox.laOffline === true) || verifiedOwner);
  const canEdit = ['catalog.metadata.write','catalog.price.write','catalog.cost.write','stock.policy.write'].every(has);
  useEffect(()=>{let alive=true;
    if(window.fox.products.create&&window.fox.governance&&window.fox.staff)Promise.all([window.fox.staff.status(),window.fox.governance.list()]).then(([status,roster])=>{if(alive)setVerifiedOwner(roster.some(p=>p.id===status.staff?.id&&p.role==='OWNER'&&p.active));}).catch(()=>{});
    return ()=>{alive=false;};
  },[]);
  useEffect(() => { if (!feedback) return; const timer = setTimeout(() => setFeedback(''), 5000); return () => clearTimeout(timer); }, [feedback]);
  const onSaved = (product: CatalogProduct, message: string) => {
    setData(current => current?.map(p => p.id === product.id ? product : p));
    setEditor(undefined); setSupply(false); setFeedback(message);
  };
  const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('sq-AL');
  const currentProducts = data?.filter(p => !p.archived);
  const visibleProducts = showArchived ? data?.filter(p => p.archived) : currentProducts;
  const filtered = visibleProducts?.filter(p => (!category || p.categoryId === category) && normalize(p.name).includes(normalize(search.trim()))) ?? [];
  const summary = currentProducts ? inventorySummary(currentProducts) : null;
  const header = <PageHeader title="Stoku" helper="Produktet, çmimet dhe stoku." actions={<>
    {canCreate&&<Button variant={laSicilia?'primary':'secondary'} data-create-product onClick={()=>setCreating(true)} disabled={!data}>Shto produkt</Button>}
    {has('stock.loss')&&<Button data-stock-loss onClick={()=>setLoss(true)} disabled={!data}>{laSicilia?'Hiq nga stoku':'Hiq si humbje'}</Button>}
    {has('stock.supply')&&<Button variant={laSicilia?'secondary':'primary'} onClick={() => setSupply(true)} disabled={!data}><Icon name="plus"/>Shto stok</Button>}
    {!laSicilia&&canCreate&&window.fox.categories&&<Button data-manage-categories onClick={()=>setManagingCategories(true)}>Kategoritë</Button>}
  </>}/>;
  if (!data || !currentProducts || !summary) return <>{header}<DataState error={error} retry={retry}/></>;
  const inventoryValue = localCatalog && data.length !== currentProducts.length ? inventorySummary(data).inventoryValueCents : summary.inventoryValueCents;
  return <div data-page="inventory">
    {header}
    {laSicilia ? <dl className="summary-strip la-stock-summary">
      <div><dt>Produkte</dt><dd>{summary.total}</dd></div>
      <div><dt>Aktive</dt><dd>{summary.active}</dd></div>
      <div><dt>Jo aktive</dt><dd>{summary.total - summary.active}</dd></div>
      {inventoryValue !== null && data.some(product => product.trackInventory === true) && <div><dt>Vlera e inventarit</dt><dd>{formatMoney(inventoryValue)}</dd><small>Sipas çmimit të blerjes</small></div>}
    </dl> : <dl className="summary-strip">
      <div><dt>Produkte</dt><dd>{summary.total}</dd><small title="Blerja dhe çmimi i shitjes janë të dy të vendosur.">Çmime të plota (blerje + shitje): {summary.fullyPriced}</small></div>
      <div><dt>Aktive</dt><dd>{summary.active}</dd></div>
      <div><dt>Stok i ulët</dt><dd>{summary.low}</dd></div>
      <div><dt>Vlera e mallit</dt><dd className={summary.inventoryValueCents === null ? 'incomplete-value' : ''}>{summary.inventoryValueCents === null ? 'Pa të dhëna të plota' : formatMoney(summary.inventoryValueCents)}</dd><small>Sipas çmimit të blerjes</small></div>
    </dl>}
    <div className="inventory-surface">
      <div className="inventory-toolbar"><div className="category-filters" role="group" aria-label="Filtro sipas kategorisë">
        <Button variant="ghost" onClick={() => setCategory('')} aria-pressed={category === ''}>Të gjitha</Button>{categories.data?.map(c => <Button variant="ghost" key={c.id} onClick={() => setCategory(c.id)} aria-pressed={category === c.id}>{c.name}{c.active===false?' · Joaktive':''}</Button>)}
        {localCatalog && <Button variant="ghost" data-archived-products onClick={() => setShowArchived(value => !value)} aria-pressed={showArchived}>Të arkivuara</Button>}
      </div><div className="search-control"><Icon name="search"/><label className="sr-only" htmlFor="product-search">Kërko produkt</label><input id="product-search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Kërko produkt..." type="search"/></div></div>
      <div className="table-caption"><span>{filtered.length} produkte{category || search ? ` nga ${visibleProducts?.length ?? 0}` : ''}</span><span className="feedback" role="status">{feedback && <><Icon name="check"/>{feedback}</>}</span>{!laSicilia&&<span>«—» = Pa vendosur</span>}</div>
    {filtered.length ? <div className="catalog-scroll"><table className="catalog"><thead><tr>
      <th>Produkti</th><th>Kategoria</th>{!laSicilia&&<><th className="numeric">Stoku</th><th className="numeric">Blerja</th></>}
      <th className="numeric">Shitja</th>{!laSicilia&&<th className="numeric">Fitimi për copë</th>}<th className="product-status">Statusi</th><th className="actions-heading">Veprime</th>
    </tr></thead><tbody>{filtered.map(product => {
      const state = stockState(product);
      return <tr key={product.id} className={product.active ? '' : 'inactive-row'} onClick={canEdit ? ()=>setEditor(product) : undefined}>
      <td className="product-name">{product.name}</td><td>{product.categoryName}</td>{!laSicilia&&<><td className="stock-cell numeric">{product.trackInventory === true && product.stockQuantity !== null && <strong>{product.stockQuantity}</strong>}{state !== 'KNOWN' && <StockBadge state={state}/>}</td>
      <td className="numeric">{product.purchaseCostCents === null ? '—' : formatMoney(product.purchaseCostCents)}</td></>}
      <td className="numeric">{product.sellingPriceCents === null ? 'Pa çmim' : formatMoney(product.sellingPriceCents)}</td>
      {!laSicilia&&<td className="numeric">{unitProfit(product) === null ? '—' : formatMoney(unitProfit(product))}</td>}
      <td className="product-status">{product.archived ? 'Arkivuar' : product.active ? 'Aktiv' : 'Joaktiv'}</td>
      <td className="row-actions">{canEdit&&<Button variant="ghost" aria-label={`${product.archived ? 'Hap' : 'Edito'} ${product.name}`} onClick={e => { e.stopPropagation(); setEditor(product); }}><Icon name="edit"/>{product.archived ? 'Hap' : 'Edito'}</Button>}</td>
    </tr>; })}</tbody></table></div> : <EmptyState title={showArchived && !search && !category ? 'Nuk ka produkte të arkivuara' : 'Nuk u gjet asnjë produkt'} helper={showArchived && !search && !category ? 'Produktet që heq nga Stoku shfaqen këtu.' : 'Provo një emër tjetër ose ndrysho filtrin e kategorisë.'} icon="search"/>}
    </div>
    {editor && <ProductEditor product={editor} allowRemove={laSicilia} allowStockCount={localCatalog} onClose={() => setEditor(undefined)} onSaved={product => onSaved(product, product.archived ? 'Produkti u hoq nga Stoku dhe menyja.' : editor.archived ? 'Produkti u kthye në Stok si joaktiv.' : editor.active && !product.active ? 'Produkti u hoq nga menyja e porosive.' : 'Produkti u ruajt.')}/>}
    {creating&&<ProductCreate onClose={()=>setCreating(false)} onCreated={product=>{setData(current=>current?.some(p=>p.id===product.id)?current:current?[...current,product]:[product]);setCreating(false);setShowArchived(false);setEditor(product);setFeedback('Produkti u krijua. Vendos çmimet dhe stokun.');}}/>}
    {managingCategories&&<CategoryManager onClose={()=>setManagingCategories(false)} onChanged={()=>{categories.refresh();refresh();}}/>}
    {supply && <SupplyPanel products={currentProducts} canSetStock={localCatalog&&has('stock.policy.write')} onClose={() => {setSupply(false);if(laSicilia)refresh();}} onSaved={product => onSaved(product, laSicilia?'Stoku u përditësua.':'Furnizimi u regjistrua.')}/>}
    {loss&&<StockLossPanel products={currentProducts} onClose={()=>setLoss(false)} onSaved={()=>{setLoss(false);setFeedback('Humbja u regjistrua dhe stoku u përditësua.');retry();}}/>}
  </div>;
}
