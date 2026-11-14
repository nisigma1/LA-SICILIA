import {afterEach,beforeEach,describe,it,expect} from 'vitest';
import {issuerFixture} from './support/issuer.js';
import {createOidcVerifier} from '../src/oidc.js';
describe('U5-B real JWT/JWKS verification',()=>{
 let issuer:Awaited<ReturnType<typeof issuerFixture>>,verify:ReturnType<typeof createOidcVerifier>;
 beforeEach(async()=>{issuer=await issuerFixture();verify=createOidcVerifier({issuer:issuer.issuer,audience:issuer.audience,clientIds:['fox-qa-native'],isolatedQa:true,cooldownMs:0});});afterEach(async()=>issuer.close());
 it('accepts a signed human API access token and preserves issuer/subject',async()=>{const p=await verify(await issuer.token());expect(p.subject).toBe('qa|account-a');expect(p.issuer).toBe(issuer.issuer);expect(p.freshStepUp).toBe(true);});
 const attacks:[string,Record<string,unknown>,Record<string,unknown>][]=[
  ['wrong issuer',{iss:'https://evil.invalid/'},{}],['wrong audience',{aud:'desktop-client'},{}],['expired',{exp:1},{}],['future not-before',{nbf:4102444800},{}],['missing expiry',{exp:null},{}],['missing subject',{sub:null},{}],['unknown key',{}, {kid:'untrusted'}],['ID token',{}, {typ:'JWT'}],['unsupported type',{}, {typ:'fox-license+jws'}],['client credentials',{sub:'automation@clients',gty:'client-credentials'},{}],['unapproved client',{client_id:'evil-client'},{}],['unscoped',{scope:'openid email'},{}],['attacker JWKS',{}, {jku:'https://evil.invalid/jwks'}],['embedded attacker JWK',{}, {jwk:{kty:'RSA'}}]
 ];
 for(const [name,claims,header] of attacks)it(`rejects ${name}`,async()=>{const good=await issuer.token();const {SignJWT,decodeJwt}=await import('jose');const data={...decodeJwt(good),...claims};const token=await new SignJWT(data).setProtectedHeader({alg:'RS256',typ:'at+jwt',kid:'qa-key-1',...header}).sign(issuer.signingKey());await expect(verify(token)).rejects.toThrow();});
 it('rejects invalid signature against known kid',async()=>{await expect(verify(await issuer.token('qa|a',{}, {},issuer.other.privateKey))).rejects.toThrow();});
 it('rejects a cryptographically valid HS256 token instead of confusing the public key with an HMAC secret',async()=>{const {SignJWT,decodeJwt}=await import('jose');const data=decodeJwt(await issuer.token());const token=await new SignJWT(data).setProtectedHeader({alg:'HS256',typ:'at+jwt',kid:'qa-key-1'}).sign(new TextEncoder().encode('isolated-qa-only-not-a-live-secret'));await expect(verify(token)).rejects.toThrow();});
 it.each(['','not-a-jwt','eyJhbGciOiJub25lIn0.e30.','a'.repeat(20000)])('rejects malformed/unsigned input %#',async(token)=>{await expect(verify(token)).rejects.toThrow();});
 it('rotates keys through the fixed trusted JWKS endpoint',async()=>{await verify(await issuer.token());issuer.rotate();await verify(await issuer.token());expect(issuer.fetches()).toBe(2);});
 it('does not accept stale or missing authentication assurance as step-up',async()=>{const p=await verify(await issuer.token('qa|a',{'https://fox.example/authentication':{methods:['pwd'],authenticated_at:1}}));expect(p.freshStepUp).toBe(false);});
 it('rejects HTTP issuer outside explicit isolated QA configuration',()=>{expect(()=>createOidcVerifier({issuer:issuer.issuer,audience:issuer.audience,clientIds:['fox-qa-native']})).toThrow();});
});
