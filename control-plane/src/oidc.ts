import {createRemoteJWKSet,customFetch,decodeProtectedHeader,jwtVerify} from 'jose';
import {ControlError} from './errors.js';
export interface OidcConfiguration {issuer:string;audience:string;clientIds:readonly string[];isolatedQa?:boolean;cooldownMs?:number}
export interface HumanIdentity {readonly issuer:string;readonly subject:string;readonly freshStepUp:boolean}
export function createOidcVerifier(configuration:OidcConfiguration){
 const issuer=new URL(configuration.issuer),qa=configuration.isolatedQa===true;
 if(issuer.username||issuer.password||issuer.search||issuer.hash||issuer.pathname!=='/'||!configuration.issuer.endsWith('/')||!(issuer.protocol==='https:'||(qa&&issuer.protocol==='http:'&&issuer.hostname==='127.0.0.1'))||!configuration.audience||!configuration.clientIds.length)throw Error('FOX_CP_OIDC_CONFIGURATION');
 const audience=configuration.audience,clients=new Set(configuration.clientIds),trustedIssuer=issuer.href,jwks=new URL('.well-known/jwks.json',issuer);
 const resolve=createRemoteJWKSet(jwks,{timeoutDuration:3000,cacheMaxAge:60000,cooldownDuration:qa?(configuration.cooldownMs??30000):30000,
  [customFetch]:async(url,options)=>{
   if(String(url)!==jwks.href)throw Error('FOX_CP_JWKS_ORIGIN');
   const response=await fetch(url,{...options,redirect:'error'});if(!response.ok)throw Error('FOX_CP_JWKS_FETCH');
   const reader=response.body?.getReader();if(!reader)throw Error('FOX_CP_JWKS_FETCH');let bytes=0;const chunks:Uint8Array[]=[];
   try{while(true){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>65536)throw Error('FOX_CP_JWKS_SIZE');chunks.push(part.value);}}finally{await reader.cancel();}
   return new Response(Buffer.concat(chunks),{status:200,headers:{'content-type':'application/json'}});
  }});
 return async(token:string):Promise<HumanIdentity>=>{
  try{
   if(typeof token!=='string'||token.length>16384)throw Error('token');
   const header=decodeProtectedHeader(token);
   if(header.alg!=='RS256'||header.typ!=='at+jwt'||typeof header.kid!=='string'||header.kid.length>120||Object.keys(header).some(k=>!['alg','typ','kid'].includes(k)))throw Error('header');
   const {payload}=await jwtVerify(token,resolve,{issuer:trustedIssuer,audience,algorithms:['RS256'],typ:'at+jwt',requiredClaims:['iss','sub','aud','exp','iat','jti','client_id'],clockTolerance:0});
   const now=Math.floor(Date.now()/1000);
   if(typeof payload.sub!=='string'||!payload.sub.length||payload.sub.length>255||payload.sub.endsWith('@clients')||payload.gty==='client-credentials'||typeof payload.client_id!=='string'||!clients.has(payload.client_id)||typeof payload.iat!=='number'||!Number.isInteger(payload.iat)||payload.iat>now||typeof payload.exp!=='number'||!Number.isInteger(payload.exp)||payload.exp<=payload.iat||typeof payload.jti!=='string'||!payload.jti.length||payload.jti.length>255||typeof payload.scope!=='string'||!payload.scope.split(' ').includes('fox:control'))throw Error('purpose');
   const assurance=payload['https://fox.example/authentication'];let freshStepUp=false;
   if(assurance&&typeof assurance==='object'&&!Array.isArray(assurance)){
    const a=assurance as Record<string,unknown>;freshStepUp=Array.isArray(a.methods)&&a.methods.includes('mfa')&&typeof a.authenticated_at==='number'&&Number.isInteger(a.authenticated_at)&&a.authenticated_at<=now&&a.authenticated_at>=now-300;
   }
   return Object.freeze({issuer:trustedIssuer,subject:payload.sub,freshStepUp});
  }catch{throw new ControlError(401,'FOX_CP_UNAUTHENTICATED');}
 };
}
