import {it,expect} from 'vitest';import {build} from 'esbuild';import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';
it('production-equivalent main/preload discard QA licensing activation, status and native key bridge',async()=>{
 const directory=path.resolve('work/u5c-release-probe-'+randomUUID());fs.mkdirSync(directory,{recursive:true});
 await build({entryPoints:{main:'electron/main/index.ts',preload:'electron/preload/index.ts'},outdir:directory,bundle:true,platform:'node',format:'cjs',external:['electron','better-sqlite3'],define:{FOX_RELEASE:'true'},minifySyntax:true});
 const main=fs.readFileSync(path.join(directory,'main.js'),'utf8'),preload=fs.readFileSync(path.join(directory,'preload.js'),'utf8');
 for(const token of ['fox:qa:entitlement:status','openQaLicensePreview','FOX_QA_LICENSE_TRUST','FOX-QA-U5C-','SIGN_CHALLENGE','fox-entitlement+jws','createEphemeralQaSigner','signQaEntitlement'])expect(main.includes(token),token).toBe(false);
 for(const token of ['foxLicenseQa','fox:qa:entitlement:status'])expect(preload.includes(token),token).toBe(false);
 fs.mkdirSync('outputs/universal-u5c/evidence',{recursive:true});fs.writeFileSync('outputs/universal-u5c/evidence/release-license-exclusion.json',JSON.stringify({passed:true,FOX_RELEASE:true,qaCodeRemoved:true,packagedInstaller:false,commercialActivation:false}));
});
