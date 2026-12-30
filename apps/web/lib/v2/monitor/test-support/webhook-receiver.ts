/**
 * A webhook receiver on this machine for the outgoing webhook's tests (issue #659), and a `request` for
 * `webhookPoster` that reaches it. The request takes the poster's own lookup first; an address that
 * lookup refuses ends it, and an accepted one is noted and this machine is connected to in its place.
 */
import { createServer, request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import type { RequestOptions } from 'node:https';
import type { AddressInfo, LookupFunction } from 'node:net';
import type { PostDeps } from '../webhook-post';

export const PUBLIC_IP = '93.184.216.34';

export interface Received {
  path: string | undefined;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

export type Answer = { status: number; location?: string; body?: string } | 'silent';

export async function receiver(answer: Answer) {
  const got: Received[] = [];
  /** The addresses the poster's lookup accepted. */
  const connected: string[] = [];
  const options: RequestOptions[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      got.push({ path: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      if (answer === 'silent') return;
      res.writeHead(answer.status, answer.location ? { location: answer.location } : {});
      res.end(answer.body ?? '');
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;

  const request: PostDeps['request'] = (o, onResponse) => {
    options.push(o);
    const checked = o.lookup!;
    const lookup: LookupFunction = (host, opts, callback) =>
      checked(host, { ...opts, all: false }, (err, address) => {
        if (err) return callback(err, '');
        connected.push(address as string);
        if (opts.all) return callback(null, [{ address: '127.0.0.1', family: 4 }]);
        callback(null, '127.0.0.1', 4);
      });
    const { hostname, path, method, headers, signal } = o;
    return httpRequest(
      { protocol: 'http:', agent: false, hostname, path, method, headers, signal, port, lookup },
      onResponse,
    );
  };

  const close = () =>
    new Promise<void>((done) => {
      server.close(() => done());
      server.closeAllConnections();
    });
  return { got, connected, options, request, close };
}
