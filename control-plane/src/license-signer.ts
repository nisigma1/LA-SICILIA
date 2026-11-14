import {generateKeyPairSync,sign} from 'node:crypto';
import {canonicalJson,decodeClaims,derToP1363,licenseCheck,publicDeviceKey,type EntitlementClaims} from './license-format.js';
export interface QaSigner {readonly environment:'ISOLATED_QA';readonly kid:string;readonly publicKey:JsonWebKey;signDer(input:Uint8Array):Promise<Uint8Array>}
/** Disposable server-side QA signer. Never imported by the Electron verifier. */
export function createEphemeralQaSigner(options:{environment:'ISOLATED_QA';kid:string}):QaSigner {
 licenseCheck(options.environment==='ISOLATED_QA'&&/^qa-[a-z0-9-]{1,50}$/.test(options.kid),'QA_SIGNER');
 const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),publicKey=publicDeviceKey(pair.publicKey.export({format:'jwk'}));
 return Object.freeze({environment:'ISOLATED_QA' as const,kid:options.kid,publicKey,async signDer(input:Uint8Array){return sign('sha256',input,{key:pair.privateKey,dsaEncoding:'der'});}});
}
export async function signQaEntitlement(value:EntitlementClaims,signer:QaSigner):Promise<string> {
 const claims=decodeClaims(value);licenseCheck(signer.environment==='ISOLATED_QA'&&/^qa-[a-z0-9-]{1,50}$/.test(signer.kid),'QA_SIGNER');
 const header=Buffer.from(canonicalJson({alg:'ES256',kid:signer.kid,typ:'fox-entitlement+jws'})).toString('base64url'),payload=Buffer.from(canonicalJson(claims)).toString('base64url'),input=header+'.'+payload;
 return input+'.'+derToP1363(await signer.signDer(Buffer.from(input))).toString('base64url');
}
