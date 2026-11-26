// CORS for the interfaces that web clients on other domains may call:
// Git smart HTTP and the public JSON API. Both authenticate with an
// Authorization header set by the client and never with cookies, so
// credentialed CORS is not enabled and a foreign page gains nothing it
// could not get with its own token.
//
// The administrative API is left out on purpose: its keys belong to
// backend processes and must not be handed to browsers.
//
// The web UI keeps the browser's same-origin policy.

import type { Hono, MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';
import type { AppEnv } from './app.ts';
import { isGitRequestPath } from './git.ts';

// Request headers of Git clients (isomorphic-git and the like) and of
// JSON API calls.
const ALLOW_HEADERS = ['Authorization', 'Content-Type', 'Content-Encoding', 'Git-Protocol'];
// Response headers a client may need to read.
const EXPOSE_HEADERS = ['Retry-After', 'WWW-Authenticate'];

export function isCorsPath(path: string): boolean {
  if (isGitRequestPath(path)) return true;
  return path.startsWith('/api/') && !path.startsWith('/api/v1/admin');
}

// origins: allowed origins ("https://app.example.com"), or ["*"] for any.
// An empty list disables CORS.
export function registerCors(app: Hono<AppEnv>, origins: string[]): void {
  if (origins.length === 0) return;
  const handler: MiddlewareHandler<AppEnv> = cors({
    origin: origins.includes('*') ? '*' : origins,
    allowMethods: ['GET', 'POST'],
    allowHeaders: ALLOW_HEADERS,
    exposeHeaders: EXPOSE_HEADERS,
    maxAge: 86400,
  });
  app.use('*', (c, next) => (isCorsPath(c.req.path) ? handler(c, next) : next()));
}
