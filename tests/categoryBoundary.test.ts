import {it,expect} from 'vitest';import {buildSync} from 'esbuild';import {runInNewContext} from 'node:vm';
import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {governanceFixture} from './support/governance';import {openDatabase} from '../electron/database/connection';
import {createCategoryService} from '../electron/database/categories';import {snapshot} from './support/reliability';
import {LEGACY_V6_CHANNELS} from '../electron/main/permissions';
it('CAT-02 is absent in release/normal bridges and never exposes maintenance or delete APIs',()=>{
 const preload=(release:boolean,argv:string[])=>{let api:Record<string,unknown>|undefined;const code=buildSync({entryPoints:['electron/preload/index.ts'],write:false,bundle:true,platform:'node',format:'cjs',external:['electron'],define:{FOX_RELEASE:String(release)},minifySyntax:true}).outputFiles[0]!.text;runInNewContext(code,{require:()=>({ipcRenderer:{invoke:()=>{}},contextBridge:{exposeInMainWorld:(name:string,value:Record<string,unknown>)=>{if(name==='fox')api=value;}}}),process:{argv}});return api!;};
 expect(preload(true,['--fox-categories-qa','--fox-governance-qa']).categories).toBeUndefined();expect(preload(false,[]).categories).toBeUndefined();expect(Object.keys(preload(false,['--fox-categories-qa']).categories as object).sort()).toEqual(['change','list']);
 for(const c of ['fox:categories:change','fox:categories:list','fox:categories:upgrade'])expect(LEGACY_V6_CHANNELS).not.toContain(c);
});
it('schema10 is neither silently upgraded nor allowed category writes; missing schema11 never becomes an empty replacement',async()=>{
 const f=await governanceFixture();try{
  const before=snapshot(f.context.database),request={action:'CREATE',requestId:randomUUID(),name:'Forbidden'};
  expect(()=>createCategoryService(f.context.database).change(request)).toThrow('QA_ONLY');expect(()=>f.staff.authorization.admit('fox:categories:change',[request])).toThrow('AUTH_DENIED');
  expect(()=>openDatabase(f.context.database.name,'0.7.2-rc.4',{profile:'dynamic-v11',initialization:'empty',mustExist:true})).toThrow('SCHEMA_VERSION');expect(snapshot(f.context.database)).toEqual(before);
  const missing=path.join(f.f.directory,'missing-catalog.sqlite');expect(()=>openDatabase(missing,'0.7.2-rc.4',{profile:'dynamic-v11',initialization:'empty'})).toThrow('EXPLICIT_UPGRADE_REQUIRED');expect(fs.existsSync(missing)).toBe(false);
 }finally{f.cleanup();}
},15000);
