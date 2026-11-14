export const ONBOARDING_IPC=Object.freeze({status:'fox:onboarding:status',complete:'fox:onboarding:complete'});
export interface OnboardingItem {key:'identity'|'floor'|'categories'|'products'|'staff';label:string;complete:boolean;detail:string}
export interface OnboardingStatus {completed:boolean;ready:boolean;qaOnly:true;items:OnboardingItem[]}
export interface OnboardingApi {status():Promise<OnboardingStatus>;complete(input:{requestId:string}):Promise<{ok:true;data:OnboardingStatus}|{ok:false;message:string}>}
