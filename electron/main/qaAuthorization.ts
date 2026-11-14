import type {LocalOperationalContext} from './localOperationalContext';
import type {createAuthorization} from './authorization';
import {allowQaLayoutEdit} from './layoutPermission';
import {PERMISSIONS} from './permissions';
/** Imported only by the non-release main branch. No renderer API or role flag. */
export function authorizeSyntheticQa(context:LocalOperationalContext,authority:ReturnType<typeof createAuthorization>,policy:{release:boolean;packaged:boolean;qaDirectory?:string;explicitQA:boolean}):boolean {
 if(!allowQaLayoutEdit(context,policy))return false;
 // Fixed explicit capability list for synthetic regression only; NOT a
 // commercial OWNER role, credential, or production enrollment mechanism.
 authority.replace({operatorId:'synthetic-regression',locationId:context.binding!.locationId,permissions:PERMISSIONS,expiresAt:Date.now()+60*60*1000});return true;
}
