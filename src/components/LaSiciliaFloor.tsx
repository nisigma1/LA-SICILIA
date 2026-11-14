import type { CSSProperties } from 'react';
import { useData } from '../app/useData';
import { TABLE_STATUS_LABELS } from '../domain/definitions';
import type { TableSummary } from '../domain/types';
import { DataState } from './DataState';
import { formatMoney } from '../domain/money';
import { Button } from './ui';

const load = () => {
  if (!window.fox.layout) throw Error('Planimetria nuk është e disponueshme.');
  return window.fox.layout.read();
};

const sofaChairs = [[-57,-29],[-57,29],[1,60]] as const;
const fourChairs = [[-57,0],[57,0],[0,-64],[0,64]] as const;
// The approved map shows outdoor chair backs. These do not describe capacity.
const terraceChairBacks = [[-24,-59],[24,-59],[-24,59],[24,59]] as const;
const planWidth = 500;
const planHeight = 750;

function TablePlant({ className }: { className: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={`la-table-plant ${className}`}>
    <use href="#la-table-plant-art"/>
  </svg>;
}

function FloorDecoration() {
  return <svg aria-hidden="true" viewBox="0 0 500 750" className="la-floor-art">
    <defs>
      <pattern id="la-pavers" width="44" height="32" patternUnits="userSpaceOnUse">
        <rect width="44" height="32" fill="#141312"/>
        <path d="M1 1h42v14H1z" fill="#24211d"/>
        <path d="M0 17h21v14H0zm23 0h21v14H23z" fill="#1b1917"/>
        <path d="M1 1h42M0 17h21m2 0h21" stroke="#73614a" strokeOpacity=".27"/>
      </pattern>
      <linearGradient id="la-floor" x2="100%" y2="100%">
        <stop stopColor="#141417"/><stop offset=".42" stopColor="#1c1c1e"/><stop offset=".7" stopColor="#1b1b1e"/><stop offset="1" stopColor="#101013"/>
      </linearGradient>
      <radialGradient id="la-floor-bounce">
        <stop stopColor="#d4a46d" stopOpacity=".22"/><stop offset=".58" stopColor="#be8c58" stopOpacity=".09"/><stop offset="1" stopColor="#ae6e38" stopOpacity="0"/>
      </radialGradient>
      <filter id="la-stone-grain" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency=".13 .23" numOctaves="3" seed="17"/>
        <feColorMatrix type="saturate" values="0"/>
      </filter>
      <filter id="la-vein-shape" x="-.05" y="-.05" width="1.1" height="1.1">
        <feTurbulence type="fractalNoise" baseFrequency=".065" numOctaves="3" seed="11" result="noise"/>
        <feDisplacementMap in="SourceGraphic" in2="noise" scale="7" xChannelSelector="R" yChannelSelector="G"/>
      </filter>
      <linearGradient id="la-sofa" x2="100%" y2="0%">
        <stop stopColor="#111b0d"/><stop offset=".13" stopColor="#4f6029"/><stop offset=".31" stopColor="#334620"/><stop offset=".71" stopColor="#233516"/><stop offset="1" stopColor="#0d160a"/>
      </linearGradient>
      <radialGradient id="la-sofa-sheen" cx=".38" cy=".17" r=".83">
        <stop stopColor="#c1b459" stopOpacity=".33"/><stop offset=".34" stopColor="#697435" stopOpacity=".05"/>
        <stop offset=".81" stopColor="#0c150a" stopOpacity=".32"/><stop offset="1" stopColor="#080e07" stopOpacity=".78"/>
      </radialGradient>
      <linearGradient id="la-cushion" x2="100%" y2="100%">
        <stop stopColor="#aa7b4c"/><stop offset=".42" stopColor="#f7d7a0"/><stop offset=".76" stopColor="#d9ad76"/><stop offset="1" stopColor="#7a502e"/>
      </linearGradient>
      <pattern id="la-upholstery" width="2.8" height="2.4" patternUnits="userSpaceOnUse">
        <path d="M0 .5h2.8M.7 0v2.4" stroke="#fff0be" strokeOpacity=".14" strokeWidth=".45"/>
        <path d="M0 1.8h2.8M2 0v2.4" stroke="#040704" strokeOpacity=".4" strokeWidth=".45"/>
      </pattern>
      <linearGradient id="la-frame-metal" x2="100%" y2="100%">
        <stop stopColor="#928677"/><stop offset=".22" stopColor="#383432"/><stop offset=".62" stopColor="#201d1a"/><stop offset="1" stopColor="#9a8062"/>
      </linearGradient>
      <linearGradient id="la-glass" x2="0%" y2="100%">
        <stop stopColor="#c8cabc"/><stop offset=".18" stopColor="#718579"/><stop offset=".35" stopColor="#41534a"/><stop offset=".76" stopColor="#24342d"/><stop offset="1" stopColor="#6b7e73"/>
      </linearGradient>
      <linearGradient id="la-entry-reflection">
        <stop stopColor="#df8032" stopOpacity="0"/><stop offset=".52" stopColor="#ffc175" stopOpacity=".85"/><stop offset="1" stopColor="#df8032" stopOpacity="0"/>
      </linearGradient>
      <radialGradient id="la-amber">
        <stop stopColor="#ffe0a2" stopOpacity=".92"/><stop offset=".22" stopColor="#ffab4a" stopOpacity=".64"/><stop offset=".57" stopColor="#d87624" stopOpacity=".25"/><stop offset="1" stopColor="#b74c12" stopOpacity="0"/>
      </radialGradient>
      <linearGradient id="la-lamp-core">
        <stop stopColor="#dc893c"/><stop offset=".28" stopColor="#fff0c4"/><stop offset=".72" stopColor="#ffe6a6"/><stop offset="1" stopColor="#d88632"/>
      </linearGradient>
      <linearGradient id="la-wall-light" x2="0%" y2="100%">
        <stop stopColor="#db8c43" stopOpacity="0"/>
        <stop offset=".32" stopColor="#ffe5b2" stopOpacity=".72"/>
        <stop offset=".56" stopColor="#fff0cb"/>
        <stop offset=".78" stopColor="#ffb15e" stopOpacity=".65"/>
        <stop offset="1" stopColor="#d17a36" stopOpacity="0"/>
      </linearGradient>
      <linearGradient id="la-room-trim" x2="0%" y2="100%">
        <stop stopColor="#fff2cb"/><stop offset=".13" stopColor="#ffbf6d"/>
        <stop offset=".55" stopColor="#ef9b4f"/><stop offset=".88" stopColor="#ffb65d"/>
        <stop offset="1" stopColor="#fff1b8"/>
      </linearGradient>
      <radialGradient id="la-room-surface">
        <stop stopColor="#1c1a15"/><stop offset=".68" stopColor="#11110f"/><stop offset="1" stopColor="#090908"/>
      </radialGradient>
      <linearGradient id="la-leaf" gradientUnits="userSpaceOnUse" x1="-7" y1="-9" x2="6" y2="-13">
        <stop stopColor="#263512"/><stop offset=".37" stopColor="#78952d"/><stop offset=".51" stopColor="#bed156"/>
        <stop offset=".59" stopColor="#536c21"/><stop offset="1" stopColor="#1c2e10"/>
      </linearGradient>
      <radialGradient id="la-plant-shadow">
        <stop stopColor="#050704" stopOpacity=".87"/><stop offset=".55" stopColor="#060803" stopOpacity=".67"/>
        <stop offset="1" stopColor="#060803" stopOpacity="0"/>
      </radialGradient>
      <linearGradient id="la-plant-pot" x2="78%" y2="100%">
        <stop stopColor="#c29751"/><stop offset=".39" stopColor="#7d4a22"/><stop offset="1" stopColor="#281609"/>
      </linearGradient>
      <g id="la-plant">
        <ellipse cx="3" cy="7" rx="23" ry="17" fill="url(#la-plant-shadow)"/>
        {[3,49,93,142,187,229,271,319].map((angle, index) => <path key={angle}
          transform={`rotate(${angle}) scale(${.69 + ((index * 7) % 8) * .045} ${.77 + ((index * 3) % 7) * .05})`}
          d="M0 2Q-12-8 0-23Q9-11 0 2Z" fill="url(#la-leaf)" stroke="#4e661f" strokeWidth=".55"/>)}
        <path d="M-5 1Q-5-5 2-6Q7-3 5 2Q1 5-5 1Z" fill="#6e8830"/>
        <circle cx="-1" cy="-1" r="1.8" fill="#bcc34d"/>
      </g>
      <g id="la-table-plant-art">
        <ellipse cx="14" cy="16" rx="9" ry="7" fill="url(#la-plant-shadow)"/>
        <ellipse cx="11.5" cy="13" rx="6.5" ry="6" fill="url(#la-plant-pot)"/>
        <use href="#la-plant" transform="translate(11 10) scale(.32)"/>
      </g>
      <filter id="la-room-glow" x="-.2" y="-.2" width="1.4" height="1.4"><feGaussianBlur stdDeviation="4"/></filter>
      <filter id="la-furniture-shadow" x="-.3" y="-.1" width="1.6" height="1.2">
        <feDropShadow dx="-3" dy="5" stdDeviation="5" floodColor="#000" floodOpacity=".8"/>
      </filter>
    </defs>
    <rect width="500" height="750" fill="url(#la-pavers)"/>
    <rect y="80" width="500" height="530" fill="url(#la-floor)"/>
    <g fill="url(#la-floor-bounce)">
      <ellipse cx="74" cy="194" rx="128" ry="120"/>
      <ellipse cx="448" cy="240" rx="112" ry="192"/>
      <ellipse cx="409" cy="509" rx="136" ry="138"/>
      <ellipse cx="244" cy="676" rx="205" ry="71"/>
    </g>
    <rect width="500" height="750" filter="url(#la-stone-grain)" opacity=".18" style={{mixBlendMode:'soft-light'}}/>
    <g fill="none" filter="url(#la-vein-shape)">
      <path d="M144 584l37-48 23-19 21-37 34-27 25-40 40-32m-120 136-8-33 23-29m-34-66 17-27 27-12 31-46 34-24 10-30 24-33 37-36m-137 170 6-21 22-22m-69-10 34-43 26-24 19-33 43-34m-97-3 30-28 16-23 30-24 19-30 27-26" stroke="#b8a99b" opacity=".15" strokeWidth=".75"/>
      <path d="m151 581 35-41 21-17 25-36 29-22 34-46m-88-42 28-20 29-45 28-22 22-46 31-38m-168 79 23-32 25-21 29-39 37-33m-71 393 23-15 18-25 32-27 28-46" stroke="#c9b9a7" opacity=".09" strokeWidth=".6"/>
    </g>
    <path d="M8 6H492V744H8Z" fill="none" stroke="#060504" strokeWidth="12"/>
    <path d="M8 6H492V744H8Z" fill="none" stroke="url(#la-frame-metal)" strokeWidth="7"/>
    <g fill="url(#la-room-surface)">
      <rect x="32" y="103" width="134" height="184" rx="21"/>
      <rect x="22" y="300" width="138" height="86" stroke="#b8a891" strokeWidth="5"/>
      <rect x="32" y="402" width="135" height="166" rx="21"/>
    </g>
    {[{x:32,y:103,width:134,height:184},{x:32,y:402,width:135,height:166}].map(room => {
      return <g key={room.y} fill="none">
        <rect {...room} rx="21" stroke="#f7963e" strokeWidth="4" opacity=".64" filter="url(#la-room-glow)"/>
        <rect x={room.x + 18} y={room.y + room.height - 4} width={room.width - 36} height="8" rx="4"
          fill="#ff9b35" opacity=".86" filter="url(#la-room-glow)"/>
        <rect {...room} rx="21" stroke="url(#la-room-trim)" strokeWidth="1.9"/>
      </g>;
    })}
    <g stroke="#f4eee4" strokeWidth="2" fill="none" strokeLinecap="round">
      <path d="M160 323h32a32 32 0 0 1-32 32" stroke="#b8a891"/>
    </g>
    <g filter="url(#la-furniture-shadow)">
      <rect x="417" y="94" width="56" height="252" rx="9" fill="#243312" stroke="#737b45" strokeWidth="1.6"/>
      {[98,159,220,281].map((y,index) => <g key={y}>
        <rect x="419" y={y} width="42" height="60" rx="7" fill="url(#la-sofa)" stroke="#16200e"/>
        <rect x="420" y={y+1} width="40" height="58" rx="6" fill="url(#la-sofa-sheen)" opacity={index%2?.7:1}/>
        <rect x="421" y={y+3} width="38" height="54" rx="6" fill="url(#la-upholstery)" opacity=".54"/>
        <path d={`M422 ${y+9}v42q0 5 5 5h27`} fill="none" stroke="#a39858" strokeOpacity={index%2?.23:.37}/>
        <rect x="423" y={y+4} width="34" height="51" rx="5" fill="none" stroke="#b7ab72" strokeWidth=".55" strokeOpacity=".44" strokeDasharray="1 1.55"/>
        <path d={`M426 ${y+2}h28q4 0 5 4M425 ${y+57}h30`} fill="none" stroke="#080e06" strokeOpacity=".62"/>
      </g>)}
      <rect x="461" y="99" width="9" height="241" rx="4" fill="url(#la-sofa)" stroke="#2d3b18"/>
      {[116,234,296].map(y => <g key={y}>
        <path d={`M431 ${y}q12 4 24 0q-3 15 0 31q-12-4-24 0q3-16 0-31Z`} fill="url(#la-cushion)" stroke="#62401f"/>
        <path d={`M433 ${y+2}q10 4 20 0q-3 13 0 27q-10-4-20 0q3-14 0-27Z`} fill="url(#la-upholstery)" stroke="#ffe1a9" strokeOpacity=".4" strokeWidth=".55"/>
      </g>)}
    </g>
    <path d="M320 355H484" stroke="#0b0a08" strokeWidth="12"/>
    <path d="M320 351H484" stroke="#d4c5a9" strokeWidth="6"/>
    <path d="M320 349H484" stroke="#fff1d7" strokeWidth="1.5"/>
    {[80,610].map(y => <g key={y} fill="url(#la-glass)" stroke="#98a597" strokeWidth="1.5">
      <path d={`M0 ${y-8}H212v16H0zm288 0H500v16H288z`}/>
      <path d={`M8 ${y-5}h196m92 0h196`} stroke="#e5dfba" strokeWidth=".8" strokeOpacity=".7"/>
      <path d={`M8 ${y+6}h196m92 0h196`} stroke="#070e0b" strokeWidth="2"/>
      {[5,103,207,292,394,495].map(x => <rect key={x} x={x-2} y={y-12} width="4" height="24" rx="1" fill="#211c17" stroke="#a29884"/>)}
      <path d={`M212 ${y}v29m76-29v29`} fill="none"/>
    </g>)}
    <ellipse cx="250" cy="81" rx="38" ry="24" fill="url(#la-amber)" opacity=".66"/>
    <path d="M214 74h72m-74 9h76" fill="none" stroke="url(#la-entry-reflection)" strokeWidth="1.8"/>
    <path d="M228 617v-45a45 45 0 0 1 45 45z" fill="none" stroke="#c9c6b9" strokeWidth="1.5"/>
    {([[250,36],[18,198],[18,482],[482,176],[482,420],[482,508],[22,713],[142,713],[260,713],[379,713],[478,713]] as const).map(([x,y]) => {
      const wall = y > 90 && y < 600;
      const height = wall ? 40 : 28;
      return <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}>
        <ellipse rx={wall ? 32 : 49} ry={wall ? 61 : 51} fill="url(#la-amber)" opacity={wall ? '.63' : '.78'}/>
        {wall
          ? <rect x="-2.5" y={-height/2} width="5" height={height} rx="2" fill="url(#la-wall-light)"/>
          : <><rect x="-7" y={-height/2-2} width="14" height={height+4} rx="2" fill="#432513"/>
            <rect x="-5.5" y={-height/2} width="11" height={height} rx="1" fill="url(#la-lamp-core)"/></>}
      </g>;
    })}
    {[[43,33,1],[454,33,1],[46,589,.7],[454,589,.7]].map(([x,y,scale],i) =>
      <use key={i} href="#la-plant" transform={`translate(${x} ${y}) scale(${scale})`}/>)}
    {[78,200,320,431].map(x => <g key={x} transform={`translate(${x} 721)`}>
      <rect x="-40" y="-12" width="80" height="25" rx="3" fill="#392311" stroke="#a67535"/>
      <rect x="-37" y="-9" width="74" height="17" rx="3" fill="#19230d"/>
      {[-32,-22,-11,0,10,22,32].map((offset,i) => <use key={offset} href="#la-plant"
        transform={`translate(${offset} ${i%2?2:-3}) rotate(${i*19}) scale(${i%3===0?.47:.4})`}/>)}
      {[-28,-16,-4,8,18,28].map((offset,i) => <use key={offset} href="#la-plant"
        transform={`translate(${offset} ${i%2?5:3}) rotate(${i*27}) scale(.26)`}/>)}
    </g>)}
    <rect x="2" y="2" width="496" height="746" fill="none" stroke="#615349" strokeWidth="4"/>
    <rect x="6" y="6" width="488" height="738" fill="none" stroke="#a68558" strokeOpacity=".58"/>
  </svg>;
}

