import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {must,key,paymentIntentKey} from './billing-domain.js';import {uuid} from './validation.js';
export interface QaBillingEvent {version:1;environment:'ISOLATED_QA';id:string;tenant:string;intent:string;reference:string;issuedAt:number}
export type QaEventVerifier=(raw:string,signature:string)=>QaBillingEvent;
/** Synthetic HMAC transport only, NOT a provider-specific webhook authentication implementation. */
export function createQaEventTransport(clock:()=>number,qaSecret?:Uint8Array){const secret=qaSecret?Buffer.from(qaSecret):randomBytes(32);must(secret.length===32,'BILLING_EVENT_KEY');let destroyed=false;const mac=(raw:string)=>{must(!destroyed,'BILLING_EVENT_DESTROYED');return createHmac('sha256',secret).update('FOX-U6-QA-EVENT\0').update(raw).digest();};
 const verify:QaEventVerifier=(raw,signature)=>{must(!destroyed,'BILLING_EVENT_DESTROYED');must(typeof raw==='string'&&Buffer.byteLength(raw)<=4096&&typeof signature==='string'&&/^[a-f0-9]{64}$/.test(signature),'BILLING_EVENT_AUTH');must(timingSafeEqual(mac(raw),Buffer.from(signature,'hex')),'BILLING_EVENT_AUTH');const e=JSON.parse(raw) as QaBillingEvent;must(Object.keys(e).sort().join(',')==='environment,id,intent,issuedAt,reference,tenant,version'&&e.version===1&&e.environment==='ISOLATED_QA','BILLING_EVENT_FORMAT');uuid(e.tenant);key(e.id);paymentIntentKey(e.intent);key(e.reference);must(Number.isSafeInteger(e.issuedAt)&&Math.abs(clock()-e.issuedAt)<=300,'BILLING_EVENT_TIME');return e;};
 return{verify,issue:(e:QaBillingEvent)=>{must(!destroyed,'BILLING_EVENT_DESTROYED');const raw=JSON.stringify(e);return{raw,signature:mac(raw).toString('hex')};},destroy:()=>{destroyed=true;secret.fill(0);}};
}
