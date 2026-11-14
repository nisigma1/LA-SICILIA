export interface QaOnboardingStatus {state:string;businessName:string;locationName:string;errorCode?:string;busy:boolean;qa:true}
export interface QaOnboardingApi {status():Promise<QaOnboardingStatus>;setup(input:{name:string;pin:string;confirmPin:string}):Promise<{ok:boolean}>;resume():Promise<{ok:boolean}>;openLogin():Promise<void>}
export const provisioningQaApi=()=>(window as unknown as {foxProvisioningQa?:QaOnboardingApi}).foxProvisioningQa;
/** Safe operator messages; never render raw backend exceptions or credentials. */
export function provisioningNotice(status?:QaOnboardingStatus):string {
 const code=status?.errorCode??'';
 if(!code)return '';
 if(code.includes('PIN_POLICY'))return 'Zgjidh një PIN me 6–8 shifra, pa vargje ose shifra të përsëritura.';
 if(code.includes('PIN_CONFIRM'))return 'PIN-et duhet të jenë të njëjta.';
 if(code.includes('EXPIRED')||code.includes('TIME'))return 'Leja fillestare ka skaduar. Kërko një aktivizim të ri të autorizuar.';
 if(code.includes('HTTP_401')||code.includes('HTTP_403')||code.includes('HTTP_404'))return 'Llogaria nuk ka leje për këtë lokal. Kontrollo autorizimin me mbështetjen.';
 if(code.includes('HTTP_409'))return 'Aktivizimi i lokalit ka ndryshuar ose është kryer më parë. Kontakto mbështetjen.';
 if(code.includes('KEY_UNAVAILABLE'))return 'Çelësi i pajisjes nuk mund të hapet. Mos krijo profil tjetër; kontakto mbështetjen.';
 if(/BINDING|DEVICE|SIGNATURE|TAMPER|ROLLBACK|SCHEMA|INTEGRITY|RECOVERY_REQUIRED|ENOENT/.test(code))return 'Profili nuk mund të verifikohet. Të dhënat nuk u rivendosën. Kontakto mbështetjen.';
 if(/fetch|HTTP_503|network|ECONN/i.test(code))return 'Aktivizimi kërkon internet. Kontrollo lidhjen dhe vazhdo konfigurimin.';
 return 'Konfigurimi u ndërpre. Vazhdo për të kontrolluar të njëjtin aktivizim.';
}
