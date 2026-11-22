import type Database from 'better-sqlite3';
import { validateProductCreate, validateProductUpdate, validateSupply, type MutationResult, type ProductCreate, type ProductUpdate, type SupplyRequest } from '../../src/domain/configuration';
import {randomUUID} from 'node:crypto';
import {createCategoryService} from './categories';
import type { CatalogProduct, Category, Settings } from '../../src/domain/types';
import { productArchivePrefix, type createRepositories } from './repositories';
import {exactQuantity,assertCashTotals} from './numericSafety';
export function createConfigurationService(db: Database.Database, repositories: ReturnType<typeof createRepositories>,offlineEdition=false) {
  const find = (id: string) => repositories.listProducts(offlineEdition).find(product => product.id === id);
  const failure = (errors: Record<string, string>): MutationResult<CatalogProduct> => ({ ok: false, errors, message: 'Kontrollo të dhënat e vendosura.' });
  function saveBalance(productId: string, quantity: number, now: string) {
    const result = db.prepare('UPDATE inventory_balances SET quantity=?,updated_at=? WHERE product_id=?').run(quantity, now, productId);
    if (result.changes !== 1) throw Error('Inventory balance is missing');
  }
  function saveCount(product: CatalogProduct, quantity: number, delta: number, now: string, movementId: string) {
    if (delta!==0) db.prepare(`INSERT INTO inventory_movements(id,product_id,type,quantity_delta,related_order_id,note,created_at)
      VALUES (?,?,'MANUAL_ADJUSTMENT',?,NULL,?,?)`).run(movementId,product.id,delta,'Korrigjim pas numërimit të stokut',now);
    if (quantity!==product.stockQuantity) saveBalance(product.id,quantity,now);
  }
  return {
    creationCategories(): Category[] {
      if(!['dynamic-v10','dynamic-v11'].includes(repositories.profile)||(!offlineEdition&&process.env.NODE_ENV!=='test'))throw Error('FOX_CATALOG_CREATE_QA_ONLY');
      if(repositories.profile==='dynamic-v11')return createCategoryService(db,offlineEdition).list().filter(c=>c.active);
      return db.prepare('SELECT id,name,sort_order AS sortOrder FROM categories ORDER BY sort_order,id').all() as Category[];
    },
    createProduct(input: unknown): MutationResult<CatalogProduct> {
      if(!['dynamic-v10','dynamic-v11'].includes(repositories.profile)||(!offlineEdition&&process.env.NODE_ENV!=='test'))throw Error('FOX_CATALOG_CREATE_QA_ONLY');
      const errors=repositories.profile==='dynamic-v11'?validateProductCreate(input,createCategoryService(db,offlineEdition).list()):validateProductCreate(input);if(Object.keys(errors).length)return failure(errors);
      const value=input as ProductCreate,key='fox_catalog_create_v1:'+value.requestId;
      const request=JSON.stringify({name:value.name.trim(),categoryId:value.categoryId});
      return db.transaction(()=>{
        if(!db.prepare('SELECT 1 FROM categories WHERE id=?').get(value.categoryId))return failure({categoryId:'Kategoria nuk u gjet.'});
        const previous=db.prepare('SELECT value FROM settings WHERE key=?').get(key) as {value:string}|undefined;
        if(previous){
          const stored=JSON.parse(previous.value) as {request:string;id:string};
          if(stored.request!==request)return failure({form:'Kjo kërkesë është regjistruar me të dhëna të tjera.'});
          const product=find(stored.id);if(!product)throw Error('FOX_CATALOG_CREATE_RECORD_MISSING');
          return {ok:true,data:product} as const;
        }
        if(repositories.profile==='dynamic-v11'&&!db.prepare('SELECT 1 FROM categories WHERE id=? AND active=1').get(value.categoryId))return failure({categoryId:'Zgjidh një kategori aktive.'});
        const id=randomUUID(),now=new Date().toISOString();
        db.prepare('INSERT INTO products(id,name,category_id,purchase_cost_cents,selling_price_cents,track_inventory,low_stock_threshold,active,created_at,updated_at) VALUES(?,?,?,NULL,NULL,NULL,NULL,0,?,?)').run(id,value.name.trim(),value.categoryId,now,now);
        db.prepare('INSERT INTO inventory_balances(product_id,quantity,updated_at) VALUES(?,NULL,?)').run(id,now);
        db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(key,JSON.stringify({request,id}));
        return {ok:true,data:find(id)!} as const;
      }).immediate();
    },
    updateBusinessName(input: unknown): MutationResult<Settings> {
      const invalid = (): MutationResult<Settings> => ({ok:false,errors:{businessName:'Shkruaj emrin e biznesit, deri në 100 shkronja.'},message:'Kontrollo emrin e biznesit.'});
      if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 1 || !Object.hasOwn(input,'businessName')) return invalid();
      const raw = (input as {businessName:unknown}).businessName;
      if (typeof raw !== 'string') return invalid();
      const name = raw.trim();
      if (!name || name.length > 100 || /[\u0000-\u001f\u007f]/.test(name)) return invalid();
      return db.transaction(() => {
        const updated = db.prepare("UPDATE settings SET value=? WHERE key='business_name'").run(name);
        if (updated.changes !== 1) throw Error('FOX_BUSINESS_SETTING_MISSING');
        return {ok:true,data:repositories.getSettings()} as const;
      }).immediate();
    },
    updateProduct(input: unknown): MutationResult<CatalogProduct> {
      if (offlineEdition && repositories.profile === 'dynamic-v11' && input && typeof input === 'object' && Object.hasOwn(input, 'archive')) {
        const {id, archive} = input as Record<string, unknown>;
        if (Object.keys(input).sort().join(',') !== 'archive,id' || typeof id !== 'string' || !id.trim() || id.length > 200 || typeof archive !== 'boolean')
          return failure({form:'Kërkesa nuk është e vlefshme.'});
        return db.transaction(() => {
          const product = find(id);
          if (!product) return failure({form:'Produkti nuk u gjet.'});
          if (archive === Boolean(product.archived)) return {ok:true,data:product} as const;
          const key = productArchivePrefix + id;
          if (archive) {
            const now = new Date().toISOString();
            db.prepare('UPDATE products SET active=0,updated_at=? WHERE id=?').run(now,id);
            db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(key,now);
          } else {
            db.prepare('DELETE FROM settings WHERE key=?').run(key);
          }
          return {ok:true,data:find(id)!} as const;
        }).immediate();
      }
      const errors = repositories.profile==='dynamic-v11'?validateProductUpdate(input,createCategoryService(db,offlineEdition).list(),offlineEdition):validateProductUpdate(input);
      if (Object.keys(errors).length) return failure(errors);
      const value = input as ProductUpdate;
      return db.transaction(() => {
        const product = find(value.id);
        if (!product) return failure({ form: 'Produkti nuk u gjet.' });
        if (product.archived) return failure({form:'Ktheje produktin në Stok para se ta ndryshosh.'});
        if(repositories.profile==='dynamic-v11'&&product.categoryId!==value.categoryId&&!db.prepare('SELECT 1 FROM categories WHERE id=? AND active=1').get(value.categoryId))return failure({categoryId:'Zgjidh një kategori aktive.'});
        const count = value.stockCount;
        const now = new Date().toISOString();
        if (count) {
          if (product.stockQuantity!==count.expected) return failure({stockCount:'Stoku ka ndryshuar. Mbylle produktin dhe hape përsëri për të parë sasinë e re.'});
          let delta: number;
          try { delta=exactQuantity(count.quantity,product.stockQuantity??0,true); }
          catch { return failure({stockCount:'Diferenca e stokut nuk mund të ruhet saktë.'}); }
          saveCount(product,count.quantity,delta,now,randomUUID());
        }
        db.prepare(`UPDATE products SET name=@name, category_id=@categoryId,
          purchase_cost_cents=@purchaseCostCents,selling_price_cents=@sellingPriceCents,
          track_inventory=@trackInventory,low_stock_threshold=@lowStockThreshold,
          active=@active,updated_at=@now WHERE id=@id`).run({
          id: value.id, name: value.name.trim(), categoryId: value.categoryId,
          purchaseCostCents: value.purchaseCostCents, sellingPriceCents: value.sellingPriceCents,
          trackInventory: value.trackInventory === null ? null : Number(value.trackInventory),
          lowStockThreshold: value.lowStockThreshold, active: Number(value.active), now,
        });
        return { ok: true, data: find(value.id)! } as const;
      }).immediate();
    },
    addSupply(input: unknown): MutationResult<CatalogProduct> {
      const errors = validateSupply(input,offlineEdition&&repositories.profile==='dynamic-v11');
      if (Object.keys(errors).length) return failure(errors);
      const value = input as SupplyRequest;
      const setTotal = value.expectedStock!==undefined;
      return db.transaction(() => {
        const product = find(value.productId);
        if (!product) return failure({ productId: 'Produkti nuk u gjet.' });
        const countKey='la_stock_count_v1:'+value.requestId;
        const countRequest=JSON.stringify([value.productId,value.expectedStock,value.quantity,value.enableTracking===true]);
        const priorCount=db.prepare('SELECT value FROM settings WHERE key=?').get(countKey) as {value:string}|undefined;
        if(priorCount){
          if(!setTotal||priorCount.value!==countRequest) return failure({form:'Ky veprim është regjistruar me të dhëna të tjera.'});
          return {ok:true,data:product} as const;
        }
        // The movement's primary key is the submission token: a retry cannot add stock twice.
        const existing = db.prepare('SELECT product_id,type,quantity_delta FROM inventory_movements WHERE id=?').get(value.requestId) as { product_id: string; type: string; quantity_delta: number } | undefined;
        if (existing) {
          if(setTotal)return failure({form:'Ky veprim është regjistruar me të dhëna të tjera.'});
          const cash=db.prepare('SELECT -amount_cents AS paid FROM cash_events WHERE supply_id=?').get(value.requestId) as {paid:number}|undefined;
          if(cash?.paid!==value.drawerPaymentCents)return failure({form:'Ky furnizim është regjistruar me pagesë tjetër.'});
          if (existing.product_id !== value.productId || existing.type !== 'SUPPLY' || existing.quantity_delta !== value.quantity) return failure({ form: 'Ky furnizim është regjistruar me të dhëna të tjera. Hap një furnizim të ri.' });
          return { ok: true, data: product } as const;
        }
        if (!product.active) return failure({ productId: 'Aktivizo produktin para furnizimit.' });
        if (product.trackInventory !== true && !value.enableTracking) return failure({ productId: 'Aktivizo ndjekjen e stokut te produkti para furnizimit.' });
        if(setTotal&&product.stockQuantity!==value.expectedStock)return failure({form:'Stoku ka ndryshuar. Mbylle panelin dhe hape përsëri për të parë sasinë e re.'});
        let quantity:number;
        let delta=value.quantity;
        try {
          quantity=setTotal?value.quantity:exactQuantity(product.stockQuantity??0,value.quantity);
          if(setTotal)delta=exactQuantity(quantity,product.stockQuantity??0,true);
        }catch {return failure({quantity:'Sasia nuk mund të ruhet saktë.'});}
        if (!setTotal&&quantity<=(product.stockQuantity??0)) return failure({ quantity: 'Sasia është jashtë kufirit të lejuar.' });
        const now = new Date().toISOString();
        if(product.trackInventory!==true&&value.enableTracking)db.prepare('UPDATE products SET track_inventory=1,updated_at=? WHERE id=?').run(now,product.id);
        if(setTotal){
          saveCount(product,quantity,delta,now,value.requestId);
          db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(countKey,countRequest);
          return {ok:true,data:find(product.id)!} as const;
        }
        db.prepare(`INSERT INTO inventory_movements (id,product_id,type,quantity_delta,related_order_id,note,created_at)
          VALUES (?,?,'SUPPLY',?,NULL,?,?)`).run(value.requestId, product.id, value.quantity, product.stockQuantity === null ? 'Vendosja fillestare e stokut përmes furnizimit' : null, now);
        saveBalance(product.id,quantity,now);
        if(value.drawerPaymentCents!==undefined){
          db.prepare('INSERT INTO cash_sessions SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM cash_sessions s WHERE NOT EXISTS(SELECT 1 FROM cash_closes c WHERE c.session_id=s.id))').run('supply-session:'+value.requestId,now);
          db.prepare(`INSERT INTO cash_events(id,session_id,kind,amount_cents,supply_id,reason,note,created_at,request_json) SELECT ?,id,'INVENTORY_SUPPLY_OUT',?,?,'Furnizim nga arka','',?,? FROM cash_sessions s WHERE NOT EXISTS(SELECT 1 FROM cash_closes c WHERE c.session_id=s.id)`).run('supply:'+value.requestId,-value.drawerPaymentCents,value.requestId,now,JSON.stringify(value));
          assertCashTotals(db);
        }
        return { ok: true, data: find(product.id)! } as const;
      }).immediate();
    },
  };
}
