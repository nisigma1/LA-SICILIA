import {useEffect,useRef,useState} from 'react';
import type {GovernanceRequest,QaRole,StaffAuditSummary,StaffSummary} from '../domain/governance';
import {qaStaffPermissions} from '../domain/qaStaffPolicy';
import {settleStaffChange} from '../presentation/staffOutcome';
const roleName:Record<QaRole,string>={OWNER:'Pronar',MANAGER:'Menaxher',WAITER:'Kamarier'};
const actionName:Record<GovernanceRequest['action'],string>={CREATE:'Shto punonjës',POLICY:'Ruaj ndryshimet',STATUS:'Ndrysho gjendjen',CREDENTIAL_ROTATE:'Ndrysho PIN-in',RECOVER:'Rikthe me PIN të ri'};
export function StaffManagement({actor,laOffline=false}:{actor:{id:string;permissions:readonly string[]};laOffline?:boolean}){
 const api=window.fox.governance!;
 const [people,setPeople]=useState<StaffSummary[]>([]),[events,setEvents]=useState<StaffAuditSummary[]>([]),[target,setTarget]=useState(''),[name,setName]=useState(''),[role,setRole]=useState<QaRole>('WAITER'),[cash,setCash]=useState(false),[pin,setPin]=useState(''),[currentPin,setCurrentPin]=useState('');
 const [pending,setPending]=useState<Omit<GovernanceRequest,'currentPin'>>(),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[unknown,setUnknown]=useState(false),[loaded,setLoaded]=useState(false),[auditMessage,setAuditMessage]=useState('');
 const live=useRef(true),readEpoch=useRef(0),confirmInput=useRef<HTMLInputElement>(null);
 const can=(cap:string)=>actor.permissions.includes(cap);
 async function refresh(reset=false,selectedId=target){const epoch=++readEpoch.current;try{const rows=await api.list();if(live.current&&epoch===readEpoch.current){setPeople(rows);setLoaded(true);if(reset){const row=rows.find(p=>p.id===selectedId);setName(row?.name??'');setRole(row?.role??'WAITER');setCash(row?.cashCheckout??false);}}}catch{if(live.current&&epoch===readEpoch.current)setMessage('Lista nuk u rifreskua. Provo përsëri.');}
  if(can('security.audit.read'))try{const rows=await api.audit();if(live.current&&epoch===readEpoch.current){setEvents(rows.slice(-20).reverse());setAuditMessage('');}}catch{if(live.current&&epoch===readEpoch.current)setAuditMessage('Historiku nuk u lexua.');}
 }
 useEffect(()=>{live.current=true;void refresh();return()=>{live.current=false;readEpoch.current++;};},[api]);
 useEffect(()=>{if(pending)confirmInput.current?.focus();},[pending]);
 const selected=people.find(p=>p.id===target),self=selected?.id===actor.id,locked=busy||!!pending;
 function select(person?:StaffSummary){if(locked)return;setTarget(person?.id??'');setName(person?.name??'');setRole(person?.role??'WAITER');setCash(person?.cashCheckout??false);setPin('');setCurrentPin('');setMessage('');setUnknown(false);}
 function policy(){const existing=selected?.role===role?selected.permissions:qaStaffPermissions(role,false);return [...existing.filter(p=>p!=='checkout.cash'),...(cash?['checkout.cash']:[])];}
 function prepare(action:GovernanceRequest['action']){
  if(locked||self||!loaded)return;setMessage('');setCurrentPin('');setUnknown(false);
  const request={requestId:crypto.randomUUID(),targetId:selected?.id??crypto.randomUUID(),expectedRevision:selected?.revision??0,action};
  setPending({...request,...(action==='CREATE'?{name:name.trim(),role,permissions:qaStaffPermissions(role,cash),pin}:action==='POLICY'?{name:name.trim(),role,permissions:policy()}:action==='STATUS'?{active:!selected?.active}:{pin})});
 }
 async function save(){if(!pending||busy)return;setBusy(true);setMessage('');const result=await settleStaffChange(api,{...pending,currentPin},actor.id);if(!live.current)return;
  setBusy(false);setCurrentPin('');
  if(result.state==='confirmed'){
   setTarget(pending.targetId);setPending(undefined);setUnknown(false);setPin('');setMessage('Ndryshimi u ruajt.');await refresh(true,pending.targetId);
  }else if(result.state==='unknown'){
   setUnknown(true);setMessage('Përgjigjja mungon. Kontrollo historikun ose provo të njëjtën kërkesë përsëri.');
  }else{setPending(undefined);setPin('');setUnknown(false);setMessage('Ndryshimi u refuzua. Kontrollo PIN-in dhe gjendjen e fundit para se të provosh përsëri.');await refresh(true);}
 }
 const cleanName=name.trim(),nameValid=!!cleanName&&cleanName.length<=80&&!/[\u0000-\u001f\u007f]/.test(cleanName);
 const changed=selected&&(cleanName!==selected.name||role!==selected.role||cash!==selected.cashCheckout);
 return <section className="page staff-management"><header className="staff-heading"><div><h1>Punonjësit</h1><p>{laOffline?'Rolet dhe hyrja në punë':'Rolet dhe hyrja në punë · Profil prove'}</p></div><button data-staff-new disabled={locked||!can('staff.create')||!can('staff.policy')} onClick={()=>select()}>Punonjës i ri</button></header>
  <p role="status" aria-live="polite">{message}</p>
  <div className="staff-columns"><div className="staff-roster" aria-label="Lista e punonjësve">
   <h2>Ekipi</h2>{!loaded?<p>Duke lexuar…</p>:<ul>{people.map(person=><li key={person.id}><button data-staff-id={person.id} aria-pressed={target===person.id} disabled={locked} onClick={()=>select(person)}><strong>{person.name}{person.id===actor.id?' (ti)':''}</strong><span>{roleName[person.role]} · {person.active?'Aktiv':'Joaktiv'}</span></button></li>)}</ul>}
   <button disabled={locked} onClick={()=>void refresh(true)}>Rifresko listën</button>
  </div><div className="staff-editor"><h2>{selected?'Të dhënat e punonjësit':'Shto punonjës'}</h2>
   {self&&<p className="staff-note">Llogarinë tënde e administron një pronar tjetër i autorizuar. Nuk ka PIN emergjent.</p>}
   <fieldset disabled={locked||self||!loaded}><legend>Identiteti dhe roli</legend>
    <label>Emri <input data-staff-name value={name} maxLength={80} onChange={e=>setName(e.target.value)}/></label>
    <label>Roli <select data-staff-role value={role} onChange={e=>setRole(e.target.value as QaRole)}>{Object.entries(roleName).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    <p className="staff-help">{role==='OWNER'?'Administron punonjësit sipas lejeve të dhëna.':'Porosi dhe rezervime. Pa raporte financiare ose administrim stafi si parazgjedhje.'}</p>
    <label className="staff-cash"><input data-staff-cash type="checkbox" checked={cash} onChange={e=>setCash(e.target.checked)}/> Lejo pagesën CASH</label>
    {selected&&role!==selected.role&&<p className="staff-note">{laOffline?'Roli i ri zëvendëson të drejtat aktuale me lejet e rolit të zgjedhur. Sesioni i vjetër mbyllet.':'Roli i ri zëvendëson të drejtat aktuale me lejet e profilit të provës. Sesioni i vjetër mbyllet.'}</p>}
    {(!selected||can('staff.credentials'))&&<label>PIN-i i ri (6–8 shifra) <input data-staff-pin type="password" inputMode="numeric" autoComplete="off" value={pin} maxLength={8} onChange={e=>setPin(e.target.value.replace(/\D/g,''))}/></label>}
   </fieldset>
   {!pending&&<div className="actions">{!selected?<button disabled={busy||!loaded||!nameValid||pin.length<6||!can('staff.create')||!can('staff.policy')} onClick={()=>prepare('CREATE')}>Shto punonjës</button>:<>
    <button disabled={self||busy||!nameValid||!changed||!can('staff.policy')} onClick={()=>prepare('POLICY')}>Ruaj rolin dhe të drejtat</button>
    <button disabled={self||busy||!can('staff.policy')} onClick={()=>prepare('STATUS')}>{selected.active?'Çaktivizo':'Aktivizo'}</button>
    <button disabled={self||busy||pin.length<6||!can('staff.credentials')||((!selected.active||selected.role==='OWNER')&&!can('staff.policy'))} onClick={()=>prepare(selected.active?'CREDENTIAL_ROTATE':'RECOVER')}>{selected.active?'Ndrysho PIN-in':'Rikthe me PIN të ri'}</button>
   </>}</div>}
   {pending&&<div role="group" aria-label="Konfirmo ndryshimin"><h3>{pending.action==='STATUS'?(pending.active?'Aktivizo':'Çaktivizo'):actionName[pending.action]}</h3>
    <p><strong>{pending.name??selected?.name??name}</strong>{pending.role&&<> · {roleName[pending.role]} · CASH: {pending.permissions?.includes('checkout.cash')?'Po':'Jo'}</>}</p>
    <p>{pending.action==='STATUS'&&!pending.active?'Punonjësi nuk do të mund të hyjë. Historia e tij ruhet.':'Ndryshimi mbyll lejet e vjetra të punonjësit.'}</p>
    <label>PIN-i yt <input ref={confirmInput} data-staff-confirm-pin type="password" inputMode="numeric" autoComplete="off" maxLength={8} value={currentPin} disabled={busy} onChange={e=>setCurrentPin(e.target.value.replace(/\D/g,''))}/></label>
    <div className="actions"><button disabled={busy||currentPin.length<6} onClick={()=>void save()}>{busy?'Duke ruajtur…':unknown?'Provo të njëjtën kërkesë':'Konfirmo'}</button><button disabled={busy} onClick={()=>{setPending(undefined);setCurrentPin('');setPin('');setUnknown(false);}}>Anulo</button></div>
   </div>}
  </div></div>
  {can('security.audit.read')&&<details className="staff-history"><summary>Historiku i ndryshimeve</summary>{auditMessage&&<p>{auditMessage}</p>}
   {!events.length?<p>Nuk ka ndryshime të regjistruara.</p>:<ul>{events.map(e=><li key={e.id}><span>{new Date(e.at).toLocaleString('sq-AL')}</span><strong>{e.actor_name??'Pa identitet'}</strong><span>{actionName[e.action]} · {people.find(p=>p.id===e.target_id)?.name??'Punonjës'} · {e.outcome==='SUCCEEDED'?'U ruajt':e.outcome==='DENIED'?'U refuzua':'Nuk u krye'}</span></li>)}</ul>}
  </details>}
 </section>;
}
