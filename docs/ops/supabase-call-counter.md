# The staging Supabase call counter

On staging, one request made by a lab user leaves one log line per process that served it, saying
what that request asked Supabase (issue #699). The counter sends no call of its own: it wraps the
`fetch` the Supabase clients already use.

## Turning it on

Set `V2_STAGING_SUPABASE_COUNTER` to `1` (or `preview`, which means the same) on the Vercel
**staging** custom environment, then redeploy. Unset it and redeploy to turn it off.

- It is on where `VERCEL_TARGET_ENV` is exactly `staging`. Production is refused in code whatever
  the value (`supabaseCounterEnabled`, `apps/web/lib/supabase/call-recorder.ts`). Vercel's system
  environment variables must be exposed to the project, or the counter stays off.
- Lines are written for the two lab users that file names, recognised from an `auth.getUser()` the
  request already makes. A request with no such answer, or one for somebody else, writes nothing.

## Finding a request's lines

With the counter on, a response the middleware handles carries `x-crawlmouse-request-id`. Read it
from the document response of a full load, or from the `?_rsc=` response of a client navigation, then
search the staging logs for that id. An id sent by the caller is replaced.

A page has two lines, with the same `requestId`:

- `"part":"middleware"`: the session check, and the refresh when the token was rotated.
- `"part":"server"`: the page or API route.

An API route has the server line only. **Add the two** `callCount`, `retries` and `rounds` values:
the middleware finishes before the server starts. Adding the two `totalMs` values leaves out the
network between the two processes, which the browser's own timing includes.

## The line

```json
{
  "event": "supabase.calls",
  "part": "server",
  "requestId": "3f0c…",
  "route": "/sites/[id]",
  "load": "client",
  "prefetch": false,
  "totalMs": 412.6,
  "totalFrom": "request",
  "callCount": 33,
  "rounds": 7,
  "byKind": { "auth": 1, "read": 30, "rpc": 2 },
  "retries": 0,
  "largest": { "endpoint": "checks", "durationMs": 88.1, "…": "…" },
  "repeatedReads": [{ "client": "user", "method": "GET", "endpoint": "sites", "times": 2 }],
  "calls": [
    {
      "client": "user",
      "kind": "auth",
      "endpoint": "auth/user",
      "method": "GET",
      "round": 1,
      "atMs": 6.2,
      "durationMs": 41.3,
      "ok": true,
      "status": 200
    }
  ],
  "callsOmitted": 0
}
```

| Field           | Meaning                                                                                                                                                        |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `load`          | `full` (a document), `client` (a client navigation or a prefetch), `api`, or `unknown`                                                                         |
| `prefetch`      | `true` for a router prefetch: leave these out. `null` on a middleware line, because Next hides the header there: take it from the server line with the same id |
| `totalMs`       | From `totalFrom` to the end of the streamed response                                                                                                           |
| `totalFrom`     | `request`: the request's arrival. `first-call`: the arrival was not seen, so the time before the first Supabase call is missing                                |
| `rounds`        | A call's round is one more than the latest round that had answered when it was sent, so calls sent together share one                                          |
| `largest`       | The call that took longest                                                                                                                                     |
| `durationMs`    | From sending a call to its response headers. `null` if it never answered                                                                                       |
| `retry`         | The same request again after a network failure or a 5xx. Each attempt is a call                                                                                |
| `repeatedReads` | Identical GET or HEAD requests, with how many times each was asked. An RPC is a POST and is not listed                                                         |
| `client`        | `user` (the caller's session, under row security) or `service` (the service role)                                                                              |
| `callsOmitted`  | A line lists up to 500 calls; the totals count the rest                                                                                                        |

A call made after the response, such as an analytics lookup in `after()`, is counted if it starts
within 300 ms of the last activity. Its `atMs` is then later than `totalMs`.

A middleware line with `"load":"client"` and no server line is a request whose server part asked
Supabase nothing, such as a prefetch that rendered the loading skeleton. Leave it out too.

A link with `prefetch={true}` sends no prefetch header, so its request reads as a navigation.

A line holds no token, cookie, header, query string, body, row, object path or email. An id in an
address is written as a placeholder.
