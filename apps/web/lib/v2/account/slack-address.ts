/**
 * What Slack's incoming-webhook URL looks like, for the route that stores one and the field that takes
 * it. Imports nothing, so a client component can read it.
 */
export const SLACK_URL_PATTERN = '^https://hooks\\.slack\\.com/services/[A-Za-z0-9_/-]+$';
export const SLACK_URL_MAX = 500;
