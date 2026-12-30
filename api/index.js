import pg from 'pg';
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { menu as MENU0, extras as EXTRAS0, samples } from '../seed.js';

const URL_DB = process.env.DATABASE_URL || process.env.POSTGRES_URL;
const pool = URL_DB && new pg.Pool({ connectionString: URL_DB, max: 5, idleTimeoutMillis: 5000, connectionTimeoutMillis: 10000 });
pool?.on('error', e => console.error('pool', e.message));
const q = async (text, args) => (await pool.query(text, args)).rows;

class Stop extends Error { constructor(status, msg, code) { super(msg); this.status = status; this.code = code; } }
const bad = (msg, status = 400, code) => { throw new Stop(status, msg, code); };
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const uuid = v => UUID.test(v) ? v : bad('ข้อมูลไม่ถูกต้อง');
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi ? v : bad('ตัวเลขไม่ถูกต้อง');
const newCode = () => randomBytes(6).toString('hex');
const low = l => Math.min(...l.map(x => x.p));
// ราคามีสองแบบ: p กินที่ร้าน, h กลับบ้าน ถ้าไม่มี h แปลว่าราคาเท่ากัน
const cost = (x, home) => home ? x.h ?? x.p : x.p;
const TODAY = `(now() at time zone 'Asia/Bangkok')::date`;
const SPICE = ['ไม่เผ็ด', 'เผ็ดน้อย', 'เผ็ดกลาง', 'เผ็ดแบบใต้'];

async function tx(fn) {
  const c = await pool.connect();
  try { await c.query('begin'); const r = await fn(async (t, a) => (await c.query(t, a)).rows); await c.query('commit'); return r; }
  catch (e) { await c.query('rollback').catch(() => {}); throw e; }
  finally { c.release(); }
}

/* ---------- ตาราง ---------- */
let ready;
const init = () => ready ||= tx(async q => {
  await q('select pg_advisory_xact_lock(7201)');
  if (!(await q(`select to_regclass('settings') t`))[0].t) await create(q);
  if (!(await q(`select 1 from settings where k = 'extras'`)).length) await realMenu(q);
  if (!(await q(`select 1 from settings where k = 'two_prices'`)).length) await twoPrices(q);
}).catch(e => { ready = null; throw e; });
async function create(q) {
  await q(`create table settings (k text primary key, v jsonb not null)`);
  await q(`create table menu (id uuid primary key default gen_random_uuid(), n int not null, name text not null, "desc" text not null default '', price int not null check (price >= 0), cat text not null, art text not null, c text not null, spicy boolean not null default false, add jsonb not null default '[]', out boolean not null default false, img uuid)`);
  await q(`create table images (id uuid primary key default gen_random_uuid(), data bytea not null)`);
  await q(`create table tables (id int primary key, code text not null unique, called_at timestamptz)`);
  await q(`create table orders (id uuid primary key, tbl int, q int, name text not null default '', items jsonb not null, total int not null, status text not null default 'new' check (status in ('new','cooking','done','paid','cancelled')), reason text not null default '', at timestamptz not null default now(), paid_at timestamptz, end_at timestamptz, ip text not null default '')`);
  await q(`create index on orders (status)`); await q(`create index on orders (paid_at)`);
  await q(`create table counters (day date primary key, n int not null)`);
  await q(`create table fails (ip text not null, at timestamptz not null default now())`);
  for (let i = 1; i <= 5; i++) await q('insert into tables (id, code) values ($1,$2)', [i, newCode()]);
}
// เปลี่ยนจากเมนูตัวอย่างเป็นเมนูจริงของร้าน ทำครั้งเดียว
async function realMenu(q) {
  await q(`alter table menu add column if not exists meat jsonb not null default '[]', add column if not exists ext boolean not null default false`);
  for (const [name, price, desc] of samples) await q('delete from menu where name = $1 and price = $2 and "desc" = $3 and img is null', [name, price, desc]);
  await q('update menu set n = n + $1', [MENU0.length]);
  for (const [i, m] of MENU0.entries()) await q('insert into menu (n, name, price, cat, art, c, spicy, add, meat, ext) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,true)', [i + 1, m.name, low(m.meat), m.cat, m.art, m.c, m.spicy, JSON.stringify(m.add), JSON.stringify(m.meat)]);
  await q(`insert into settings (k, v) values ('extras', $1), ('gone', '[]')`, [JSON.stringify(EXTRAS0)]);
}
// ราคาในแผ่นเมนูคือราคากลับบ้าน กินที่ร้านถูกกว่า 5 บาท (ผัก ท็อปปิ้ง คลุกข้าว ราคาเดียว) ทำครั้งเดียว
async function twoPrices(q) {
  await q('alter table menu add column if not exists home int check (home >= 0)');
  for (const m of await q('select id, meat from menu')) if (m.meat.length) {
    const l = m.meat.map(x => ({ n: x.n, p: Math.max(0, x.p - 5), h: x.p }));
    await q('update menu set meat = $2, price = $3 where id = $1', [m.id, JSON.stringify(l), low(l)]);
  }
  await q(`insert into settings (k, v) values ('two_prices', 'true')`);
}

