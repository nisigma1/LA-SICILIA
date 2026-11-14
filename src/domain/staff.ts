export const STAFF_IPC={status:'fox:staff:status',list:'fox:staff:list',login:'fox:staff:login',logout:'fox:staff:logout'} as const;
export interface StaffStatus {state:string;viewId:string;staff:{id:string;name:string;permissions:readonly string[]}|null}
export interface StaffApi {status():Promise<StaffStatus>;list():Promise<{id:string;name:string}[]>;login(input:{staffId:string;pin:string}):Promise<{ok:boolean;code?:string;retryAfterMs?:number}>;logout():Promise<void>}
