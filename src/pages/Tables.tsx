import {positionLabel,positionArea,laSiciliaPositionLabel} from '../presentation/positionLabels';
import { useEffect, useRef, useState } from 'react';
import { useData } from '../app/useData';
import { DataState } from '../components/DataState';
import { CheckoutDialog } from '../components/CheckoutDialog';
import { ReservationDialog } from '../components/ReservationDialog';
import { formatReservationTime, type ReserveTableInput } from '../domain/reservations';
import { RealFloorPlan } from '../components/RealFloorPlan';
import {DynamicFloor} from '../components/DynamicFloor';
import { LaSiciliaFloor } from '../components/LaSiciliaFloor';
import { LaSiciliaCatalog } from '../components/LaSiciliaCatalog';
import { useOrderDraft, type DraftRequest } from '../app/orderDraft';
import { TABLE_STATUS_LABELS } from '../domain/definitions';
import {useCategories} from '../app/useCategories';
import { formatMoney } from '../domain/money';
import type { CategoryCode, OrderWorkspace, TableStatus, ActiveOrder, CatalogProduct } from '../domain/types';
import type { MutationResult } from '../domain/configuration';
import { Button, Icon, PageHeader, StatusBadge } from '../components/ui';
const load = () => window.fox.tables.list();
const loadProducts = () => window.fox.products.list();
const loadContext: () => Promise<{profile:string}> = ()=>window.fox.tables.context?.()??Promise.resolve({profile:'legacy-v6' as const});
const tone = (status: TableStatus) => status === 'FREE' ? 'neutral' : status === 'ACTIVE' ? 'info' : ['AWAITING_PAYMENT','RESERVED'].includes(status) ? 'warning' : 'neutral';

