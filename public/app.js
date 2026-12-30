{
const $ = s => document.querySelector(s), app = $('#app'), dlg = $('#dlg');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = v => Number(v) || 0;
const baht = v => num(v).toLocaleString('th-TH') + ' บาท';
const time = t => new Date(num(t)).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.';
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('roi.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('roi.' + k, JSON.stringify(v)); } catch {} }
};
const S = { menu: null, extras: [], gone: [], orders: null, tables: [], calls: [], sales: null, base: '', h: '', role: '', gate: '', err: '', stale: '', cat: '', find: '', page: 'menu', tab: 'menu', ring: false, cart: [], mode: '', name: '', draft: null, sound: store.get('sound', true), paused: false, seen: new Set() };

/* ---------- เส้นทาง ---------- */
function route() {
  const h = location.hash.slice(1), m = h.match(/^t-([0-9a-f]{12})$/);
  if (m) return { v: 'cust', code: m[1], seat: true, table: 0, key: h };
  const d = h.match(/^order-(\d{1,3})$/); // เด็กเสิร์ฟสั่งแทนลูกค้า 0 คือกลับบ้าน
  if (d) return { v: 'cust', desk: true, seat: +d[1] > 0, table: +d[1], key: h };
  const e = h.match(/^edit-(\d{1,3})-([0-9a-f-]{36})$/); // เด็กเสิร์ฟแก้ออเดอร์เดิม
  if (e) return { v: 'cust', desk: true, edit: e[2], seat: +e[1] > 0, table: +e[1], key: h };
  if (h === 'takeaway') return { v: 'cust', table: 0, key: h };
  if (h === 'staff' || h === 'owner') return { v: h };
  return { v: 'home' };
}
let R = route();
function go() {
  R = route(); S.cat = S.find = S.mode = S.name = ''; S.page = 'menu'; if (dlg.open) dlg.close();
  S.orders = S.menu = S.sales = null; S.calls = []; S.err = S.stale = S.h = S.gate = ''; S.paused = false;
  if (R.desk) S.mode = 'dine';
  if (R.v === 'cust') S.cart = R.edit ? [] : store.get('cart.' + R.key, []);
  if (R.edit) S.page = 'cart';
  render(); scrollTo(0, 0); poll();
}
addEventListener('hashchange', go);

/* ---------- ตัวช่วยข้อมูล ---------- */
const items = () => S.menu || [];
const find = id => items().find(m => m.id === id);
const order = id => (S.orders || []).find(o => o.id === id);
const lines = o => Array.isArray(o.items) ? o.items : [];
const sum = l => l.reduce((a, i) => a + num(i.price) * num(i.qty), 0);
const live = o => ['new', 'cooking', 'done'].includes(o.status);
const ofTable = t => (S.orders || []).filter(o => live(o) && o.type === 'table' && num(o.table) === t);
const who = o => o.type === 'table' ? 'โต๊ะ ' + num(o.table) : 'คิว ' + num(o.q);
const pic = m => m.img && /^[\w-]+$/.test(m.img) ? `<img src="/api?a=img&id=${m.img}" alt="">` : art(m.art, m.c);
const own = m => Array.isArray(m.add) ? m.add : [], meats = m => Array.isArray(m.meat) ? m.meat : [];
const adds = m => [...own(m), ...(m.ext ? S.extras.filter(e => !own(m).some(a => a.n === e.n)) : [])];
// ราคาสองแบบ: p กินที่ร้าน, h กลับบ้าน (ไม่มี h คือราคาเท่ากัน) QR กลับบ้านใช้ราคากลับบ้าน QR โต๊ะแล้วแต่ลูกค้าเลือกทีละจาน
const away = () => !R.seat || S.mode === 'home';
const cost = (x, home = away()) => num(home ? x.h ?? x.p : x.p), flat = m => ({ p: m.price, h: m.home });
const from = (m, home) => meats(m).length ? Math.min(...meats(m).map(x => cost(x, home))) : cost(flat(m), home);
const gone = n => S.gone.includes(n), noneLeft = m => m.out || meats(m).length > 0 && meats(m).every(x => gone(x.n));
// ตะกร้าเก็บแค่รหัสเมนูกับตัวเลือก ราคาคิดจากเมนูล่าสุดเสมอ
const cartLine = c => {
  if (c.keep != null) return { ...c.item, qty: c.qty, note: c.note, cut: !!c.cut, out: false }; // จานเดิมในออเดอร์ที่กำลังแก้ ใช้ราคาเดิม
  const m = find(c.id); if (!m) return null;
  const a = adds(m).filter(x => c.add.includes(x.n)), t = meats(m).find(x => x.n === c.meat), home = !R.seat || !!c.home;
  return { id: m.id, name: m.name + (c.meat ? ' ' + c.meat : ''), home: R.seat && home, price: cost(t || flat(m), home) + a.reduce((s, x) => s + cost(x, home), 0), qty: c.qty, opt: [c.spice, ...a.map(x => x.n)].filter(Boolean).join(', '), note: c.note, out: !!m.out || !!t !== meats(m).length > 0 || a.length < c.add.length || [t, ...a].some(x => x && gone(x.n)) };
};
const cart = () => S.cart.map(cartLine).filter(l => l && !l.cut);
function loadEdit() {
  const o = order(R.edit); if (!R.edit || R.was || !o || !['new', 'cooking'].includes(o.status)) return;
  R.was = JSON.stringify(o.items); R.no = o.q;
  S.cart = lines(o).map((i, n) => ({ keep: n, item: i, qty: num(i.qty), note: i.note || '', home: !!i.home, cut: !!i.cut, ...(i.k || {}) })).filter(c => !c.cut);
}
const saveCart = () => R.edit || store.set('cart.' + R.key, S.cart);

let tt;
function toast(msg, undo) {
  const t = $('#toast'); t.innerHTML = `<span>${esc(msg)}</span>` + (undo ? '<button>เลิกทำ</button>' : '');
  if (undo) t.querySelector('button').onclick = () => { t.className = ''; undo(); };
  t.className = 'on'; clearTimeout(tt); tt = setTimeout(() => t.className = '', undo ? 8000 : 4000);
  (dlg.open ? dlg : document.body).append(t);
}
async function attempt(fn, el) {
  if (el) el.disabled = true;
  try { await fn(); await poll(); return true; }
  catch (e) { if (e.code === 'login') S.h = ''; toast(e.message); poll(); return false; }
  finally { if (el?.isConnected) el.disabled = false; }
}
async function move(ids, from, to, msg, el, reason) {
  const l = ids.map(order).filter(Boolean), good = await attempt(async () => { await api('move', { ids, from, to, reason }); kitchen(l, from, to); }, el);
  if (!good) return false;
  toast(msg, () => attempt(async () => { await api('move', { ids, from: to, to: from }); kitchen(l, to, from); }));
  return good;
}

/* ---------- คุยกับเซิร์ฟเวอร์ ---------- */
let gen = 0, timer, fails = 0, touched = Date.now();
async function call(url, opt) {
  let res, d; const stop = new AbortController(), t = setTimeout(() => stop.abort(), 20000);
  try { res = await fetch(url, { ...opt, signal: stop.signal }); d = await res.json(); } catch { throw new Error('เชื่อมต่อไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง'); } finally { clearTimeout(t); }
  if (!res.ok) throw Object.assign(new Error(d.error || 'ลองอีกครั้ง'), { code: d.code, status: res.status });
  return d;
}
async function api(a, body = {}) {
  gen++; try { return await call('/api?a=' + a, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); } finally { gen++; }
}
// ถามข้อมูลล่าสุดเป็นระยะ: เด็กเสิร์ฟ 3 วินาที ลูกค้า 5 วินาที เจ้าของร้าน 15 วินาที
async function poll() {
  clearTimeout(timer); if (R.v === 'home' || S.paused) return;
  const g = ++gen, v = R.v, u = new URLSearchParams({ a: v === 'owner' && S.tab === 'sales' ? 'sales' : v, h: S.h });
  if (v === 'cust') { if (R.desk) u.set('desk', R.table); else if (R.code) u.set('t', R.code); u.set('ids', R.edit || store.get('mine', []).join()); }
  let dead = false;
  try {
    const d = await call('/api?' + u); if (g !== gen) return;
    const was = S.stale || S.gate || S.err || fails; fails = 0; S.stale = S.gate = S.err = '';
    if (!d.same) take(d); else if (was) later();
  } catch (e) {
    if (g !== gen) return; S.h = '';
    if (e.status === 401) { S.gate = e.code; dead = true; }
    else if (e.code === 'nodb' || e.code === 'table') { S.err = e.code === 'nodb' ? 'ยังไม่ได้ต่อฐานข้อมูล เปิด Vercel ไปที่ Storage สร้าง Neon ต่อกับโปรเจกต์นี้ แล้วกด Redeploy' : e.message; dead = true; }
    else if (++fails > 1) S.stale = 'การเชื่อมต่อหลุด กำลังเชื่อมต่อใหม่';
    if (dead || fails === 2) later();
  } finally {
    if (g === gen) { clearTimeout(timer); if (!dead) timer = setTimeout(tick, { staff: 3000, cust: 5000, owner: 15000 }[v]); }
  }
}
function tick() {
  if (R.v !== 'staff' && document.hidden) return; // กลับมาเปิดจอแล้วค่อยถามใหม่
  // เปิดหน้าทิ้งไว้ข้ามคืน: พักการเชื่อมต่อเพื่อไม่ให้ฐานข้อมูลทำงานตลอด
  if (R.v === 'staff' && Date.now() - touched > 4 * 36e5 && !(S.orders || []).length) { S.paused = true; return render(); }
  poll();
}
document.addEventListener('visibilitychange', () => { if (document.hidden) return; poll(); });
for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => touched = Date.now(), true);
function take(d) {
  const known = S.orders && new Set(S.orders.map(o => o.id)), rang = S.calls.length, first = !S.orders;
  S.h = d.h;
  if (d.days) S.sales = d;
  for (const k of ['menu', 'orders', 'calls', 'extras', 'gone']) if (d[k]) S[k] = d[k];
  if (Array.isArray(d.tables)) S.tables = d.tables;
  if (d.base != null) S.base = d.base;
  if (R.v === 'cust') R.table = d.table;
  S.ring = !!d.ring; loadEdit();
  if (d.orders?.length) touched = Date.now();
  if (!first && R.v === 'staff' && (S.orders.some(o => o.status === 'new' && !known.has(o.id)) || S.calls.length > rang) && waiting()) beep();
  later();
}

