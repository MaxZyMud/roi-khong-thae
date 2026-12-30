// เปิดในเครื่อง: DATABASE_URL=... node dev.js
import http from 'node:http'; import { readFile } from 'node:fs/promises'; import app from './api/index.js';
const T = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', wav: 'audio/wav' }, heads = JSON.parse(await readFile('vercel.json')).headers[0].headers;
http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://localhost');
  if (u.pathname === '/api') {
    const b = []; for await (const c of q) b.push(c);
    const x = await app.fetch(new Request(u, { method: q.method, headers: { ...q.headers, 'x-forwarded-for': q.headers['x-forwarded-for'] || '127.0.0.1' }, body: b.length ? Buffer.concat(b) : undefined }));
    r.writeHead(x.status, Object.fromEntries(x.headers)); return r.end(Buffer.from(await x.arrayBuffer()));
  }
  const f = u.pathname === '/' ? 'index.html' : u.pathname.slice(1);
  try { if (!/^[\w.-]+$/.test(f)) throw 0; const d = await readFile('public/' + f); for (const h of heads) r.setHeader(h.key, h.value); r.writeHead(200, { 'content-type': T[f.split('.').pop()] || 'application/octet-stream' }); r.end(d); } catch { r.writeHead(404); r.end('not found'); }
}).listen(process.env.PORT || 3000, () => console.log('http://localhost:' + (process.env.PORT || 3000)));
