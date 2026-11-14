import type Database from 'better-sqlite3';

// Future main-process composition contract only. U1 constructs no bindings,
// changes no IPC and grants no authority. A type assertion is not authorization.
declare const identityKind: unique symbol;
type Identity<Kind extends string> = string & {readonly [identityKind]:Kind};
export type BusinessId = Identity<'Business'>;
export type LocationId = Identity<'Location'>;
export type OperationalDatabaseId = Identity<'OperationalDatabase'>;
export type DeviceId = Identity<'Device'>;
export type ServicePositionId = Identity<'ServicePosition'>;

export interface OperationalDatabaseBinding {
  readonly businessId: BusinessId;
  readonly locationId: LocationId;
  readonly databaseId: OperationalDatabaseId;
  readonly deviceId: DeviceId;
  readonly databaseEpoch: number;
}

declare const trustedContext: unique symbol;
// Future code may construct this only after ownership/path/device validation in
// main. Never accept it from IPC or route a DB by renderer-supplied IDs/paths.
export interface TrustedOperationalContext {
  readonly [trustedContext]: true;
  readonly binding: OperationalDatabaseBinding;
  readonly database: Database.Database;
}

// Contract for a later schema, not a repository, DTO endpoint or real position.
// Legacy M/SH/T IDs must remain unchanged when represented by that schema.
export interface FutureServicePositionIdentity {
  readonly id: ServicePositionId;
  readonly locationId: LocationId;
  readonly displayLabel: string;
  readonly lifecycle: 'ACTIVE' | 'ARCHIVED';
  readonly layoutObjectId?: string;
}
