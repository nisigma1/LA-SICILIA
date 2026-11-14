import { useEffect, useRef, useState } from 'react';
import { Button } from './ui';
import { PRINT_STATUS_LABELS, type ReceiptState } from '../domain/receipts';
type ReadState = { saleId: string; kind: 'LOADING' | 'READ_UNKNOWN' }
  | { saleId: string; kind: 'KNOWN'; data: ReceiptState };
type Outcome = { kind: 'CONFIRMED_SUCCESS' | 'CONFIRMED_FAILURE' | 'AMBIGUOUS'; message: string };
type Scope = { saleId: string; live: boolean; version: number; busy: boolean; ready: boolean; read: (loading?: boolean) => Promise<void> };

export function ReceiptActions({saleId,internalOnly=false}:{saleId:string;internalOnly?:boolean}) {
  const [readState,setReadState]=useState<ReadState>({saleId,kind:'LOADING'});
  const [outcome,setOutcome]=useState<Outcome>();
  const [busy,setBusy]=useState(false);
  const scopeRef=useRef<Scope | undefined>(undefined);
  useEffect(()=>{
    const scope:Scope={saleId,live:true,version:0,busy:false,ready:false,read:async()=>{}};
    scopeRef.current=scope;
    const current=()=>scope.live&&scopeRef.current===scope;
    setReadState({saleId,kind:'LOADING'});setOutcome(undefined);setBusy(false);
    scope.read=async(loading=false)=>{
      const version=++scope.version;
      if(loading){scope.ready=false;setReadState({saleId,kind:'LOADING'});}
      try{
        const result=await window.fox.receipts.getState(saleId);
        if(!current()||version!==scope.version)return;
        if(result.ok&&result.data.saleId===saleId){
          scope.ready=true;
          setReadState({saleId,kind:'KNOWN',data:result.data});
          setOutcome(previous=>previous?.kind==='AMBIGUOUS'?undefined:previous);
        }else{scope.ready=false;setReadState({saleId,kind:'READ_UNKNOWN'});}
      }catch{
        if(current()&&version===scope.version){scope.ready=false;setReadState({saleId,kind:'READ_UNKNOWN'});}
      }
    };
    void scope.read();
    // Keep established polling cadence; ordering and lifetime guards provide safety.
    const timer=internalOnly?undefined:setInterval(()=>{if(!scope.busy)void scope.read();},1500);
    return()=>{scope.live=false;scope.version++;clearInterval(timer);};
  },[saleId,internalOnly]);
  const view=readState.saleId===saleId?readState:{saleId,kind:'LOADING' as const};
  const state=view.kind==='KNOWN'?view.data:undefined;
  const latest=state?.jobs[0],pending=state?.jobs.some(job=>['PENDING','SUBMITTING'].includes(job.status));
  async function action(retryId?:string){
    const scope=scopeRef.current;
    if(internalOnly||!scope||!scope.live||scope.saleId!==saleId||scope.busy||!scope.ready||!state||pending)return;
    scope.busy=true;scope.ready=false;scope.version++;setBusy(true);setOutcome(undefined);setReadState({saleId,kind:'LOADING'});
    const current=()=>scope.live&&scopeRef.current===scope;
    try{
      // Each explicit new copy is a fresh intent. Recovery performs reads only.
      const result=retryId?await window.fox.receipts.retry(retryId):await window.fox.receipts.printCopy({saleId,requestId:crypto.randomUUID()});
      if(!current())return;
      setOutcome(result.ok?{kind:'CONFIRMED_SUCCESS',message:'Kërkesa u ruajt.'}:{kind:'CONFIRMED_FAILURE',message:result.message});
    }catch{
      if(!current())return;
      setOutcome({kind:'AMBIGUOUS',message:'Kërkesa nuk u konfirmua.'});
    }finally{
      if(current()){
        // The write has settled. Keep actions blocked by unknown read state,
        // while allowing a newer poll to recover if this reread is delayed.
        scope.busy=false;setBusy(false);
        await scope.read(true);
      }
    }
  }
  if(internalOnly){
    let message='Po kontrollohet kuponi i brendshëm…';
    if(view.kind==='READ_UNKNOWN')message='Gjendja e kuponit të brendshëm nuk u lexua.';
    if(state){
      if(state.hasDocument)message='Kuponi i brendshëm është ruajtur.';
      else if(state.generationError)message='Kuponi i brendshëm nuk mund të krijohej.';
      else if(state.hasDocument===false)message='Nuk ka kupon të brendshëm për këtë shitje.';
      else message='Gjendja e kuponit të brendshëm nuk u konfirmua.';
    }
    return <div className="receipt-actions"><span role="status">{message}</span>{view.kind==='READ_UNKNOWN'&&<Button variant="secondary" onClick={()=>void scopeRef.current?.read(true)}>Provo përsëri</Button>}</div>;
  }
  return <div className="receipt-actions">
    <span>{view.kind==='LOADING'?'Po kontrollohet kuponi...':view.kind==='READ_UNKNOWN'?'Statusi i kuponit nuk u lexua.':<>Kuponi: {latest?PRINT_STATUS_LABELS[latest.status]:'Nuk u kërkua'}{state?.generationError&&' · Dokumenti nuk mund të krijohej'}</>}</span>
    {view.kind==='READ_UNKNOWN'&&<Button variant="secondary" disabled={busy} onClick={()=>void scopeRef.current?.read(true)}>Provo përsëri</Button>}
    {latest?.status==='FAILED'&&['ORIGINAL_AUTO','ORIGINAL_RETRY'].includes(latest.kind)&&<Button variant="secondary" disabled={busy||pending} onClick={()=>void action(latest.id)}>Riprovo kuponin</Button>}
    <Button variant="secondary" disabled={busy||view.kind!=='KNOWN'||pending} onClick={()=>void action()}>Printo kopje</Button>
    {latest?.status==='UNKNOWN'&&<p>Nuk mund të konfirmohet statusi i printimit. Një kërkesë e re do të shënohet KOPJE.</p>}
    {readState.saleId===saleId&&outcome&&<p role="status">{outcome.message}</p>}
  </div>;
}
