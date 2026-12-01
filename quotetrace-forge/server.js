/**
 * Zero-dependency static file server for QuoteTrace Forge.
 * Serves index.html and all assets from the project root.
 * Listens on both IPv4 (127.0.0.1) and IPv6 (::1) loopback so
 * http://localhost:3000 resolves reliably on Windows Chrome.
 */

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = resolve(fileURLToPath(new URL('.', import.meta.url)));
const PORT = Number(process.env.PORT ?? 3000);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png':  'image/png',
  '.svg':  'image/svg+xml',
  '.ico':  'image/x-icon',
  '.woff2':'font/woff2',
};

/**
 * Resolve a request pathname safely inside ROOT_DIR.
 * Returns { status, filePath } where status is 200 (ok), 400, or 403.
 */
export function resolveSafePath(rawUrl, rootDir = ROOT_DIR) {
  const rawPath = (rawUrl || '/').split('?')[0];
  let pathname;
  try {
    pathname = decodeURIComponent(rawPath);
  } catch (_) {
    return { status: 400, filePath: null };
  }

  if (pathname.includes('\0')) {
    return { status: 403, filePath: null };
  }

  const normalizedRoot = resolve(rootDir);
  const candidate = pathname === '/'
    ? join(normalizedRoot, 'index.html')
    : resolve(normalizedRoot, '.' + (pathname.startsWith('/') ? pathname : '/' + pathname));

  const rel = relative(normalizedRoot, candidate);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    return { status: 403, filePath: null };
  }

  return { status: 200, filePath: candidate };
}

export async function handleRequest(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  const resolved = resolveSafePath(req.url, ROOT_DIR);
  if (resolved.status !== 200) {
    res.writeHead(resolved.status, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(resolved.status === 400 ? 'Bad Request' : 'Forbidden');
    return;
  }

  const filePath = resolved.filePath;
  const ext = extname(filePath);

  try {
    const data = await readFile(filePath);
    res.writeHead(200, {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch (err) {
    if ((err.code === 'EISDIR' || err.code === 'ENOENT') && !ext) {
      // SPA fallback only for extensionless client routes
      try {
        const index = await readFile(join(ROOT_DIR, 'index.html'));
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(req.method === 'HEAD' ? undefined : index);
      } catch (_) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
      }
    } else if (err.code === 'ENOENT' || err.code === 'EISDIR') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } else {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Server error');
    }
  }
}

export function startServer(port = PORT) {
  const ipv4Server = createServer(handleRequest);
  const ipv6Server = createServer(handleRequest);

  ipv4Server.on('error', (err) => {
    console.error(`[QuoteTrace Forge] IPv4 listener error on 127.0.0.1:${port}:`, err.message);
    process.exitCode = 1;
  });

  ipv4Server.listen(port, '127.0.0.1', () => {
    const addr = ipv4Server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : port;
    console.log(`\n  QuoteTrace Forge running at:`);
    console.log(`    - http://localhost:${actualPort}`);
    console.log(`    - http://127.0.0.1:${actualPort}`);

    // Also listen on IPv6 loopback (::1) so Windows Chrome resolving localhost -> ::1 succeeds immediately.
    ipv6Server.on('error', (err) => {
      if (err.code !== 'EAFNOSUPPORT' && err.code !== 'EADDRNOTAVAIL' && err.code !== 'EADDRINUSE') {
        console.warn(`[QuoteTrace Forge] IPv6 loopback warning:`, err.message);
      }
    });
    ipv6Server.listen(actualPort, '::1', () => {
      console.log(`    - http://[::1]:${actualPort}\n`);
    });
  });

  return { ipv4Server, ipv6Server };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  startServer(PORT);
}
