import {useEffect,useRef,useState} from 'react';
import {Button} from './ui';
import {formatLocalDateTime} from '../domain/display';
import {productReadiness} from '../domain/readiness';
import type {DataDiagnostics,DataActionResult} from '../domain/protection';
export function DataProtectionPanel({laSicilia=false,permissions}:{laSicilia?:boolean;permissions?:readonly string[]}={}){
  const [data,setData]=useState<DataDiagnostics>(),[readiness,setReadiness]=useState<ReturnType<typeof productReadiness>>(),[hasActiveProducts,setHasActiveProducts]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const lock=useRef(false);
  const offline=laSicilia&&window.fox.laOffline===true;
  const canDiagnose=offline||!laSicilia||Boolean(permissions?.includes('diagnostics.read'));
  const canExport=offline||!laSicilia||Boolean(permissions?.includes('diagnostics.export'));
  const canBackup=offline||!laSicilia||Boolean(permissions?.includes('backup.export'));
  const canRestore=offline||!laSicilia||Boolean(permissions?.includes('backup.restore'));
  const backupPortable=offline&&canBackup ? window.fox.data.backupPortable : undefined;
  const refresh=()=>Promise.all([canDiagnose?window.fox.data.diagnostics():undefined,window.fox.products.list()]).then(([diagnostics,products])=>{
    setData(diagnostics);
    const summary=productReadiness(products);
    const activeProducts=products.filter(product=>product.active);
    setHasActiveProducts(activeProducts.length>0);
    const zeroPrices=laSicilia ? activeProducts.filter(product=>product.sellingPriceCents===0).length : 0;
    setReadiness({...summary,missingPrices:summary.missingPrices+zeroPrices,configured:summary.configured&&zeroPrices===0});
  }).catch(()=>setMessage('Gjendja nuk mund të lexohet. Provo përsëri.'));
  useEffect(()=>{void refresh();},[canDiagnose,laSicilia]);
  async function action(operation:()=>Promise<DataActionResult>,restarting=false){if(lock.current)return;lock.current=true;setBusy(true);setMessage('');try{const result=await operation();setMessage(result.message);if(!(restarting&&result.ok))await refresh();}catch{setMessage('Veprimi nuk u konfirmua. Kontrollo gjendjen te Cilësimet para se ta provosh përsëri.');}finally{lock.current=false;setBusy(false);}}
  return <><section className="settings-panel readiness-panel"><h2>Gati për shitje</h2>{readiness&&laSicilia&&!hasActiveProducts
    ? <p role="status">Nuk ka produkte aktive. Shto ose aktivizo produkte me çmime të konfirmuara te Stoku.</p>
    : readiness?<>
    <p role="status"><strong>{readiness.configured?'Gati për fillimin e punës':'Nuk është gati për fillimin e punës'}</strong></p>
    <p>{readiness.configured?'Çmimet dhe stoku janë gati.':'Plotëso këto të dhëna te Stoku për produktet aktive:'}</p>
    <dl className="readiness-counts"><div><dt>Produkte pa çmim</dt><dd>{readiness.missingPrices}</dd></div><div><dt>Stok pa konfiguruar</dt><dd>{readiness.missingStockConfiguration}</dd></div></dl>
    {readiness.outOfStock>0&&<p className="notice">Pa stok: {readiness.outOfStock} produkte. Furnizoji për t'i shitur.</p>}
    <p>Pa kosto: {readiness.missingCosts} · Pa prag stoku: {readiness.missingThresholds}</p><p className="field-helper">Kostoja ndihmon llogaritjen e fitimit; pragu është opsional. Asnjëra nuk bllokon shitjen.</p>
  </>:<p>Gjendja e konfigurimit nuk është ende e disponueshme.</p>}</section>
  {(canBackup||canRestore||canDiagnose||canExport||message)&&<section className="settings-panel data-protection"><h2>Të dhënat</h2>
    {(canBackup||canRestore)&&<p>{offline
      ? 'Kopja lokale .lasiciliabackup rikthehet vetëm me të njëjtin profil të Windows-it në këtë pajisje. Mund ta ruash edhe në USB.'
      : 'Ruaj backup-in dhe skedarin shoqërues në një vend të sigurt, mundësisht në USB.'}</p>}
    {data&&<p>{laSicilia?'Kopja e fundit rezervë':'Backup-i i fundit'}: {data.lastBackup?formatLocalDateTime(data.lastBackup.createdAt):'Nuk është krijuar'}</p>}
    <div className="receipt-settings-actions">
      {canBackup&&<Button disabled={busy} onClick={()=>void action(window.fox.data.backup)}>{offline?'Krijo kopje lokale':laSicilia?'Krijo kopje rezervë':'Krijo backup'}</Button>}
      {canRestore&&<Button variant="secondary" disabled={busy} onClick={()=>void action(window.fox.data.restore,true)}>{offline?'Rikthe kopjen lokale':laSicilia?'Rikthe nga kopja rezervë':'Rikthe nga backup'}</Button>}
    </div>
    {backupPortable&&<section aria-labelledby="portable-backup-title">
      <h3 id="portable-backup-title">Kopje për pajisje tjetër</h3>
      <p>Ruaje arkivin .lasiciliarecovery dhe çelësin .lasiciliakey në vende të sigurta, veçmas nga njëri-tjetri.</p>
      <p>Për rikthim në një profil të zbrazët, hape aplikacionin me opsionin --restore-la-sicilia dhe zgjidhi të dy skedarët.</p>
      <Button variant="secondary" disabled={busy} onClick={()=>void action(backupPortable)}>Krijo kopje për pajisje tjetër</Button>
    </section>}
    {busy&&<p role="status">Duke kryer veprimin…</p>}{message&&<p role="status">{message}</p>}
    {data&&<details className="diagnostics"><summary>Gjendja dhe diagnostika</summary><p>Të dhënat: Në rregull · {laSicilia?'LA SICILIA':'FOX'} {data.version}</p>
      <dl><dt>Versioni i të dhënave</dt><dd>{data.schemaVersion}</dd><dt>Pajisja</dt><dd>{data.platform} / {data.architecture}</dd><dt>Nënshkrimi i aplikacionit</dt><dd>{data.signing==='SIGNED'?'I nënshkruar':'Në pritje të nënshkrimit'}</dd><dt>Vendndodhja e të dhënave</dt><dd>Në këtë pajisje</dd></dl>
      {canExport&&<Button disabled={busy} onClick={()=>void action(window.fox.data.copyDiagnostics)}>Kopjo diagnostikën</Button>}
    </details>}
    {laSicilia&&canExport&&!canDiagnose&&<Button disabled={busy} onClick={()=>void action(window.fox.data.copyDiagnostics)}>Kopjo diagnostikën</Button>}
  </section>}</>;
}
