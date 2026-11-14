import path from 'node:path';
import {governanceFixture,ownerPin} from './governance';
import {upgradeQaCatalog} from '../../electron/database/catalogUpgrade';
export async function catalogFixture(){
 const f=await governanceFixture();try{
  await upgradeQaCatalog(f.context,f.staff);const next=f.reopen();f.tick();if(!(await next.login({staffId:f.owner,pin:ownerPin})).ok)throw Error('CAT02 QA owner login');
  f.staff=next;f.file=path.join(f.f.directory,'catalog-v1','fox-staff-security.sqlite');return f;
 }catch(error){f.cleanup();throw error;}
}
