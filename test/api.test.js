// DATABASE_URL ต้องเป็นฐานข้อมูลว่างสำหรับทดสอบเท่านั้น
import test from 'node:test'; import assert from 'node:assert/strict'; import { randomUUID } from 'node:crypto'; import app from '../api/index.js';
const H = 'http://shop.test'; let jar = '';
const get = async (qs, c = jar) => { const r = await app.fetch(new Request(`${H}/api?${qs}`, { headers: { cookie: c } })); return { s: r.status, ...(await r.json()) }; };
const post = async (a, b, { c = jar, ip = '1.1.1.1', origin = H } = {}) => { const r = await app.fetch(new Request(`${H}/api?a=${a}`, { method: 'POST', headers: { cookie: c, origin, host: 'shop.test', 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(b) })); const k = r.headers.get('set-cookie'); return { s: r.status, cookie: k?.split(';')[0], ...(await r.json()) }; };
let menu, code, code2, staff;
const line = (n, qty = 1, x = {}) => ({ id: menu.find(m => m.name === n).id, qty, add: [], ...x });
test('เริ่มระบบพร้อมกันหลายคำขอ', async () => { const r = await Promise.all([1, 2, 3, 4].map(() => get('a=cust'))); assert(r.every(x => x.s === 200 && x.menu.length === 13 && x.extras.length === 20)); menu = r[0].menu; });
test('ราคาตามแผ่นเมนู', () => { const p = (d, m) => menu.find(x => x.name === d).meat.find(x => x.n === m)?.h; for (const [d, m, v] of [['ผัดกระเพรา', 'หมู', 34], ['ผัดกระเพรา', 'ไม่เติมเนื้อสัตว์'], ['ผัดพริกแกง', 'เบคอน', 50], ['ข้าวผัด', 'ตับไก่', 50], ['ผัดผักรวม', 'ไม่เติมเนื้อสัตว์', 40], ['ข้าวไข่เจียว', 'เนื้อ', 45], ['ข้าวไข่ข้น', 'หมูกรอบ', 50], ['ราดหน้า', 'เนื้อ', 55], ['สุกี้แห้ง', 'สามชั้น', 50], ['มาม่าผัดแห้ง', 'ทะเล', 55]]) assert.equal(p(d, m), v, d + m); for (const m of menu) for (const x of m.meat) assert.equal(x.p, x.h - 5); });
test('ยังไม่ล็อกอินเข้าไม่ได้', async () => {
  for (const a of ['staff', 'owner', 'sales']) { const r = await get('a=' + a); assert.equal(r.s, 401); assert.equal(r.code, 'setup'); }
  for (const a of ['move', 'cut', 'pay', 'came', 'item', 'del', 'out', 'photo', 'addTable', 'delTable', 'recode', 'wipe', 'passwords', 'constructor', 'toString']) assert((await post(a, {})).s >= 401, a);
});
test('ตั้งรหัสได้ครั้งเดียว', async () => {
  assert.equal((await post('setup', { owner: 'short', staff: 'staff123' })).s, 400);
  const r = await Promise.all([1, 2].map(() => post('setup', { owner: 'owner-pass-1', staff: 'staff123' }))); assert.deepEqual(r.map(x => x.s).sort(), [200, 409]); jar = r.find(x => x.s === 200).cookie;
  const o = await get('a=owner'); assert.equal(o.tables.length, 5); [code, code2] = [o.tables[2].code, o.tables[3].code];
});
test('สิทธิ์เด็กเสิร์ฟ คุกกี้ปลอม และเว็บอื่น', async () => {
  const l = await post('login', { role: 'staff', pass: 'staff123' }); staff = l.cookie; assert.equal(l.role, 'staff');
  assert.equal((await get('a=staff', staff)).s, 200); assert.equal((await get('a=owner', staff)).s, 401); assert.equal((await get('a=sales', staff)).s, 401); assert.equal((await post('wipe', {}, { c: staff })).s, 401);
  assert.equal((await get('a=owner', staff.replace('staff', 'owner'))).s, 401);
  assert.equal((await post('wipe', {}, { origin: 'http://evil.test' })).s, 403);
  assert.equal((await post('login', { role: 'owner', pass: 'staff123' })).s, 403);
});
test('ล็อกเมื่อใส่รหัสผิดบ่อย', async () => { for (let i = 0; i < 8; i++) await post('login', { role: 'staff', pass: 'x' }, { ip: '9.9.9.9' }); assert.equal((await post('login', { role: 'staff', pass: 'staff123' }, { ip: '9.9.9.9' })).s, 429); });
test('เซิร์ฟเวอร์คิดราคาเอง และส่งซ้ำไม่เกิดออเดอร์ซ้อน', async () => {
  const items = [line('ผัดกระเพรา', 2, { meat: 'หมูกรอบ', spice: 'เผ็ดน้อย', add: ['คลุกข้าว', 'ไข่ดาว'] }), line('สุกี้น้ำ', 1, { meat: 'หมู' })], id = randomUUID(), b = { t: code, id, items, total: 175 };
  assert.equal((await post('order', { ...b, total: 1 })).s, 409); assert.equal((await post('order', { ...b, items: [line('สุกี้น้ำ', -5, { meat: 'หมู' })], total: -225 })).s, 400);
  assert.equal((await post('order', { ...b, items: [line('สุกี้น้ำ', 1, { meat: 'หมู', add: ['ฟรี'] })], total: 45 })).s, 409); assert.equal((await post('order', { ...b, t: 'nope' })).s, 404);
  for (const x of [{}, { meat: 'ช้าง' }]) assert.equal((await post('order', { ...b, items: [line('สุกี้น้ำ', 1, x)], total: 45 })).code, 'menu');
  const r = await Promise.all([1, 2, 3].map(() => post('order', b))); assert(r.every(x => x.s === 200), JSON.stringify(r));
  const s = await get('a=staff'); assert.equal(s.orders.length, 1); assert.equal(s.orders[0].total, 175); assert.equal(s.orders[0].table, 3);
  assert.equal((await get('a=cust&t=' + code2)).orders.length, 0); assert.equal((await get('a=cust&t=' + code)).orders.length, 1);
  assert.equal((await get(`a=staff&h=${s.h}`)).same, true);
});
test('เลขคิวไม่ซ้ำเมื่อสั่งพร้อมกัน', async () => {
  const ids = Array.from({ length: 8 }, randomUUID), r = await Promise.all(ids.map((id, i) => post('order', { id, name: 'ก' + i, items: [line('สุกี้น้ำ', 1, { meat: 'หมู' })], total: 50 }, { ip: '5.5.5.' + i })));
  assert.deepEqual(r.map(x => x.q).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal((await get('a=cust')).orders.length, 0); assert.equal((await get('a=cust&ids=' + ids[0])).orders.length, 1);
  assert.equal((await post('move', { ids, from: 'new', to: 'cancelled', reason: 'ของหมด' })).s, 200); assert.equal((await get('a=cust&ids=' + ids[0])).orders[0].reason, 'ของหมด');
});
test('บิล ปิดโต๊ะ และยอดขาย', async () => {
  const [o] = (await get('a=staff')).orders, ids = [o.id];
  assert.equal((await post('pay', { ids, total: 175 })).s, 409);
  assert.equal((await post('cut', { id: o.id, n: 1, cut: true })).s, 200); assert.equal((await get('a=staff')).orders[0].total, 130); assert.equal((await post('cut', { id: o.id, n: 0, cut: true })).s, 400);
  assert.equal((await post('move', { ids, from: 'new', to: 'cooking' })).s, 200); assert.equal((await post('move', { ids, from: 'new', to: 'cooking' })).s, 409); await post('move', { ids, from: 'cooking', to: 'done' });
  const id2 = randomUUID(); await post('order', { t: code, id: id2, items: [line('สุกี้น้ำ', 1, { meat: 'หมู' })], total: 45 }); assert.equal((await post('pay', { ids, total: 130 })).s, 409, 'มีออเดอร์ใหม่เข้ามา'); await post('move', { ids: [id2], from: 'new', to: 'cancelled' });
  const p = await Promise.all([1, 2].map(() => post('pay', { ids, total: 130 }))); assert.deepEqual(p.map(x => x.s).sort(), [200, 409]);
  const d = await get('a=sales'); assert.equal(d.days.length, 7); assert.equal(d.days[6].total, 130); assert.equal(d.days[6].dine, 130); assert.deepEqual(d.best, [{ name: 'ผัดกระเพรา หมูกรอบ', qty: 2 }]);
  await post('move', { ids, from: 'paid', to: 'done' }); assert.equal((await get('a=sales')).days[6].total, 0);
});
test('ของหมด เปลี่ยน QR รูป และเปลี่ยนรหัส', async () => {
  const m = menu.find(x => x.name === 'สุกี้น้ำ'); await post('out', { id: m.id, out: true }); assert.equal((await post('order', { t: code, id: randomUUID(), items: [line('สุกี้น้ำ', 1, { meat: 'หมู' })], total: 45 })).code, 'menu');
  assert.equal((await post('delTable', {})).s, 200); await post('addTable', {}); assert.equal((await get('a=owner')).tables.length, 5);
  await post('recode', { table: 3 }); assert.equal((await get('a=cust&t=' + code)).code, 'table');
  assert.equal((await post('photo', { data: Buffer.from('<svg>').toString('base64') })).s, 400);
  const ph = await post('photo', { data: Buffer.from([255, 216, 255, 1]).toString('base64') }); assert.equal((await post('item', { ...m, img: ph.id })).s, 200);
  const im = await app.fetch(new Request(`${H}/api?a=img&id=${ph.id}`)); assert.equal(im.headers.get('content-type'), 'image/jpeg'); assert.equal((await im.arrayBuffer()).byteLength, 4);
  assert.equal((await post('passwords', { now: 'wrong', staff: 'newstaff' })).s, 403); const old = jar; jar = (await post('passwords', { now: 'owner-pass-1', staff: 'newstaff' })).cookie;
  assert.equal((await get('a=staff', staff)).s, 401); assert.equal((await get('a=owner', old)).s, 401); assert.equal((await get('a=owner')).s, 200);
});
test('วัตถุดิบหมดและแก้ของเสริม', async () => {
  const c = (await get('a=owner')).tables[0].code, buy = (x, total) => post('order', { t: c, id: randomUUID(), items: [line('ผัดกระเพรา', 1, x)], total });
  assert.equal((await post('gone', { n: 'กุ้ง', gone: true })).s, 200); assert.match((await buy({ meat: 'กุ้ง' }, 50)).error, /กุ้งหมดแล้ว/); assert.equal((await buy({ meat: 'หมู' }, 29)).s, 200);
  await post('gone', { n: 'กุ้ง', gone: false }); assert.equal((await buy({ meat: 'กุ้ง' }, 50)).s, 200);
  assert.equal((await post('extras', { extras: [{ g: 'ท็อปปิ้ง', n: 'ไข่ดาว', p: 11 }, { g: 'ท็อปปิ้ง', n: 'ไข่ดาว', p: 1 }] })).s, 400);
  assert.equal((await post('extras', { extras: [{ g: 'ท็อปปิ้ง', n: 'ไข่ดาว', p: 11 }] })).s, 200); assert.equal((await buy({ meat: 'หมู', add: ['ไข่ดาว'] }, 40)).s, 200);
});
test('ราคากินที่ร้านกับกลับบ้านแยกกัน', async () => {
  const c = (await get('a=owner')).tables[0].code, m = menu.find(x => x.name === 'ผัดกระเพรา'), base = { ...m, price: 0, home: null };
  assert.equal((await post('item', { ...base, meat: [{ n: 'หมู', p: 34, h: 39 }, { n: 'ไก่', p: 35 }], add: [{ n: 'คลุกข้าว', p: 5, h: 6 }] })).s, 200);
  const buy = (t, x, total) => post('order', { t, name: t ? '' : 'แนน', id: randomUUID(), items: [line('ผัดกระเพรา', 1, x)], total }, { ip: '7.7.7.7' }), x = { meat: 'หมู', add: ['คลุกข้าว'] };
  assert.equal((await buy(c, x, 39)).s, 200); assert.equal((await buy('', x, 45)).s, 200); assert.equal((await buy(c, x, 45)).s, 409); assert.equal((await buy('', x, 39)).s, 409); assert.equal((await buy('', { meat: 'ไก่' }, 35)).s, 200);
  assert.equal((await post('item', { ...base, meat: [], add: [], price: 20, home: 25 })).s, 200); assert.equal((await buy(c, {}, 20)).s, 200); assert.equal((await buy('', {}, 25)).s, 200);
});
test('โต๊ะสั่งกินที่ร้านกับกลับบ้านในใบเดียว ยอดขายแยกตามจาน', async () => {
  await post('wipe', {}); const c = (await get('a=owner')).tables[0].code, id = randomUUID(), L = (home, qty = 1) => line('สุกี้แห้ง', qty, { meat: 'หมู', home });
  assert.equal((await post('order', { t: c, id, items: [L(false), L(true, 2)], total: 135 })).s, 409); assert.equal((await post('order', { t: c, id, items: [L(false), L(true, 2)], total: 145 })).s, 200);
  const [o] = (await get('a=staff')).orders; assert.deepEqual(o.items.map(i => [i.price, !!i.home]), [[45, false], [50, true]]);
  for (const [from, to] of [['new', 'cooking'], ['cooking', 'done']]) await post('move', { ids: [id], from, to }); await post('pay', { ids: [id], total: 145 });
  const d = (await get('a=sales')).days[6]; assert.deepEqual([d.total, d.dine, d.home, d.n], [145, 45, 100, 1]);
});
test('เด็กเสิร์ฟเพิ่มออเดอร์แทนลูกค้า', async () => {
  const id = randomUUID(), b = { desk: 2, id, items: [line('สุกี้แห้ง', 1, { meat: 'หมู' })], total: 45 };
  assert.equal((await post('order', b, { c: '' })).s, 401); assert.equal((await get('a=cust&desk=2', '')).s, 401); assert.equal((await post('order', { ...b, desk: 99 })).s, 404); assert.equal((await get('a=cust&desk=x')).s, 400);
  const r = await Promise.all([1, 2].map(() => post('order', b))); assert(r.every(x => x.s === 200 && x.order.table === 2 && x.order.status === 'cooking' && x.order.total === 45), JSON.stringify(r));
  const h = await post('order', { ...b, desk: 0, id: randomUUID(), total: 50 }); assert.equal(h.order.type, 'takeaway'); assert(h.q > 0); assert.equal(h.order.name, '');
  assert.equal((await get('a=cust&desk=2')).table, 2); assert.equal((await get('a=cust&desk=2')).ring, false); assert.equal((await get('a=staff')).orders.length, 2);
});
test('เด็กเสิร์ฟแก้ออเดอร์', async () => {
  const of = async id => (await get('a=staff')).orders.find(o => o.id === id), L = (meat, x) => line('สุกี้แห้ง', 1, { meat, ...x }), id = randomUUID();
  await post('order', { desk: 4, id, items: [L('หมู'), L('ไก่'), L('กุ้ง')], total: 45 + 45 + 55 });
  let o = await of(id); const was = JSON.stringify(o.items), b = { id, was, items: [{ keep: 0, qty: 2, note: 'ไม่ผัก' }, { keep: 1, cut: true }, L('ทะเล', { home: true })], total: 90 + 60 };
  assert.equal((await post('edit', b, { c: '' })).s, 401); assert.equal((await post('edit', { ...b, total: 1 })).s, 409); assert.equal((await post('edit', { ...b, items: [{ keep: 0, qty: 1 }, { keep: 0, qty: 1 }] })).s, 400); assert.equal((await post('edit', { ...b, items: [{ keep: 1, cut: true }], total: 0 })).s, 400);
  const r = await post('edit', b); assert.equal(r.s, 200, r.error); assert.equal(r.order.total, 150);
  assert.deepEqual(r.order.items.map(i => [i.name, i.qty, !!i.cut, !!i.home, i.note]), [['สุกี้แห้ง หมู', 2, false, false, 'ไม่ผัก'], ['สุกี้แห้ง ไก่', 1, true, false, ''], ['สุกี้แห้ง ทะเล', 1, false, true, '']]);
  assert.equal((await post('edit', b)).code, 'moved'); o = await of(id); assert.equal((await post('edit', { id, was: JSON.stringify(o.items), items: [{ keep: 0, qty: 1, note: '' }], total: 45 })).s, 200); o = await of(id); assert.equal(o.items.length, 2); assert.equal(o.items[1].cut, true);
  await post('move', { ids: [id], from: 'cooking', to: 'done' }); assert.equal((await post('edit', { id, was: JSON.stringify(o.items), items: [{ keep: 0, qty: 2 }], total: 90 })).s, 409);
});
