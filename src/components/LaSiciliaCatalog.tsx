import { useState } from 'react';
import type { CatalogProduct, Category } from '../domain/types';
import { formatMoney } from '../domain/money';
import { Button, Icon } from './ui';

const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('sq-AL').trim();
const foodNames = new Set(['pizza','pasta','sanduica','sanduice','sandwiches','antipasta','starter']);
const groups = [['all','Të gjitha'],['foods','Ushqime'],['drinks','Pije'],['alcohol','Alkool']] as const;
type Group = (typeof groups)[number][0];
function groupFor(category: Category): Group {
  const name = normalize(category.name);
  if (foodNames.has(name)) return 'foods';
  if (/alkool|birra|vere|raki/.test(name) && !/jo.?alkool/.test(name)) return 'alcohol';
  return 'drinks';
}

export function LaSiciliaCatalog({ categories, products, disabled, blocked, onAdd }: {
  categories: readonly Category[];
  products: CatalogProduct[];
  disabled: boolean;
  blocked(product: CatalogProduct): string | undefined;
  onAdd(product: CatalogProduct): void;
}) {
  const [group,setGroup] = useState<Group>('all');
  const [subcategory,setSubcategory] = useState('');
  const [search,setSearch] = useState('');
  const active = categories.filter(category => category.active !== false);
  const categoryById = new Map(active.map(category => [category.id,category]));
  const foodCategories = active.filter(category => groupFor(category) === 'foods');
  const visible = products.filter(product => {
    const category = categoryById.get(product.categoryId);
    return category && product.active && product.sellingPriceCents !== null && product.sellingPriceCents > 0
      && (group === 'all' || groupFor(category) === group)
      && (group !== 'foods' || !subcategory || !categoryById.has(subcategory) || product.categoryId === subcategory)
      && normalize(product.name).includes(normalize(search));
  });
  return <section className="la-product-browser" aria-label="Katalogu i porosisë">
    <div className="la-category-tabs" role="group" aria-label="Grupet e produkteve">
      {groups.map(([id,label]) => <Button key={id} variant="ghost" aria-pressed={group===id} data-order-category={id} onClick={()=>{setGroup(id);setSubcategory('');}}>{label}</Button>)}
    </div>
    {group === 'foods' && <div className="la-category-tabs la-subcategories" role="group" aria-label="Nënkategoritë e ushqimit">
      {foodCategories.map(category => <Button key={category.id} variant="ghost" aria-pressed={category.id===subcategory} data-order-category={category.id} onClick={()=>setSubcategory(previous=>previous===category.id?'':category.id)}>{category.name}</Button>)}
    </div>}
    <label className="search-control"><Icon name="search"/><span className="sr-only">Kërko produkt në porosi</span><input type="search" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Kërko produkt…"/></label>
    <div className="la-product-list" role="region" aria-label="Lista e produkteve" tabIndex={0}>
      {visible.length ? visible.map(product => {
        const reason = blocked(product);
        return <div key={product.id} className="la-product-row">
          <div><strong>{product.name}</strong>{reason && <small>{reason}</small>}</div>
          <span>{formatMoney(product.sellingPriceCents)}</span>
          <Button className="icon-button" data-order-product={product.id} disabled={disabled || !!reason} aria-label={`Shto ${product.name} në draft`} onClick={()=>onAdd(product)}><Icon name="plus"/></Button>
        </div>;
      }) : <p className="order-category-empty">{search ? 'Nuk u gjet asnjë produkt.' : 'Nuk ka produkte me çmim në këtë kategori.'}</p>}
    </div>
  </section>;
}
