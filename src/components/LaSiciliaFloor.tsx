import type { CSSProperties } from 'react';
import approvedFloor from '../assets/la-approved-floor-4k.jpg';
import { useData } from '../app/useData';
import { TABLE_STATUS_LABELS } from '../domain/definitions';
import { formatMoney } from '../domain/money';
import type { TableSummary } from '../domain/types';
import { laSiciliaPositionLabel } from '../presentation/positionLabels';
import { DataState } from './DataState';
import { Button } from './ui';

const load = () => {
  if (!window.fox.layout) throw Error('Planimetria nuk është e disponueshme.');
  return window.fox.layout.read();
};

// Hit areas follow the table tops in the approved 1110 × 1044 map artwork.
const tableBounds: Record<string, readonly [number, number, number, number]> = {
  J1: [314, 43, 139, 61], J2: [691, 43, 137, 61],
  B1: [762, 156, 137, 51], B2: [762, 240, 137, 52],
  B3: [762, 326, 137, 52], B4: [762, 414, 137, 52],
  B6: [733, 523, 167, 64], B7: [733, 612, 167, 64], B8: [733, 704, 167, 65],
  J3: [103, 868, 130, 63], J4: [352, 868, 138, 63],
  J5: [618, 868, 138, 63], J6: [875, 868, 135, 63],
};

export function LaSiciliaFloor({ tables, selected, disabled, onSelect }: {
  tables: TableSummary[];
  selected?: string;
  disabled: boolean;
  onSelect(id: string, source: HTMLButtonElement): void;
}) {
  const state = useData(load);
  const layout = state.data;
  if (!layout) return <DataState error={state.error} retry={state.retry}/>;
  if (!layout.available) return <p>Planimetria nuk është e disponueshme.</p>;
  const area = layout.areas.find(item => item.lifecycle === 'ACTIVE');
  const entries = layout.tables.filter(item => item.areaId === area?.id && item.lifecycle === 'ACTIVE' && item.geometry);
  if (!entries.length) return <p>Nuk ka tavolina të konfiguruara.</p>;

  return <section className="la-floor" data-dynamic-positions aria-label="Planimetria e LA SICILIA-s">
    <div className="la-floor-frame"><div className="la-floor-canvas">
      <img src={approvedFloor} alt="" draggable={false} className="la-floor-art"/>
      {entries.map(item => {
        const table = tables.find(entry => entry.id === item.id);
        const status = table?.status;
        const stateLabel = status ? TABLE_STATUS_LABELS[status] : 'Statusi i panjohur';
        const label = laSiciliaPositionLabel(item.displayLabel);
        const bounds = tableBounds[label];
        const geometry = item.geometry!;
        const style: CSSProperties = bounds ? {
          left: `${bounds[0] / 1110 * 100}%`,
          top: `${bounds[1] / 1044 * 100}%`,
          width: `${bounds[2] / 1110 * 100}%`,
          height: `${bounds[3] / 1044 * 100}%`,
        } : {
          left: `${geometry.x / (area?.canvasWidth ?? 500) * 100}%`,
          top: `${geometry.y / (area?.canvasHeight ?? 750) * 100}%`,
          transform: 'translate(-50%, -50%)',
        };
        return <Button key={item.id} className={bounds ? 'la-photo-table' : 'la-photo-table la-photo-table-extra'}
          style={style} disabled={disabled || !table?.enabled || !status}
          data-position-id={item.id} data-table-code={table?.code ?? item.displayLabel} data-status={status ?? 'UNKNOWN'}
          aria-label={`${label}, ${stateLabel}`} aria-pressed={selected === item.id}
          onClick={event => onSelect(item.id, event.currentTarget)}>
          <strong className="la-table-name">{label}</strong>
          {status !== 'FREE' && <small className="la-table-state">{stateLabel}{table?.activeOrderTotalCents != null && ` · ${formatMoney(table.activeOrderTotalCents)}`}</small>}
        </Button>;
      })}
    </div></div>
  </section>;
}
