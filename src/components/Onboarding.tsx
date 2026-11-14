import {useEffect,useRef,useState} from 'react';
import type {OnboardingStatus} from '../domain/onboarding';
import {Button} from './ui';
const destinations={identity:'settings',floor:'tables',categories:'inventory',products:'inventory',staff:'staff'} as const;
export function Onboarding({onOpen,onDismiss,onCompleted}:{onOpen(destination:'settings'|'tables'|'inventory'|'staff'):void;onDismiss():void;onCompleted():void}){
 const api=window.fox.onboarding!,[status,setStatus]=useState<OnboardingStatus>(),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),live=useRef(true),pending=useRef<string|undefined>(undefined);
 async function refresh(){setMessage('');try{const value=await api.status();if(!live.current)return;if(value.completed){onCompleted();return;}setStatus(value);}catch{if(live.current)setMessage('Konfigurimi mund të hapet vetëm nga pronari i verifikuar.');}}
 useEffect(()=>{live.current=true;void refresh();return()=>{live.current=false;};},[]);
 async function complete(){if(busy)return;setBusy(true);setMessage('');pending.current??=crypto.randomUUID();try{const result=await api.complete({requestId:pending.current});if(!live.current)return;if(result.ok){pending.current=undefined;setStatus(result.data);onCompleted();}else{pending.current=undefined;setMessage(result.message);setStatus(await api.status());}}catch{if(live.current)setMessage('Përfundimi nuk u konfirmua. Provo përsëri me të njëjtën kërkesë.');}finally{if(live.current)setBusy(false);}}
 return <section className="onboarding" data-onboarding><header><div><span className="eyebrow">KONFIGURIMI I PARË · QA</span><h1>Gatite restorantin për punë</h1><p>Plotëso të dhënat reale të lokalit. Hapat e ruajtur vazhdojnë edhe pas rindezjes.</p></div><Button onClick={onDismiss}>Vazhdo më vonë</Button></header>
  <div className="onboarding-boundary"><strong>Aktivizimi komercial nuk është pjesë e këtij konfigurimi.</strong><span> Ky profil sintetik verifikon vetëm konfigurimin lokal.</span></div>
  {!status?<p role="status">{message||'Duke kontrolluar konfigurimin…'}</p>:<><ol>{status.items.map((item,index)=><li key={item.key} data-onboarding-item={item.key} data-complete={item.complete}><span className="onboarding-number">{item.complete?'✓':index+1}</span><div><strong>{item.label}</strong><p>{item.detail}</p></div><Button disabled={busy} onClick={()=>onOpen(destinations[item.key])}>{item.complete?'Kontrollo':'Plotëso'}</Button></li>)}</ol>
   <footer><div><strong>{status.ready?'Konfigurimi është gati.':'Ka hapa të papërfunduar.'}</strong><p>Përfundimi kontrollohet përsëri në databazë.</p></div><Button variant="primary" data-onboarding-complete disabled={busy||!status.ready} onClick={()=>void complete()}>{busy?'Duke kontrolluar…':'Përfundo konfigurimin'}</Button></footer></>}
  {message&&<p role="status" className="onboarding-message">{message}</p>}
 </section>;
}
