import {createServer,type IncomingMessage} from 'node:http';import {randomUUID} from 'node:crypto';import type {Pool} from 'pg';
import {createOidcVerifier,type OidcConfiguration,type HumanIdentity} from './oidc.js';import {verifyApiDatabase} from './database.js';import {createControlService,notFound} from './service.js';import {ControlError,requireControl} from './errors.js';
import type {DeviceOptions} from './device-service.js';
import type {ProvisioningOptions} from './provisioning-service.js';
import type {RecoveryOptions} from './recovery-service.js';
async function body(req:IncomingMessage):Promise<unknown>{
 requireControl(req.headers['content-type']?.split(';')[0]==='application/json',415,'FOX_CP_CONTENT_TYPE');let length=0;const parts:Buffer[]=[];
 for await(const part of req){const bytes=Buffer.from(part);length+=bytes.length;requireControl(length<=16384,413,'FOX_CP_SIZE');parts.push(bytes);}
 try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw new ControlError(422,'FOX_CP_INPUT');}
}
export async function startControlApi(pool:Pool,configuration:OidcConfiguration,options:{port?:number;requestsPerMinute?:number;devices?:DeviceOptions;provisioning?:ProvisioningOptions;recovery?:RecoveryOptions}={}){
 requireControl((!options.devices&&!options.provisioning&&!options.recovery)||configuration.isolatedQa===true,503,'FOX_CP_QA_ONLY');
 requireControl(!options.provisioning||!!options.devices,503,'FOX_CP_DEVICE_REQUIRED');
 requireControl(!options.recovery||!!options.devices,503,'FOX_CP_DEVICE_REQUIRED');
 await verifyApiDatabase(pool,options.recovery?'recovery':options.provisioning?'provisioning':!!options.devices);const verify=createOidcVerifier(configuration),service=createControlService(pool,options.devices,options.provisioning,options.recovery),limits=new Map<string,{start:number;count:number}>();
 const server=createServer({maxHeaderSize:24576},async(req,res)=>{
  const correlation=randomUUID();let identity:HumanIdentity|undefined;
  try{
   const now=Date.now(),ip=req.socket.remoteAddress??'unknown';for(const [k,v] of limits)if(now-v.start>=60000)limits.delete(k);
   requireControl(limits.has(ip)||limits.size<512,429,'FOX_CP_RATE_LIMIT');const rate=limits.get(ip)??{start:now,count:0};rate.count++;limits.set(ip,rate);requireControl(rate.count<=(options.requestsPerMinute??120),429,'FOX_CP_RATE_LIMIT');
   const url=new URL(req.url??'/','http://127.0.0.1');requireControl(!url.search,422,'FOX_CP_INPUT');let result:unknown;
   if(req.method==='GET'&&url.pathname==='/health')result={service:'fox-control-plane',profile:'ISOLATED_QA'};
   else{
    const auth=req.headers.authorization;requireControl(typeof auth==='string'&&/^Bearer [^\s]+$/.test(auth),401,'FOX_CP_UNAUTHENTICATED');identity=await verify(auth.slice(7));
    const p=url.pathname.split('/').filter(Boolean),method=req.method;if(p[0]!=='v1')notFound();
    if(method==='GET'&&url.pathname==='/v1/me')result=await service.me(identity);
    else if(method==='GET'&&url.pathname==='/v1/me/tenants')result=await service.tenants(identity);
    else if(method==='POST'&&url.pathname==='/v1/claims')result=await service.submitClaim(identity,await body(req));
    else if(method==='GET'&&p.length===3&&p[1]==='claims')result=await service.claim(identity,p[2]);
    else if(method==='POST'&&p.length===4&&p[1]==='claims'&&p[3]==='review')result=await service.reviewClaim(identity,p[2],await body(req));
    else if(p[1]==='tenants'&&p[2]){
     const t=p[2];
     if(p.length===7&&p[3]==='locations'&&p[5]==='recovery'&&service.recovery&&method==='POST'){
      const l=p[4],action=p[6];if(action==='request')result=await service.recovery.request(identity,t,l,await body(req));
      else if(action==='review')result=await service.recovery.review(identity,t,l,await body(req));
      else if(action==='grant')result=await service.recovery.grant(identity,t,l,await body(req));
      else if(action==='prepare')result=await service.recovery.prepare(identity,t,l,await body(req));
      else if(action==='confirm')result=await service.recovery.confirm(identity,t,l,await body(req));else notFound();
     }
     else if(p.length>=7&&p[3]==='locations'&&p[5]==='provisioning'&&service.provisioning){
      const l=p[4];if(method==='POST'&&p.length===7&&p[6]==='request')result=await service.provisioning.request(identity,t,l,await body(req));
      else if(method==='POST'&&p.length===7&&p[6]==='confirm')result=await service.provisioning.confirm(identity,t,l,await body(req));
      else if(method==='GET'&&p.length===8&&p[6]==='status')result=await service.provisioning.status(identity,t,l,p[7]);else notFound();
     }
     else if(p.length>=7&&p[3]==='locations'&&p[5]==='device'&&service.devices){
      const l=p[4];
      if(method==='POST'&&p.length===7&&p[6]==='challenge')result=await service.devices.challenge(identity,t,l,await body(req));
      else if(method==='POST'&&p.length===7&&p[6]==='enroll')result=await service.devices.complete(identity,t,l,await body(req),'ENROLL');
      else if(method==='POST'&&p.length===7&&p[6]==='renew')result=await service.devices.complete(identity,t,l,await body(req),'RENEW');
      else if(method==='POST'&&p.length===7&&p[6]==='revoke')result=await service.devices.revoke(identity,t,l,await body(req));
      else if(method==='GET'&&p.length===7&&p[6]==='status')result=await service.devices.status(identity,t,l);
      else if(method==='GET'&&p.length===8&&p[6]==='entitlements')result=await service.devices.entitlement(identity,t,l,p[7]);
      else notFound();
     }
     else if(method==='GET'&&p.length===4&&p[3]==='locations')result=await service.locations(identity,t);
     else if(method==='GET'&&p.length===5&&p[3]==='locations')result=await service.locations(identity,t,p[4]);
     else if(method==='POST'&&p.length===4&&p[3]==='locations')result=await service.createLocation(identity,t,await body(req));
     else if(method==='PATCH'&&p.length===5&&p[3]==='locations')result=await service.updateLocation(identity,t,p[4],await body(req));
     else if(method==='GET'&&p.length===4&&p[3]==='memberships')result=await service.memberships(identity,t);
     else if(method==='POST'&&p.length===4&&p[3]==='memberships')result=await service.grantMembership(identity,t,await body(req));
     else if(method==='POST'&&p.length===6&&p[3]==='memberships'&&p[5]==='revoke')result=await service.revokeMembership(identity,t,p[4],await body(req));
     else if(method==='GET'&&p.length===4&&p[3]==='audit')result=await service.audit(identity,t);
     else notFound();
    }else notFound();
   }
   res.writeHead(200,{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(JSON.stringify(result));
  }catch(error){
   const e=error instanceof ControlError?error:new ControlError(503,'FOX_CP_UNAVAILABLE');if(identity&&[403,404].includes(e.status))await service.denied(identity,correlation);
   res.writeHead(e.status,{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff',...(e.status===429?{'retry-after':'60'}:{})});res.end(JSON.stringify({error:e.code,correlationId:correlation}));
  }
 });
 server.requestTimeout=10000;server.headersTimeout=5000;server.keepAliveTimeout=1000;server.maxConnections=32;
 await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(options.port??0,'127.0.0.1',resolve);});const address=server.address();if(!address||typeof address==='string')throw Error('FOX_CP_LISTEN');
 return {url:`http://127.0.0.1:${address.port}`,server,async close(){server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}};
}
