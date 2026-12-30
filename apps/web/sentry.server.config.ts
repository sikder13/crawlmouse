import * as Sentry from '@sentry/nextjs';
import { sentryServerOptions } from './lib/auth/sentry-scrub';
import { sentryRuntimeOptions } from './lib/sentry-runtime';
import { tagServerRenderError } from './lib/server-render-report';

Sentry.init({
  // DSN, environment and release tags from the runtime (lib/sentry-runtime.ts, S-02).
  ...sentryRuntimeOptions(),
  tracesSampleRate: 0.1,
  // No cookie, request body, sign-in token or claim target leaves the server in an event, and no
  // cookie in a span attribute (lib/auth/sentry-scrub.ts).
  ...sentryServerOptions(Sentry.requestDataIntegration),
});

// A page that failed while rendering answers 200, so its event carries what finds it: the route and
// the reference the error page shows (S-653). Added after init, so it runs once the SDK has put the
// request on the event, and before the scrubber above.
Sentry.getClient()?.addEventProcessor(tagServerRenderError);
