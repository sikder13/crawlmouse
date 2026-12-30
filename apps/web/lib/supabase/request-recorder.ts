/**
 * The server's half of the staging Supabase call counter (call-recorder.ts, issue #699): which request
 * a call belongs to, and when that request is over.
 *
 * The request is found through the store Next keeps for it, the one `cookies()` and `after()` read. It
 * is read directly because asking `headers()` would make a static page dynamic. A page being
 * prerendered or revalidated has no visitor and gets no recorder.
 */
import { after } from 'next/server';
import { workAsyncStorage } from 'next/dist/server/app-render/work-async-storage.external';
import { workUnitAsyncStorage } from 'next/dist/server/app-render/work-unit-async-storage.external';
import {
  CallRecorder,
  REQUEST_ID_HEADER,
  isRequestId,
  loadOf,
  observingUser,
  saysPrefetch,
  supabaseCounterEnabled,
  type ClientName,
} from './call-recorder';
import { takeRequestStart } from './request-start';

/** One recorder per request, dropped with the request's store. */
const recorders = new WeakMap<object, CallRecorder>();

function currentRecorder(): CallRecorder | null {
  if (!supabaseCounterEnabled()) return null;
  try {
    const work = workAsyncStorage.getStore();
    if (!work) return null;
    const known = recorders.get(work);
    if (known) return known;
    const unit = workUnitAsyncStorage.getStore();
    if (unit?.type !== 'request') return null;

    const sent = unit.headers.get(REQUEST_ID_HEADER);
    const requestId = isRequestId(sent) ? sent : crypto.randomUUID();
    const began = takeRequestStart(requestId);
    const recorder = new CallRecorder({
      part: 'server',
      requestId,
      route: work.route,
      load: loadOf(unit.headers, work.route.startsWith('/api/')),
      prefetch: work.isPrefetchRequest === true || saysPrefetch(unit.headers),
      startedAt: began ?? performance.now(),
      totalFrom: began === null ? 'first-call' : 'request',
    });
    // Runs once the response has been sent, streamed parts included.
    after(() => recorder.flush());
    recorders.set(work, recorder);
    return recorder;
  } catch {
    return null;
  }
}

/** `inner`, its calls counted for the request that makes them. With the counter off, `inner` itself. */
export function countedFetch(client: ClientName, inner: typeof fetch = fetch): typeof fetch {
  if (!supabaseCounterEnabled()) return inner;
  return (input, init) => {
    const recorder = currentRecorder();
    return recorder ? recorder.send(client, inner, input, init) : inner(input, init);
  };
}

/** `client`, its `auth.getUser()` answers shown to the request's recorder. Off, `client` untouched. */
export function countedSession<C extends Parameters<typeof observingUser>[0]>(client: C): C {
  if (!supabaseCounterEnabled()) return client;
  return observingUser(client, (answer) => currentRecorder()?.sawUser(answer));
}
