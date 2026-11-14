/** Schema11 normalization contract. Never change without a versioned migration. */
export function categoryKeyV1(value:unknown):string|null {
 if(typeof value!=='string'||/[\p{Cc}\p{Cf}\p{Cs}\uFFFD]/u.test(value))return null;
 const key=value.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase().normalize('NFC');
 return key||null;
}
export function categoryName(value:unknown):string|null {
 if(typeof value!=='string'||!categoryKeyV1(value))return null;
 const name=value.normalize('NFC').trim().replace(/\s+/gu,' ');
 return name.length<=80&&categoryKeyV1(name)?name:null;
}
export interface ManagedCategory {id:string;name:string;sortOrder:number;active:boolean;revision:number}
export type CategoryChange = {requestId:string;action:'CREATE';name:string}|{requestId:string;action:'RENAME';id:string;expectedRevision:number;name:string}|{requestId:string;action:'STATUS';id:string;expectedRevision:number;active:boolean};
