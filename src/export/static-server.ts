import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, resolve, sep } from 'node:path';
import { mimeTypes, type PlaygroundServer, requestPath } from '../server/server.ts';

/**
 * A plain static file server for exported sites (`tbp export --serve`, `tbp shot --scenario`): files below `base`,
 * `index.html` for a directory URL, a redirect to the trailing slash and `404.html` for a missing file like GitHub
 * Pages, nothing else.
 */
export async function serveStatic(
  dir: string,
  base: string,
  options: { port: number; host: string },
): Promise<PlaygroundServer> {
  const root = resolve(dir);
  const redirect = (response: ServerResponse, status: number, location: string) => {
    response.writeHead(status, { location });
    response.end();
  };
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://static');
    const path = requestPath(url);
    if (path === null) {
      response.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
      response.end(`Malformed URL: ${url.pathname}`);
      return;
    }
    if (path === '/' && base !== '/') return redirect(response, 302, base);
    const file = path.startsWith(base) ? resolve(root, `.${sep}${path.slice(base.length)}`) : null;
    const inside = file !== null && (file === root || file.startsWith(root + sep)) && existsSync(file);
    if (inside && statSync(file).isDirectory() && !path.endsWith('/')) {
      return redirect(response, 301, `${url.pathname}/${url.search}`);
    }
    const target = inside && statSync(file).isDirectory() ? join(file, 'index.html') : file;
    if (!inside || target === null || !existsSync(target) || !statSync(target).isFile()) {
      // GitHub Pages answers a missing file with the site's `404.html` (`export --replay` dispatches from there)
      const fallback = join(root, '404.html');
      if (path.startsWith(base) && existsSync(fallback)) {
        response.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
        createReadStream(fallback).pipe(response);
        return;
      }
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end(`Not found: ${path}`);
      return;
    }
    response.writeHead(200, { 'content-type': mimeTypes[extname(target)] ?? 'application/octet-stream' });
    createReadStream(target).pipe(response);
  });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(options.port, options.host, () => done());
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://${options.host}:${port}`,
    close: () =>
      new Promise((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}