/* ---------- หน้าเริ่ม ---------- */
const home = () => `
<div class="hero"><div class="wrap"><div class="txt"><h1>หรอยของแทร่</h1><p>นั่งกินที่ร้าน สแกน QR บนโต๊ะเพื่อสั่งอาหาร</p><a class="door take" href="#takeaway"><b>สั่งกลับบ้าน</b><small>สั่งแล้วได้เลขคิว จ่ายและรับที่เคาน์เตอร์</small></a></div><div class="pic">${art('curry', '#e8871a')}</div></div></div>
<div class="wrap crew"><a href="#staff">เด็กเสิร์ฟ</a><a href="#owner">เจ้าของร้าน</a></div>`;

/* ---------- หน้าลูกค้า ---------- */
const ICON = {
  menu: '<path d="M3 11h18a9 8 0 0 1-6 8H9a9 8 0 0 1-6-8ZM8 7c0-2 2-2 2-4M13 7c0-2 2-2 2-4"/>', cart: '<path d="M3 4h2l2.5 11h10L20 7H6"/><circle cx="9" cy="19.5" r="1.4"/><circle cx="16" cy="19.5" r="1.4"/>',
  orders: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>', bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4M12 5V3"/>'
};
const icon = k => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;
function mine() {
  const my = store.get('mine', []);
  return (S.orders || []).filter(o => (R.table ? o.type === 'table' && num(o.table) === R.table && (live(o) || my.includes(o.id)) : o.type === 'takeaway' && my.includes(o.id)) && (live(o) || o.status === 'cancelled' && Date.now() - num(o.endAt) < 18e5)).sort((a, b) => a.at - b.at);
}
function pOrders() {
  const l = mine(), names = R.table ? ['รอร้านรับ', 'กำลังทำ', 'เสิร์ฟแล้ว'] : ['รอร้านรับ', 'กำลังทำ', 'พร้อมรับ'];
  if (!l.length) return '<p class="none">ยังไม่มีออเดอร์ เลือกอาหารจากหน้าเมนูได้เลย</p>';
  return `<div class="mine"><h2>${R.table ? 'ออเดอร์ของโต๊ะนี้' : 'ออเดอร์ของคุณ'}</h2>${l.slice().reverse().map(o => {
    const n = ['new', 'cooking', 'done'].indexOf(o.status);
    return `<article class="card ord">${R.table ? '' : `<div class="q">คิว ${num(o.q)}</div>`}<small>สั่งเมื่อ ${time(o.at)}</small>${lines(o).map(i => `<div class="li ${i.cut ? 'cut' : ''}"><span>${num(i.qty)}× ${esc(i.name)}${box(i)}<small>${i.cut ? 'ร้านเอาออก ไม่คิดเงิน' : esc([i.opt, i.note].filter(Boolean).join(' · '))}</small></span><span class="num">${baht(num(i.price) * num(i.qty))}</span></div>`).join('')}${n < 0 ? `<p class="bad">ร้านยกเลิกออเดอร์นี้: ${esc(o.reason)}</p>` : `<div class="steps">${names.map((s, i) => `<span class="${i <= n ? 'on' : ''}">${s}</span>`).join('')}</div>`}</article>`;
  }).join('')}<div class="tot"><span>รวม</span><b class="num">${baht(l.filter(live).reduce((a, o) => a + num(o.total), 0))}</b></div><p class="mut">จ่ายที่เคาน์เตอร์ ${R.table ? `แจ้งโต๊ะ ${R.table}` : 'ตอนรับอาหาร แจ้งเลขคิว'}</p></div>`;
}
// ป้ายบอกว่าจานนี้ใส่กล่อง ใช้กับรายการกลับบ้านในบิลของโต๊ะ
const box = i => i.home ? '<em class="box">กลับบ้าน</em>' : '';
const kind = o => { if (o.type !== 'table') return 'กลับบ้าน'; const l = lines(o).filter(i => !i.cut && !i.off), n = l.filter(i => i.home).length; return !n ? 'กินที่ร้าน' : n === l.length ? 'กลับบ้าน' : 'กินที่ร้าน + กลับบ้าน'; };
const MODES = [['dine', 'ทานที่ร้าน'], ['home', 'สั่งกลับบ้าน']];
const choose = () => `<div class="pickmode"><h2>วันนี้รับแบบไหน</h2>${MODES.map(([k, t]) => `<button data-a="mode" data-m="${k}"><b>${t}</b><small>${k === 'dine' ? 'เสิร์ฟที่โต๊ะ' : 'ใส่กล่อง ราคากลับบ้าน'}</small></button>`).join('')}<p class="mut">เปลี่ยนได้ตลอดระหว่างสั่ง</p></div>`;
function pMenu() {
  if (R.seat && !S.mode) return choose();
  const cats = [...new Set(items().map(m => m.cat))];
  if (!cats.length) return '<p class="none">ร้านยังไม่ได้ใส่เมนู</p>';
  return `${R.seat ? `<div class="seg" role="group" aria-label="รับแบบไหน">${MODES.map(([k, t]) => `<button data-a="mode" data-m="${k}" aria-pressed="${S.mode === k}">${t}</button>`).join('')}</div>` : ''}<input id="find" type="search" placeholder="ค้นหาเมนู" aria-label="ค้นหาเมนู" autocomplete="off" value="${esc(S.find)}">
<nav class="cats" aria-label="หมวดอาหาร"><button data-a="cat" data-c="" aria-pressed="${!S.cat}">ทั้งหมด</button>${cats.map(x => `<button data-a="cat" data-c="${esc(x)}" aria-pressed="${S.cat === x}">${esc(x)}</button>`).join('')}</nav>
${cats.filter(x => !S.cat || S.cat === x).map(x => `<section class="grp"><h2>${esc(x)}</h2>${items().filter(m => m.cat === x).map(m => `<button class="dish" data-a="pick" data-id="${esc(m.id)}" data-s="${esc(m.name + ' ' + m.desc)}" ${noneLeft(m) ? 'disabled' : ''}><span class="ph">${pic(m)}</span><span class="nm"><b>${esc(m.name)}</b><small>${esc(m.desc)}</small></span><span class="end"><span class="pr num">${meats(m).length > 1 ? '<small>เริ่ม</small> ' : ''}฿${from(m)}</span>${noneLeft(m) ? '<small>หมด</small>' : '<span class="plus" aria-hidden="true"></span>'}</span></button>`).join('')}</section>`).join('')}<p class="none" id="nofind" hidden>ไม่พบเมนูที่ค้นหา</p>`;
}
function filter() {
  const q = S.find.trim().toLowerCase(); let any = false;
  document.querySelectorAll('.grp').forEach(g => { let n = 0; g.querySelectorAll('.dish').forEach(d => { d.hidden = !d.dataset.s.toLowerCase().includes(q); if (!d.hidden) n++; }); g.hidden = !n; any ||= n > 0; });
  if ($('#nofind')) $('#nofind').hidden = any;
}
const cartRows = () => S.cart.map((x, i) => ({ i, l: cartLine(x) })).filter(x => x.l);
function pCart() {
  if (R.edit && !R.was) return '<p class="none">ออเดอร์นี้แก้ไม่ได้แล้ว อาจเสิร์ฟ จ่ายเงิน หรือยกเลิกไปแล้ว</p>';
  const c = cartRows(); if (!c.length) return '<p class="none">ตะกร้ายังว่าง เลือกอาหารจากหน้าเมนูได้เลย</p>';
  return `<form data-f="send"><h2>${R.edit ? 'รายการในออเดอร์' : 'รายการที่จะสั่ง'}</h2>${c.map(({ i, l }) => `<div class="card line ${l.cut ? 'off' : ''}"><div><b>${esc(l.name)}</b>${box(l)}<small>${esc([l.opt, l.note].filter(Boolean).join(' · '))}</small>${l.out ? '<span class="bad">มีของหมดหรือเมนูเปลี่ยน กรุณาเอาออกแล้วเลือกใหม่</span>' : `<span class="num">${baht(l.price * l.qty)}</span>`}</div>${l.cut ? `<button type="button" data-a="uncut" data-i="${i}">ใส่คืน</button></div>` : `${R.edit && find(S.cart[i].id) ? `<button type="button" data-a="redo" data-i="${i}">แก้</button>` : ''}<div class="qty"><button type="button" data-a="cq" data-i="${i}" data-d="-1" aria-label="ลด ${esc(l.name)}">−</button><b>${l.qty}</b><button type="button" data-a="cq" data-i="${i}" data-d="1" aria-label="เพิ่ม ${esc(l.name)}">+</button></div></div>`}`).join('')}
${R.edit ? '<button type="button" data-a="page" data-p="menu">เพิ่มอาหาร</button>' : ''}${R.table || R.edit ? '' : `<label>ชื่อผู้รับ ${R.desk ? '<small>(ไม่ใส่ก็ได้)</small>' : ''}<input id="cname" maxlength="40" ${R.desk ? 'autocomplete="off"' : 'required autocomplete="given-name"'} value="${esc(R.desk ? S.name : store.get('name', ''))}"></label>`}
<div class="tot"><span>รวม</span><b class="num">${baht(sum(cart()))}</b></div><p class="mut">${R.edit ? 'ถ้าออเดอร์นี้เข้าครัวแล้ว จะพิมพ์ใบแก้ไขให้ครัวเมื่อบันทึก' : 'จ่ายเงินที่เคาน์เตอร์'}</p><button class="go" ${c.some(x => x.l.out) || !cart().length ? 'disabled' : ''}>${R.edit ? 'บันทึกการแก้ไข' : R.desk ? 'ส่งเข้าครัว' : 'ส่งออเดอร์'}</button></form>`;
}
const calling = t => S.calls.find(c => c.table === t);
function customer() {
  const c = cart(), n = c.reduce((a, i) => a + i.qty, 0), act = mine().filter(live).length;
  return `<div class="phone ${R.desk ? 'desk' : ''}"><header class="top"><h1>${R.edit ? 'แก้ออเดอร์' : R.desk ? 'เพิ่มออเดอร์' : 'หรอยของแทร่'}</h1>${R.desk ? '<a href="#staff">กลับหน้าเด็กเสิร์ฟ</a>' : ''}</header>${R.desk && S.ring ? '<a class="mute" href="#staff">มีออเดอร์ใหม่หรือลูกค้าเรียก แตะเพื่อกลับไปดู</a>' : ''}
<div class="body"><div class="row pills"><span class="where">${R.table ? 'โต๊ะ ' + R.table : R.no ? 'คิว ' + R.no : 'สั่งกลับบ้าน'}</span>${R.table && !R.desk ? `<button class="call sp" data-a="call" ${calling(R.table) ? 'disabled' : ''}>${icon('bell')}${calling(R.table) ? 'เรียกแล้ว รอสักครู่' : 'เรียกพนักงาน'}</button>` : ''}</div>
${{ menu: pMenu, cart: pCart, orders: pOrders }[S.page]()}</div>
<div class="foot">${n && S.page === 'menu' ? `<button class="go see" data-a="page" data-p="cart"><span class="cnt">${n}</span><span>ดูตะกร้า</span><span class="sp num">฿${sum(c)}</span></button>` : ''}<nav class="nav" aria-label="เมนูหลัก">${[['menu', 'เมนู', 0], ['cart', 'ตะกร้า', n], ['orders', 'ออเดอร์', act]].slice(0, R.desk ? 2 : 3).map(([k, t, b]) => `<button data-a="page" data-p="${k}" ${S.page === k ? 'aria-current="page"' : ''}>${icon(k)}${t}${b ? `<i class="num">${b}</i>` : ''}</button>`).join('')}</nav></div></div>`;
}
function open(html) { dlg.innerHTML = html; if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0; }
let picked;
function pickPrice() {
  const f = dlg.querySelector('form'), m = find(picked.id); if (!m) return;
  picked.add = [...f.querySelectorAll('[name=add]:checked')].map(x => x.value); picked.meat = f.querySelector('[name=meat]:checked')?.value || '';
  const t = meats(m).find(x => x.n === picked.meat), go = $('#pgo'); $('#pq').textContent = picked.qty;
  go.textContent = meats(m).length && !t ? 'เลือกเนื้อสัตว์ก่อน' : (picked.at != null ? 'ใช้แบบนี้ ' : 'ใส่รายการ ') + baht((cost(t || flat(m), picked.home) + adds(m).filter(a => picked.add.includes(a.n)).reduce((s, a) => s + cost(a, picked.home), 0)) * picked.qty);
}
function pick(id, set) {
  const m = find(id); if (!m) return; if (!set && noneLeft(m)) return toast('เมนูนี้เพิ่งหมด'); picked = set || { id, qty: 1, add: [], meat: '', home: away() };
  const chip = (type, name, a, price) => `<label class="chip"><input type="${type}" name="${name}" value="${esc(a.n)}" ${(type === 'radio' ? picked.meat === a.n : picked.add.includes(a.n)) ? 'checked' : gone(a.n) ? 'disabled' : ''} ${type === 'radio' ? 'required' : ''}><span>${esc(a.n)} ${gone(a.n) ? 'หมด' : price}</span></label>`;
  open(`<form data-f="add"><div class="big">${pic(m)}</div><div><h2 id="dlgt">${esc(m.name)}</h2>${picked.at != null && R.seat ? `<div class="seg">${MODES.map(([k, t]) => `<button type="button" data-a="flip" data-m="${k}" aria-pressed="${picked.home === (k === 'home')}">${t}</button>`).join('')}</div>` : R.seat ? `<p class="mode">${picked.home ? 'สั่งกลับบ้าน' : 'ทานที่ร้าน'}</p>` : ''}<p class="mut">${esc(m.desc)}</p></div>
${meats(m).length ? `<fieldset id="pmeat"><legend>เลือกเนื้อสัตว์</legend><div class="chips">${meats(m).map(a => chip('radio', 'meat', a, '฿' + cost(a))).join('')}</div></fieldset>` : ''}
${m.spicy ? `<fieldset><legend>ความเผ็ด</legend><div class="chips">${['ไม่เผ็ด', 'เผ็ดน้อย', 'เผ็ดกลาง', 'เผ็ดแบบใต้'].map((s, i) => `<label class="chip"><input type="radio" name="spice" value="${s}" ${(picked.spice ? s === picked.spice : i === 2) ? 'checked' : ''}><span>${s}</span></label>`).join('')}</div></fieldset>` : ''}
${[...new Set(adds(m).map(a => a.g || 'เพิ่ม'))].map(g => `<fieldset><legend>${esc(g)}</legend><div class="chips">${adds(m).filter(a => (a.g || 'เพิ่ม') === g).map(a => chip('checkbox', 'add', a, '+' + cost(a))).join('')}</div></fieldset>`).join('')}
<label>หมายเหตุ <small>(ถ้ามี)</small><input id="pnote" maxlength="100" placeholder="เช่น ไม่ใส่ผักชี แพ้กุ้ง" value="${esc(picked.note)}"></label>
<div class="act stick"><div class="qty"><button type="button" data-a="pq" data-d="-1" aria-label="ลดจำนวน">−</button><b id="pq">1</b><button type="button" data-a="pq" data-d="1" aria-label="เพิ่มจำนวน">+</button></div><button class="go" id="pgo"></button></div><button type="button" class="quiet" data-a="close">ปิด</button></form>`);
  pickPrice();
}
// แก้จานในออเดอร์เดิม: เปลี่ยนแค่จำนวนหรือหมายเหตุยังเป็นจานเดิม เปลี่ยนอย่างอื่นถือเป็นจานใหม่แทนที่
function swap({ at, ...c }) {
  const o = S.cart[at], same = o.meat === c.meat && o.spice === c.spice && !!o.home === !!c.home && o.add.length === c.add.length && o.add.every(a => c.add.includes(a));
  if (same) Object.assign(o, { qty: c.qty, note: c.note });
  else S.cart[at] = { ...c, old: o.old || (o.keep != null ? [o.item.name, o.item.opt].filter(Boolean).join(', ') + (o.item.home ? ' (กลับบ้าน)' : '') + ' ' + num(o.item.qty) + ' จาน' : '') };
}
async function saveEdit(f) {
  const l = S.cart.map(c => {
    const i = cartLine(c); if (!i) return null; if (c.cut) return { ...i, cut: false, off: true, qty: num(c.item.qty), tag: 'ยกเลิก ไม่ต้องทำ' };
    const tag = c.keep == null ? (c.old ? 'แก้ เดิม: ' + c.old : 'เพิ่มใหม่') : c.qty !== num(c.item.qty) ? `แก้จำนวน เดิม ${num(c.item.qty)}` : c.note !== (c.item.note || '') ? 'แก้หมายเหตุ' : '';
    return { ...i, tag };
  }).filter(Boolean);
  if (!l.some(i => i.tag)) { location.hash = 'staff'; return toast('ไม่มีอะไรเปลี่ยน'); }
  const key = R.key, now = order(R.edit), body = { id: R.edit, was: R.was, total: sum(cart()), items: S.cart.filter(c => c.keep != null || find(c.id)).map(c => c.keep != null ? { keep: c.keep, cut: !!c.cut, qty: c.qty, note: c.note } : { id: c.id, qty: c.qty, meat: c.meat, add: c.add, spice: c.spice, note: c.note, home: !!c.home }) };
  let o;
  if (!await attempt(async () => {
    try { o = (await api('edit', body)).order; } catch (e) { if (e.code === 'moved' && R.key === key) { R.was = ''; S.h = ''; } throw e; }
  }, f.querySelector('.go'))) return;
  const print = o.status === 'cooking' && slipSet().on; if (print) slip([{ ...o, items: l }], 'แก้ไข ใช้แทนใบเดิม');
  if (R.key === key) location.hash = 'staff';
  toast(o.status === 'cooking' ? (print ? 'แก้ออเดอร์แล้ว กำลังพิมพ์ใบแก้ไข' : 'แก้ออเดอร์แล้ว อย่าลืมบอกครัว') : 'แก้ออเดอร์แล้ว');
}
let sending; // ตะกร้าเดิมใช้รหัสออเดอร์เดิม กดส่งซ้ำจึงไม่เกิดออเดอร์ซ้อน
async function send(f) {
  const l = cart(); if (!l.length || l.some(i => i.out)) return render();
  const name = R.table ? '' : $('#cname').value.trim(); if (!R.table && !name && !R.desk) return $('#cname').focus();
  const key = R.key, body = { ...(R.desk ? { desk: R.table } : { t: R.code || '' }), name, items: S.cart.filter(c => find(c.id)).map(({ id, qty, meat, add, spice, note, home }) => ({ id, qty, meat, add, spice, note, home: !!home })), total: sum(l) }, mark = key + JSON.stringify(body);
  if (sending?.mark !== mark) sending = { mark, id: crypto.randomUUID() };
  if (!R.desk) store.set('mine', [...store.get('mine', []).filter(x => x !== sending.id).slice(-28), sending.id]);
  let q, made; const desk = R.desk, table = R.table;
  const good = await attempt(async () => { const d = await api('order', { ...body, id: sending.id }); q = d.q; made = d.order; if (desk) { store.set('cart.' + key, []); kitchen([made], 'new', 'cooking'); } }, f.querySelector('.go'));
  if (!good) return;
  if (desk) {
    sending = null; if (R.key === key) location.hash = 'staff';
    return toast(`เพิ่มออเดอร์ ${table ? 'โต๊ะ ' + table : 'คิว ' + q} แล้ว ${slipSet().on ? 'กำลังพิมพ์ใบครัว' : 'อย่าลืมบอกครัว'}`);
  }
  if (name) store.set('name', name);
  store.set('cart.' + key, []); sending = null; if (R.key !== key) return;
  S.cart = []; S.page = 'orders'; render(); scrollTo(0, 0); toast(q ? `ส่งแล้ว คุณได้คิว ${q}` : 'ส่งออเดอร์แล้ว รอร้านกดรับ');
}

