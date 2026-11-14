import { useRef, useState } from 'react';
import type { MenuImportRequest } from '../types/api';
import { Button, SidePanel } from './ui';

const uuidV4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
function parseMenu(contents: string): MenuImportRequest {
  const value: unknown = JSON.parse(contents.replace(/^\uFEFF/, ''));
  if (!value || typeof value !== 'object' || !('requestId' in value) || typeof value.requestId !== 'string'
    || !uuidV4.test(value.requestId) || !('items' in value) || !Array.isArray(value.items) || value.items.length < 1
    || value.items.length > 100) throw Error('Formati i menysë nuk është i vlefshëm.');
  const items = value.items.map((item: unknown) => {
    if (!item || typeof item !== 'object' || !('name' in item) || typeof item.name !== 'string'
      || !item.name.trim() || item.name.length > 200 || !('categoryId' in item) || typeof item.categoryId !== 'string'
      || !item.categoryId.trim() || item.categoryId.length > 60 || !('sellingPriceCents' in item)) throw Error('Një artikull ka të dhëna të pavlefshme.');
    const price = item.sellingPriceCents;
    if (price !== null && (typeof price !== 'number' || !Number.isSafeInteger(price) || price < 1)) throw Error('Çmimi duhet të jetë në cent ose të lihet i pakonfirmuar.');
    return { name: item.name, categoryId: item.categoryId, sellingPriceCents: price };
  });
  return { requestId: value.requestId, items };
}

export function MenuImport({ onClose, onImported }: { onClose(): void; onImported(count: number): void }) {
  const [input, setInput] = useState<MenuImportRequest>();
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);
  const fileEpoch = useRef(0);
  async function read(file?: File) {
    const epoch = ++fileEpoch.current;
    setInput(undefined); setError('');
    if (!file) { setReading(false); return; }
    setReading(true);
    try {
      if (file.size > 262_144) throw Error('Skedari duhet të jetë deri në 256 KB.');
      const menu = parseMenu(await file.text());
      if (epoch === fileEpoch.current) setInput(menu);
    } catch (failure) {
      if (epoch === fileEpoch.current) setError(failure instanceof SyntaxError ? 'Skedari duhet të jetë në formatin JSON.' : failure instanceof Error ? failure.message : 'Skedari nuk mund të lexohet.');
    } finally {
      if (epoch === fileEpoch.current) setReading(false);
    }
  }
  async function submit() {
    const save = window.fox.products.importMenu;
    if (!save || !input || saveLock.current) return;
    saveLock.current = true;
    setSaving(true); setError('');
    try {
      const result = await save(input);
      if (result.ok) onImported(result.data.count);
      else setError(result.errors.form ?? Object.values(result.errors)[0] ?? result.message);
    } catch {
      setError('Importi nuk u konfirmua. Provo përsëri me të njëjtin skedar.');
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  }
  return <SidePanel title="Importo menynë" subtitle="" busy={saving} onClose={onClose} footer={<>
    <Button disabled={saving} onClick={onClose}>Anulo</Button>
    <Button variant="primary" disabled={!input || reading || saving} onClick={()=>void submit()}>{saving?'Duke importuar…':'Importo'}</Button>
  </>}>
    <p>Importo listën JSON të verifikuar për këtë lokal. Artikujt e rinj mbeten joaktivë deri në konfigurimin e stokut.</p>
    <label className="field" htmlFor="menu-import-file">Skedari i menysë</label>
    <input id="menu-import-file" data-initial-focus type="file" accept=".json,application/json" disabled={saving} onChange={event=>void read(event.target.files?.[0])}/>
    {reading && <p role="status">Duke lexuar skedarin…</p>}
    {input && <p role="status">{input.items.length} artikuj · {input.items.filter(item=>item.sellingPriceCents===null).length} pa çmim</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
  </SidePanel>;
}
