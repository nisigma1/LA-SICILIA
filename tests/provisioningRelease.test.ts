import {it,expect} from 'vitest';import {build} from 'esbuild';import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';
it('release main/preload remove all QA provisioning routes, credentials, root injection and registry bootstrap',async()=>{
 const out=path.resolve('work/u5d-release-'+randomUUID());await build({entryPoints:{main:'electron/main/index.ts',preload:'electron/preload/index.ts'},outdir:out,bundle:true,platform:'node',format:'cjs',external:['electron','better-sqlite3'],define:{FOX_RELEASE:'true'},minifySyntax:true});
 const main=fs.readFileSync(path.join(out,'main.js'),'utf8'),preload=fs.readFileSync(path.join(out,'preload.js'),'utf8');
 for(const token of ['FOX_QA_PROVISION_TRUST','FOX_QA_PROVISION_CREDENTIAL','showQaProvisioning','createQaOnboarding','createRegistry3','SIGN_PROVISIONING','fox:qa:provisioning:setup'])expect(main.includes(token),token).toBe(false);
 for(const token of ['foxProvisioningQa','fox:qa:provisioning:'])expect(preload.includes(token),token).toBe(false);
});
