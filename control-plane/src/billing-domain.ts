/** U6 Phase1 synthetic contracts. No POS/device-authority dependency or commercial defaults. */
import {ControlError} from './errors.js';
export type Interval='MONTH'|'YEAR';
export interface Plan {id:string;currency:string;price:string;interval:Interval;features:string[]}
export interface Invoice {id:string;plan:string;start:string;end:string;currency:string;base:string;tax:string;total:string}
export interface Entry {id:string;invoice:string;kind:'PAYMENT'|'CREDIT'|'REFUND';amount:string;source:string}
export interface Intent {id:string;invoice:string;currency:string;amount:string;state:'PENDING'|'UNKNOWN'|'DECLINED'|'SUCCEEDED';reference?:string;providerReference?:string}
export interface Subscription {id:string;plan:string;anchor:string;period:number;state:'PENDING'|'ACTIVE'|'CANCELED'|'EXPIRED';cancelAtEnd:boolean;nextPlan?:string}
export interface BillingState {version:1;plans:Plan[];invoices:Invoice[];journal:Entry[];intents:Intent[];subscription:Subscription|null;events:{id:string;digest:string}[]}
export type BillingCommand=Record<string,unknown>&{type:string};
export function must(value:unknown,code='BILLING_INVALID'):asserts value {if(!value)throw new ControlError(409,code);}
export function key(v:unknown):string {must(typeof v==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(v));return v;}
/** Preserve existing pay-<subscription>-<period> identities without truncating accepted100-character subscription IDs. */
export function paymentIntentKey(v:unknown):string {must(typeof v==='string'&&v.length<=110&&/^pay-[a-zA-Z0-9_-]{1,100}-[0-9]{1,4}$/.test(v),'BILLING_INTENT_ID');return v;}
export function assertJournalIdentity(s:BillingState){must(new Set(s.journal.map(j=>j.id)).size===s.journal.length,'BILLING_JOURNAL_ID_CONFLICT');}
function appendJournal(s:BillingState,e:Entry){must(!s.journal.some(j=>j.id===e.id||j.source===e.source),'BILLING_JOURNAL_ID_CONFLICT');s.journal.push(e);}
export function instant(value:string):Date {const d=new Date(value);must(Number.isFinite(+d)&&d.toISOString()===value,'BILLING_TIME');return d;}
export function money(currency:string,value:string):bigint {must(['EUR','USD','JPY','KWD'].includes(currency),'BILLING_CURRENCY');must(typeof value==='string'&&/^(0|[1-9][0-9]{0,14})$/.test(value),'BILLING_MINOR_UNITS');return BigInt(value);}
export const currencyScale:Readonly<Record<string,number>>=Object.freeze({EUR:2,USD:2,JPY:0,KWD:3});
export function invoiceTotal(v:{price:string;discount:string;taxBps:number}) {const p=money('EUR',v.price),d=money('EUR',v.discount);must(d<=p&&Number.isSafeInteger(v.taxBps)&&v.taxBps>=0&&v.taxBps<=10000);const base=p-d,tax=(base*BigInt(v.taxBps)+5000n)/10000n;must(base+tax<=999999999999999n);return{base:String(base),tax:String(tax),total:String(base+tax)};}
/** UTC-only QA policy; periods [start,end). Always calculate from original anniversary. */
export function anniversary(anchor:string,interval:Interval,index:number):string {
 const d=instant(anchor);
 must((interval==='MONTH'||interval==='YEAR')&&Number.isSafeInteger(index)&&index>=0&&index<=1200);
 const months=d.getUTCMonth()+index*(interval==='YEAR'?12:1);
 const year=d.getUTCFullYear()+Math.floor(months/12),month=months%12;
 must(year<=9999);
 // Date.UTC remaps years0..99 into1900..1999; explicit setters preserve the actual Gregorian year.
 const last=new Date(0);last.setUTCFullYear(year,month+1,0);
 const result=new Date(0);result.setUTCFullYear(year,month,Math.min(d.getUTCDate(),last.getUTCDate()));
 result.setUTCHours(d.getUTCHours(),d.getUTCMinutes(),d.getUTCSeconds(),d.getUTCMilliseconds());
 return result.toISOString();
}

