import type {LocalOperationalContext} from './localOperationalContext';
import {assertQaDirectory} from '../database/safety';
import fs from 'node:fs';
import path from 'node:path';
export function allowQaLayoutEdit(context:LocalOperationalContext,policy:{release:boolean;packaged:boolean;qaDirectory?:string;explicitQA:boolean}):boolean {
 context.assertActive();
 if(policy.release||policy.packaged||!policy.explicitQA||!policy.qaDirectory||context.kind!=='location'||context.profile==='legacy-v6')return false;
 try {assertQaDirectory(policy.qaDirectory);const storage=path.dirname(path.dirname(context.directory)),root=(context.profile==='dynamic-v10'||context.profile==='dynamic-v11')?path.dirname(storage):storage;return fs.realpathSync.native(root).toLowerCase()===fs.realpathSync.native(policy.qaDirectory).toLowerCase();}catch{return false;}
}
