import type Database from 'better-sqlite3';
import type {BusinessId,LocationId,OperationalDatabaseBinding,TrustedOperationalContext} from '../electron/main/operationalContext';

// Compile-time negative proofs, included by tsc; never executed/provisioned.
export function checkContextTypes(business:BusinessId,location:LocationId,binding:OperationalDatabaseBinding,database:Database.Database) {
  // @ts-expect-error A display string is not a verified business identity.
  const raw:BusinessId='renderer-input';
  // @ts-expect-error Location and business identities must not be interchangeable.
  const wrong:BusinessId=location;
  // @ts-expect-error Public fields alone cannot manufacture a trusted context.
  const untrusted:TrustedOperationalContext={binding,database};
  // @ts-expect-error Existing trusted binding is read-only.
  binding.businessId=business;
  return [raw,wrong,untrusted];
}
