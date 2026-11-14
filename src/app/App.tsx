import { useEffect, useState } from 'react';
import { Tables } from '../pages/Tables';
import { Inventory } from '../pages/Inventory';
import { Reports } from '../pages/Reports';
import { Settings } from '../pages/Settings';
import { formatLocalDateTime } from '../domain/display';
import { Button, Icon } from '../components/ui';
import { PrintNotices } from '../components/PrintNotices';
import { DataState } from '../components/DataState';
import { StaffManagement } from '../components/StaffManagement';
import { Onboarding } from '../components/Onboarding';
import { OrderDraftProvider } from './orderDraft';
import { usePositionContext } from './usePositionContext';
import maleraLogo from '../assets/malera-original.png';
import '../styles/laSicilia.css';

const sections = [
  { id: 'tables', label: 'Tavolinat', component: Tables },
  { id: 'inventory', label: 'Stoku', component: Inventory },
  { id: 'reports', label: 'Raportet', component: Reports },
  { id: 'settings', label: 'Cilësimet', component: Settings },
] as const;
type Section = (typeof sections)[number]['id'] | 'staff' | 'onboarding';
interface StaffSession { id: string; name: string; permissions: readonly string[]; logout(): void }

export function App({ staff }: { staff?: StaffSession } = {}) {
  const context = usePositionContext();
  const laSicilia = context.data && 'variant' in context.data && context.data.variant === 'la-sicilia';
  const has = (permission: string) => !staff || staff.permissions.includes(permission);
  const canAdmin = window.fox.laOffline === true || Boolean(staff && has('settings.manage'));
  const canOnboard = Boolean(window.fox.laOffline !== true && window.fox.onboarding && canAdmin);
  const canManageStaff = Boolean(window.fox.governance && staff && has('staff.read'));
  const [section, setSection] = useState<Section>(canOnboard ? 'onboarding' : 'tables');
  const [now, setNow] = useState(new Date());
  const [date, time] = formatLocalDateTime(now).split(' ');
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);
  if (!context.data) return <main className="content"><DataState error={context.error} retry={context.retry}/></main>;
  const visible = sections.filter(item => {
    if (item.id === 'tables') return true;
    if (item.id === 'reports') return has('reports.financial.read');
    if (item.id === 'inventory') return has(laSicilia ? 'catalog.read' : 'stock.supply');
    return !laSicilia && has('settings.manage');
  });
  const Page = sections.find(item => item.id === section)?.component ?? Tables;
  const onOpen = (destination: 'staff' | 'settings' | 'tables' | 'inventory') => setSection(destination);
  return <OrderDraftProvider><div className={laSicilia ? 'shell la-sicilia' : 'shell'}>
    <aside className="sidebar">
      {laSicilia ? <div className="brand">
        <svg className="la-brand-filter" aria-hidden="true"><defs><filter id="la-brand-lime" colorInterpolationFilters="linearRGB">
          <feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1.12 0 0 -.1" result="letterMask"/>
          <feFlood floodColor="#d9f900"/>
          <feComposite in2="letterMask" operator="in"/>
        </filter></defs></svg>
        <img className="la-brand-mark" src={maleraLogo} alt="MALERA"/>
        <span className="la-brand-credit">POS · Malera Studio</span>
      </div> : <div className="brand"><strong>FOX</strong><span>KAFETERI</span></div>}
      <nav aria-label="Navigimi kryesor">
        {!laSicilia && canOnboard && <button data-nav="onboarding" aria-current={section==='onboarding'?'page':undefined} onClick={()=>setSection('onboarding')}>Konfigurimi</button>}
        {visible.map(item => <button key={item.id} data-nav={item.id} aria-current={section===item.id?'page':undefined} onClick={()=>setSection(item.id)}><Icon name={item.id}/>{item.label}</button>)}
        {!laSicilia && canManageStaff && <button aria-current={section==='staff'?'page':undefined} onClick={()=>setSection('staff')}>Punonjësit</button>}
      </nav>
      {laSicilia ? <div className="local-label"><span className="local-helper">Në këtë pajisje</span><strong>LA SICILIA</strong></div> : <div className="local-label"><span>Lokale</span><span className="local-helper">Të dhënat në këtë pajisje</span></div>}
    </aside>
    <div className="workspace">
      <div className="topbar">
        {laSicilia && section === 'tables' && <div className="la-tables-title"><h1>Tavolinat</h1><p>Pamje e lokalit dhe menaxhimi i porosive.</p></div>}
        {staff && <div className="staff-operator"><span>{staff.name}</span><button onClick={staff.logout}>Ndërro punonjësin / Dil</button></div>}
        {laSicilia && canAdmin && <details className="la-admin">
          <summary>Administrimi</summary>
          <div className="la-admin-actions" onClick={event=>event.currentTarget.parentElement?.removeAttribute('open')}>
            {canOnboard && <Button onClick={()=>setSection('onboarding')}>Konfigurimi fillestar</Button>}
            <Button onClick={()=>setSection('settings')}>Cilësimet e lokalit</Button>
            {canManageStaff && <Button onClick={()=>setSection('staff')}>Punonjësit</Button>}
          </div>
        </details>}
        <time dateTime={now.toISOString()}>{date}<strong>{time}</strong></time>
      </div>
      {!laSicilia && has('receipt.queue') && <PrintNotices/>}
      <main className="content">
        {section==='onboarding' && canOnboard
          ? <Onboarding onDismiss={()=>setSection('tables')} onCompleted={()=>setSection('tables')} onOpen={onOpen}/>
          : section==='staff' && canManageStaff
            ? <StaffManagement actor={staff!} laOffline={window.fox.laOffline===true}/>
            : <Page laSicilia={Boolean(laSicilia)} permissions={staff?.permissions}/>}
      </main>
    </div>
  </div></OrderDraftProvider>;
}
