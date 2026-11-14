import {it,expect} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openDatabase} from '../electron/database/connection';
import {createBackup} from '../electron/database/backups';
import {replaceDatabase} from '../electron/database/restore';
import {snapshot} from './support/reliability';

it('refuses an assigned-location backup at a legacy target instead of ignoring ownership metadata',async()=>{
 const directory=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-u2-ownership-')));
 const source=openDatabase(path.join(directory,'source.sqlite')),target=openDatabase(path.join(directory,'fox.sqlite'));
 try{
  source.prepare("UPDATE settings SET value='Synthetic foreign café' WHERE key='business_name'").run();
  const backup=path.join(directory,'foreign.sqlite');await createBackup(source,backup,'0.7.2-rc.4');
  const manifest=JSON.parse(fs.readFileSync(backup+'.json','utf8'));manifest.localProvenance={format:1,identity:{locationId:'foreign'},mac:'0'.repeat(64)};fs.writeFileSync(backup+'.json',JSON.stringify(manifest));
  const before=snapshot(target);await expect(replaceDatabase(target,backup,directory,'0.7.2-rc.4',()=>{})).rejects.toThrow(/OWNERSHIP/);
  expect(target.open).toBe(true);expect(snapshot(target)).toEqual(before);
 }finally{if(source.open)source.close();if(target.open)target.close();const parent=fs.realpathSync.native(os.tmpdir());if(path.dirname(directory)!==parent||!path.basename(directory).startsWith('fox-u2-ownership-'))throw Error('Unsafe test cleanup');fs.rmSync(directory,{recursive:true,force:true});}
});
