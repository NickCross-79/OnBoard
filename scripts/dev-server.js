/* Local dev server: serves public/ and routes /api/app/* to the function,
   following vercel.json. Without DATABASE_URL it uses a temporary database
   filled with demo boards.
   Usage: npm run dev  (then open http://localhost:3000) */

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as api from '../api/app/[resource].js';
import { setDb } from '../lib/db.js';

const root = fileURLToPath(new URL('../public', import.meta.url));
const port = Number(process.env.PORT || 3000);
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.txt': 'text/plain', '.xml': 'application/xml',
};
const rewrites = { '/login': '/dashboard', '/signup': '/dashboard', '/reset-password': '/dashboard', '/sample': '/dashboard' };

if (!process.env.DATABASE_URL && !process.env.POSTGRES_URL) {
  const [{ localDb }, { addDemoData, DEMO_PASSWORD }] = await Promise.all([import('./local-db.js'), import('./demo-data.js')]);
  await setDb(localDb());
  await addDemoData();
  console.log(`Temporary database ready. Log in as alice@example.com or ben@example.com, password "${DEMO_PASSWORD}".`);
}

async function findFile(path) {
  const clean = normalize(decodeURIComponent(path)).replace(/\/$/, '');
  const tries = extname(clean) ? [clean] : [`${clean}.html`, `${clean}/index.html`];
  for (const t of tries) {
    const file = join(root, t);
    if (!file.startsWith(root)) break;
    try { return { data: await readFile(file), type: types[extname(file)] }; } catch { /* try the next one */ }
  }
  return null;
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith('/api/app/')) {
      const handler = api[req.method];
      if (!handler) { res.writeHead(405).end(); return; }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const response = await handler(new Request(url, {
        method: req.method,
        headers: { ...req.headers, 'x-forwarded-for': req.socket.remoteAddress },
        body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
      }));
      res.writeHead(response.status, { ...Object.fromEntries(response.headers), ...(response.headers.has('set-cookie') && { 'set-cookie': response.headers.getSetCookie() }) });
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    const found = await findFile(rewrites[url.pathname] || url.pathname);
    if (found) res.writeHead(200, { 'content-type': found.type || 'application/octet-stream' }).end(found.data);
    else res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' }).end((await findFile('/404'))?.data || 'Not found');
  } catch (err) {
    console.error(err);
    res.writeHead(500).end('Server error');
  }
}).listen(port, () => console.log(`OnBoard is running at http://localhost:${port}`));
