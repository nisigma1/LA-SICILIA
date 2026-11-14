import fs from 'node:fs';import path from 'node:path';import {randomUUID,createHash} from 'node:crypto';import assert from 'node:assert/strict';
import {licensingFixture} from './licensing';import {createWindowsQaDeviceKey} from '../../electron/security/windowsDeviceKey';
import {persistQaEntitlement,untrustedQaCacheBinding} from '../../electron/security/offlineEntitlement';
import {openOperationalContext} from '../../electron/main/localOperationalContext';import {assertQaDirectory} from '../../electron/database/safety';
import {publicDeviceKey} from '../../control-plane/src/license-format';
let input='';for await(const chunk of process.stdin){input+=String(chunk);if(input.length>32768)throw Error('QA helper input size');}
const cfg=JSON.parse(input) as {action:'PREPARE'|'DEVICE_ONLY'|'CLEANUP'|'ACCEPT';directory?:string;apiUrl:string;token:string;tenantId:string;locationId:string;deviceId:string;pin:string;kid:string;publicKey:JsonWebKey;document?:string};
const trust={environment:'ISOLATED_QA' as const,keys:new Map([[cfg.kid,publicDeviceKey(cfg.publicKey)]])};
function output(value:unknown){console.log('U5C_RESULT '+JSON.stringify(value));}
if(cfg.action==='CLEANUP'||cfg.action==='ACCEPT'){
 assert.ok(cfg.directory);assertQaDirectory(cfg.directory);const context=openOperationalContext(cfg.directory,'0.7.2-rc.4'),policy={release:false,packaged:false,explicitQA:true,qaDirectory:cfg.directory},key=createWindowsQaDeviceKey(context,policy,'SOFTWARE');
 try{if(cfg.action==='CLEANUP'){await key.destroyQaKey();output({cleaned:true});}else{assert.equal(typeof cfg.document,'string');const binding=untrustedQaCacheBinding(context,policy);await persistQaEntitlement(context,policy,key,trust,binding,cfg.document!,{initial:false});output({accepted:true});}}finally{context.close();}
}else{
 assert.ok(cfg.action==='PREPARE'||cfg.action==='DEVICE_ONLY');const origin=new URL(cfg.apiUrl);assert.equal(origin.hostname,'127.0.0.1');assert.equal(origin.protocol,'http:');assert.equal(origin.username,'');assert.equal(origin.password,'');
 const f=await licensingFixture({businessId:cfg.tenantId,locationId:cfg.locationId,deviceId:cfg.deviceId},cfg.pin),policy={release:false,packaged:false,explicitQA:true,qaDirectory:f.directory},key=createWindowsQaDeviceKey(f.context,policy,'SOFTWARE'),timings:Record<string,number>={};
 output({initialRoot:true,directory:f.directory,contextDirectory:f.context.directory});
 try{
  let started=performance.now();const material=await key.generate();timings.generateMs=performance.now()-started;
  const base=cfg.apiUrl+`/v1/tenants/${cfg.tenantId}/locations/${cfg.locationId}/device`,operationId=randomUUID();
  const call=async(route:string,body:unknown)=>{const r=await fetch(base+route,{method:'POST',headers:{authorization:'Bearer '+cfg.token,'content-type':'application/json'},body:JSON.stringify(body)});const data=await r.json() as Record<string,unknown>;if(r.status!==200)throw Error('QA_ENROLL_HTTP:'+r.status+':'+String(data.error));return data;};
  let binding:unknown;
  if(cfg.action==='PREPARE'){
   started=performance.now();const challenge=await call('/challenge',{requestId:randomUUID(),operationId,purpose:'ENROLL',deviceId:cfg.deviceId,publicKey:material.publicKey,expectedGeneration:0,protection:material.protection});timings.challengeMs=performance.now()-started;
   started=performance.now();const signature=await key.signChallenge(challenge.challenge as Parameters<typeof key.signChallenge>[0]);timings.signMs=performance.now()-started;
   const wire=challenge.challenge as {id:string;nonce:string};started=performance.now();const enrolled=await call('/enroll',{requestId:operationId,challengeId:wire.id,nonce:wire.nonce,signature});timings.enrollMs=performance.now()-started;assert.equal(enrolled.signingState,'SIGNED');assert.equal(typeof enrolled.document,'string');binding=enrolled.binding;
   started=performance.now();await persistQaEntitlement(f.context,policy,key,trust,enrolled.binding as Parameters<typeof persistQaEntitlement>[4],enrolled.document as string,{initial:true});timings.persistMs=performance.now()-started;
  }
  output({directory:f.directory,contextDirectory:f.context.directory,owner:f.owner,table:f.table,binding:binding??null,publicKey:material.publicKey,protection:material.protection,hardwareAttested:false,cacheHash:cfg.action==='PREPARE'?createHash('sha256').update(fs.readFileSync(path.join(f.context.directory,'fox-qa-entitlement.json'))).digest('hex'):null,timings});
 }finally{f.context.close();}
}
