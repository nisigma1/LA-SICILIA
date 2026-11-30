import { localInputDisplay } from '../domain/operatorInput';
import { profitPresentation } from '../presentation/profit';
import { LocalDateInput } from '../components/LocalDateInput';
import {historicalPositionLabel} from '../presentation/positionLabels';
import { Fragment, useCallback, useState } from 'react';
import {localDate,SALES_SHIFTS,type FinancePeriod,type FinanceQuery,type SalesShift} from '../domain/finance';
import {CashControl,ExpenseList,LossHistory} from '../components/OwnerFinance';
import { useData } from '../app/useData';

import { DataState } from '../components/DataState';

import { formatLocalDateTime, formatSaleNumber } from '../domain/display';
import { formatMoney } from '../domain/money';

import { EmptyState, PageHeader } from '../components/ui';
import { ReceiptActions } from '../components/ReceiptActions';



export function Reports({laSicilia=false,permissions}:{laSicilia?:boolean;permissions?:readonly string[]}={}) {

  const [query,setQuery]=useState<FinanceQuery>({period:'ALL'});
  const [tab,setTab]=useState<'overview'|'expenses'|'cash'>('overview');
  const [startDate,setStartDate]=useState(localDate()),[endDate,setEndDate]=useState(localDate());
  const [expandedSale, setExpandedSale] = useState<string>();
  const showShift=laSicilia&&window.fox.laOffline===true&&tab==='overview';
  const shift=query.shift;
  const load = useCallback(() => window.fox.finance.report(query), [query]);
  const { data: finance, error, retry, refresh } = useData(load);
  // All reads, including mutation refreshes, use the hook's query/mount guard.
  const refreshFinance=refresh;
  const shiftReport=showShift?finance?.shiftSales:undefined;
  const selectedShift=shift?shiftReport?.selected:undefined;
  const report=selectedShift?.sales??finance?.sales;
  const data = report?.summary;

  function changePeriod(value: string) {
    setExpandedSale(undefined);
    if (value==='morning'||value==='afternoon') setQuery({period:'ALL',shift:value});
    else if (value==='CUSTOM') setQuery({period:'CUSTOM',startDate,endDate});
    else setQuery({period:value as FinancePeriod});
  }

  function changeTab(next: typeof tab) {
    if (next!=='overview'&&shift) setQuery({period:'ALL'});
    setTab(next);
  }

  const header = <>
    <PageHeader title="Raportet" helper="Shitjet, shpenzimet dhe arka." actions={
      <label className="report-filter">Periudha
        <select aria-label="Periudha e raportit" value={shift??query.period} onChange={event=>changePeriod(event.target.value)}>
          <option value="TODAY">Sot</option>
          <option value="WEEK">Këtë javë</option>
          <option value="MONTH">Këtë muaj</option>
          <option value="CUSTOM">Periudhë tjetër</option>
          <option value="ALL">Të gjitha</option>
          {showShift&&Object.entries(SALES_SHIFTS).map(([code,label])=><option key={code} value={code}>{label}</option>)}
        </select>
      </label>
    }/>
    {query.period==='CUSTOM'&&<form className="finance-period" onSubmit={event=>{event.preventDefault();setQuery({period:'CUSTOM',startDate,endDate});}}>
      <label>Nga<LocalDateInput withTime={false} value={startDate} onChange={setStartDate}/></label>
      <label>Deri më<LocalDateInput withTime={false} value={endDate} onChange={setEndDate}/></label>
      <button className="button button-secondary" type="submit">Shfaq periudhën</button>
    </form>}
    <div className="finance-tabs" role="group" aria-label="Kontrolli financiar">
      {([['overview','Përmbledhje'],['expenses','Shpenzime'],['cash','Mbyll arkën']] as const).map(([id,label])=>
        <button className="button button-secondary" key={id} aria-pressed={tab===id} data-finance-tab={id} onClick={()=>changeTab(id)}>{label}</button>
      )}
    </div>
  </>;
  if (!data || (shift&&selectedShift?.shift!==shift)) return <>{header}<DataState error={error} retry={retry}/></>;

  const profit = profitPresentation(finance!.operatingResultCents, report!.costCoverage.missingCostUnits, finance!.missingLossCosts);
  const secondary = [['Porosi', data.completedOrders], ['Copë të shitura', data.productsSold], ['Mesatarja për porosi', data.averageOrderCents === null ? '—' : formatMoney(data.averageOrderCents)]] as const;
  const metrics = selectedShift ? [['Shitjet',formatMoney(data.salesCents)],...secondary] as const : [
    ['Shitjet', formatMoney(data.salesCents)],
    ['Shpenzimet', formatMoney(data.expensesCents)],
    ['Humbjet', finance!.stockLossCents === null ? 'Nuk llogariten' : formatMoney(finance!.stockLossCents)],
    ['Fitimi', profit.value],
  ] as const;
  const missingCostNote = selectedShift ? undefined : profit.reason;
  const historicalPayments = report!.cardCents + report!.unknownPaymentCents;

  return <div data-page="reports">

    {header}{query.period!=='ALL'&&<div className="report-period">{localInputDisplay(finance!.startDate)} — {localInputDisplay(finance!.endDate)}</div>}
    {tab==='expenses'?<ExpenseList report={finance!} onRefresh={refreshFinance}/>:tab==='cash'?<CashControl report={finance!} onRefresh={refreshFinance}/>:<>
    {shiftReport&&<section className="report-details" aria-label="Krahasimi i ndërrimeve">
      <h2>Krahasimi i ndërrimeve</h2>
      <dl className="report-secondary">
        {Object.entries(SALES_SHIFTS).map(([code,label])=>{
          const total=shiftReport.totals[code as SalesShift];
          return <div key={code} data-shift-total={code}><dt>{label}</dt>
            <dd>{formatMoney(total.salesCents)} · {total.completedOrders} porosi</dd></div>;
        })}
      </dl>
      <p>Shitja llogaritet te ndërrimi që e mbylli pagesën.</p>
      {shiftReport.unassigned.completedOrders>0&&<p>Pa ndërrim të regjistruar: {shiftReport.unassigned.completedOrders} porosi · {formatMoney(shiftReport.unassigned.salesCents)}.</p>}
    </section>}
    <dl className="report-kpis">{metrics.map(([label, value]) => <div key={label} className={label==='Fitimi'?'finance-result':''}><dt>{label}</dt><dd className={label==='Fitimi'&&finance!.operatingResultCents!==null&&finance!.operatingResultCents<0?'finance-negative':''}>{value}</dd></div>)}</dl>
    {data.completedOrders === 0 && <div className="report-empty"><EmptyState title="Nuk ka ende shitje të përfunduara." helper="Raportet do të plotësohen automatikisht pasi të mbyllen porositë." icon="reports"/></div>}

    <dl className="report-secondary">{!selectedShift&&secondary.map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}<div><dt>Para të gatshme</dt><dd data-cash-total>{formatMoney(report!.cashCents)}</dd></div></dl>
    {missingCostNote&&<p className="report-caution" data-cost-coverage>{missingCostNote}</p>}

    {!selectedShift&&<details className="report-details"><summary>Shiko detajet</summary><dl className="report-secondary"><div><dt>Kostoja e produkteve</dt><dd>{data.costCents===null?'Nuk llogaritet':formatMoney(data.costCents)}</dd></div><div><dt>Fitimi nga shitjet</dt><dd>{data.grossProfitCents===null?'Nuk llogaritet':formatMoney(data.grossProfitCents)}</dd></div>{historicalPayments>0&&<div><dt>Pagesa historike jashtë cash-it / pa metodë</dt><dd data-historical-payments>{formatMoney(historicalPayments)}</dd></div>}</dl></details>}
    <section className="recent-sales"><h2>Shitjet e fundit</h2>{data.completedOrders>report!.recentSales.length&&<p>Shfaqen {report!.recentSales.length} shitjet e fundit nga {data.completedOrders}. Totalet sipër përfshijnë të gjitha shitjet e periudhës.</p>}<div className="sales-scroll"><table><thead><tr><th>Shitja</th><th>Data / ora</th><th>Tavolina</th><th>Pagesa</th><th>Totali</th><th>Porosia</th></tr></thead><tbody>{report!.recentSales.map(sale => <Fragment key={sale.id}><tr data-sale-id={sale.id}><td>{formatSaleNumber(sale.saleNumber)}</td><td>{formatLocalDateTime(sale.completedAt)}</td><td>{historicalPositionLabel(sale)}</td><td>{sale.paymentMethod === 'CASH' ? 'Para të gatshme' : sale.paymentMethod === 'CARD' ? 'Kartelë historike' : 'Pa metodë të regjistruar'}</td><td>{formatMoney(sale.totalCents)}</td><td><button className="button button-secondary" aria-expanded={expandedSale===sale.id} aria-controls={`sale-details-${sale.id}`} onClick={()=>setExpandedSale(expandedSale===sale.id?undefined:sale.id)}>{expandedSale===sale.id?'Mbyll':'Shiko porosinë'}</button></td></tr>{expandedSale===sale.id&&<tr className="sale-detail-row"><td colSpan={6}><div id={`sale-details-${sale.id}`}><h3>Porosia {formatSaleNumber(sale.saleNumber)} · {historicalPositionLabel(sale)}</h3><table className="sale-item-details"><thead><tr><th>Produkti</th><th>Sasia</th><th>Çmimi / njësi</th><th>Kosto / njësi</th><th>Shitja</th><th>Kosto</th><th>Fitimi nga shitjet</th></tr></thead><tbody>{sale.items.map(item=><tr key={item.id} data-sale-item><td>{item.name}</td><td>{item.quantity}</td><td>{formatMoney(item.unitPriceCents)}</td><td>{item.unitCostCents===null?'Mungon':formatMoney(item.unitCostCents)}</td><td>{formatMoney(item.totalCents)}</td><td>{item.costCents===null?'Mungon':formatMoney(item.costCents)}</td><td>{item.profitCents===null?'—':formatMoney(item.profitCents)}</td></tr>)}</tbody></table><p className="sale-detail-total">Totali i porosisë: <strong>{formatMoney(sale.totalCents)}</strong></p><p>Emrat, çmimet dhe kostot janë ato të ruajtura në porosi.</p>{(!laSicilia||window.fox.laOffline===true||permissions?.includes('receipt.state'))&&<ReceiptActions saleId={sale.id} internalOnly={laSicilia&&!window.fox.laReceiptPrinting}/>}</div></td></tr>}</Fragment>)}</tbody></table></div></section>
    {!selectedShift&&<LossHistory report={finance!}/>}</>}
  </div>;

}