function RoomLabels(){
  return <div className="la-room-labels" aria-hidden="true">
    <div className="la-room-label" style={{left:'19.8%',top:'23.8%'}}>
      <svg viewBox="80 149 38 36"><path d="M86 164h20v8a10 10 0 0 1-20 0zm20 2h4a4 4 0 1 1-4 8m-22 9h25m-17-25q4-3 0-7m8 7q4-3 0-7"/></svg>
      <span>Shanku</span>
    </div>
    <div className="la-room-label" style={{left:'18.2%',top:'44.6%'}}>
      <svg viewBox="72 312 40 36"><circle cx="82" cy="319" r="3"/><circle cx="100" cy="319" r="3"/><path d="M82 325v14m-5-4 5-10 5 10m-5 4-3 6m3-6 3 6m15-20-5 13h10zm-3 13v7m6-7v7"/></svg>
      <span>Tualeti</span>
    </div>
    <div className="la-room-label" style={{left:'19.8%',top:'62.4%'}}>
      <svg viewBox="76 444 39 36"><path d="M84 474v-9a6 6 0 1 1 1-12 10 10 0 0 1 19 0 6 6 0 1 1 1 12v9zm0 4h21"/></svg>
      <span>Kuzhina</span>
    </div>
  </div>;
}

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
  const area = layout.areas.find(a => a.lifecycle === 'ACTIVE');
  const entries = layout.tables.filter(item => item.areaId === area?.id && item.lifecycle === 'ACTIVE' && item.geometry);
  if (!entries.length) return <p>Nuk ka tavolina të konfiguruara.</p>;
  return <section className="la-floor" data-dynamic-positions aria-label="Planimetria e LA SICILIA-s">
    <div className="la-floor-frame"><div className="la-floor-canvas">
      <FloorDecoration/>
      <RoomLabels/>
      {entries.map(item => {
        const geometry = item.geometry!;
        const table = tables.find(t => t.id === item.id);
        const status = table?.status;
        const stateLabel = status ? TABLE_STATUS_LABELS[status] : 'Statusi i panjohur';
        const terrace = /^T[1-6]$/.test(item.displayLabel);
        const chairOffsets = terrace ? terraceChairBacks : /^B[1-4]$/.test(item.displayLabel) ? sofaChairs : /^B[6-8]$/.test(item.displayLabel) ? fourChairs : [];
        const ratioX = area?.canvasWidth ?? planWidth;
        const ratioY = area?.canvasHeight ?? planHeight;
        const dimensions = {left: `${geometry.x/ratioX*100}%`, top: `${geometry.y/ratioY*100}%`, '--la-table-width': `${geometry.width/ratioX*100}cqw`, '--la-table-height': `${geometry.height/ratioY*100}cqh`} as CSSProperties;
        return <div key={item.id} className={terrace ? 'la-position la-terrace-position' : 'la-position'} style={dimensions}>
          {chairOffsets.map(([x,y],i) => {
            const angle = terrace || Math.abs(y) >= 45 ? (y < 0 ? 0 : 180) : (x < 0 ? -90 : 90);
            return <span aria-hidden="true" className="la-chair" key={i}
              style={{left: `${50+x}%`, top: `${50+y}%`, '--la-chair-angle': `${angle}deg`} as CSSProperties}/>;
          })}
          <Button className="la-table-button" disabled={disabled || !table?.enabled || !status}
            data-position-id={item.id} data-table-code={table?.code ?? item.displayLabel} data-status={status ?? 'UNKNOWN'}
            aria-label={`${item.displayLabel}, ${stateLabel}`} aria-pressed={selected === item.id}
            onClick={event => onSelect(item.id,event.currentTarget)}>
            {chairOffsets.length > 0 && <TablePlant className="la-table-plant-top"/>}
            {!terrace && chairOffsets.length > 0 && <TablePlant className="la-table-plant-side"/>}
            <strong>{item.displayLabel}</strong>
            {status !== 'FREE' && <small>{stateLabel}</small>}
            {table?.activeOrderTotalCents != null && <small>{formatMoney(table.activeOrderTotalCents)}</small>}
          </Button>
        </div>;
      })}
    </div></div>
  </section>;
}