export function Tables({laSicilia=false,permissions}:{laSicilia?:boolean;permissions?:readonly string[]}={}) {
  const drafts = useOrderDraft();
  const has = (permission: string) => !permissions || permissions.includes(permission);
  const draftMode = laSicilia && Boolean(window.fox.orders.submitDraft);
  const { data, error, retry, refresh, setData } = useData(load);
  const catalog = useData(loadProducts);
  const context=useData(loadContext);
  const categories=useCategories();
  const [checkout, setCheckout] = useState<{ code: string; order: ActiveOrder }>();
  const checkoutLock = useRef(false);
  const [reservationDialog, setReservationDialog] = useState<{id:string;code:string}>();
  const [selected, setSelected] = useState<string>();
  const [view, setView] = useState<OrderWorkspace>();
  const [category, setCategory] = useState<CategoryCode>('KAFE');
  useEffect(()=>{if(categories.data&&!categories.data.some(c=>c.id===category&&c.active!==false))setCategory(categories.data.find(c=>c.active!==false)?.id??'');},[categories.data,category]);
  const [message, setMessage] = useState('');
  const [readFailed, setReadFailed] = useState(false);
  const [pending, setPending] = useState<string[]>([]);
  const current = useRef<string | undefined>(undefined);
  const epoch = useRef(0);
  const mounted = useRef(true);
  const queue = useRef(Promise.resolve());
  const busy = useRef(new Set<string>());
  const uncertain = useRef(new Set<string>());
  const opener = useRef<HTMLElement | null>(null);
  const orderBody = useRef<HTMLDivElement | null>(null);
  const [orderShare, setOrderShare] = useState<number>();
  const resizeListeners = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => resizeListeners.current?.abort(), []);
  function resizeOrder(change: number, height: number) {
    const body = orderBody.current;
    if (!body) return;
    const style = getComputedStyle(body);
    const available = body.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    if (available > 0) setOrderShare(Math.round(Math.max(15, Math.min(70, (height + change) / available * 100))));
  }
  const initialSelection = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  function close() { if (checkoutLock.current) return; current.current = undefined; epoch.current++; setSelected(undefined); setView(undefined); setMessage(''); opener.current?.focus(); }
  useEffect(() => {
    if (!selected) return;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !checkoutLock.current && !document.querySelector('dialog[open]')) close(); };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [selected]);
  function select(tableId: string, source?: HTMLButtonElement) {
    if (checkoutLock.current) return;
    if (source) opener.current = source;
    if (current.current !== tableId) { setCategory('KAFE'); orderBody.current?.scrollTo({ top: 0 }); }
    current.current = tableId; setSelected(tableId); setView(undefined); setReadFailed(false); setMessage(''); setSuccess('');
    const version = ++epoch.current;
    window.fox.orders.getForTable(tableId).then(value => {
      if (!mounted.current || version !== epoch.current) return;
      uncertain.current.delete(tableId); setView(value);
      setData(tables => tables?.map(table => table.id === tableId ? value.table : table));
    }).catch(() => {
      if (!mounted.current || version !== epoch.current) return;
      setReadFailed(true); setMessage('Porosia nuk mund të lexohet. Provo përsëri.');
    });
  }
  useEffect(() => {
    if (!data || initialSelection.current || laSicilia) return;
    initialSelection.current = true;
    const initial = data.find(item => item.code === 'M5');
    if (initial) select(initial.id);
  }, [data,laSicilia]);
  function run(key: string, action: () => Promise<MutationResult<OrderWorkspace>>) {
    const tableId = current.current;
    if (checkoutLock.current || !tableId || busy.current.has(key) || uncertain.current.has(tableId)) return;
    busy.current.add(key); setPending([...busy.current]); setMessage('');
    // The queue survives navigation; committed DTOs alone update the visible order.
    queue.current = queue.current.then(async () => {
      if (uncertain.current.has(tableId)) return;
      try {
        const result = await action();
        if (!mounted.current) return;
        if (result.ok) {
          setData(tables => tables?.map(table => table.id === tableId ? result.data.table : table));
          if (current.current === tableId) { epoch.current++; setView(result.data); setReadFailed(false); setMessage(''); }
        } else if (current.current === tableId) setMessage(result.errors.form ?? result.message);
      } catch {
        uncertain.current.add(tableId);
        if (mounted.current && current.current === tableId) setMessage('Porosia nuk u konfirmua. Rifresko gjendjen përpara se të provosh përsëri.');
      }
    }).finally(() => { busy.current.delete(key); if (mounted.current) setPending([...busy.current]); });
  }
  async function submitDraft() {
    const tableId = current.current;
    const submit = window.fox.orders.submitDraft;
    if (!tableId || !drafts || !submit || !view || view.table.id !== tableId || busy.current.size || checkoutLock.current || !has('orders.write')) return;
    const draft = drafts.get(tableId);
    if (!draft.lines.length || draft.pending || (!draft.request && (!canOrder || draftIssue))) return;
    const request: DraftRequest = draft.request ?? {
      tableId, requestId: crypto.randomUUID(), expectedRevision: view.order?.revision ?? null,
      items: draft.lines.map(({ productId,quantity,expectedUnitPriceCents }) => ({ productId,quantity,expectedUnitPriceCents })),
    };
    const key = `${tableId}:draft`;
    busy.current.add(key); setPending([...busy.current]); setMessage(''); setSuccess('');
    drafts.begin(request);
    try {
      const result = await submit(request);
      drafts.finish(request, result.ok ? 'saved' : 'rejected');
      if (!mounted.current) return;
      if (!result.ok) {
        catalog.refresh();
        if (current.current === tableId) {
          select(tableId);
          setMessage(result.errors.form ?? result.message);
        }
        return;
      }
      setData(tables => tables?.map(table => table.id === tableId ? result.data.table : table));
      if (current.current === tableId) {
        epoch.current++; setView(result.data); setReadFailed(false); setSuccess('Porosia u ruajt.');
      }
    } catch {
      drafts.finish(request, 'unknown');
      if (mounted.current && current.current === tableId) setMessage('Porosia nuk u konfirmua. Shtyp POROSIT për ta riprovuar të njëjtën kërkesë.');
    } finally {
      busy.current.delete(key);
      if (mounted.current) setPending([...busy.current]);
    }
  }
  function cancelCheckout() { checkoutLock.current = false; setCheckout(undefined); }
  async function confirmCheckout(printReceipt: boolean): Promise<string | null> {
    if (!checkout) return 'Porosia nuk është e disponueshme.';
    const captured = checkout;
    try {
      const result = await window.fox.orders.completeOrder({ orderId: captured.order.id, expectedRevision: captured.order.revision, ...(window.fox.laReceiptPrinting ? {printReceipt} : {}) });
      if (!result.ok) {
        if (['ORDER_CHANGED','ALREADY_COMPLETED','ORDER_NOT_OPEN'].includes(result.code)) {
          cancelCheckout(); select(captured.order.tableId); setMessage(result.message);
        }
        catalog.retry();
        return result.message;
      }
      epoch.current++; setView(result.data.workspace);
      setData(tables => tables?.map(t => t.id === result.data.workspace.table.id ? result.data.workspace.table : t));
      setMessage(''); cancelCheckout(); catalog.retry();
      if(result.data.receiptPrintQueued===true)setSuccess('Shitja u regjistrua. Kuponi u vendos në radhën e printimit.');
      else if(result.data.receiptPrintQueued===false)setSuccess('Shitja u regjistrua. Zgjidh printerin te Cilësimet për të printuar kuponin.');
      else if(!result.data.receiptWarning)setSuccess('Shitja u regjistrua.');
      else if(laSicilia)setSuccess('Shitja u regjistrua. Kuponi i brendshëm nuk mund të krijohej.');
      else setSuccess('Shitja u regjistrua. Kuponi nuk mund të krijohej. Hap shitjen te Raportet për ta provuar përsëri.');
      return null;
    } catch {
      // Outcome may have committed before a transport failure. Read authoritative state before another action.
      uncertain.current.add(captured.order.tableId); cancelCheckout();
      setMessage('Pagesa nuk u konfirmua. Rifresko gjendjen përpara se të provosh përsëri.');
      return null;
    }
  }
  async function saveReservation(input: ReserveTableInput): Promise<string | null> {
    try {
      const result = await window.fox.reservations.reserve(input);
      if (!mounted.current) return null;
      if (!result.ok) return result.message;
      uncertain.current.delete(input.tableId);
      setData(tables => tables?.map(item => item.id === input.tableId ? result.data.table : item));
      if (current.current === input.tableId) { epoch.current++; setView(result.data); setMessage(''); setSuccess('Rezervimi u ruajt.'); }
      return null;
    } catch {
      uncertain.current.add(input.tableId);
      if (mounted.current) setMessage('Rezervimi nuk u konfirmua. Rifresko gjendjen për ta kontrolluar.');
      throw new Error('Reservation outcome unknown');
    }
  }
  const [success, setSuccess] = useState('');
  const legendStatuses: TableStatus[] = laSicilia ? ['FREE','ACTIVE','AWAITING_PAYMENT','RESERVED'] : ['FREE','ACTIVE','RESERVED'];
  const legend = <div className="table-header-context"><span className="board-count">{data?.length ?? '—'} pozicione</span><div className="status-legend" aria-label="Gjendjet e porosive">{legendStatuses.map(status => <StatusBadge key={status} dot={false} tone={tone(status)}>{TABLE_STATUS_LABELS[status]}</StatusBadge>)}</div></div>;
  const header = <PageHeader title="Tavolinat" helper="" actions={data ? legend : undefined}/>;
  if (!data) return <>{header}<DataState error={error} retry={retry}/></>;
  const table = view?.table ?? data.find(item => item.id === selected);
  const canOrder = Boolean(view && table?.enabled && ['FREE','ACTIVE'].includes(table.status) && (table.status === 'ACTIVE') === Boolean(view.order) && !uncertain.current.has(table.id));
  const tableDraft = table ? drafts?.get(table.id) : undefined;
  const draftLines = tableDraft?.lines ?? [];
  const draftTotal = draftLines.reduce((total,line)=>total + line.quantity * line.expectedUnitPriceCents,0);
  const canMutate = canOrder && !checkout && !reservationDialog && has('orders.write') && (!laSicilia || draftMode);
  function unavailable(product: CatalogProduct, increment = 0) {
    const savedQuantity = view?.order?.items.filter(item=>item.productId===product.id).reduce((sum,item)=>sum+item.quantity,0) ?? 0;
    const line = draftLines.find(item=>item.productId===product.id);
    if (line && line.expectedUnitPriceCents !== product.sellingPriceCents) return 'Çmimi ka ndryshuar. Hiqe artikullin nga drafti dhe shtoje përsëri.';
    if (!product.active || product.sellingPriceCents === null || product.sellingPriceCents <= 0 || !categories.data?.some(c=>c.id===product.categoryId&&c.active!==false)) return 'Artikulli nuk është i disponueshëm për shitje.';
    if (product.trackInventory === null) return 'Stoku pa konfiguruar';
    if (product.trackInventory && product.stockQuantity === null) return 'Stok pa vendosur';
    if (product.trackInventory && product.stockQuantity! < savedQuantity + (line?.quantity ?? 0) + increment) return 'Nuk ka stok të mjaftueshëm';
  }
  const draftIssue = !tableDraft?.request && draftLines.map(line=>{
    const product = catalog.data?.find(item=>item.id===line.productId);
    return product ? unavailable(product) : 'Artikulli nuk është i disponueshëm për shitje.';
  }).find(Boolean);
  const canReserve = has('reservations.manage');
  const canCheckout = has('checkout.cash') && !draftLines.length;
  const addToDraft = (product: CatalogProduct) => { if (table && canMutate && !tableDraft?.request && !unavailable(product,1)) drafts?.add(table.id,product); };
  const tablePending = pending.some(key => key.startsWith(`${selected}:`));
  const visibleProducts = catalog.data?.filter(product => product.active && product.categoryId === category);
  const saveState = tablePending ? 'pending' : message ? 'error' : !view ? 'loading' : view.order ? 'saved' : 'empty';
  const saveMessage = { pending: 'Duke ruajtur…', error: 'Kontrollo gjendjen e porosisë.', loading: 'Duke lexuar porosinë…', saved: '', empty: '' }[saveState];
  const selectedLabel = table ? positionLabel(table) : "";
  const visibleLabel = laSicilia ? laSiciliaPositionLabel(selectedLabel) : selectedLabel;
  const savedOrder = table && view && <section className="current-order" aria-label="Porosia"><h3>{laSicilia ? 'Porosia e ruajtur' : 'Porosia'}</h3>
    {!view.order ? <div className="order-empty"><p>S’ka porosi.</p><small>Zgjidh një produkt.</small></div> : view.order.items.map(item => {
      const key = `${table.id}:item:${item.id}`;
      const disabled = !canMutate || pending.includes(key) || !!tableDraft?.request;
      const input = { tableId: table.id, itemId: item.id };
      return <div className="order-item" key={item.id} data-order-item={item.id}><div className="order-item-name"><strong>{item.name}</strong><small>{formatMoney(item.unitPriceCents)} / njësi</small></div><div className="order-item-controls"><div className="quantity-control"><Button className="icon-button" disabled={disabled || item.quantity === 1} aria-label={`Ul sasinë e ${item.name}`} onClick={() => run(key, () => window.fox.orders.decrementItem(input))}><Icon name="minus"/></Button><span data-order-quantity>{item.quantity}</span><Button className="icon-button" disabled={disabled} aria-label={`Rrit sasinë e ${item.name}`} onClick={() => run(key, () => window.fox.orders.incrementItem(input))}><Icon name="plus"/></Button></div><strong>{formatMoney(item.lineTotalCents)}</strong><Button variant="ghost" className="icon-button remove-item" disabled={disabled} aria-label={`Hiq ${item.name}`} onClick={() => run(key, () => window.fox.orders.removeItem(input))}><Icon name="trash"/></Button></div></div>;
    })}
  </section>;
  return <div data-page="tables" className={selected ? 'pos-selected' : ''}>
    {header}
    <div className="pos-layout"><div className="board-scroll">{laSicilia?<LaSiciliaFloor tables={data} selected={selected} onSelect={select} disabled={!!checkout||!!reservationDialog||!!pending.length}/>:data.some(t=>t.profile)||context.data?.profile.startsWith('dynamic-')?<DynamicFloor tables={data} selected={selected} onSelect={select} onEditing={close} onAreaChange={close} onRefresh={refresh} disabled={!!checkout||!!reservationDialog||!!pending.length}/>:<RealFloorPlan tables={data} selected={selected} onSelect={select}/>}</div>
    {table && <aside className="order-workspace" data-order-workspace aria-labelledby="order-heading">
      <header className="order-header"><div className={laSicilia ? 'la-order-heading' : undefined}>{laSicilia && <Icon name="table"/>}<div><h2 id="order-heading">Tavolina {visibleLabel}</h2><div className="order-context"><span>{laSicilia ? (/^J[1-6]$/.test(visibleLabel) ? 'Jashtë' : 'Brenda') : positionArea(table)}</span>{laSicilia && <span>{table.capacity == null ? 'Kapacitet pa konfirmuar' : `${table.capacity} vende`}</span>}<StatusBadge dot={false} tone={tone(table.status)}>{TABLE_STATUS_LABELS[table.status]}</StatusBadge></div></div></div><Button variant="ghost" className="icon-button" aria-label="Mbyll panelin e tavolinës" onClick={close}><Icon name="close"/></Button></header>
      {canReserve && canOrder && !view?.order && !draftLines.length && <div className="reservation-toolbar"><Button data-open-reservation disabled={tablePending || !!reservationDialog} onClick={()=>setReservationDialog({id:table.id,code:visibleLabel})}>{laSicilia && <Icon name="calendar"/>}Rezervo tavolinën</Button></div>}
      <div className="order-body" ref={orderBody}>
        {message && <div role="alert" className="form-error">{message}{(readFailed || uncertain.current.has(table.id)) && <Button onClick={() => select(table.id)}>Rifresko gjendjen</Button>}</div>}
        {!view ? <p className="order-help">{readFailed ? 'Gjendja e porosisë nuk është e disponueshme.' : 'Duke lexuar porosinë…'}</p> : <>
          {view.reservation ? <section className="reservation-details" aria-label="Rezervimi i tavolinës" data-reservation-details>
            <span className="eyebrow">Rezervimi</span><h3>{view.reservation.customerName}</h3>
            <dl><div><dt>Data / ora</dt><dd>{formatReservationTime(view.reservation.startsAt)}</dd></div>
              <div><dt>Persona</dt><dd>{view.reservation.guests}</dd></div>
              {view.reservation.phone && <div><dt>Telefoni</dt><dd>{view.reservation.phone}</dd></div>}
              {view.reservation.note && <div><dt>Shënim</dt><dd>{view.reservation.note}</dd></div>}</dl>
            <p className="order-help">Kur klienti të vijë, shëno mbërritjen dhe shto produktet në porosi.</p>
            <div className="reservation-actions"><Button variant="primary" data-reservation-arrive disabled={!canReserve || tablePending || uncertain.current.has(table.id)} onClick={()=>run(`${table.id}:reservation`,()=>window.fox.reservations.arrive({tableId:table.id,reservationId:view.reservation!.id}))}>Klienti mbërriti</Button>
              <Button data-reservation-cancel disabled={!canReserve || tablePending || uncertain.current.has(table.id)} onClick={()=>run(`${table.id}:reservation`,()=>window.fox.reservations.cancel({tableId:table.id,reservationId:view.reservation!.id}))}>Anulo rezervimin</Button></div>
          </section> : <>
          {!canOrder && !uncertain.current.has(table.id) && <p className="notice">{!table.enabled ? 'Ky pozicion shërbimi është joaktiv.' : 'Porositë nuk janë të disponueshme për këtë gjendje tavoline.'}</p>}
          {laSicilia ? <>
            {!catalog.data || !categories.data
              ? <DataState error={catalog.error || categories.error} retry={()=>{catalog.retry();categories.retry();}}/>
              : <LaSiciliaCatalog key={table.id} categories={categories.data} products={catalog.data} disabled={!canMutate || tablePending || !!tableDraft?.request} blocked={product=>unavailable(product,1)} onAdd={addToDraft}/>}
            {!draftMode && <p className="order-help">Ruajtja e draftit nuk është e disponueshme për këtë profil.</p>}
            {(draftLines.length > 0 || view.order) && <>
              <div className="la-order-resize" role="separator" aria-orientation="horizontal"
                aria-label="Rregullo hapësirën e porosisë" aria-controls="la-order-sections"
                aria-valuemin={15} aria-valuemax={70} aria-valuenow={orderShare ?? 48}
                title="Tërhiq lart ose poshtë për të rregulluar hapësirën" tabIndex={0}
                onPointerDown={event => {
                  if (event.button !== 0 || !event.isPrimary) return;
                  const order = event.currentTarget.nextElementSibling;
                  if (!order) return;
                  event.currentTarget.focus();
                  resizeListeners.current?.abort();
                  const listeners = new AbortController();
                  resizeListeners.current = listeners;
                  const options = { signal: listeners.signal };
                  const { clientY, pointerId } = event;
                  const height = order.getBoundingClientRect().height;
                  window.addEventListener('pointermove', move => {
                    if (move.pointerId === pointerId && order.isConnected) resizeOrder(clientY - move.clientY, height);
                  }, options);
                  const stop = (end: PointerEvent) => {
                    if (end.pointerId === pointerId) listeners.abort();
                  };
                  window.addEventListener('pointerup', stop, options);
                  window.addEventListener('pointercancel', stop, options);
                  window.addEventListener('blur', () => listeners.abort(), options);
                  event.preventDefault();
                }}
                onKeyDown={event => {
                  const order = event.currentTarget.nextElementSibling;
                  if (!order || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
                  event.preventDefault();
                  if (event.key === 'Home' || event.key === 'End') setOrderShare(event.key === 'Home' ? 15 : 70);
                  else resizeOrder(event.key === 'ArrowUp' ? 24 : -24, order.getBoundingClientRect().height);
                }}>↕</div>
              <div id="la-order-sections" className="la-order-sections" role="region"
                aria-label="Rreshtat e porosisë" tabIndex={0}
                style={orderShare === undefined ? undefined : { flexBasis: `${orderShare}%`, maxHeight: 'none' }}>
                {!!draftLines.length && <section className="current-order" aria-label="Drafti i porosisë"><h3>Drafti i porosisë</h3>
                  {draftLines.map(line => {
                    const product = catalog.data?.find(item=>item.id===line.productId);
                    const locked = !has('orders.write') || tablePending || !!tableDraft?.request;
                    return <div className="order-item" key={line.productId} data-draft-product={line.productId}>
                      <div className="order-item-name"><strong>{line.name}</strong><small>{formatMoney(line.expectedUnitPriceCents)} / njësi</small></div>
                      <div className="order-item-controls"><div className="quantity-control">
                        <Button className="icon-button" disabled={locked} aria-label={`Ul sasinë e ${line.name} në draft`} onClick={()=>drafts?.adjust(table.id,line.productId,-1)}><Icon name="minus"/></Button>
                        <span>{line.quantity}</span>
                        <Button className="icon-button" disabled={locked || !canMutate || !product || !!unavailable(product,1) || line.quantity>=999} aria-label={`Rrit sasinë e ${line.name} në draft`} onClick={()=>drafts?.adjust(table.id,line.productId,1)}><Icon name="plus"/></Button>
                      </div><strong>{formatMoney(line.quantity * line.expectedUnitPriceCents)}</strong>
                      <Button variant="ghost" className="icon-button remove-item" disabled={locked} aria-label={`Hiq ${line.name} nga drafti`} onClick={()=>drafts?.adjust(table.id,line.productId,-line.quantity)}><Icon name="trash"/></Button></div>
                    </div>;
                  })}
                  {draftIssue && <p role="status" className="price-review">{draftIssue}</p>}
                </section>}
                {view.order && savedOrder}
              </div>
            </>}
          </> : <><section className="product-browser" aria-label="Shto produkte në porosi">
          <div className="order-categories" style={window.fox.categories?{gridTemplateColumns:'repeat(auto-fit,minmax(96px,1fr))',maxHeight:160,overflowY:'auto',overflowX:'hidden'}:undefined} role="group" aria-label="Kategoritë e produkteve">{categories.data?.filter(c=>c.active!==false).map(item => <Button key={item.id} variant="ghost" style={window.fox.categories?{whiteSpace:'normal',overflowWrap:'anywhere',height:'auto',minHeight:40}:undefined} aria-pressed={item.id === category} data-order-category={item.id} onClick={() => setCategory(item.id)}>{item.name}</Button>)}</div>
          {!catalog.data ? <DataState error={catalog.error} retry={catalog.retry}/> : !visibleProducts?.length ? <p className="order-category-empty">Nuk ka produkte aktive në këtë kategori.</p> : <div className="order-products">{visibleProducts.map(product => {
            const key = `${table.id}:product:${product.id}`;
            return <Button key={product.id} className={`order-product${product.sellingPriceCents === null ? ' unpriced-product' : ''}`} data-order-product={product.id} title={product.sellingPriceCents === null ? 'Pa çmim. Vendos çmimin te Stoku.' : product.trackInventory === null ? 'Zgjidh Po ose Jo te Stoku.' : product.trackInventory === true && product.stockQuantity === null ? 'Vendos stokun përmes furnizimit te Stoku.' : product.trackInventory === true && product.stockQuantity! <= 0 ? 'Pa stok. Shto furnizim te Stoku.' : undefined} disabled={!canMutate || product.trackInventory === null || (product.trackInventory === true && (product.stockQuantity === null || product.stockQuantity <= 0)) || product.sellingPriceCents === null || pending.includes(key)} onClick={() => run(key, () => window.fox.orders.addProduct({ tableId: table.id, productId: product.id }))}><span title={product.name.length > 18 ? product.name : undefined}>{product.name}</span><small>{pending.includes(key) ? 'Duke shtuar…' : product.sellingPriceCents === null ? 'Pa çmim' : product.trackInventory === null ? 'Konfiguro stokun' : product.trackInventory === true && product.stockQuantity === null ? 'Stok pa vendosur' : product.trackInventory === true && product.stockQuantity! <= 0 ? 'Pa stok' : product.sellingPriceCents === null ? 'Pa çmim' : formatMoney(product.sellingPriceCents)}</small></Button>;
          })}</div>}
          </section>
          {savedOrder}
          </>}
          </>}
        </>}
      </div>
      <footer className="order-footer" data-order-state={saveState}>
        <div><strong>{view?.reservation ? 'Rezervim' : view && !view.order && !draftLines.length && !laSicilia ? '' : 'Totali'}</strong><strong data-order-total>{view?.order || draftLines.length ? formatMoney((view?.order?.totalCents ?? 0) + draftTotal) : '—'}</strong></div>
        <p role="status">{view?.reservation ? 'Tavolina mbahet për klientin e rezervuar.' : success || saveMessage}</p>
        {laSicilia && !view?.reservation && <Button variant="primary" className="checkout-open" data-submit-draft disabled={!draftMode || !has('orders.write') || !draftLines.length || !view || tablePending || !!tableDraft?.pending || (!tableDraft?.request && (!canMutate || !!draftIssue))} onClick={()=>void submitDraft()}><Icon name="cart"/>{tableDraft?.request && !tableDraft.pending ? 'Riprovo POROSIT' : 'POROSIT'}</Button>}
        {!view?.reservation && <Button variant={laSicilia?'secondary':'primary'} className="checkout-open" data-open-checkout disabled={!canCheckout || !canOrder || !view?.order?.items.length || tablePending || !!checkout} onClick={() => { if (!canCheckout || !view?.order || busy.current.size || checkoutLock.current) return; checkoutLock.current = true; setSuccess(''); setCheckout({ code: visibleLabel, order: view.order }); }}>{laSicilia && <Icon name="receipt"/>}Mbyll llogarinë</Button>}
      </footer>
    </aside>}
    </div>
    {reservationDialog && <ReservationDialog tableId={reservationDialog.id} tableCode={reservationDialog.code} onClose={()=>setReservationDialog(undefined)} onSave={saveReservation}/> }
    {checkout && <CheckoutDialog tableCode={checkout.code} items={checkout.order.items} totalCents={checkout.order.totalCents} offerPrint={window.fox.laReceiptPrinting} onClose={cancelCheckout} onConfirm={confirmCheckout}/>}
  </div>;
}
