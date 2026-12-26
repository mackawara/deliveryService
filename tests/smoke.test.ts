import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

/** A deployed dashboard as the release smoke check meets it: the SPA, with the API behind it. */
function deployment(signup: { status: number; location?: string }): Promise<Server> {
  const portal = '<script src="/site/app.js"></script>';
  const shell = '<div id="root"></div>';
  const server = createServer((request, response) => {
    const path = request.url!.split('?')[0]!;
    const send = (status: number, body: string, headers: Record<string, string> = {}) =>
      response.writeHead(status, headers).end(body);
    if (path === '/signup') {
      return send(signup.status, portal, signup.location ? { location: signup.location } : {});
    }
    if (['/', '/login', '/driver-signup'].includes(path)) return send(200, portal);
    if (path === '/dashboard' || path === '/bookings') return send(200, shell);
    if (path === '/version.json') {
      return send(200, '{"version":"1.2.3","revision":"abc"}', { 'cache-control': 'no-store' });
    }
    if (path === '/readyz') return send(200, '{"status":"ok"}');
    return send(404, '{"code":"NOT_FOUND"}');
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

describe('the release smoke check', () => {
  let server: Server | undefined;
  afterEach(() => server?.close());

  async function smoke(signup: Parameters<typeof deployment>[0]) {
    server = await deployment(signup);
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const child = spawn('bash', [resolve('.github/scripts/smoke.sh'), origin, '1.2.3', 'abc'], {
      env: { ...process.env, SMOKE_TIMEOUT: '0', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' },
    });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    const code = await new Promise<number | null>((done) => child.on('close', done));
    return { code, output };
  }

  it('passes when the API sends /signup to the one login', async () => {
    const result = await smoke({ status: 302, location: '/login?intent=shop' });
    expect(result.output).toContain('Smoke checks passed.');
    expect(result.code).toBe(0);
  });

  it.each([
    [{ status: 200 }, '/signup is not a redirect'],
    [{ status: 302, location: '/' }, "/signup redirects to '/'"],
  ])('fails when /signup answers %j', async (signup, reason) => {
    const result = await smoke(signup);
    expect(result.code).toBe(1);
    expect(result.output).toContain(reason);
  });
});
