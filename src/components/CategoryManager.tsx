import {useRef,useState} from 'react';
import {useCategories} from '../app/useCategories';
import {categoryName,type CategoryChange} from '../domain/categories';
import {Button,Field,SidePanel} from './ui';
import {DataState} from './DataState';
export function CategoryManager({onClose,onChanged}:{onClose():void;onChanged():void}){
 const categories=useCategories(),[selected,setSelected]=useState<string>(),[name,setName]=useState('');
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const submitting=useRef(false),pending=useRef<CategoryChange|undefined>(undefined);
 const current=categories.data?.find(c=>c.id===selected);
 async function save(value:CategoryChange){
  if(submitting.current)return;const input=pending.current??value;submitting.current=true;pending.current=input;setBusy(true);setMessage('');
  try{const result=await window.fox.categories!.change(input);if(!result.ok){pending.current=undefined;setMessage(result.message);categories.refresh();return;}
   pending.current=undefined;categories.setData(old=>old?.some(c=>c.id===result.data.id)?old.map(c=>c.id===result.data.id?result.data:c):[...(old??[]),result.data]);setSelected(result.data.id);setName(result.data.name);setMessage('Kategoria u ruajt.');onChanged();
  }catch{setMessage('Ruajtja nuk u konfirmua. Riprovo të njëjtën kërkesë.');}
  finally{submitting.current=false;setBusy(false);}
 }
 function submit(e:React.FormEvent){e.preventDefault();const normalized=categoryName(name);if(!normalized){setMessage('Shkruaj emrin, deri në 80 karaktere.');return;}void save(current?{requestId:crypto.randomUUID(),action:'RENAME',id:current.id,expectedRevision:current.revision!,name:normalized}:{requestId:crypto.randomUUID(),action:'CREATE',name:normalized});}
 return <SidePanel title="Kategoritë" subtitle="Kategoritë joaktive ruhen për historikun." busy={busy} onClose={onClose} footer={<Button onClick={onClose} disabled={busy}>Mbyll</Button>}>
  {(!categories.data||categories.error)?<DataState error={categories.error} retry={categories.retry}/>:<>
   <div className="category-filters" style={{flexWrap:'wrap',marginBottom:16}} role="group" aria-label="Kategoritë ekzistuese">{categories.data.map(c=><Button style={{maxWidth:'100%',whiteSpace:'normal',overflowWrap:'anywhere'}} key={c.id} data-category-id={c.id} aria-pressed={selected===c.id} disabled={busy||Boolean(pending.current)} onClick={()=>{setSelected(c.id);setName(c.name);setMessage('');}}>{c.name}{c.active===false?' · Joaktive':''}</Button>)}</div>
   <form id="category-form" onSubmit={submit} noValidate>
    <Field id="category-name" label="Emri"><input id="category-name" data-initial-focus maxLength={80} value={name} disabled={busy||Boolean(pending.current)} onChange={e=>setName(e.target.value)}/></Field>
    <div className="page-actions" style={{flexWrap:'wrap'}}>
     <Button disabled={busy||Boolean(pending.current)} onClick={()=>{setSelected(undefined);setName('');setMessage('');}}>Kategori e re</Button>
     <Button variant="primary" type="submit" disabled={busy||Boolean(pending.current)}>{current?'Ruaj emrin':'Krijo kategorinë'}</Button>
     {current&&<Button data-category-status disabled={busy||Boolean(pending.current)} onClick={()=>void save({requestId:crypto.randomUUID(),action:'STATUS',id:current.id,expectedRevision:current.revision!,active:!current.active})}>{current.active?'Çaktivizo':'Aktivizo'}</Button>}
     {pending.current&&!busy&&<Button onClick={()=>void save(pending.current!)}>Riprovo</Button>}
    </div>
   </form><p role="status">{message}</p>
  </>}
 </SidePanel>;
}
