import {randomBytes,scrypt,timingSafeEqual} from 'node:crypto';

/** Provisional QA policy, not commercial ownership or recovery authentication. */
export function validQaPin(value:unknown):value is string {
 if(typeof value!=='string'||!/^\d{6,8}$/.test(value))return false;
 if(/^(\d)\1+$/.test(value)||/^(\d{2})\1+$/.test(value)||/^(\d{3})\1+$/.test(value)||['112233','000111','111222','123321','123123','696969'].includes(value))return false;
 return !'01234567890123456789'.includes(value)&&!'98765432109876543210'.includes(value);
}
const parameters=Object.freeze({N:131072,r:8,p:1,keyLength:32});
export interface PinVerifier {
 readonly version:1;readonly algorithm:'scrypt';
 readonly parameters:typeof parameters;readonly salt:string;readonly verifier:string;
}
/** Private main-side storage contract validation; never an IPC projection. */
export function validatePinVerifier(value:unknown):PinVerifier {return parse(value);}
function parse(input:unknown):PinVerifier {
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('FOX_CREDENTIAL_INVALID');
 const r=input as Record<string,unknown>,p=r.parameters as Record<string,unknown>|undefined;
 if(Object.keys(r).sort().join(',')!=='algorithm,parameters,salt,verifier,version'||r.version!==1||r.algorithm!=='scrypt'||!p||typeof p!=='object'||Object.keys(p).sort().join(',')!=='N,keyLength,p,r'||p.N!==parameters.N||p.r!==parameters.r||p.p!==parameters.p||p.keyLength!==parameters.keyLength||typeof r.salt!=='string'||!/^[a-f0-9]{32}$/.test(r.salt)||typeof r.verifier!=='string'||!/^[a-f0-9]{64}$/.test(r.verifier))throw Error('FOX_CREDENTIAL_INVALID');
 return {version:1,algorithm:'scrypt',parameters,salt:r.salt,verifier:r.verifier};
}
function derive(pin:string,salt:string):Promise<Buffer>{
 return new Promise((resolve,reject)=>scrypt(pin,Buffer.from(salt,'hex'),parameters.keyLength,{N:parameters.N,r:parameters.r,p:parameters.p,maxmem:160*1024*1024},(error,key)=>error?reject(Error('FOX_CREDENTIAL_UNAVAILABLE')):resolve(key)));
}
export async function enrollPin(pin:unknown):Promise<PinVerifier>{
 if(!validQaPin(pin))throw Error('FOX_PIN_POLICY');
 return createVerifier(pin);
}
export async function enrollShiftPin(pin:string):Promise<PinVerifier>{
 if(!/^\d{4}$/.test(pin))throw Error('FOX_PIN_POLICY');
 return createVerifier(pin);
}
async function createVerifier(pin:string):Promise<PinVerifier>{
 const salt=randomBytes(16).toString('hex'),key=await derive(pin,salt);
 try{return Object.freeze({version:1,algorithm:'scrypt',parameters,salt,verifier:key.toString('hex')});}finally{key.fill(0);}
}
export async function verifyPin(pin:unknown,input:unknown,localShift=false):Promise<boolean>{
 const record=parse(input);
 if(typeof pin!=='string'||!(localShift?/^\d{4}$/:/^\d{6,8}$/).test(pin))return false;
 const key=await derive(pin,record.salt),expected=Buffer.from(record.verifier,'hex');
 try{return timingSafeEqual(key,expected);}finally{key.fill(0);expected.fill(0);}
}