/* ---------- รหัสเข้า ---------- */
const login = v => `<form class="pin" data-f="login"><h1>${v === 'staff' ? 'เด็กเสิร์ฟ' : 'เจ้าของร้าน'}</h1><label>รหัสเข้าใช้<input id="pin" type="password" autocomplete="current-password" required></label><p class="bad" id="pe"></p><button class="go">เข้าใช้งาน</button><a href="#">กลับหน้าแรก</a></form>`;
const setup = () => `<form class="pin" data-f="setup"><h1>ตั้งรหัสครั้งแรก</h1><p>ตั้งได้ครั้งเดียวตรงนี้ จดเก็บไว้ในที่ปลอดภัย</p><label>รหัสเจ้าของร้าน <small>อย่างน้อย 8 ตัว</small><input id="pin" type="password" minlength="8" autocomplete="new-password" required></label><label>รหัสเด็กเสิร์ฟ <small>อย่างน้อย 6 ตัว ต้องต่างจากรหัสเจ้าของ</small><input id="pin2" type="text" minlength="6" autocomplete="off" required></label><p class="bad" id="pe"></p><button class="go">บันทึกและเริ่มใช้</button></form>`;

/* ---------- หน้าเด็กเสิร์ฟ ---------- */
const mins = t => Math.max(0, Math.floor((Date.now() - num(t)) / 6e4));
const age = o => { const m = mins(o.at); return `<span data-t="${num(o.at)}" class="${m >= 15 ? 'late' : 'mut'}">${m < 1 ? 'เมื่อครู่' : m + ' นาที'}</span>`; };
const edit = o => `<button data-a="editOrder" data-h="edit-${o.type === 'table' ? num(o.table) : 0}-${esc(o.id)}">แก้</button>`;
const ticket = o => `<article class="tick ${S.seen.has(o.id) ? '' : 'fresh'}"><header><b>${who(o)}</b>${age(o)}</header><span class="tag ${kind(o) === 'กินที่ร้าน' ? '' : 'home'}">${kind(o)}</span> ${esc(o.name)}
<ul>${lines(o).map((i, n) => `<li class="${i.cut ? 'cut' : ''}"><span>${num(i.qty)}×</span><span>${esc(i.name)}${box(i)}<small>${esc([i.opt, i.note].filter(Boolean).join(' · '))}</small></span>${o.status === 'new' && lines(o).length > 1 ? `<button class="quiet" data-a="cut" data-id="${esc(o.id)}" data-n="${n}" data-v="${i.cut ? '' : 1}" aria-label="${i.cut ? 'ใส่คืน' : 'เอาออก'} ${esc(i.name)}">${i.cut ? 'ใส่คืน' : 'เอาออก'}</button>` : ''}</li>`).join('')}</ul>
<div class="act">${o.status === 'new' ? `<button class="ok" data-a="accept" data-id="${esc(o.id)}">รับออเดอร์</button>${edit(o)}<button data-a="cancel" data-id="${esc(o.id)}">ไม่รับ</button>` : o.status === 'cooking' ? `<button class="ok" data-a="done" data-id="${esc(o.id)}">${o.type === 'table' ? 'เสิร์ฟแล้ว' : 'ทำเสร็จแล้ว'}</button>${edit(o)}<button data-a="reprint" data-id="${esc(o.id)}">พิมพ์ซ้ำ</button><button data-a="cancel" data-id="${esc(o.id)}">ยกเลิก</button>` : `<button class="go" data-a="bill" data-id="${esc(o.id)}">รับเงิน ${baht(o.total)}</button>`}</div></article>`;
function staff() {
  const o = (S.orders || []).slice().sort((a, b) => a.at - b.at);
  const L = [['new', 'ออเดอร์ใหม่', o.filter(x => x.status === 'new'), 'ยังไม่มีออเดอร์ใหม่'], ['', 'กำลังทำ', o.filter(x => x.status === 'cooking'), 'ไม่มีรายการค้างในครัว'], ['', 'รอลูกค้ามารับ', o.filter(x => x.status === 'done' && x.type === 'takeaway'), 'ไม่มีของรอรับ']];
  return `<header class="head"><div class="wrap"><b>หรอยของแทร่</b><span>เด็กเสิร์ฟ</span><button class="go" data-a="newOrder">เพิ่มออเดอร์</button><button class="sp" data-a="slipBox">${`ตั้งค่าใบครัว: ${slipSet().on ? 'เปิด' : 'ปิด'}`}</button><button data-a="sound" aria-pressed="${S.sound && audible()}">${S.sound && audible() ? 'เสียงเตือนเปิดอยู่' : 'เปิดเสียงเตือน'}</button><button data-a="out">ออก</button></div></header>
${S.sound && !audible() ? `<button class="mute" data-a="sound">${why === 'file' ? `เล่นเสียงเตือนไม่ได้ แตะเพื่อลองใหม่ <small>${esc(detail)} · Chrome ${(UA.match(/Chrome\/(\d+)/) || [])[1] || '?'}</small>` : 'ยังไม่มีเสียงเตือน แตะที่นี่เพื่อเปิดเสียง'}</button>` : ''}${S.calls.map(c => `<div class="ring"><b>โต๊ะ ${num(c.table)} เรียกพนักงาน</b><span>${time(c.at)}</span><button data-a="came" data-t="${c.table}">ไปหาแล้ว</button></div>`).join('')}
<div class="floor"><div class="lanes">${L.map(([c, t, l, e]) => `<section class="lane ${c}"><h2>${t}<span class="num">${l.length}</span></h2>${l.map(ticket).join('') || `<p class="none">${e}</p>`}</section>`).join('')}</div>
<aside class="tabs"><h2>โต๊ะ</h2><div>${S.tables.map(({ id }) => { const l = ofTable(id), w = l.filter(x => x.status !== 'done').length; return `<button class="tb ${l.length ? 'busy' : ''}" data-a="bill" data-t="${id}" ${l.length ? '' : 'disabled'}><i>${id}</i><span>${l.length ? 'ดูบิล' : 'ว่าง'}<small>${l.length ? (w ? `ค้างเสิร์ฟ ${w}` : 'เสิร์ฟครบแล้ว') : ''}</small></span><span class="num">${l.length ? baht(l.reduce((a, x) => a + num(x.total), 0)) : ''}</span></button>`; }).join('')}</div></aside></div>`;
}
let bill;
const billOrders = () => bill.t ? ofTable(bill.t) : [order(bill.id)].filter(o => o && live(o));
function showBill() {
  const l = billOrders(); if (!l.length) return dlg.close();
  const total = l.reduce((a, o) => a + num(o.total), 0), wait = l.filter(o => o.status !== 'done').length; bill.total = total; bill.ids = l.map(o => o.id);
  open(`<form data-f="pay"><h2 id="dlgt">บิล ${bill.t ? 'โต๊ะ ' + bill.t : who(l[0]) + ' ' + esc(l[0].name)}</h2><div>${l.flatMap(lines).filter(i => !i.cut).map(i => `<div class="line"><div>${num(i.qty)}× ${esc(i.name)}${box(i)}<small style="display:block">${esc(i.opt)}</small></div><span class="num">${baht(num(i.price) * num(i.qty))}</span></div>`).join('')}</div>
<div class="tot"><span>ยอดที่ต้องเก็บ</span><b class="num">${baht(total)}</b></div>${wait ? `<p class="bad">ยังมี ${wait} ออเดอร์ที่ไม่ได้เสิร์ฟ กดเสิร์ฟแล้วหรือยกเลิกก่อนจึงปิดบิลได้</p>` : `<label>รับเงินมา <small>(ใส่เพื่อคิดเงินทอน)</small><input id="cash" inputmode="numeric" autocomplete="off"></label><p class="tot"><span id="chg"></span></p><button class="ok">${bill.t ? 'จ่ายแล้ว ปิดโต๊ะ' : 'จ่ายแล้ว ส่งของให้ลูกค้า'}</button>`}<button type="button" class="quiet" data-a="close">กลับ</button></form>`);
}
// เล่นเป็นไฟล์เสียงเหมือนคลิป เบราว์เซอร์ห้ามมีเสียงจนกว่าจะแตะหน้านี้ครั้งแรกหลังเปิดหรือรีเฟรช
const ding = new Audio('/ding.wav'); ding.preload = 'auto';
let tapped = false, why = '', detail = '', beat = 0;
const audible = () => tapped && !why;
function beep() {
  const n = ++beat; let moved = false; ding.ontimeupdate = () => { if (ding.currentTime > 0) moved = true; };
  ding.currentTime = 0;
  // บางเครื่องไม่ตอบว่าเล่นไม่ได้ จึงดูว่าเสียงเดินจริงไหม
  setTimeout(() => { if (n !== beat || moved || why || !S.sound || R.v !== 'staff') return; why = 'file'; detail = `ไม่เดิน ${ding.readyState}/${ding.networkState}/${ding.error?.code || 0}`; later(); }, 4000);
  const p = ding.play(); p?.then(() => { if (why || !tapped) { why = ''; tapped = true; later(); } }, e => { if (e.name === 'AbortError') return; const w = e.name === 'NotAllowedError' && !tapped ? 'tap' : 'file'; detail = e.name; if (w !== why) { why = w; later(); } });
}
for (const e of ['click', 'keydown']) addEventListener(e, ev => {
  if (R.v !== 'staff' || !S.sound || audible()) return;
  tapped = true; why = ''; if (waiting() && !ev.target.closest?.('[data-a=sound]')) beep(); later();
}, true);
const waiting = () => R.desk ? S.sound && S.ring : R.v === 'staff' && S.sound && ((S.orders || []).some(o => o.status === 'new') || S.calls.length);
setInterval(() => { if (waiting()) beep(); }, 7000); // เตือนซ้ำจนกว่าจะกดรับ
setInterval(() => document.querySelectorAll('[data-t].mut,[data-t].late').forEach(e => { const m = mins(e.dataset.t); e.textContent = m < 1 ? 'เมื่อครู่' : m + ' นาที'; e.className = m >= 15 ? 'late' : 'mut'; }), 20000);

