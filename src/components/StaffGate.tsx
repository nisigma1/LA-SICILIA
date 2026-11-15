import {useEffect,useRef,useState} from 'react';
import {App} from '../app/App';
import {LaShiftSetup} from './LaShiftSetup';
import type {StaffStatus} from '../domain/staff';
import './staff.css';
export function StaffGate({laOffline=false}:{laOffline?:boolean}={}){
 const api=window.fox.staff;
 const appName=laOffline?'LA SICILIA':'FOX';
 const [status,setStatus]=useState<StaffStatus>(),[people,setPeople]=useState<{id:string;name:string}[]>([]),[id,setId]=useState(''),[pin,setPin]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const [rosterLoaded,setRosterLoaded]=useState(false);
 const minPin=laOffline?4:6,maxPin=laOffline?4:8;
 const loginClass=laOffline?'staff-login la-shift-login':'staff-login';
 const epoch=useRef(0);
 const statusRead=useRef(0);
 useEffect(()=>{
  if(!api)return;let live=true;const read=()=>{const captured=epoch.current,sequence=++statusRead.current;return api.status().then(s=>{if(live&&captured===epoch.current&&sequence===statusRead.current)setStatus(s);}).catch(()=>{if(live&&captured===epoch.current&&sequence===statusRead.current){setStatus(undefined);setMessage(`Hyrja nuk është e disponueshme. Rihap ${appName}.`);}});};
  void api.list().then(p=>{if(live){setPeople(p);setId(p[0]?.id??'');setRosterLoaded(true);}}).catch(()=>{if(live)setMessage('Punonjësit nuk mund të lexohen.');});
  void read();const timer=setInterval(()=>void read(),1000);return()=>{live=false;clearInterval(timer);};
 },[api,appName]);
 useEffect(()=>{if(!api||status?.state==='AUTHENTICATED')return;let live=true;void api.list().then(p=>{if(live){setPeople(p);setRosterLoaded(true);setId(current=>p.some(person=>person.id===current)?current:p[0]?.id??'');}}).catch(()=>{});return()=>{live=false;};},[api,status?.state]);
 if(!api)return laOffline ? <main className="staff-login"><p role="alert">Hyrja nuk është e disponueshme. Rihap LA SICILIA.</p></main> : <App/>;
 async function logout(){epoch.current++;statusRead.current++;setStatus(undefined);setPin('');setMessage('');setBusy(true);try{await api!.logout();statusRead.current++;setStatus(await api!.status());}catch{setMessage(`Dalja nuk u konfirmua. Rihap ${appName}.`);}finally{setBusy(false);}}
 async function login(event:React.FormEvent){event.preventDefault();if(busy)return;const captured=++epoch.current;setBusy(true);setMessage('');try{
  const result=await api!.login({staffId:id,pin});if(captured!==epoch.current)return;
  if(result.ok){const sequence=++statusRead.current,next=await api!.status();if(captured===epoch.current&&sequence===statusRead.current)setStatus(next);}else setMessage(result.code==='DELAY'?`Provo përsëri pas ${Math.max(1,Math.ceil((result.retryAfterMs??1000)/1000))} sekondash.`:result.code==='INVALID'?'Punonjësi ose PIN-i nuk është i saktë.':'Hyrja nuk u krye. Provo përsëri.');
 }catch{if(captured===epoch.current)setMessage('Hyrja nuk u krye. Provo përsëri.');}finally{if(captured===epoch.current){setPin('');setBusy(false);}}}
 if(status?.state==='AUTHENTICATED'&&status.staff)return <App key={status.viewId} staff={{...status.staff,logout:()=>void logout()}}/>;
 if(laOffline&&rosterLoaded&&!people.length&&api.enrollShifts){
  return <main className={loginClass}><LaShiftSetup enroll={api.enrollShifts} onDone={async()=>{
   const roster=await api.list();setPeople(roster);setId(roster[0]?.id??'');
  }}/></main>;
 }
 return <main className={loginClass}><form onSubmit={event=>void login(event)} aria-label="Hyrja e punonjësit">
  <h1>{appName}</h1><h2>Hyr në punë</h2><p>{status?.state==='EXPIRED'?'Sesioni përfundoi. Hyr përsëri.':'Zgjidh emrin dhe shkruaj PIN-in.'}</p>
  <label htmlFor="staff-name">Punonjësi</label><select id="staff-name" value={id} disabled={busy} onChange={e=>setId(e.target.value)}>{people.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>
  <label htmlFor="staff-pin">PIN-i</label><input id="staff-pin" autoComplete="off" type="password" inputMode="numeric" pattern={laOffline?'[0-9]{4}':'[0-9]{6,8}'} minLength={minPin} maxLength={maxPin} value={pin} disabled={busy} onChange={e=>setPin(e.target.value.replace(/\D/g,''))} required/>
  <p role="status" aria-live="polite">{message}</p><button type="submit" disabled={busy||!id||pin.length<minPin}>{busy?'Duke kontrolluar…':'Hyr'}</button>
  {busy&&<button type="button" onClick={()=>void logout()}>Anulo</button>}
 </form></main>;
}
