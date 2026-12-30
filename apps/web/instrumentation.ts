import * as Sentry from '@sentry/nextjs';
import { REQUEST_ERROR_FLUSH_MS } from './lib/sentry-runtime';
import { supabaseCounterEnabled } from './lib/supabase/call-recorder';
import { noteRequestStart } from './lib/supabase/request-start';

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./sentry.server.config');
    // The staging Supabase call counter times a request from its arrival (issue #699).
    if (supabaseCounterEnabled()) {
      const { subscribe } = await import('node:diagnostics_channel');
      subscribe('http.server.request.start', noteRequestStart);
    }
  }
  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('./sentry.server.config');
  }
}

/**
 * Reports uncaught errors from nested React Server Components / route handlers (the 5xx signal),
 * then waits for the event to leave: a serverless function may freeze once it has answered, with
 * the event unsent (S-02; the same cause as notes 083 and 084).
 */
export async function onRequestError(...args: Parameters<typeof Sentry.captureRequestError>) {
  Sentry.captureRequestError(...args);
  await Sentry.flush(REQUEST_ERROR_FLUSH_MS);
}
