import {useEffect,useRef,useState} from 'react';
import {validateProductCreate,type FieldErrors,type ProductCreate as CreateInput} from '../domain/configuration';
import type {CatalogProduct,Category,CategoryCode} from '../domain/types';
import {Button,Field,SidePanel,useFieldErrorFocus} from './ui';

export function ProductCreate({onClose,onCreated}:{onClose():void;onCreated(product:CatalogProduct):void}){
 const [name,setName]=useState(''),[category,setCategory]=useState<CategoryCode|''>('');
 const [categories,setCategories]=useState<Category[]>([]);
 const [requestId]=useState(()=>crypto.randomUUID());
 const [errors,setErrors]=useState<FieldErrors>({}),[busy,setBusy]=useState(false);
 const submitting=useRef(false),pending=useRef<CreateInput|undefined>(undefined);
 useEffect(()=>{let alive=true;window.fox.products.creationCategories?.().then(rows=>{if(alive)setCategories(rows);}).catch(()=>{if(alive)setErrors({form:'Kategoritë nuk u lexuan. Mbylle dhe provo përsëri.'});});return ()=>{alive=false;};},[]);
 useFieldErrorFocus(errors,busy,'product-create-form');
 async function save(event:React.FormEvent){
  event.preventDefault();if(submitting.current)return;
  const input=pending.current??{requestId,name,categoryId:category as CategoryCode},invalid=validateProductCreate(input,categories);
  setErrors(invalid);if(Object.keys(invalid).length)return;
  submitting.current=true;setBusy(true);pending.current=input;
  try{
   if(!window.fox.products.create)throw Error('FOX_CATALOG_CREATE_UNAVAILABLE');
   const result=await window.fox.products.create(input);
   if(result.ok)onCreated(result.data);else{pending.current=undefined;setErrors(result.errors);}
  }catch{setErrors({form:'Krijimi nuk u konfirmua. Provo përsëri me të njëjtat të dhëna.'});}
  finally{submitting.current=false;setBusy(false);}
 }
 return <SidePanel title="Shto produkt" subtitle="Produkti krijohet joaktiv. Pastaj vendos çmimet dhe stokun." busy={busy} onClose={onClose} footer={<><Button onClick={onClose} disabled={busy}>Anulo</Button><Button variant="primary" type="submit" form="product-create-form" disabled={busy||!categories.length}>{busy?'Duke krijuar…':'Krijo produktin'}</Button></>}>
  <form id="product-create-form" onSubmit={save} noValidate>
   {errors.form&&<p role="alert" className="form-error">{errors.form}</p>}
   <fieldset disabled={busy||Boolean(pending.current)}>
    <Field id="create-name" label="Emri" error={errors.name}><input id="create-name" data-initial-focus value={name} maxLength={200} onChange={e=>setName(e.target.value)} aria-invalid={Boolean(errors.name)} aria-describedby={errors.name?'create-name-error':undefined}/></Field>
    <Field id="create-category" label="Kategoria" error={errors.categoryId}><select id="create-category" value={category} onChange={e=>setCategory(e.target.value as CategoryCode)} aria-invalid={Boolean(errors.categoryId)} aria-describedby={errors.categoryId?'create-category-error':undefined}><option value="" disabled>Zgjidh kategorinë</option>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
   </fieldset>
  </form>
 </SidePanel>;
}
