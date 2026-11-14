import {createHash,randomUUID} from 'node:crypto';
import type Database from 'better-sqlite3';
import type {createConfigurationService} from './configuration';
import type {MutationResult} from '../../src/domain/configuration';

class ImportError extends Error {}
const exact=(v:unknown,keys:string[]):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const nameKey=(name:string)=>name.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
export function createMenuImport(db:Database.Database,config:ReturnType<typeof createConfigurationService>){
  return (input:unknown):MutationResult<{count:number}>=>{
    try{
      if(!exact(input,['requestId','items'])||typeof input.requestId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(input.requestId)||!Array.isArray(input.items)||!input.items.length||input.items.length>100)throw new ImportError('Kërkesa duhet të përmbajë 1–100 artikuj.');
      const entries=input.items.map((v:unknown,index:number)=>{
        if(!exact(v,['name','categoryId','sellingPriceCents'])||typeof v.name!=='string'||!v.name.trim()||v.name.length>200||/[\u0000-\u001f\u007f]/.test(v.name)||typeof v.categoryId!=='string'||v.categoryId.length>60||!(v.sellingPriceCents===null||(typeof v.sellingPriceCents==='number'&&Number.isSafeInteger(v.sellingPriceCents)&&v.sellingPriceCents>0)))throw new ImportError('Artikulli '+(index+1)+' nuk është i vlefshëm.');
        return {name:v.name.trim(),categoryId:v.categoryId,sellingPriceCents:v.sellingPriceCents as number|null};
      });
      const requestId=input.requestId,digest=createHash('sha256').update(JSON.stringify(entries)).digest('hex');
      return db.transaction(()=>{
        const key='la_menu_import_v1:'+requestId;
        const previous=db.prepare('SELECT value FROM settings WHERE key=?').get(key) as {value:string}|undefined;
        if(previous){
          if(previous.value!==digest)throw new ImportError('Ky identifikues i përket një importi tjetër.');
          return {ok:true,data:{count:entries.length}} as const;
        }
        const existing=db.prepare('SELECT name,category_id categoryId FROM products').all() as {name:string;categoryId:string}[];
        const seen=new Set(existing.map(v=>v.categoryId+':'+nameKey(v.name)));
        for(const [i,entry] of entries.entries()){
          const itemKey=entry.categoryId+':'+nameKey(entry.name);
          if(seen.has(itemKey))throw new ImportError('Artikulli '+(i+1)+' përsëritet në këtë kategori.');
          seen.add(itemKey);
          const created=config.createProduct({requestId:randomUUID(),name:entry.name,categoryId:entry.categoryId});
          if(!created.ok)throw new ImportError('Kontrollo emrin dhe kategorinë e artikullit '+(i+1)+'.');
          if(entry.sellingPriceCents!==null){
            const updated=config.updateProduct({...created.data,sellingPriceCents:entry.sellingPriceCents});
            if(!updated.ok)throw new ImportError('Çmimi i artikullit '+(i+1)+' nuk mund të ruhet.');
          }
        }
        db.prepare('INSERT INTO settings VALUES (?,?)').run(key,digest);
        return {ok:true,data:{count:entries.length}} as const;
      }).immediate();
    }catch(error){
      if(!(error instanceof ImportError))throw error;
      return {ok:false,errors:{form:error.message},message:error.message};
    }
  };
}
