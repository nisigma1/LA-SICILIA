import {createAuthorization} from '../../electron/main/authorization';
import {PERMISSIONS} from '../../electron/main/permissions';
import type {LocalOperationalContext} from '../../electron/main/localOperationalContext';
/** Existing sender/parser unit tests use a main-owned legacy context double.
 * Real integration fixtures instead bind explicit synthetic capabilities to
 * their actual DB/context. This helper is never imported by runtime source. */
export function testAuthority(context?:LocalOperationalContext){
 const ctx=context??{kind:'legacy',profile:'legacy-v6',binding:undefined,assertActive(){}} as LocalOperationalContext;
 const a=createAuthorization(ctx);
 if(ctx.binding)try{a.replace({operatorId:'unit-fixture',locationId:ctx.binding.locationId,permissions:PERMISSIONS,expiresAt:Date.now()+60000});}catch(error){if(!(error instanceof Error)||error.message!=='FOX_CONTEXT_RETIRED')throw error;}
 return a.authorization;
}
