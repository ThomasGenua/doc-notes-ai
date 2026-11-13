import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';

/** Vite's SPA fallback checks /pricing.html but not /pricing/index.html.
 * Mirror the production static directory lookup for top-level public routes.
 * This only changes local preview; it does not configure a deployed server. */
export function prerenderPreviewPath(url: string, outputDirectory: string): string | null {
  const [pathname, ...query] = url.split('?');
  if (!/^\/[a-z][a-z0-9-]*\/?$/.test(pathname)) return null;
  const directory = pathname.replace(/^\/|\/$/g, '');
  if (!existsSync(join(outputDirectory, directory, 'index.html'))) return null;
  return `/${directory}/index.html${query.length ? `?${query.join('?')}` : ''}`;
}

export function prerenderPreviewPlugin(): Plugin {
  return {
    name: 'prerender-preview',
    configurePreviewServer(server) {
      const outputDirectory = resolve(server.config.root, server.config.build.outDir);
      server.middlewares.use((request, _response, next) => {
        if ((request.method === 'GET' || request.method === 'HEAD') && request.url) {
          request.url = prerenderPreviewPath(request.url, outputDirectory) ?? request.url;
        }
        next();
      });
    },
  };
}
