import { useData } from '../app/useData';
import { DataState } from '../components/DataState';
import { Icon, PageHeader } from '../components/ui';
import { ReceiptSettingsPanel } from '../components/ReceiptSettingsPanel';
import { DataProtectionPanel } from '../components/DataProtectionPanel';
import {useEffect,useRef,useState} from 'react';
import {Button,Field} from '../components/ui';
import type {Settings as BusinessSettings} from '../domain/types';
const load = () => window.fox.settings.get();
function BusinessName({settings}:{settings:BusinessSettings}){
  const [name,setName]=useState(settings.businessName),[saved,setSaved]=useState(settings.businessName),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
  const [unconfirmed,setUnconfirmed]=useState(false);
  const scopeRef=useRef<{live:boolean;busy:boolean}>({live:false,busy:false});
  useEffect(()=>{const scope={live:true,busy:false};scopeRef.current=scope;return()=>{scope.live=false;};},[]);
  async function recover(scope:typeof scopeRef.current){
    try{
      const current=await window.fox.settings.get();
      if(!scope.live)return;
      setName(current.businessName);setSaved(current.businessName);setError('');setMessage('');setUnconfirmed(false);
    }catch{if(scope.live)setError('Ruajtja nuk u konfirmua.');}
  }
  async function save(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();const scope=scopeRef.current;if(!scope.live||scope.busy)return;scope.busy=true;setBusy(true);setError('');setMessage('');
    try{
      if(unconfirmed){await recover(scope);return;}
      const result=await window.fox.settings.updateBusinessName({businessName:name});
      if(!scope.live)return;
      if(result.ok){setName(result.data.businessName);setSaved(result.data.businessName);setMessage('Emri u ruajt.');}else setError(result.errors.businessName??result.message);
    }catch{
      if(!scope.live)return;
      setUnconfirmed(true);setError('Ruajtja nuk u konfirmua.');await recover(scope);
    }finally{if(scope.live){scope.busy=false;setBusy(false);}}
  }
  return <form onSubmit={save} data-business-form><Field id="business-name" label="Emri i biznesit" error={error}><input id="business-name" value={name} maxLength={100} required disabled={busy||unconfirmed} aria-invalid={Boolean(error)} onChange={event=>{setName(event.target.value);setError('');setMessage('');}}/></Field><Button type="submit" disabled={busy||(!unconfirmed&&name===saved)}>{busy?'Duke ruajtur…':unconfirmed?'Provo përsëri':'Ruaj emrin'}</Button>{message&&<p role="status">{message}</p>}</form>;
}
export function Settings({laSicilia=false,permissions}:{laSicilia?:boolean;permissions?:readonly string[]}={}) {
  const { data, error, retry } = useData(load);
  const header = <PageHeader title="Cilësimet" helper={laSicilia?'Emri i biznesit në këtë pajisje.':'Të dhënat bazë të FOX Kafeteri.'}/>;
  if (!data) return <>{header}<DataState error={error} retry={retry}/></>;
  return <div data-page="settings">{header}<div className="settings-grid"><section className="settings-panel business-settings"><div className="settings-section-header"><Icon name="settings"/><div><h2>Biznesi</h2><p>Informacioni i biznesit në këtë pajisje.</p></div></div><BusinessName settings={data}/></section>{(!laSicilia||window.fox.laReceiptPrinting)&&<ReceiptSettingsPanel manualPrintOnly={window.fox.laReceiptPrinting}/>}{!laSicilia&&<DataProtectionPanel permissions={permissions}/>}</div></div>;
}
