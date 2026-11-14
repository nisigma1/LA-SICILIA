import {createServer,type Server} from 'node:http';
import {generateKeyPair,exportJWK,SignJWT,type JWTPayload} from 'jose';
export async function issuerFixture(){
 const pair=await generateKeyPair('RS256'),other=await generateKeyPair('RS256');let key=pair,kid='qa-key-1',fetches=0;
 const server:Server=createServer((_req,res)=>{fetches++;void exportJWK(key.publicKey).then(jwk=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({keys:[{...jwk,kid,alg:'RS256',use:'sig'}]}));});});
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const address=server.address();if(!address||typeof address==='string')throw Error('issuer');const issuer=`http://127.0.0.1:${address.port}/`;
 async function token(subject='qa|account-a',claims:JWTPayload={},header:Record<string,unknown>={},signing=key.privateKey){const now=Math.floor(Date.now()/1000);return new SignJWT({scope:'fox:control',client_id:'fox-qa-native',jti:crypto.randomUUID(),'https://fox.example/authentication':{methods:['mfa'],authenticated_at:now},...claims}).setProtectedHeader({alg:'RS256',typ:'at+jwt',kid,...header}).setIssuer(issuer).setAudience('urn:fox:control:qa').setSubject(subject).setIssuedAt(now).setExpirationTime(now+600).sign(signing);}
 return {issuer,audience:'urn:fox:control:qa',token,other,signingKey:()=>key.privateKey,fetches:()=>fetches,rotate(){key=other;kid='qa-key-2';},async close(){server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}};
}
