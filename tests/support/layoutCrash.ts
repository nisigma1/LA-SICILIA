import fs from 'node:fs';import path from 'node:path';import {openOperationalContext} from '../../electron/main/localOperationalContext';import {createLayoutService} from '../../electron/database/layout';
const [root,phase]=process.argv.slice(2) as [string,string];const context=openOperationalContext(root,'0.7.2-rc.4');
const barrier=()=>{fs.writeFileSync(path.join(root,'layout-barrier'),phase);Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0);return 0;};
if(phase==='before'){context.database.function('qa_layout_barrier',barrier);context.database.exec("CREATE TEMP TRIGGER qa_layout_crash BEFORE INSERT ON settings WHEN NEW.key='fox_layout_revision_v1' BEGIN SELECT qa_layout_barrier(); END");}
const request=JSON.parse(fs.readFileSync(path.join(root,'layout-request.json'),'utf8')),result=createLayoutService(context,()=>true).publish(request);if(!result.ok)throw Error(JSON.stringify(result));if(phase==='after')barrier();context.close();