/* ---------- ใบออเดอร์เข้าครัว ---------- */
// Chrome บนจอใหญ่ของ Android อาจแสดงตัวเป็น Linux ธรรมดา จึงดูจอสัมผัสด้วย
const UA = navigator.userAgent, ANDROID = /Android/.test(UA) || /X11; Linux/.test(UA) && navigator.maxTouchPoints > 0;
const slipSet = () => ({ on: ANDROID, mm: 80, via: ANDROID ? 'rawbt' : 'browser', ...store.get('slip2', {}) });
// รับเข้าครัวพิมพ์ใบออเดอร์ ถอนออกจากครัวพิมพ์ใบยกเลิก ครัวจะได้ไม่ทำเกิน
function kitchen(l, from, to) {
  if (!slipSet().on) return;
  if (to === 'cooking' && from !== 'done') slip(l, '');
  else if (from === 'cooking' && to !== 'done') slip(l, 'ยกเลิก');
}
// จานกินที่ร้านขึ้นก่อน แล้วตามด้วยจานใส่กล่อง
const forKitchen = o => lines(o).filter(i => !i.cut).sort((a, b) => !!a.home - !!b.home);
async function slip(l, mark) {
  if (!l.length) return false;
  if (slipSet().via === 'rawbt') try { return await rawbt(l, mark); } catch (e) { console.error(e); toast('ทำใบครัวไม่สำเร็จ ลองอัปเดต Chrome แล้วกดพิมพ์ซ้ำ'); return false; }
  const { mm } = slipSet(), box = $('#slip');
  box.style.width = mm + 'mm'; box.className = mm < 80 ? 'small' : '';
  box.innerHTML = l.map(o => `${mark ? `<p class="mark">${esc(mark)}</p>` : ''}<h1>${who(o)}</h1><p class="kind">${kind(o)} ${esc(o.name)}</p><p>สั่ง ${time(o.at)}</p><ul>${forKitchen(o).map(i => `<li><b>${num(i.qty)}</b><div>${esc(i.name)}${i.tag ? `<strong>[ ${esc(i.tag)} ]</strong>` : ''}${i.home ? '<strong>[ กลับบ้าน ]</strong>' : ''}${i.opt ? `<span>${esc(i.opt)}</span>` : ''}${i.note ? `<strong>* ${esc(i.note)}</strong>` : ''}</div></li>`).join('')}</ul><p>รวม ${lines(o).filter(i => !i.cut && !i.off).reduce((a, i) => a + num(i.qty), 0)} รายการ</p>`).join('');
  await document.fonts.ready;
  $('#page').textContent = `@page{size:${mm}mm ${Math.ceil(box.offsetHeight / 96 * 25.4) + 4}mm;margin:0}`;
  document.body.classList.add('slip'); window.print();
}
// เครื่อง POS Android: วาดใบเป็นภาพขาวดำ แปลงเป็นคำสั่ง ESC/POS แล้วส่งให้แอป RawBT พิมพ์ (ส่งเป็นภาพ ภาษาไทยจึงไม่เพี้ยน)
function paint(l, mark, W) {
  const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true }), k = W / 576, pad = 12, words = window.Intl?.Segmenter ? t => [...new Intl.Segmenter('th', { granularity: 'word' }).segment(t)].map(w => w.segment) : t => t.split(/(?<= )/);
  let y = 8, draw = false;
  const font = (n, b) => x.font = `${b ? 700 : 500} ${Math.round(n * (k < 1 ? .8 : 1))}px "IBM Plex Sans Thai",Loma,sans-serif`;
  const put = (t, n, b, left = pad, center) => {
    font(n, b); const h = Math.round(n * (k < 1 ? .8 : 1) * 1.45), rows = [''];
    for (const w of words(t)) { const last = rows[rows.length - 1]; if (last && x.measureText(last + w).width > W - left - pad) rows.push(w.trimStart()); else rows[rows.length - 1] += w; }
    for (const r of rows) { if (draw) x.fillText(r, center ? (W - x.measureText(r).width) / 2 : left, y + h * .74); y += h; }
  };
  const rule = () => { y += 8; if (draw) x.fillRect(pad, y, W - pad * 2, 4); y += 12; };
  const all = () => l.forEach(o => {
    const li = forKitchen(o), left = Math.round(84 * (k < 1 ? .8 : 1));
    if (mark) { const t = y; y += 6; put(mark, 46, 1, pad, true); y += 6; if (draw) { x.lineWidth = 5; x.strokeRect(pad, t, W - pad * 2, y - t); } y += 12; }
    put(who(o), 76, 1); put(kind(o) + ' ' + (o.name || ''), 36, 1); put('สั่ง ' + time(o.at), 30); rule();
    for (const i of li) { const t = y; put(String(num(i.qty)), 48, 1); const e = y; y = t; put(i.name, 40, 1, left); if (i.tag) put(`[ ${i.tag} ]`, 34, 1, left); if (i.home) put('[ กลับบ้าน ]', 36, 1, left); if (i.opt) put(i.opt, 32, 0, left); if (i.note) put('* ' + i.note, 32, 1, left); y = Math.max(y, e); rule(); }
    put(`รวม ${li.filter(i => !i.off).reduce((a, i) => a + num(i.qty), 0)} รายการ`, 30);
  });
  c.width = W; all(); c.height = y + 8; x.fillStyle = '#fff'; x.fillRect(0, 0, W, c.height); x.fillStyle = x.strokeStyle = '#000'; y = 8; draw = true; all();
  return x.getImageData(0, 0, W, c.height);
}
function escpos({ data, width: W, height: H }) {
  const out = [27, 64], row = W / 8;
  for (let t = 0; t < H; t += 200) {
    const h = Math.min(200, H - t); out.push(29, 118, 48, 0, row, 0, h, 0);
    for (let y = t; y < t + h; y++) for (let b = 0; b < row; b++) { let v = 0; for (let i = 0; i < 8; i++) if (data[(y * W + b * 8 + i) * 4] < 150) v |= 128 >> i; out.push(v); }
  }
  return [...out, 27, 100, 4, 29, 86, 66, 0]; // ดันกระดาษแล้วตัด
}
async function rawbt(l, mark) {
  await document.fonts.ready;
  const b = escpos(paint(l, mark, slipSet().mm < 80 ? 384 : 576)); let t = ''; for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode(...b.slice(i, i + 8192));
  const a = document.createElement('a'); a.href = `intent:base64,${btoa(t)}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`; document.body.append(a);
  // ถ้าแอป RawBT เปิดขึ้นมา หน้านี้จะเสียโฟกัสหรือถูกบัง ใช้บอกว่าคำสั่งไปถึงแอปหรือไม่
  let left = false; const gone = () => left = true;
  addEventListener('blur', gone); document.addEventListener('visibilitychange', gone);
  a.click(); a.remove(); await new Promise(r => setTimeout(r, 2500));
  removeEventListener('blur', gone); document.removeEventListener('visibilitychange', gone); return left;
}
const slipBox = () => { const c = slipSet(); open(`<form data-f="slip"><h2 id="dlgt">ใบออเดอร์เข้าครัว</h2><label class="sw"><input id="son" type="checkbox" ${c.on ? 'checked' : ''}>พิมพ์เองเมื่อกดรับออเดอร์</label><fieldset><legend>ความกว้างกระดาษ</legend><div class="chips">${[80, 58].map(m => `<label class="chip"><input type="radio" name="mm" value="${m}" ${c.mm === m ? 'checked' : ''}><span>${m} มม.</span></label>`).join('')}</div></fieldset><fieldset><legend>พิมพ์ผ่าน</legend><div class="chips">${[['browser', 'เครื่องพิมพ์ที่ต่อกับคอม'], ['rawbt', 'เครื่อง POS Android (แอป RawBT)']].map(([k, n]) => `<label class="chip"><input type="radio" name="via" value="${k}" ${c.via === k ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div></fieldset><p class="mut">ตั้งค่านี้ใช้เฉพาะเครื่องนี้ เครื่องที่กดรับออเดอร์จะเป็นเครื่องที่พิมพ์</p><p id="smsg" role="status"><b></b></p><div class="act"><button type="button" class="go" data-a="slipTest">พิมพ์ทดสอบ</button><button class="ok">บันทึก</button></div><button type="button" class="quiet" data-a="close">กลับ</button><small>${ANDROID ? 'Android' : 'คอม'} · Chrome ${(UA.match(/Chrome\/(\d+)/) || [])[1] || 'ไม่ทราบรุ่น'}</small></form>`); };
const saveSlip = () => store.set('slip2', { on: $('#son').checked, mm: +dlg.querySelector('[name=mm]:checked').value, via: dlg.querySelector('[name=via]:checked').value });

/* ---------- หน้าเจ้าของร้าน ---------- */
function owner() {
  const t = { menu: 'เมนู', qr: 'QR โต๊ะ', sales: 'ยอดขาย', pass: 'รหัสเข้าใช้' };
  return `<header class="head"><div class="wrap"><b>หรอยของแทร่</b>${Object.entries(t).map(([k, v]) => `<button data-a="tab" data-k="${k}" aria-pressed="${S.tab === k}">${v}</button>`).join('')}<button class="sp" data-a="out">ออก</button></div></header><div class="wrap pane">${{ menu: oMenu, qr: oQr, sales: oSales, pass: oPass }[S.tab]()}</div>`;
}
const stock = () => [['เนื้อสัตว์', [...new Set(items().flatMap(meats).map(x => x.n).filter(n => !n.startsWith('ไม่')))]], ...groups().map(g => [g, S.extras.filter(x => x.g === g).map(x => x.n)])].filter(x => x[1].length);
const groups = () => [...new Set(S.extras.map(x => x.g))];
const oMenu = () => `<div class="row"><h2>เมนู ${items().length} รายการ</h2><button class="go sp" data-a="edit">เพิ่มเมนู</button></div>
<section class="stock"><h3>วัตถุดิบหมดวันนี้</h3><p class="mut">แตะชื่อที่หมด ลูกค้าจะเลือกไม่ได้ทุกเมนู แตะอีกครั้งเมื่อมีของ</p>${stock().map(([g, l]) => `<h4>${esc(g)}</h4><div class="chips">${l.map(n => `<button data-a="gone" data-n="${esc(n)}" aria-pressed="${gone(n)}">${esc(n)}${gone(n) ? ' หมด' : ''}</button>`).join('')}</div>`).join('')}<button data-a="extras">แก้ผัก ท็อปปิ้ง และราคา</button></section>
${[...new Set(items().map(m => m.cat))].map(c => `<h3 style="margin-top:22px">${esc(c)}</h3>${items().filter(m => m.cat === c).map(m => `<div class="mrow"><span class="ph">${pic(m)}</span><div><b>${esc(m.name)}</b><small style="display:block">${esc(m.desc)}</small></div><b class="num">${meats(m).length > 1 ? '<small>เริ่ม</small> ' : ''}${baht(from(m, false))}${from(m, true) === from(m, false) ? '' : `<small style="display:block">กลับบ้าน ${baht(from(m, true))}</small>`}</b><label class="sw"><input type="checkbox" data-c="out" data-id="${esc(m.id)}" ${m.out ? 'checked' : ''}>ของหมด</label><button data-a="edit" data-id="${esc(m.id)}">แก้ไข</button></div>`).join('')}`).join('')}`;
const link = k => (S.base || location.origin) + '/#' + k;
function qr(k) { const q = qrcode(0, 'M'); q.addData(link(k)); q.make(); return q; }
const spots = () => [...S.tables.map(t => ['t-' + t.code, 'โต๊ะ ' + t.id, t.id]), ['takeaway', 'สั่งกลับบ้าน', 0]];
const oQr = () => `<div class="row noprint"><h2>QR สำหรับลูกค้าสแกน</h2><button class="go sp" data-a="print">พิมพ์ทั้งหมด</button><button data-a="addTable">เพิ่มโต๊ะ</button><button data-a="delTable">ลบโต๊ะสุดท้าย</button></div><p class="mut noprint">ถ้ามีคนเอา QR ไปสั่งเล่น กดเปลี่ยน QR แล้วพิมพ์แผ่นใหม่ แผ่นเก่าจะใช้ไม่ได้ทันที</p><div class="qrs">${spots().map(([k, n, id]) => `<div class="qr"><h3>${n}</h3>${qr(k).createSvgTag({ cellSize: 4, margin: 12, scalable: true })}<p class="scan">สแกนเพื่อสั่งอาหาร</p><div class="noprint"><a href="#${k}" target="_blank">เปิดหน้านี้</a><button data-a="png" data-k="${k}" data-n="${n}">บันทึกรูป</button>${id ? `<button class="quiet" data-a="recode" data-t="${id}">เปลี่ยน QR</button>` : ''}</div></div>`).join('')}</div>`;
const oPass = () => `<form class="pin" style="padding-block:0" data-f="pass"><h2>เปลี่ยนรหัสเข้าใช้</h2><p class="mut">เปลี่ยนแล้วทุกเครื่องต้องเข้ารหัสใหม่ ช่องที่ไม่อยากเปลี่ยนให้เว้นว่าง</p><label>รหัสเจ้าของร้านปัจจุบัน<input id="p0" type="password" autocomplete="current-password" required></label><label>รหัสเจ้าของร้านใหม่<input id="p1" type="password" minlength="8" autocomplete="new-password"></label><label>รหัสเด็กเสิร์ฟใหม่<input id="p2" type="text" minlength="6" autocomplete="off"></label><button class="go">บันทึกรหัส</button></form>`;
async function png({ k, n }) {
  const q = qr(k), c = document.createElement('canvas'), N = q.getModuleCount(), x = c.getContext('2d'), s = Math.floor(680 / N), m = (800 - s * N) / 2;
  c.width = 800; c.height = 1080; x.fillStyle = '#fff'; x.fillRect(0, 0, 800, 1080); x.fillStyle = '#c4261b'; x.fillRect(0, 0, 800, 210);
  x.fillStyle = '#fff'; x.textAlign = 'center'; x.font = '60px Chonburi,sans-serif'; x.fillText('หรอยของแทร่', 400, 130); x.fillStyle = '#24180d';
  for (let r = 0; r < N; r++) for (let i = 0; i < N; i++) if (q.isDark(r, i)) x.fillRect(m + i * s, 250 + r * s, s, s);
  x.font = '700 64px "IBM Plex Sans Thai",sans-serif'; x.fillText(n, 400, 1030);
  const data = await new Promise(r => c.toBlob(r, 'image/png'));
  const a = document.createElement('a'); a.href = URL.createObjectURL(data); a.download = `QR ${n}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function oSales() {
  if (!S.sales) return '<p class="none">กำลังโหลดยอดขาย…</p>';
  const { days, best } = S.sales, t = days[days.length - 1], max = Math.max(1, ...days.map(d => d.total));
  return `<h2>ยอดขายวันนี้</h2><div class="kpi num"><div>เก็บเงินแล้ว<b>${baht(t.total)}</b></div><div>ออเดอร์<b>${t.n}</b></div><div>กินที่ร้าน<b>${baht(t.dine)}</b></div><div>กลับบ้าน<b>${baht(t.home)}</b></div></div>
<div class="two"><section><h3>ย้อนหลัง 7 วัน</h3>${days.map(d => `<div class="hb"><span>${new Date(d.day + 'T00:00').toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short' })}</span><i style="width:${d.total / max * 100}%"></i><span class="num">${d.total.toLocaleString('th-TH')}</span></div>`).join('')}</section>
<section><h3>ขายดีใน 7 วัน (จำนวนจาน)</h3>${best.map(({ name: n, qty: q }) => `<div class="hb"><span>${esc(n)}</span><i style="width:${q / best[0].qty * 100}%;background:var(--red)"></i><span class="num">${q}</span></div>`).join('') || '<p class="none">จะแสดงเมื่อมีบิลที่จ่ายแล้ว</p>'}</section></div>
<p style="margin-top:36px"><button data-a="wipe">ล้างออเดอร์ทั้งหมด</button></p>`;
}
function editor(d) {
  S.draft = d;
  open(`<form data-f="item"><h2 id="dlgt">${d.id ? 'แก้ไขเมนู' : 'เพิ่มเมนู'}</h2><div class="big" id="epic" style="margin-top:0">${pic(d)}</div>
${'<label>รูปอาหาร<input id="efile" type="file" accept="image/jpeg,image/png,image/webp"></label>'}${d.img ? '<button type="button" data-a="noimg">ใช้ภาพวาดแทนรูปถ่าย</button>' : ''}
<label>ชื่อเมนู<input id="ename" data-k="name" required maxlength="60" value="${esc(d.name)}"></label>
<label>คำอธิบาย<input id="edesc" data-k="desc" maxlength="120" value="${esc(d.desc)}"></label>
<label>เนื้อสัตว์ให้เลือก <small>บรรทัดละอย่าง ตามด้วยราคากินที่ร้าน แล้วราคากลับบ้าน เช่น หมู 45 50 ใส่เลขเดียวถ้าราคาเท่ากัน</small><textarea id="emeat" data-k="meatt" rows="6">${esc(d.meatt)}</textarea></label>
<label>ราคากินที่ร้าน (บาท) <small>ใช้เมื่อไม่มีเนื้อสัตว์ให้เลือก</small><input id="eprice" data-k="price" inputmode="numeric" pattern="[0-9]+" title="ใส่เป็นตัวเลข" value="${esc(d.price)}"></label>
<label>ราคากลับบ้าน (บาท) <small>เว้นว่างถ้าเท่ากัน</small><input id="ehome" data-k="home" inputmode="numeric" pattern="[0-9]*" title="ใส่เป็นตัวเลข" value="${esc(d.home)}"></label>
<label>หมวด<input id="ecat" data-k="cat" required maxlength="40" list="cl" value="${esc(d.cat)}"><datalist id="cl">${[...new Set(items().map(m => m.cat))].map(c => `<option value="${esc(c)}">`).join('')}</datalist></label>
<label>ของเพิ่ม <small>บรรทัดละอย่าง ตามด้วยราคากินที่ร้าน แล้วราคากลับบ้าน เช่น ไข่ดาว 10 12 ใส่เลขเดียวถ้าเท่ากัน</small><textarea id="eadd" data-k="addt" rows="3">${esc(d.addt)}</textarea></label>
<label class="sw"><input id="eext" type="checkbox" data-k="ext" ${d.ext ? 'checked' : ''}>ให้เลือกผักและท็อปปิ้งเสริมได้</label>
<label class="sw"><input id="espicy" type="checkbox" data-k="spicy" ${d.spicy ? 'checked' : ''}>ให้ลูกค้าเลือกความเผ็ด</label>
<fieldset><legend>ภาพวาดเมื่อยังไม่มีรูป</legend><div class="chips">${Object.entries(KINDS).map(([k, n]) => `<label class="chip"><input type="radio" name="art" data-k="art" value="${k}" ${d.art === k ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div></fieldset>
<p class="bad" id="eerr"></p><div class="act"><button class="ok">บันทึก</button><button type="button" data-a="close">ไม่บันทึก</button></div>${d.id ? '<button type="button" class="quiet" data-a="del">ลบเมนูนี้</button>' : ''}</form>`);
}
// อ่านรายการแบบบรรทัดละอย่าง คืนข้อความเมื่อผิด
function parse(t) {
  const l = [];
  for (const s of String(t || '').split('\n').map(s => s.trim()).filter(Boolean)) {
    const m = s.match(/^(.+?)\s+(\d+)(?:[\s/]+(\d+))?(?:\s*บาท)?$/); if (!m) return `"${s}" ยังไม่มีราคาต่อท้าย`;
    if (l.some(a => a.n === m[1])) return `"${m[1]}" มีชื่อซ้ำกัน`; l.push({ n: m[1], p: +m[2], ...(m[3] ? { h: +m[3] } : {}) });
  }
  return l;
}
const lined = l => l.map(a => `${a.n} ${a.p}${a.h == null ? '' : ' ' + a.h}`).join('\n');
const extrasBox = () => open(`<form data-f="extras"><h2 id="dlgt">ผักและท็อปปิ้ง</h2><p class="mut">บรรทัดละอย่าง ตามด้วยราคากินที่ร้าน แล้วราคากลับบ้าน เช่น ไข่ดาว 10 12 ใส่เลขเดียวถ้าเท่ากัน ใช้ร่วมกันทุกเมนูที่เปิดให้เลือก</p>${[...new Set([...groups(), 'เสริมผัก', 'ท็อปปิ้ง'])].map(g => `<label>${esc(g)}<textarea data-g="${esc(g)}" rows="8">${esc(lined(S.extras.filter(x => x.g === g)))}</textarea></label>`).join('')}<p class="bad" id="eerr"></p><div class="act"><button class="ok">บันทึก</button><button type="button" data-a="close">ไม่บันทึก</button></div></form>`);
async function saveExtras(f) {
  const l = [];
  for (const t of f.querySelectorAll('textarea')) { const r = parse(t.value); if (typeof r === 'string') return $('#eerr').textContent = r; l.push(...r.map(x => ({ g: t.dataset.g, ...x }))); }
  if (await attempt(() => api('extras', { extras: l }), f.querySelector('.ok'))) { dlg.close(); toast('บันทึกแล้ว'); }
}
async function saveItem(f) {
  const d = S.draft, l = [parse(d.addt), parse(d.meatt)], err = l.find(x => typeof x === 'string');
  if (err) return $('#eerr').textContent = err;
  const [add, meat] = l; if (!meat.length && !/^\d+$/.test(d.price)) return $('#eerr').textContent = 'ใส่ราคาเป็นตัวเลข หรือใส่เนื้อสัตว์พร้อมราคา';
  d.key ||= d.id || crypto.randomUUID();
  if (await attempt(() => api('item', { id: d.key, name: d.name, desc: d.desc, price: +d.price || 0, home: String(d.home ?? '').trim() === '' ? null : +d.home, meat, ext: !!d.ext, cat: d.cat, art: d.art, c: d.c, spicy: !!d.spicy, add, img: d.img || null }), f.querySelector('.ok'))) { dlg.close(); toast('บันทึกเมนูแล้ว'); }
}
async function upload(input) {
  const file = input.files[0]; if (!file) return; const d = S.draft, err = $('#eerr'), btn = dlg.querySelector('.ok'); err.textContent = 'กำลังอัปโหลดรูป…'; btn.disabled = true;
  try {
    const b = await createImageBitmap(file), s = Math.min(1, 1000 / Math.max(b.width, b.height)), c = document.createElement('canvas');
    c.width = b.width * s; c.height = b.height * s; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(b, 0, 0, c.width, c.height);
    const r = await api('photo', { data: c.toDataURL('image/jpeg', .82).split(',')[1] });
    d.img = r.id; if (S.draft === d && dlg.open) { $('#epic').innerHTML = pic(d); err.textContent = ''; }
  } catch (e) { err.textContent = 'อัปโหลดรูปไม่สำเร็จ ' + (e.status ? e.message : 'ลองรูปอื่นหรือลองอีกครั้ง'); }
  btn.disabled = false;
}

/* ---------- ปุ่มทั้งหมด ---------- */
const confirmBox = (title, text, act, label) => open(`<form data-f="none"><h2 id="dlgt">${esc(title)}</h2><p>${esc(text)}</p><div class="act"><button type="button" class="go" data-a="${act}">${esc(label)}</button><button type="button" data-a="close">กลับ</button></div></form>`);
let cancelId, recodeId;
const A = {
  close: () => dlg.close(), cat: d => { S.cat = d.c; render(); }, pick: d => pick(d.id),
  pq: d => { picked.qty = Math.min(20, Math.max(1, picked.qty + +d.d)); pickPrice(); }, page: d => { S.page = d.p; S.find = ''; render(); scrollTo(0, 0); },
  call: (d, e) => { attempt(() => api('call', { t: R.code }), e).then(g => g && toast('เรียกพนักงานแล้ว')); },
  came: (d, e) => attempt(() => api('came', { table: +d.t }), e),
  redo: d => { const { item, keep, cut, old, ...c } = S.cart[d.i]; pick(c.id, { ...c, add: [...c.add], at: +d.i }); },
  flip: d => { pickPrice(); const f = dlg.querySelector('form'); pick(picked.id, { ...picked, home: d.m === 'home', spice: f.querySelector('[name=spice]:checked')?.value || '', note: $('#pnote').value }); },
  editOrder: d => { location.hash = d.h; },
  uncut: d => { S.cart[d.i].cut = false; render(); },
  cq: d => { const c = S.cart[d.i], n = Math.min(20, c.qty + +d.d); if (n < 1 && c.keep != null) c.cut = true; else c.qty = n; if (c.qty < 1) S.cart.splice(d.i, 1); saveCart(); render(); },
  sound: (d, e) => { if (S.sound && e.getAttribute('aria-pressed') === 'true') { S.sound = false; ding.pause(); } else { S.sound = true; tapped = true; why = ''; beep(); } store.set('sound', S.sound); render(); },
  out: async (d, e) => { if (await attempt(() => api('logout'), e)) location.hash = ''; },
  wake: () => { S.paused = false; touched = Date.now(); render(); poll(); },
  print: () => { document.body.classList.remove('slip'); $('#page').textContent = ''; window.print(); },
  slipBox, reprint: d => slip([order(d.id)].filter(Boolean), 'พิมพ์ซ้ำ'),
  slipTest: async () => { saveSlip(); const m = $('#smsg b'); m.textContent = 'กำลังส่ง…'; const went = await slip([{ type: 'table', table: 1, at: Date.now(), items: [{ name: 'ผัดกระเพรา หมูกรอบ', qty: 2, opt: 'เผ็ดน้อย, คลุกข้าว, ไข่ดาว', note: 'ไม่ใส่ถั่วฝักยาว' }, { name: 'สุกี้น้ำ ทะเล', qty: 1 }] }], 'ทดสอบ'); if (slipSet().via !== 'rawbt') m.textContent = ''; else m.textContent = went ? 'ส่งถึง RawBT แล้ว ถ้ากระดาษไม่ออก ให้เปิดแอป RawBT แล้วเลือกเครื่องพิมพ์ InnerPrinter' : 'RawBT ยังไม่เปิดขึ้นมา ตรวจว่าติดตั้งแล้ว และเปิดหน้านี้ใน Chrome'; },
  addTable: (d, e) => attempt(() => api('addTable'), e), delTable: (d, e) => attempt(() => api('delTable'), e),
  recode: d => { recodeId = +d.t; confirmBox(`เปลี่ยน QR โต๊ะ ${d.t}?`, 'แผ่น QR เดิมจะใช้ไม่ได้ทันที ต้องพิมพ์แผ่นใหม่ไปวางที่โต๊ะ', 'recode2', 'เปลี่ยน QR'); },
  recode2: async (d, e) => { if (await attempt(() => api('recode', { table: recodeId }), e)) dlg.close(); },
  accept: (d, e) => move([d.id], 'new', 'cooking', slipSet().on ? 'รับออเดอร์แล้ว กำลังพิมพ์ใบครัว' : 'รับออเดอร์แล้ว อย่าลืมบอกครัว', e),
  done: (d, e) => move([d.id], 'cooking', 'done', order(d.id)?.type === 'table' ? 'เสิร์ฟแล้ว' : 'พร้อมให้ลูกค้ามารับ', e),
  cancel: d => { cancelId = d.id; open(`<form data-f="none"><h2 id="dlgt">ยกเลิก ${who(order(d.id))} เพราะอะไร</h2><p class="mut">ลูกค้าจะเห็นเหตุผลนี้</p><div class="chips">${['ของหมด', 'ลูกค้าขอยกเลิก', 'ร้านใกล้ปิดแล้ว', 'ไม่พบลูกค้าที่โต๊ะ'].map(r => `<button type="button" data-a="cancel2" data-r="${r}">${r}</button>`).join('')}</div><button type="button" class="quiet" data-a="close">กลับ</button></form>`); },
  cancel2: async (d, e) => { if (await move([cancelId], order(cancelId)?.status, 'cancelled', 'ยกเลิกออเดอร์แล้ว', e, d.r)) dlg.close(); },
  cut: (d, e) => attempt(() => api('cut', { id: d.id, n: +d.n, cut: !!d.v }), e),
  bill: d => { bill = d.t ? { t: +d.t } : { id: d.id }; showBill(); },
  tab: d => { S.tab = d.k; S.h = ''; render(); scrollTo(0, 0); poll(); }, png,
  edit: d => { const m = d.id && find(d.id); editor(m ? { ...m, addt: lined(own(m)), meatt: lined(meats(m)) } : { ext: true, meatt: '', name: '', desc: '', price: '', cat: '', art: 'stir', c: '#2f7a43', addt: '' }); },
  extras: extrasBox, gone: (d, e) => attempt(() => api('gone', { n: d.n, gone: e.getAttribute('aria-pressed') !== 'true' }), e),
  newOrder: () => open(`<form data-f="none"><h2 id="dlgt">เพิ่มออเดอร์ให้</h2><div class="spots">${S.tables.map(t => `<a href="#order-${t.id}">โต๊ะ ${t.id}${ofTable(t.id).length ? '<small>มีบิลอยู่</small>' : ''}</a>`).join('')}<a class="wide" href="#order-0">กลับบ้าน</a></div><button type="button" class="quiet" data-a="close">กลับ</button></form>`),
  mode: d => { S.mode = d.m; render(); },
  noimg: (d, e) => { S.draft.img = ''; $('#epic').innerHTML = pic(S.draft); e.remove(); },
  del: () => confirmBox(`ลบ ${S.draft.name}?`, 'ลบแล้วเรียกคืนไม่ได้ ถ้าแค่ของหมดให้ติ๊กของหมดแทน', 'del2', 'ลบเมนู'),
  del2: async (d, e) => { if (await attempt(() => api('del', { id: S.draft.id }), e)) dlg.close(); },
  wipe: () => confirmBox('ล้างออเดอร์ทั้งหมด?', 'ออเดอร์ บิล และยอดขายจะหายทั้งหมด และเรียกคืนไม่ได้ เมนูยังอยู่เหมือนเดิม', 'wipe2', 'ล้างทั้งหมด'),
  wipe2: async (d, e) => { if (await attempt(() => api('wipe'), e)) { dlg.close(); toast('ล้างออเดอร์แล้ว'); } }
};
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) A[b.dataset.a]?.(b.dataset, b); else if (e.target === dlg) dlg.close(); });
async function enter(f, a, body) {
  const b = f.querySelector('.go'); b.disabled = true; $('#pe').textContent = '';
  try { await api(a, body); S.gate = S.h = ''; render(); poll(); }
  catch (e) { if ($('#pe')) $('#pe').textContent = e.message; b.disabled = false; }
}
document.addEventListener('submit', e => {
  e.preventDefault(); const f = e.target;
  ({
    add: () => { pickPrice(); const c = { ...picked, spice: f.querySelector('[name=spice]:checked')?.value || '', note: $('#pnote').value.trim() }; if (c.at != null) { swap(c); dlg.close(); return render(); } const same = S.cart.find(x => x.keep == null && x.id === c.id && x.meat === c.meat && !!x.home === c.home && x.spice === c.spice && x.note === c.note && x.add.join() === c.add.join()); if (same) same.qty = Math.min(20, same.qty + c.qty); else S.cart.push(c); saveCart(); dlg.close(); render(); },
    send: () => R.edit ? saveEdit(f) : send(f),
    login: () => enter(f, 'login', { role: R.desk ? 'staff' : R.v, pass: $('#pin').value }),
    setup: () => enter(f, 'setup', { owner: $('#pin').value, staff: $('#pin2').value }),
    pass: async () => { if (await attempt(() => api('passwords', { now: $('#p0').value, owner: $('#p1').value, staff: $('#p2').value }), f.querySelector('.go'))) { f.reset(); toast('เปลี่ยนรหัสแล้ว'); } },
    pay: async () => {
      const l = bill.ids, t = bill.total;
      if (await attempt(() => api('pay', { ids: l, total: t }), f.querySelector('.ok'))) { dlg.close(); toast(`รับเงิน ${baht(t)} แล้ว`, () => attempt(() => api('move', { ids: l, from: 'paid', to: 'done' }))); }
      else if (dlg.open) showBill();
    },
    slip: () => { saveSlip(); dlg.close(); render(); },
    item: () => saveItem(f), extras: () => saveExtras(f)
  })[f.dataset.f]?.();
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'cash') { const v = +t.value.replace(/\D/g, ''); $('#chg').textContent = !v ? '' : v < bill.total ? 'ยังขาด ' + baht(bill.total - v) : 'เงินทอน ' + baht(v - bill.total); }
  if (t.id === 'find') { S.find = t.value; filter(); }
  if (t.id === 'cname') { if (R.desk) S.name = t.value; else store.set('name', t.value); }
  if (t.name === 'add' || t.name === 'meat') pickPrice();
  if (t.dataset.k && S.draft) { S.draft[t.dataset.k] = t.type === 'checkbox' ? t.checked : t.value; if (t.name === 'art') $('#epic').innerHTML = pic(S.draft); }
});
document.addEventListener('change', e => {
  const t = e.target; if (t.id === 'efile') upload(t);
  if (t.dataset.c === 'out') attempt(() => api('out', { id: t.dataset.id, out: t.checked }), t).then(g => { if (!g) t.checked = !t.checked; });
});
dlg.addEventListener('close', () => { document.body.append($('#toast')); S.draft = null; });

/* ---------- วาดหน้าจอ ---------- */
// ข้อมูลใหม่เข้ามาตอนลูกค้ากำลังพิมพ์ ให้รอพิมพ์เสร็จก่อนค่อยวาดใหม่
let dirty = false;
const typing = () => app.contains(document.activeElement) && document.activeElement.matches('#find,#cname,.pin input');
function later() { if (typing()) dirty = true; else render(); }
app.addEventListener('focusout', () => setTimeout(() => { if (dirty && !typing()) render(); }, 300));
function render() {
  dirty = false;
  if (R.v !== 'home' && S.err) return app.innerHTML = `<p class="wait">${esc(S.err)}</p>`;
  if (R.v === 'home') return app.innerHTML = home();
  if (S.gate) { if (!$('.pin')) { app.innerHTML = S.gate === 'setup' ? setup() : login(R.desk ? 'staff' : R.v); $('#pin').focus(); } return; }
  if (S.paused) return app.innerHTML = '<div class="wait"><h1>พักการรับออเดอร์</h1><p>ไม่มีการใช้งานมา 4 ชั่วโมง ออเดอร์ใหม่จะยังไม่เด้งจนกว่าจะกดปุ่มนี้</p><p><button class="go" data-a="wake">เริ่มรับออเดอร์ต่อ</button></p></div>';
  if (R.v === 'staff' ? !S.orders : R.v === 'owner' ? !S.menu && !S.sales : !S.menu) return app.innerHTML = `<p class="wait">${esc(S.stale || 'กำลังโหลดข้อมูลร้าน…')}</p>`;
  const x = $('.cats')?.scrollLeft;
  app.innerHTML = (S.stale ? `<p class="stale">${esc(S.stale)}</p>` : '') + { cust: customer, staff, owner }[R.v]();
  if (x && $('.cats')) $('.cats').scrollLeft = x;
  if (S.find) filter();
  if (R.v === 'staff') S.orders.forEach(o => S.seen.add(o.id));
}
go();
}
