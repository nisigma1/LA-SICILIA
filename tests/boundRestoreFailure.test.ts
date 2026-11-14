import {it,expect,vi} from 'vitest';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {initializeSyntheticLocation,openOperationalContext} from '../electron/main/localOperationalContext';
import {createBackup} from '../electron/database/backups';
import {replaceDatabase} from '../electron/database/restore';
import {snapshot} from './support/reliability';

it('failed bound staging copy leaves original open and no corrupt stage blocking restart',async()=>{
 const directory=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-u2-stage-')));
 initializeSyntheticLocation(directory,{businessId:randomUUID(),locationId:randomUUID(),databaseId:randomUUID(),deviceId:randomUUID(),databaseEpoch:1});
 let ctx=openOperationalContext(directory,'0.7.2-rc.4');
 try{
  const filename=path.join(directory,'backup.sqlite'),before=snapshot(ctx.database);await createBackup(ctx.database,filename,'0.7.2-rc.4');const copy=fs.copyFileSync;
  vi.spyOn(fs,'copyFileSync').mockImplementation((source,target,flags)=>{if(String(target).endsWith('fox-restore-stage.sqlite')){fs.writeFileSync(target,'partial');throw Object.assign(Error('U2 staging disk full'),{code:'ENOSPC'});}return copy(source,target,flags);});
  await expect(replaceDatabase(ctx.database,filename,ctx.directory,'0.7.2-rc.4',()=>{})).rejects.toThrow('disk full');
  expect(ctx.database.open).toBe(true);expect(snapshot(ctx.database)).toEqual(before);expect(fs.existsSync(path.join(ctx.directory,'fox-restore-stage.sqlite'))).toBe(false);
  ctx.close();ctx=openOperationalContext(directory,'0.7.2-rc.4');expect(snapshot(ctx.database)).toEqual(before);
 }finally{vi.restoreAllMocks();ctx.close();if(path.dirname(directory)!==fs.realpathSync.native(os.tmpdir())||!path.basename(directory).startsWith('fox-u2-stage-'))throw Error('Unsafe staging test cleanup');fs.rmSync(directory,{recursive:true,force:true});}
});
