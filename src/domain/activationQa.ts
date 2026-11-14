export type ActivationState='NOT_ENROLLED'|'PENDING'|'ACTIVE'|'VALID_OFFLINE'|'RENEWAL_REQUIRED'|'GRACE'|'EXPIRED'|'SUSPENDED'|'REVOKED'|'RECOVERY_REQUIRED'|'UNTRUSTED_STATE';
export interface ActivationStatus {state:ActivationState;revision:number;generation:number;environment:'ISOLATED_QA';commercialPolicy:'PENDING'}
export interface ActivationQaApi {status():Promise<ActivationStatus>}
export const ACTIVATION_QA_IPC='fox:qa:activation:status' as const;
export const activationQaApi=()=>(window as unknown as {foxActivationQa?:ActivationQaApi}).foxActivationQa;
export function activationPresentation(state:ActivationState):{access:'NORMAL'|'HISTORY'|'BLOCKED';title:string;message:string}{
 if(state==='ACTIVE')return{access:'NORMAL',title:'Pajisja është aktive',message:'Autorizimi i pajisjes është verifikuar.'};
 if(state==='VALID_OFFLINE')return{access:'NORMAL',title:'FOX po punon offline',message:'Po përdoret autorizimi i fundit i verifikuar në këtë pajisje.'};
 if(state==='RENEWAL_REQUIRED')return{access:'NORMAL',title:'Kërkohet rifreskim i autorizimit',message:'Puna lokale vazhdon sipas lejes së firmosur. Lidhe pajisjen me internet për rifreskim.'};
 if(state==='GRACE')return{access:'NORMAL',title:'Autorizimi është në periudhën e lejuar',message:'Puna lokale vazhdon vetëm sipas lejes së firmosur ekzistuese.'};
 if(state==='EXPIRED')return{access:'HISTORY',title:'Autorizimi ka skaduar',message:'Shitje të reja nuk lejohen. Historia dhe backup-i mbeten të disponueshme sipas lejes së firmosur.'};
 if(state==='SUSPENDED')return{access:'HISTORY',title:'Autorizimi është pezulluar',message:'Shitje të reja nuk lejohen. Mund të hapen vetëm të dhënat historike të lejuara.'};
 if(state==='REVOKED')return{access:'BLOCKED',title:'Kjo pajisje është revokuar',message:'Autoriteti i vjetër nuk mund të përdoret. Kërko rikuperim ose zëvendësim të autorizuar.'};
 if(state==='RECOVERY_REQUIRED')return{access:'BLOCKED',title:'Kërkohet rikuperim i pajisjes',message:'Gjendja lokale nuk mund të verifikohet. Të dhënat nuk janë rivendosur ose fshirë.'};
 if(state==='UNTRUSTED_STATE')return{access:'BLOCKED',title:'Gjendja e autorizimit nuk është e besueshme',message:'FOX nuk do të hapë operacionet. Kontakto mbështetjen për verifikim.'};
 if(state==='PENDING')return{access:'BLOCKED',title:'Aktivizimi është në pritje',message:'Po pritet autorizimi i firmosur për këtë lokal dhe pajisje.'};
 return{access:'BLOCKED',title:'Pajisja nuk është aktivizuar',message:'Duhet aktivizim i autorizuar para konfigurimit të restorantit.'};
}
