import {useState, type FormEvent} from 'react';

export function LaShiftSetup({enroll,onDone}:{enroll(input:{morning:string;afternoon:string}):Promise<{ok:true}>;onDone():Promise<void>}){
 const [morning,setMorning]=useState(''),[afternoon,setAfternoon]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(busy)return;
  if(morning===afternoon){setError('Përdor PIN të ndryshëm për secilin turn.');return;}
  setBusy(true);setError('');
  try{await enroll({morning,afternoon});await onDone();}
  catch{setError('PIN-et nuk u ruajtën. Kontrollo gjendjen ose rihap aplikacionin.');}
  finally{setMorning('');setAfternoon('');setBusy(false);}
 }
 return <form onSubmit={submit} aria-label="Vendos PIN-et e turneve">
  <h1>LA SICILIA</h1>
  <h2>Vendos PIN-et e turneve</h2>
  <p>Cakto nga një PIN me katër shifra për secilin turn.</p>
  <label htmlFor="morning-pin">Punonjësi paradite</label>
  <input id="morning-pin" type="password" inputMode="numeric" autoComplete="new-password" pattern="[0-9]{4}" maxLength={4}
    required value={morning} disabled={busy} onChange={event=>setMorning(event.target.value.replace(/\D/g,''))}/>
  <label htmlFor="afternoon-pin">Punonjësi masdite</label>
  <input id="afternoon-pin" type="password" inputMode="numeric" autoComplete="new-password" pattern="[0-9]{4}" maxLength={4}
    required value={afternoon} disabled={busy} onChange={event=>setAfternoon(event.target.value.replace(/\D/g,''))}/>
  <p role="status">{error}</p>
  <button type="submit" disabled={busy||morning.length!==4||afternoon.length!==4}>{busy?'Duke ruajtur…':'Ruaj PIN-et'}</button>
 </form>;
}