export function emptyBilling():BillingState{return{version:1,plans:[],invoices:[],journal:[],intents:[],subscription:null,events:[]};}
export function balance(s:BillingState,id:string):bigint {const i=s.invoices.find(i=>i.id===id);must(i,'BILLING_INVOICE');return BigInt(i.total)-s.journal.filter(j=>j.invoice===id).reduce((sum,j)=>sum+(j.kind==='REFUND'?-BigInt(j.amount):BigInt(j.amount)),0n);}
function exact(c:BillingCommand,fields:string[]) {must(Object.keys(c).every(k=>['type',...fields].includes(k))&&fields.every(k=>Object.hasOwn(c,k)),'BILLING_COMMAND');}
export function applyBilling(old:BillingState,c:BillingCommand,now:string):BillingState {
 instant(now);must(old.version===1,'BILLING_VERSION');assertJournalIdentity(old);const s=structuredClone(old),sub=s.subscription;
 switch(c.type){
 case 'PLAN':{exact(c,['id','currency','price','interval','features']);const id=key(c.id);must(id.startsWith('qa-')&&!s.plans.some(p=>p.id===id),'BILLING_IMMUTABLE_PLAN');must(typeof c.currency==='string'&&typeof c.price==='string');money(c.currency,c.price);must(['MONTH','YEAR'].includes(String(c.interval))&&Array.isArray(c.features)&&c.features.length<=30&&c.features.every(f=>typeof f==='string'&&/^[a-z.]{1,40}$/.test(f)));s.plans.push({id,currency:c.currency,price:c.price,interval:c.interval as Interval,features:[...new Set(c.features as string[])]});break;}
 case 'CREATE':{exact(c,['id','plan','anchor']);must(!sub&&typeof c.anchor==='string','BILLING_EXISTS');instant(c.anchor);must(s.plans.some(p=>p.id===c.plan),'BILLING_PLAN');s.subscription={id:key(c.id),plan:key(c.plan),anchor:c.anchor,period:0,state:'PENDING',cancelAtEnd:false};break;}
 case 'ACTIVATE':{exact(c,[]);must(sub?.state==='PENDING'&&now>=sub.anchor,'BILLING_TRANSITION');sub.state='ACTIVE';issue(s,sub);break;}
 case 'SCHEDULE':{exact(c,['plan']);must(sub?.state==='ACTIVE'&&s.plans.some(p=>p.id===c.plan),'BILLING_TRANSITION');const current=s.plans.find(p=>p.id===sub.plan)!,next=s.plans.find(p=>p.id===c.plan)!;must(current.currency===next.currency&&current.interval===next.interval,'BILLING_UNSUPPORTED_CHANGE');sub.nextPlan=next.id;break;}
 case 'CANCEL':{exact(c,['atEnd']);must(sub&&(sub.state==='ACTIVE'||sub.state==='PENDING')&&typeof c.atEnd==='boolean','BILLING_TRANSITION');if(c.atEnd&&sub.state==='ACTIVE')sub.cancelAtEnd=true;else sub.state='CANCELED';break;}
 case 'RENEW':{exact(c,[]);must(sub?.state==='ACTIVE','BILLING_TRANSITION');const p=s.plans.find(p=>p.id===sub.plan)!;must(now>=anniversary(sub.anchor,p.interval,sub.period+1),'BILLING_NOT_DUE');if(sub.cancelAtEnd){sub.state='EXPIRED';break;}sub.period++;if(sub.nextPlan){sub.plan=sub.nextPlan;delete sub.nextPlan;}issue(s,sub);break;}
 case 'INTENT':{exact(c,['invoice']);const invoice=s.invoices.find(i=>i.id===c.invoice);must(invoice,'BILLING_INVOICE');const id=paymentIntentKey('pay-'+invoice.id);if(!s.intents.some(i=>i.id===id)){must(!s.journal.some(j=>j.id==='settle-'+id),'BILLING_LEGACY_ID_CONFLICT');must(balance(s,invoice.id)>0n,'BILLING_SETTLED');s.intents.push({id,invoice:invoice.id,currency:invoice.currency,amount:String(balance(s,invoice.id)),state:'PENDING'});}break;}
 case 'OUTCOME':{exact(c,['intent','status','reference','amount','currency']);const i=s.intents.find(i=>i.id===c.intent);must(i&&['UNKNOWN','PENDING','DECLINED','SUCCEEDED'].includes(String(c.status)),'BILLING_INTENT');must(c.currency===i.currency&&c.amount===i.amount,'BILLING_PROVIDER_MISMATCH');if(c.status!=='UNKNOWN'){must(typeof c.reference==='string');key(c.reference);must(!i.providerReference||i.providerReference===c.reference,'BILLING_PROVIDER_REFERENCE');i.providerReference=c.reference;}if(i.state==='SUCCEEDED'){must(c.status==='SUCCEEDED'&&c.reference===i.reference,'BILLING_STALE_OUTCOME');break;}if(c.status==='SUCCEEDED'){must(typeof c.reference==='string');key(c.reference);must(balance(s,i.invoice)>=BigInt(i.amount),'BILLING_OVERPAY');must(!s.journal.some(j=>j.source===c.reference),'BILLING_REFERENCE_REUSE');i.reference=c.reference;appendJournal(s,{id:'settle-'+i.id,invoice:i.invoice,kind:'PAYMENT',amount:i.amount,source:c.reference});}i.state=c.status as Intent['state'];break;}
 case 'CREDIT':case 'REFUND':{exact(c,['id','invoice','amount','source']);const invoice=s.invoices.find(i=>i.id===c.invoice);must(invoice&&typeof c.amount==='string');const entryId=key(c.id);must(!entryId.startsWith('settle-'),'BILLING_RESERVED_JOURNAL_ID');const amount=money(invoice.currency,c.amount);must(amount>0n&&!s.journal.some(j=>j.id===c.id||j.source===c.source),'BILLING_ADJUSTMENT');if(c.type==='CREDIT'){must(!s.intents.some(i=>i.invoice===invoice.id),'BILLING_INTENT_FROZEN');must(amount<=balance(s,invoice.id),'BILLING_OVER_CREDIT');}else{const paid=s.journal.filter(j=>j.invoice===invoice.id&&j.kind!=='CREDIT').reduce((a,j)=>a+(j.kind==='REFUND'?-BigInt(j.amount):BigInt(j.amount)),0n);must(amount<=paid,'BILLING_OVER_REFUND');}appendJournal(s,{id:entryId,invoice:invoice.id,kind:c.type,amount:c.amount,source:key(c.source)});break;}
 default:throw Error('BILLING_UNSUPPORTED');
 }
 return s;
}
function issue(s:BillingState,sub:Subscription){const p=s.plans.find(p=>p.id===sub.plan)!;const id=sub.id+'-'+sub.period;must(!s.invoices.some(i=>i.id===id),'BILLING_DUPLICATE_PERIOD');s.invoices.push({id,plan:p.id,start:anniversary(sub.anchor,p.interval,sub.period),end:anniversary(sub.anchor,p.interval,sub.period+1),currency:p.currency,base:p.price,tax:'0',total:p.price});}
/** Proposal only. Never grants local staff, device or signed-license authority. */
export function entitlement(s:BillingState){return{version:1,qaOnly:true,productionEffect:'NONE',deviceAuthority:false,features:s.subscription?.state==='ACTIVE'?[...(s.plans.find(p=>p.id===s.subscription!.plan)?.features??[])]:[],unsettled:s.invoices.filter(i=>balance(s,i.id)>0n).length};}
