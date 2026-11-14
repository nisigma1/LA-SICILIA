import {it,expect} from 'vitest';import {randomUUID} from 'node:crypto';
import {catalogFixture} from './support/catalog';
import {createCategoryService} from '../electron/database/categories';
import {snapshot,accepted,assertDatabaseIntegrity} from './support/reliability';
it('schema11 rejects NULL/identity/revision/replace/delete bypasses and preserves category FKs',async()=>{
 const f=await catalogFixture();try{
  const db=f.context.database,categories=createCategoryService(db),a=accepted(categories.change({action:'CREATE',requestId:randomUUID(),name:'A'})),b=accepted(categories.change({action:'CREATE',requestId:randomUUID(),name:'B'}));
  const invalid:[string,unknown[]][]=[
   ['DELETE FROM categories WHERE id=?',[a.id]],
   ['UPDATE categories SET id=?,revision=revision+1 WHERE id=?',[randomUUID(),a.id]],
   ['UPDATE categories SET sort_order=100,revision=revision+1 WHERE id=?',[a.id]],
   ['UPDATE categories SET name=NULL,revision=revision+1 WHERE id=?',[a.id]],
   ['UPDATE categories SET active=NULL,revision=revision+1 WHERE id=?',[a.id]],
   ['UPDATE categories SET revision=NULL WHERE id=?',[a.id]],
   ['UPDATE categories SET name=? WHERE id=?',['Missing revision',a.id]],
   ['INSERT OR REPLACE INTO categories(id,name,sort_order) VALUES(?,?,?)',[a.id,'Replace',2]],
   ['UPDATE OR REPLACE categories SET name=?,revision=revision+1 WHERE id=?',[b.name,a.id]],
   ['INSERT INTO categories(id,name,sort_order) VALUES(?,?,?)',['not-a-category','Invalid ID',2]],
   ['UPDATE products SET category_id=? WHERE id=?',[randomUUID(),'p']],
  ];
  db.pragma('recursive_triggers=OFF');for(const [sql,args] of invalid){const before=snapshot(db);expect(()=>db.prepare(sql).run(...args as never[])).toThrow();expect(snapshot(db)).toEqual(before);}
  db.pragma('recursive_triggers=ON');expect(db.pragma('foreign_keys',{simple:true})).toBe(1);assertDatabaseIntegrity(db);
 }finally{f.cleanup();}
},15000);