/* ---------- รหัสเข้าใช้ ---------- */
const hash = (p, salt = randomBytes(16).toString('hex')) => salt + ':' + scryptSync(p, salt, 32).toString('hex');
const same = (p, h) => { const a = Buffer.from(hash(p, h.split(':')[0])), b = Buffer.from(h); return a.length === b.length && timingSafeEqual(a, b); };
const auth = async () => (await q(`select v from settings where k = 'auth'`))[0]?.v;
const sign = (s, body) => createHmac('sha256', s).update(body).digest('hex');
const cookie = (a, role) => {
  const age = role === 'owner' ? 7 * 86400 : 30 * 86400, body = `${role}.${Math.floor(Date.now() / 1000) + age}`;
  return `sid=${body}.${sign(a.secret, body)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
};
async function roleOf(req) {
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)sid=((owner|staff)\.(\d+))\.([0-9a-f]{64})(?:;|$)/);
  if (!m || +m[3] < Date.now() / 1000) return '';
  const a = await auth(); if (!a) return '';
  return timingSafeEqual(Buffer.from(sign(a.secret, m[1])), Buffer.from(m[4])) ? m[2] : '';
}
const pass = (p, min, label) => typeof p === 'string' && p.length >= min && p.length <= 100 ? p : bad(`${label}ต้องยาวอย่างน้อย ${min} ตัว`);

/* ---------- อ่านข้อมูล ---------- */
const MENU = `select id, n, name, "desc", price, home, cat, art, c, spicy, add, meat, ext, out, img from menu order by n, name`;
// extras = ผักและท็อปปิ้งที่ใช้ร่วมกันทุกเมนู, gone = ชื่อเนื้อสัตว์ ผัก ท็อปปิ้งที่หมด
const shelf = async (run = q) => ({ extras: [], gone: [], ...Object.fromEntries((await run(`select k, v from settings where k in ('extras', 'gone')`)).map(x => [x.k, x.v])) });
const ORDER = `select id, tbl as "table", q, name, items, total, status, reason, extract(epoch from at)*1000 as at from orders`;
const fix = l => l.map(o => ({ ...o, at: Math.round(Number(o.at)), type: o.table ? 'table' : 'takeaway' }));
const tableOf = async code => (await q('select id, called_at from tables where code = $1', [String(code)]))[0] || bad('QR นี้ใช้ไม่ได้แล้ว กรุณาเรียกพนักงาน', 404, 'table');

// เด็กเสิร์ฟสั่งแทนลูกค้า: desk คือเลขโต๊ะ 0 คือกลับบ้าน
const deskTable = async n => int(n, 0, 200) ? (await q('select id, called_at from tables where id = $1', [n]))[0] || bad('ไม่มีโต๊ะนี้แล้ว', 404) : null;
async function custState(u, desk) {
  const code = u.searchParams.get('t'), ids = (u.searchParams.get('ids') || '').split(',').filter(x => UUID.test(x)).slice(0, 30), t = desk != null ? await deskTable(desk) : code ? await tableOf(code) : null;
  const ring = desk != null && (await q(`select exists (select 1 from orders where status = 'new') or exists (select 1 from tables where called_at is not null) as x`))[0].x;
  const recent = `(id = any($1::uuid[]) and status = 'cancelled' and end_at > now() - interval '30 minutes')`;
  const [menu, more, orders] = await Promise.all([q(MENU), shelf(), t
    ? q(`${ORDER} where tbl = $2 and (status in ('new','cooking','done') or ${recent}) order by at`, [ids, t.id])
    : q(`${ORDER} where tbl is null and id = any($1::uuid[]) and (status in ('new','cooking','done') or ${recent}) order by at`, [ids])]);
  return { menu, ...more, ring, orders: fix(orders), table: t?.id || 0, calls: t?.called_at ? [{ table: t.id, at: +t.called_at }] : [] };
}
async function staffState() {
  const [orders, tables] = await Promise.all([q(`${ORDER} where status in ('new','cooking','done') order by at`), q('select id, called_at from tables order by id')]);
  return { orders: fix(orders), tables: tables.map(t => ({ id: t.id })), calls: tables.filter(t => t.called_at).map(t => ({ table: t.id, at: +t.called_at })) };
}
async function ownerState() {
  const [menu, more, tables] = await Promise.all([q(MENU), shelf(), q('select id, code from tables order by id')]);
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return { menu, ...more, tables, base: host ? 'https://' + host : '' };
}
async function sales() {
  const D = `(paid_at at time zone 'Asia/Bangkok')::date`;
  const days = await q(`select d::date::text as day, coalesce(sum(o.total),0)::int as total, count(o.id)::int as n, coalesce(sum(o.total - o.away),0)::int as dine, coalesce(sum(o.away),0)::int as home from generate_series(${TODAY} - 6, ${TODAY}, interval '1 day') d left join (select *, case when tbl is null then total else (select coalesce(sum((i->>'price')::int * (i->>'qty')::int), 0) from jsonb_array_elements(items) i where (i->>'home')::boolean and not coalesce((i->>'cut')::boolean, false)) end as away from orders) o on o.status = 'paid' and (o.paid_at at time zone 'Asia/Bangkok')::date = d::date group by d order by d`);
  const best = await q(`select i->>'name' as name, sum((i->>'qty')::int)::int as qty from orders, jsonb_array_elements(items) i where status = 'paid' and ${D} >= ${TODAY} - 6 and coalesce((i->>'cut')::boolean, false) = false group by 1 order by 2 desc, 1 limit 7`);
  return { days, best };
}

/* ---------- คำสั่งของลูกค้า ---------- */
// คิดราคาจากฐานข้อมูล k คือสิ่งที่เลือกไว้ ใช้ตอนเด็กเสิร์ฟกลับมาแก้
async function priceItems(q, list, seat) {
  const menu = await q('select id, name, price, home, spicy, add, meat, ext, out from menu where id = any($1::uuid[])', [list.map(i => uuid(i?.id))]), { extras, gone } = await shelf(q);
  // ราคาทั้งหมดมาจากฐานข้อมูล ไม่ใช้ราคาที่ส่งมาจากมือถือ
  return list.map(i => {
    const m = menu.find(x => x.id === i.id), home = !seat || !!i.home; // โต๊ะสั่งกลับบ้านเป็นรายจานได้
    if (!m || m.out) bad(m ? `${m.name} หมดแล้ว` : 'บางเมนูไม่มีขายแล้ว', 409, 'menu');
    const names = Array.isArray(i.add) ? i.add : [], meat = m.meat.find(x => x.n === i.meat);
    if (m.meat.length && !meat) bad(`เลือกเนื้อสัตว์ของ${m.name}ใหม่อีกครั้ง`, 409, 'menu');
    const add = [...m.add, ...(m.ext ? extras.filter(e => !m.add.some(a => a.n === e.n)) : [])].filter(a => names.includes(a.n));
    const none = [meat, ...add].find(x => x && gone.includes(x.n)); if (none) bad(`${none.n}หมดแล้ว กรุณาเลือกใหม่`, 409, 'menu');
    if (add.length !== new Set(names).size) bad('ตัวเลือกของเมนูเปลี่ยนไป กรุณาเลือกใหม่', 409, 'menu');
    const spice = m.spicy ? (SPICE.includes(i.spice) ? i.spice : SPICE[2]) : '';
    return { name: m.name + (meat ? ' ' + meat.n : ''), ...(seat && home ? { home } : {}), price: cost(meat || { p: m.price, h: m.home }, home) + add.reduce((s, a) => s + cost(a, home), 0), qty: int(i.qty, 1, 20), opt: [spice, ...add.map(a => a.n)].filter(Boolean).join(', '), note: text(i.note, 100), k: { id: m.id, meat: meat?.n || '', add: add.map(a => a.n), spice } };
  });
}
async function placeOrder(b, ip, desk) {
  const id = uuid(b.id);
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > 40) bad('ยังไม่มีรายการอาหาร');
  const t = desk ? await deskTable(b.desk) : b.t ? await tableOf(b.t) : null, name = t ? '' : text(b.name, 40) || (desk ? '' : bad('ใส่ชื่อผู้รับก่อน'));
  const out = await tx(async q => {
    const [old] = await q('select q from orders where id = $1', [id]); if (old) return { q: old.q };
    const [{ n }] = await q(`select count(*)::int as n from orders where status = 'new' and ${t ? 'tbl = $1' : 'tbl is null and ip = $1'}`, [t ? t.id : ip]);
    if (n >= 10 && !desk) bad('มีออเดอร์รอร้านรับอยู่หลายใบแล้ว กรุณารอสักครู่', 429);
    const items = await priceItems(q, b.items, !!t);
    const total = items.reduce((s, i) => s + i.price * i.qty, 0);
    if (total !== b.total) bad('ราคาเพิ่งเปลี่ยน กรุณาตรวจยอดอีกครั้ง', 409, 'menu');
    const made = await q('insert into orders (id, tbl, name, items, total, ip, status) values ($1,$2,$3,$4,$5,$6,$7) on conflict (id) do nothing returning id', [id, t?.id ?? null, name, JSON.stringify(items), total, ip, desk ? 'cooking' : 'new']);
    if (!made.length) return { q: (await q('select q from orders where id = $1', [id]))[0]?.q };
    if (t) return { q: null };
    const [c] = await q(`insert into counters (day, n) values (${TODAY}, 1) on conflict (day) do update set n = counters.n + 1 returning n`);
    await q('update orders set q = $2 where id = $1', [id, c.n]);
    return { q: c.n };
  });
  // เครื่องเด็กเสิร์ฟใช้ข้อมูลนี้พิมพ์ใบครัวทันที
  return desk ? { ...out, order: fix(await q(`${ORDER} where id = $1`, [id]))[0] } : out;
}

/* ---------- คำสั่งของร้าน ---------- */
const ids = v => Array.isArray(v) && v.length && v.length <= 100 ? v.map(uuid) : bad('ข้อมูลไม่ถูกต้อง');
const MOVED = 'ออเดอร์นี้เพิ่งถูกเปลี่ยนจากอีกเครื่อง ตรวจอีกครั้ง';
const staff = {
  move: b => tx(async q => {
    const l = ids(b.ids), S = ['new', 'cooking', 'done', 'cancelled', 'paid'];
    if (!S.includes(b.from) || !['new', 'cooking', 'done', 'cancelled'].includes(b.to)) bad('สถานะไม่ถูกต้อง');
    const r = await q(`update orders set status = $2, paid_at = null, reason = $4, end_at = case when $2 = 'cancelled' then now() end where id = any($1::uuid[]) and status = $3 returning id`, [l, b.to, b.from, b.to === 'cancelled' ? text(b.reason, 80) : '']);
    if (r.length !== l.length) bad(MOVED, 409);
  }),
  cut: b => tx(async q => {
    const [o] = await q(`select items from orders where id = $1 and status = 'new' for update`, [uuid(b.id)]); if (!o) bad(MOVED, 409);
    o.items[int(b.n, 0, o.items.length - 1)].cut = !!b.cut;
    const left = o.items.filter(i => !i.cut); if (!left.length) bad('เหลือรายการสุดท้าย ให้กดไม่รับออเดอร์แทน');
    await q('update orders set items = $2, total = $3 where id = $1', [b.id, JSON.stringify(o.items), left.reduce((s, i) => s + i.price * i.qty, 0)]);
  }),
  // แก้ออเดอร์: จานเดิมส่งเลขลำดับ (keep) คงราคาเดิมไว้ จานใหม่คิดราคาปัจจุบัน จานเดิมที่ไม่ส่งมาคือถูกแทนที่
  edit: b => tx(async q => {
    const [o] = await q(`select tbl, items from orders where id = $1 and status in ('new','cooking') for update`, [uuid(b.id)]);
    if (!o || JSON.stringify(o.items) !== b.was) bad(MOVED, 409, 'moved');
    if (!Array.isArray(b.items) || b.items.length > 60) bad('ข้อมูลไม่ถูกต้อง');
    const kept = new Set(), fresh = await priceItems(q, b.items.filter(i => i?.keep == null), o.tbl != null);
    const items = b.items.map(i => {
      if (i?.keep == null) return fresh.shift();
      const n = int(i.keep, 0, o.items.length - 1); if (kept.has(n)) bad('ข้อมูลไม่ถูกต้อง'); kept.add(n);
      return i.cut ? { ...o.items[n], cut: true } : { ...o.items[n], cut: false, qty: int(i.qty, 1, 20), note: text(i.note, 100) };
    });
    items.push(...o.items.filter((x, n) => x.cut && !kept.has(n)));
    const left = items.filter(i => !i.cut); if (!left.length) bad('ถ้าจะเอาออกทั้งหมด ให้กดยกเลิกออเดอร์แทน');
    const total = left.reduce((s, i) => s + i.price * i.qty, 0); if (total !== b.total) bad('ราคาเพิ่งเปลี่ยน กรุณาตรวจยอดอีกครั้ง', 409, 'menu');
    await q('update orders set items = $2, total = $3 where id = $1', [b.id, JSON.stringify(items), total]);
    return { order: fix(await q(`${ORDER} where id = $1`, [b.id]))[0] };
  }),
  pay: b => tx(async q => {
    const l = ids(b.ids), one = await q('select tbl from orders where id = $1', [l[0]]); if (!one.length) bad(MOVED, 409);
    const t = one[0].tbl; if (t) await q('select 1 from tables where id = $1 for update', [t]);
    const r = await q(`select id, status, total from orders where ${t ? `tbl = ${t} and status in ('new','cooking','done')` : 'id = any($1::uuid[])'} for update`, t ? [] : [l]);
    if (r.length !== l.length || r.some(o => o.status !== 'done' || !l.includes(o.id)) || r.reduce((s, o) => s + o.total, 0) !== b.total) bad('บิลเพิ่งเปลี่ยน ตรวจยอดอีกครั้ง', 409);
    await q(`update orders set status = 'paid', paid_at = now() where id = any($1::uuid[])`, [l]);
  }),
  came: b => q('update tables set called_at = null where id = $1', [int(b.table, 1, 200)])
};
const priced = (l, max) => {
  const r = (Array.isArray(l) ? l : []).slice(0, max).map(a => ({ n: text(a?.n, 40) || bad('ตัวเลือกไม่มีชื่อ'), p: int(a?.p, 0, 100000), ...(a.h == null || a.h === a.p ? {} : { h: int(a.h, 0, 100000) }) }));
  return new Set(r.map(a => a.n)).size === r.length ? r : bad('ตัวเลือกมีชื่อซ้ำกัน');
};
const owner = {
  async item(b) {
    const add = priced(b.add, 20), meat = priced(b.meat, 30);
    const v = [text(b.name, 60) || bad('ใส่ชื่อเมนูก่อน'), text(b.desc, 120), meat.length ? low(meat) : int(b.price, 0, 100000), text(b.cat, 40) || bad('ใส่หมวดก่อน'), text(b.art, 20), /^#[0-9a-f]{6}$/i.test(b.c) ? b.c : '#d9601c', !!b.spicy, JSON.stringify(add), b.img ? uuid(b.img) : null, uuid(b.id), JSON.stringify(meat), !!b.ext, meat.length || b.home == null || b.home === b.price ? null : int(b.home, 0, 100000)];
    await q(`insert into menu (name, "desc", price, cat, art, c, spicy, add, img, id, meat, ext, home, n) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,(select coalesce(max(n),0)+1 from menu)) on conflict (id) do update set name=$1, "desc"=$2, price=$3, cat=$4, art=$5, c=$6, spicy=$7, add=$8, img=$9, meat=$11, ext=$12, home=$13`, v);
    await q(`delete from images where id not in (select img from menu where img is not null) and id <> $1`, [b.img || '00000000-0000-0000-0000-000000000000']);
  },
  extras: b => tx(async q => {
    const l = priced(b.extras, 80).map((x, i) => ({ g: text(b.extras[i].g, 40) || bad('ของเสริมไม่มีหมวด'), ...x }));
    await q(`update settings set v = $1 where k = 'extras'`, [JSON.stringify(l)]);
  }),
  gone: b => tx(async q => {
    const n = text(b.n, 40) || bad('ข้อมูลไม่ถูกต้อง'), [{ v }] = await q(`select v from settings where k = 'gone' for update`);
    const l = v.filter(x => x !== n); if (b.gone) l.push(n);
    await q(`update settings set v = $1 where k = 'gone'`, [JSON.stringify(l.slice(-200))]);
  }),
  del: b => q('delete from menu where id = $1', [uuid(b.id)]),
  out: b => q('update menu set out = $2 where id = $1', [uuid(b.id), !!b.out]),
  async photo(b) {
    const d = Buffer.from(String(b.data || ''), 'base64');
    if (d.length > 1.5e6 || d[0] !== 0xff || d[1] !== 0xd8 || d[2] !== 0xff) bad('ใช้รูปนี้ไม่ได้ ลองรูปอื่น');
    return (await q('insert into images (data) values ($1) returning id', [d]))[0];
  },
  addTable: () => tx(async q => { await q('lock table tables in exclusive mode'); const [{ n }] = await q('select coalesce(max(id),0)+1 as n from tables'); if (n > 60) bad('เพิ่มโต๊ะได้ไม่เกิน 60 โต๊ะ'); await q('insert into tables (id, code) values ($1,$2)', [n, newCode()]); }),
  delTable: () => tx(async q => { const [t] = await q('select id from tables order by id desc limit 1 for update'); if (!t || t.id === 1) bad('ต้องมีอย่างน้อย 1 โต๊ะ'); if ((await q(`select 1 from orders where tbl = $1 and status in ('new','cooking','done') limit 1`, [t.id])).length) bad(`โต๊ะ ${t.id} ยังมีบิลค้าง`); await q('delete from tables where id = $1', [t.id]); }),
  recode: b => q('update tables set code = $2 where id = $1', [int(b.table, 1, 200), newCode()]),
  wipe: () => tx(async q => { await q('delete from orders'); await q('delete from counters'); await q('update tables set called_at = null'); }),
  async passwords(b) {
    const a = await auth(); if (!same(String(b.now ?? ''), a.owner)) bad('รหัสเจ้าของร้านปัจจุบันไม่ถูกต้อง', 403);
    const n = { secret: randomBytes(32).toString('hex'), owner: b.owner ? hash(pass(b.owner, 8, 'รหัสเจ้าของร้าน')) : a.owner, staff: b.staff ? hash(pass(b.staff, 6, 'รหัสเด็กเสิร์ฟ')) : a.staff };
    if (b.owner && b.owner === b.staff) bad('รหัสสองชุดต้องไม่เหมือนกัน');
    await q(`update settings set v = $1 where k = 'auth'`, [n]); return { cookie: cookie(n, 'owner') };
  }
};
async function login(b, ip) {
  const a = await auth(); if (!a) bad('ยังไม่ได้ตั้งรหัส', 409, 'setup');
  await q(`delete from fails where at < now() - interval '15 minutes'`);
  if ((await q('select count(*)::int as n from fails where ip = $1', [ip]))[0].n >= 8) bad('ใส่รหัสผิดหลายครั้ง รอ 15 นาทีแล้วลองใหม่', 429);
  const p = String(b.pass ?? '').slice(0, 100), role = same(p, a.owner) ? 'owner' : b.role === 'staff' && same(p, a.staff) ? 'staff' : '';
  if (!role) { await q('insert into fails (ip) values ($1)', [ip]); bad('รหัสไม่ถูกต้อง', 403); }
  return { cookie: cookie(a, role), role };
}
async function setup(b) {
  if (b.owner === b.staff) bad('รหัสสองชุดต้องไม่เหมือนกัน');
  const a = { secret: randomBytes(32).toString('hex'), owner: hash(pass(b.owner, 8, 'รหัสเจ้าของร้าน')), staff: hash(pass(b.staff, 6, 'รหัสเด็กเสิร์ฟ')) };
  if (!(await q(`insert into settings (k, v) values ('auth', $1) on conflict do nothing returning k`, [a])).length) bad('ตั้งรหัสไปแล้ว', 409);
  return { cookie: cookie(a, 'owner'), role: 'owner' };
}

/* ---------- รับคำขอ ---------- */
const json = (o, status = 200, head = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...head } });
async function handle(req) {
  const u = new URL(req.url, 'http://x'), a = u.searchParams.get('a') || '', ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim().slice(0, 60);
  if (!pool) bad('ยังไม่ได้ต่อฐานข้อมูล', 503, 'nodb');
  await init();
  if (req.method === 'GET') {
    if (a === 'img') {
      const [r] = await q('select data from images where id = $1', [uuid(u.searchParams.get('id'))]); if (!r) bad('ไม่พบรูป', 404);
      return new Response(r.data, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' } });
    }
    let d;
    if (a === 'cust') { const k = u.searchParams.get('desk'); if (k != null && !await roleOf(req)) bad('ต้องเข้ารหัสก่อน', 401, (await auth()) ? 'login' : 'setup'); d = await custState(u, k == null ? null : +k); }
    else if (['staff', 'owner', 'sales'].includes(a)) {
      const role = await roleOf(req);
      if (!role || a !== 'staff' && role !== 'owner') bad('ต้องเข้ารหัสก่อน', 401, (await auth()) ? 'login' : 'setup');
      d = await { staff: staffState, owner: ownerState, sales }[a]();
    } else bad('ไม่พบคำสั่ง', 404);
    const h = createHash('sha1').update(JSON.stringify(d)).digest('hex');
    return json(u.searchParams.get('h') === h ? { same: true } : { ...d, h });
  }
  if (req.method !== 'POST') bad('ไม่รองรับ', 405);
  // กันเว็บอื่นสั่งแทนผู้ใช้ที่ล็อกอินอยู่
  const from = req.headers.get('origin'), host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (!from || new URL(from).host !== host || !(req.headers.get('content-type') || '').startsWith('application/json')) bad('คำขอไม่ถูกต้อง', 403);
  const b = await req.json().catch(() => null); if (!b || typeof b !== 'object' || Array.isArray(b)) bad('ข้อมูลไม่ถูกต้อง');
  if (a === 'order') { const desk = b.desk != null; if (desk && !await roleOf(req)) bad('ต้องเข้ารหัสก่อน', 401, 'login'); return json(await placeOrder(b, ip, desk)); }
  if (a === 'call') { const t = await tableOf(b.t); await q('update tables set called_at = coalesce(called_at, now()) where id = $1', [t.id]); return json({}); }
  if (a === 'logout') return json({}, 200, { 'set-cookie': 'sid=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0' });
  let r;
  if (a === 'login') r = await login(b, ip);
  else if (a === 'setup') r = await setup(b);
  else {
    const f = Object.hasOwn(staff, a) ? staff[a] : Object.hasOwn(owner, a) ? owner[a] : bad('ไม่พบคำสั่ง', 404), role = await roleOf(req);
    if (!role || Object.hasOwn(owner, a) && role !== 'owner') bad('ต้องเข้ารหัสก่อน', 401, 'login');
    r = await f(b);
  }
  const { cookie: c, ...out } = Array.isArray(r) || !r ? {} : r;
  return json(out, 200, c ? { 'set-cookie': c } : {});
}
export default {
  async fetch(req) {
    try { return await handle(req); }
    catch (e) {
      if (e instanceof Stop) return json({ error: e.message, code: e.code }, e.status);
      console.error(e); return json({ error: 'ระบบขัดข้อง ลองอีกครั้ง', code: 'server' }, 500);
    }
  }
};
