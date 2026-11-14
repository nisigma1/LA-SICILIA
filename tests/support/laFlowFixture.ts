import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { upgradeQaCatalog } from '../../electron/database/catalogUpgrade';
import { assertQaDirectory } from '../../electron/database/safety';
import { initializeLaSiciliaLocation } from '../../electron/main/laSicilia';
import { initializeSyntheticLocation, openOperationalContext } from '../../electron/main/localOperationalContext';
import { PERMISSIONS, STAFF_PERMISSIONS } from '../../electron/main/permissions';
import { upgradeQaGovernance } from '../../electron/security/governanceUpgrade';
import { openQaStaff, provisionQaStaffStore } from '../../electron/security/staffSession';

const root = process.argv[2]!;
const pin = process.env.FOX_QA_OWNER_SECRET;
if (process.env.NODE_ENV !== 'test' || !pin) throw Error('Isolated LA flow required');
assertQaDirectory(root);
if (fs.readdirSync(root).some(name => name !== '.fox-qa.json')) throw Error('Expected an empty QA directory');
const owner = randomUUID();
const waiter = randomUUID();
const marker = path.join(root, '.fox-qa.json');
const markerText = fs.readFileSync(marker, 'utf8');
fs.unlinkSync(marker);
try {
initializeSyntheticLocation(root, {
  businessId: randomUUID(), locationId: randomUUID(), databaseId: randomUUID(),
  deviceId: randomUUID(), databaseEpoch: 1,
}, undefined, 'dynamic-v9');
} finally { fs.writeFileSync(marker, markerText, { flag: 'wx' }); }

async function upgrade(stage: 'governance' | 'catalog') {
  const context = openOperationalContext(root, '0.7.2-rc.4');
  try {
    if (stage === 'governance') {
      await provisionQaStaffStore(context, [{
        id: owner, name: 'Pronari QA', role: 'OWNER',
        permissions: [...PERMISSIONS, ...STAFF_PERMISSIONS], pin: pin!,
      }, {
        id: waiter, name: 'Kamarieri QA', role: 'WAITER',
        permissions: ['tables.read', 'orders.read', 'orders.write', 'catalog.read'], pin: pin!,
      }]);
    }
    const staff = openQaStaff(context);
    try {
      for (let attempt = 0; ; attempt++) {
        const result = await staff.login({ staffId: owner, pin: pin! });
        if (result.ok) break;
        if (result.code !== 'DELAY' || attempt === 3) throw Error('QA fixture authorization failed');
        await new Promise(resolve => setTimeout(resolve, (result.retryAfterMs ?? 1000) + 10));
      }
      if (stage === 'governance') await upgradeQaGovernance(context, staff);
      else await upgradeQaCatalog(context, staff);
    } finally { staff.close(); }
  } finally { context.close(); }
}

await upgrade('governance');
await upgrade('catalog');
const context = openOperationalContext(root, '0.7.2-rc.4');
try {
  initializeLaSiciliaLocation(context);
  const db = context.database;
  const product = randomUUID();
  const table = db.prepare("SELECT id FROM cafe_tables WHERE display_label='B1'").pluck().get();
  const category = db.prepare("SELECT id FROM categories WHERE name='Pizza'").pluck().get();
  if (typeof table !== 'string' || typeof category !== 'string') throw Error('LA fixture layout/catalog missing');
  const stock = 10, price = 650, cost = 220, now = new Date().toISOString();
  db.transaction(() => {
    db.prepare(`INSERT INTO products
      (id,name,category_id,selling_price_cents,purchase_cost_cents,track_inventory,active,created_at,updated_at)
      VALUES (?,'Pizza QA',?,?,?,1,1,?,?)`).run(product, category, price, cost, now, now);
    db.prepare('INSERT INTO inventory_balances VALUES (?,?,?)').run(product, stock, now);
  }).immediate();
  fs.writeFileSync(path.join(root, 'la-flow-fixture.json'), JSON.stringify({ owner, waiter, table, category, product, stock, price, cost }));
} finally { context.close(); }
