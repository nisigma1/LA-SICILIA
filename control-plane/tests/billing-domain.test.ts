import {it,expect} from 'vitest';
import {createHmac,randomUUID} from 'node:crypto';
import {createQaEventTransport} from '../src/billing-events.js';
import {anniversary,money,invoiceTotal,emptyBilling,applyBilling,entitlement,balance,key,paymentIntentKey,type BillingCommand} from '../src/billing-domain.js';

it('calendar anniversaries clamp without drifting the original UTC anchor',()=>{
 const a='2024-01-31T10:15:00.000Z';expect(anniversary(a,'MONTH',1)).toBe('2024-02-29T10:15:00.000Z');expect(anniversary(a,'MONTH',2)).toBe('2024-03-31T10:15:00.000Z');
 expect(anniversary('2024-02-29T12:00:00.000Z','YEAR',1)).toBe('2025-02-28T12:00:00.000Z');
 expect(anniversary('2026-03-28T01:30:00.000Z','MONTH',1)).toBe('2026-04-28T01:30:00.000Z');
 expect(anniversary('0004-01-31T10:15:00.000Z','MONTH',1)).toBe('0004-02-29T10:15:00.000Z');
 expect(()=>anniversary(a,'MONTH',-1)).toThrow();expect(()=>anniversary('2024-02-30T00:00:00.000Z','MONTH',1)).toThrow();
});
it('G1 destroyed transport rejects stale verifier, issuance and a known-zero-key forgery',()=>{
 const t=createQaEventTransport(()=>1000),event={version:1 as const,environment:'ISOLATED_QA' as const,id:'event',tenant:randomUUID(),intent:'pay-sub-0',reference:'fake-ref',issuedAt:1000},packet=t.issue(event),verify=t.verify;
 expect(verify(packet.raw,packet.signature)).toEqual(event);expect(()=>verify(packet.raw,'f'.repeat(64))).toThrow();t.destroy();t.destroy();
 const zeroMac=createHmac('sha256',Buffer.alloc(32)).update('FOX-U6-QA-EVENT\0').update(packet.raw).digest('hex');expect(()=>verify(packet.raw,zeroMac)).toThrow();expect(()=>verify(packet.raw,packet.signature)).toThrow();expect(()=>t.issue(event)).toThrow();
});
it('G7 caller credit cannot reserve a generated settlement identity or duplicate journal identity',()=>{
 const s=active();expect(()=>applyBilling(s,{type:'CREDIT',id:'settle-pay-s-0',invoice:'s-0',amount:'1',source:'qa-collision'},'2024-02-01T00:00:00.000Z')).toThrow();
});
it('G2 generated identities remain distinct and bounded; Unicode, normalization variants and overflow are rejected',()=>{
 const ids=['x'.repeat(99)+'a','x'.repeat(99)+'b'],generated=ids.map(id=>{let s=emptyBilling();for(const c of [{type:'PLAN',id:'qa-p',currency:'EUR',price:'1',interval:'MONTH',features:[]},{type:'CREATE',id,plan:'qa-p',anchor:'2026-01-31T12:00:00.000Z'},{type:'ACTIVATE'},{type:'INTENT',invoice:id+'-0'}])s=applyBilling(s,c,'2026-01-31T12:00:00.000Z');return s.intents[0]!.id;});
 expect(new Set(generated).size).toBe(2);expect(generated.every(id=>paymentIntentKey(id)===id&&id.length===106)).toBe(true);for(const id of ['é','e\u0301','Ａ','', 'x'.repeat(101),'with space'])expect(()=>key(id)).toThrow();expect(()=>paymentIntentKey('pay-'+ 'x'.repeat(101)+'-0')).toThrow();
});
function active(){let s=emptyBilling();for(const c of [{type:'PLAN',id:'qa-p',currency:'EUR',price:'105',interval:'MONTH',features:['reports']},{type:'CREATE',id:'s',plan:'qa-p',anchor:'2024-01-31T10:15:00.000Z'},{type:'ACTIVATE'}])s=applyBilling(s,c,'2024-01-31T10:15:00.000Z');return s;}
it('period boundaries are exclusive, duplicate renewals are rejected and scheduled versions preserve invoices',()=>{let s=active();expect(()=>applyBilling(s,{type:'RENEW'},'2024-02-29T10:14:59.999Z')).toThrow();s=applyBilling(s,{type:'PLAN',id:'qa-next',currency:'EUR',price:'200',interval:'MONTH',features:[]},'2024-02-01T00:00:00.000Z');s=applyBilling(s,{type:'SCHEDULE',plan:'qa-next'},'2024-02-01T00:00:00.000Z');s=applyBilling(s,{type:'RENEW'},'2024-02-29T10:15:00.000Z');expect(s.invoices.map(i=>i.total)).toEqual(['105','200']);expect(s.invoices[1]?.end).toBe('2024-03-31T10:15:00.000Z');expect(()=>applyBilling(s,{type:'RENEW'},'2024-02-29T10:15:00.000Z')).toThrow();});
it('partial settlement, credit and refund maintain an exact auditable obligation without changing final invoices',()=>{let s=active();s=applyBilling(s,{type:'CREDIT',id:'credit',invoice:'s-0',amount:'5',source:'qa-adjustment'},'2024-02-01T00:00:00.000Z');s=applyBilling(s,{type:'INTENT',invoice:'s-0'},'2024-02-01T00:00:00.000Z');expect(s.intents[0]?.amount).toBe('100');s=applyBilling(s,{type:'OUTCOME',intent:'pay-s-0',status:'SUCCEEDED',reference:'fake-payment',amount:'100',currency:'EUR'},'2024-02-01T00:00:00.000Z');expect(balance(s,'s-0')).toBe(0n);s=applyBilling(s,{type:'REFUND',id:'refund',invoice:'s-0',amount:'20',source:'fake-refund'},'2024-02-01T00:00:00.000Z');expect(balance(s,'s-0')).toBe(20n);expect(s.invoices[0]?.total).toBe('105');expect(()=>applyBilling(s,{type:'REFUND',id:'over',invoice:'s-0',amount:'81',source:'fake-over'},'2024-02-01T00:00:00.000Z')).toThrow();});
it('unknown outcomes stay distinct; stale evidence, wrong currency and unsupported policies fail explicitly',()=>{let s=applyBilling(active(),{type:'INTENT',invoice:'s-0'},'2024-02-01T00:00:00.000Z');const c:BillingCommand={type:'OUTCOME',intent:'pay-s-0',status:'UNKNOWN',reference:'none',amount:'105',currency:'EUR'};s=applyBilling(s,c,'2024-02-01T00:00:00.000Z');expect(s.intents[0]?.state).toBe('UNKNOWN');s=applyBilling(s,{...c,status:'SUCCEEDED',reference:'fake-ok'},'2024-02-01T00:00:00.000Z');expect(()=>applyBilling(s,{...c,status:'DECLINED'},'2024-02-01T00:00:00.000Z')).toThrow();expect(()=>applyBilling(s,{...c,currency:'JPY'},'2024-02-01T00:00:00.000Z')).toThrow();expect(()=>applyBilling(s,{type:'TRIAL'},'2024-02-01T00:00:00.000Z')).toThrow('BILLING_UNSUPPORTED');});
it('cancel-at-period-end and immediate cancellation never reactivate through payment evidence',()=>{let s=active();s=applyBilling(s,{type:'CANCEL',atEnd:true},'2024-02-01T00:00:00.000Z');s=applyBilling(s,{type:'RENEW'},'2024-02-29T10:15:00.000Z');expect(s.subscription?.state).toBe('EXPIRED');expect(s.invoices).toHaveLength(1);expect(()=>applyBilling(s,{type:'ACTIVATE'},'2024-02-29T10:15:00.000Z')).toThrow();});
it('cannot reduce an obligation after an external payment intent has been committed',()=>{const s=applyBilling(active(),{type:'INTENT',invoice:'s-0'},'2024-02-01T00:00:00.000Z');expect(()=>applyBilling(s,{type:'CREDIT',id:'late-credit',invoice:'s-0',amount:'1',source:'qa-late'},'2024-02-01T00:00:00.000Z')).toThrow('BILLING_INTENT_FROZEN');});
it('money uses bounded integer minor units, declared currency scales and exact half-up tax',()=>{
 expect(money('EUR','105')).toBe(105n);expect(money('JPY','105')).toBe(105n);expect(()=>money('XYZ','1')).toThrow();expect(()=>money('EUR','0.5')).toThrow();expect(()=>money('EUR','-1')).toThrow();
 expect(invoiceTotal({price:'101',discount:'1',taxBps:1500})).toEqual({base:'100',tax:'15',total:'115'});
 expect(()=>invoiceTotal({price:'1',discount:'2',taxBps:0})).toThrow();
});
it('new contracts fail closed, publish immutable QA versions, and reject unsupported proration',()=>{
 let s=emptyBilling();const now='2026-01-31T12:00:00.000Z';
 expect(()=>applyBilling(s,{type:'PLAN',id:'qa-p',currency:'EUR',price:'100',interval:'MONTH',features:['reports']},now)).not.toThrow();
 s=applyBilling(s,{type:'PLAN',id:'qa-p',currency:'EUR',price:'100',interval:'MONTH',features:['reports']},now);
 expect(()=>applyBilling(s,{type:'PLAN',id:'qa-p',currency:'EUR',price:'200',interval:'MONTH',features:[]},now)).toThrow();
 expect(()=>applyBilling(s,{type:'PRORATE'},now)).toThrow();expect(entitlement(s)).toMatchObject({productionEffect:'NONE',deviceAuthority:false});
});
