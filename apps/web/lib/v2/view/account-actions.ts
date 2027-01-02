/**
 * Every action the account screens offer, and the route it posts or links to (D8). A preview
 * stops each form's submit, as KeepBar does; a live page (`LiveActions`) submits it. The step each
 * entry's `owner` names builds the handler on that same path. lib/v2/view/dashboard.ts re-exports them, where the brief looks for them.
 */
import { DASHBOARD_COPY } from '../copy/dashboard';
import { RESTORE_DAYS } from '../copy/restore-window';

/** The id of the site page's settings card, which the dashboard's set-up rows link to (D-15). */
export const SITE_SETTINGS_ANCHOR = 'settings';

/** The id of the site page's fixes card, which the Pro dashboard's site rows link to. */
export const SITE_FIXES_ANCHOR = 'fixes';

/** The id of the before-and-after page's open findings card, which its page links open at. */
export const OPEN_FINDINGS_ANCHOR = 'open-findings';

type Verb = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export interface RouteSpec {
  verb: Verb;
  /** The path, with `[id]`-style parameters, as ARCH-2 §5 names it. */
  route: string;
  /** Who builds the handler. */
  /** `later`: a page of its own in a step not yet named (owner ruling, CC-27b Q15). */
  owner: 'CC-26b' | 'CC-27b' | 'later' | 'built';
  /** What the handler must check before acting (ARCH-2 §5, DECISION-LOG E6). */
  guard: string;
}

/**
 * Every action the account screens offer, and the route it posts or links to; `owner` names the
 * step that builds the handler.
 */
export const ACCOUNT_ACTIONS = {
  addSite: {
    verb: 'POST',
    route: '/api/sites',
    owner: 'CC-26b',
    guard:
      'Signed-in member; primary sites below `limits.sites` (staging copies hold no slot, ARCH-2 §2.5).',
  },
  runCheck: {
    verb: 'POST',
    route: '/api/sites/[id]/checks',
    owner: 'CC-26b',
    guard:
      'Signed-in member of the site’s account; re-check debounce; manual and fix re-checks per site per rolling 24 hours, `GATES.manualChecksPerSiteDay` (Free 2 / Pro 10 / Agency 10); over the cap it is refused with 429 and when the next is allowed.',
  },
  editSite: {
    verb: 'PATCH',
    route: '/api/sites/[id]',
    owner: 'CC-26b',
    guard:
      'Signed-in member; a weekly schedule needs a paid tier; competitor and staging need a paid tier and `limits.competitors_per_site`.',
  },
  removeSite: {
    verb: 'DELETE',
    route: '/api/sites/[id]',
    owner: 'CC-26b',
    guard: `Signed-in member; sets \`removed_at\`; the daily expiry deletes its checks and evidence ${RESTORE_DAYS} days later, and keeps the site row.`,
  },
  markDone: {
    verb: 'POST',
    route: '/api/fixes/[id]/done',
    owner: 'CC-26b',
    guard:
      'Signed-in member; the fix is visible to the tier (402 otherwise); queues a fix re-check.',
  },
  packet: {
    verb: 'GET',
    route: '/audit/[checkId]/fix/[fixId]',
    owner: 'built',
    guard: 'The fix page; its packet is 402 when the fix is not in the Free three on Free.',
  },
  copyFix: {
    verb: 'GET',
    route: '/api/fixes/[id]/packet',
    owner: 'CC-26b',
    guard: 'Signed-in member; 402 when the fix is not visible to the tier.',
  },
  emailDeveloper: {
    verb: 'POST',
    route: '/api/fixes/[id]/email-developer',
    owner: 'CC-26b',
    guard:
      'Signed-in member; the fix is visible to the tier; 3 tickets per account on Free (402 `tickets`), none on Pro and Agency; rate limited as on the fix page.',
  },
  openAudit: {
    verb: 'GET',
    route: '/audit/[checkId]',
    owner: 'built',
    guard: 'Member read of an owned check.',
  },
  /** A check's overview itself, which `openAudit`'s address redirects to. */
  openOverview: {
    verb: 'GET',
    route: '/audit/[checkId]/overview',
    owner: 'built',
    guard: 'Member read of an owned check.',
  },
  sitePage: {
    verb: 'GET',
    route: '/sites/[id]',
    owner: 'CC-26b',
    guard: 'Signed-in member of the site’s account.',
  },
  changeLog: { verb: 'GET', route: '/changes', owner: 'built', guard: 'Signed-in member.' },
  dashboard: { verb: 'GET', route: '/dashboard', owner: 'built', guard: 'Signed-in member.' },
  keepPlan: {
    verb: 'POST',
    route: '/api/billing/checkout',
    owner: 'built',
    guard: 'Signed-in owner; the account’s state allows the plan (not already on it).',
  },
  startTrial: {
    verb: 'POST',
    route: '/api/billing/pro-trial/start',
    owner: 'CC-26b',
    guard:
      'Signed-in owner; state `free` with no trial in `state_history` (H5); trial-ledger check.',
  },
  integrations: {
    verb: 'GET',
    route: '/settings/integrations',
    owner: 'built',
    guard: 'Owner or manager.',
  },
  plan: { verb: 'GET', route: '/settings/plan', owner: 'CC-27b', guard: 'Signed-in owner.' },
  pricing: { verb: 'GET', route: '/pricing', owner: 'built', guard: 'None.' },
  emailSettings: { verb: 'GET', route: '/settings', owner: 'CC-27b', guard: 'Owner or manager.' },
  theme: {
    verb: 'PATCH',
    route: '/api/me',
    owner: 'CC-26b',
    guard: 'Signed-in user; `{theme}` only.',
  },
  reports: {
    verb: 'POST',
    route: '/api/reports',
    owner: 'built',
    guard:
      'Signed-in member whose role may export, for a site their seat covers; exports need a paid tier.',
  },
  alertRules: {
    verb: 'PUT',
    route: '/api/sites/[id]/alert-rules',
    owner: 'built',
    guard: 'Signed-in member; Slack needs a paid tier.',
  },
  publicReport: {
    verb: 'GET',
    route: '/r/[slug]',
    owner: 'built',
    guard: 'None (a minted public report).',
  },
  switchAccount: {
    verb: 'POST',
    route: '/api/seats/switch',
    owner: 'built',
    guard: 'Signed-in holder of an active seat on the named account (`is_member`).',
  },
} as const satisfies Record<string, RouteSpec>;

export type ActionKey = keyof typeof ACCOUNT_ACTIONS;

export interface ActionView {
  label: string;
  /** The route pattern from ACCOUNT_ACTIONS, so a test can tie the button to its route. */
  route: string;
  /** The concrete path, its parameters filled. */
  href: string;
  /** A link for GET; otherwise a POST form, with `_method` naming the verb HTML forms lack. */
  method: 'get' | 'post';
  fields: Record<string, string>;
  /** The screen's one orange element (rule 3). */
  primary: boolean;
  /**
   * Read after the label by a screen reader only, where the same label recurs on a page: "Diff"
   * for which change, "Packet" for which fix (WCAG 2.4.4).
   */
  context: string | null;
  /**
   * The fields the person fills before posting (the add-site address, a site's schedule); a live
   * page shows them, a preview does not.
   */
  inputs?: readonly ActionInput[];
  /**
   * A read whose answer is a fix's packet and its prompt: a live page copies the prompt instead of
   * opening the JSON.
   */
  copy?: true;
  /** A link that changes page on the client; its address is a page's own, not one that redirects. */
  client?: true;
  /** The button's words from the press until the answer, for an action that takes a while. */
  pending?: string;
}

export type ActionInput =
  | {
      kind: 'text';
      name: string;
      label: string;
      type: 'text' | 'url' | 'email';
      placeholder: string;
      /** What the field holds when the page opens (a site's competitors as they stand). */
      value?: string;
      required: boolean;
      /** `off` for a value the browser should not offer again, such as a webhook's secret URL. */
      autoComplete?: 'off';
      /** What the value has to be, and the sentence when it is not (`RuledInput`). */
      rule?: { max?: number; pattern?: string; says: string };
    }
  | {
      kind: 'select';
      name: string;
      label: string;
      options: readonly { value: string; label: string }[];
      value: string;
    }
  | { kind: 'checkbox'; name: string; label: string; value: string; required: true };

/** An action, its route's parameters filled from `params`. */
export function action(
  key: ActionKey,
  label: string,
  params: Record<string, string> = {},
  {
    primary = false,
    query = '',
    fields = {},
    context = null,
    inputs,
    copy,
    client,
  }: {
    primary?: boolean;
    query?: string;
    fields?: Record<string, string>;
    context?: string | null;
    inputs?: readonly ActionInput[];
    copy?: true;
    client?: true;
  } = {},
): ActionView {
  const spec: RouteSpec = ACCOUNT_ACTIONS[key];
  const href = spec.route.replace(/\[(\w+)\]/g, (_m, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`${spec.route} needs ${name}`);
    return encodeURIComponent(value);
  });
  return {
    label,
    route: spec.route,
    href: `${href}${query}`,
    method: spec.verb === 'GET' ? 'get' : 'post',
    fields:
      spec.verb === 'GET' || spec.verb === 'POST' ? fields : { _method: spec.verb, ...fields },
    primary,
    context,
    ...(inputs ? { inputs } : {}),
    ...(copy ? { copy } : {}),
    ...(client ? { client } : {}),
  };
}

/** The heading over the rail entries that say what happened to the watched pages. */
export const MONITORING_GROUP = 'Monitoring';

/** One entry of the rail. An entry with no page to open is marked coming and has no address. */
export interface RailEntry {
  label: string;
  href: string | null;
  /** The heading the entry sits under; entries of one group follow one another. */
  group?: string;
}

/** What the Changes entry reads where V2_MONITORING_UI is on for the reader (account-shell.ts). */
export const TIMELINE_LABEL = 'Timeline';
/** Where that entry leads then. */
export const TIMELINE_PATH = '/timeline';

/** Where Today leads once V2_AGENCY_TODAY is on for the reader: the board takes the agency's home. */
export const TODAY_PATH = '/agency';

/** Where the client matrix, with its grades and its add-client form, is read while the board is on. */
export const EVERY_CLIENT_HREF = '/agency?view=clients';

/**
 * The rail's entries, in the Menu board's order, as they read with the sprint's switches off; the
 * shell draws Plan & billing in the rail's foot.
 */
export const ACCOUNT_NAV = [
  { label: 'Sites', href: '/dashboard' },
  { label: 'Changes', href: '/changes', group: MONITORING_GROUP },
  { label: 'Alerts', href: '/alerts', group: MONITORING_GROUP },
  { label: 'Competitors', href: '/competitors' },
  { label: 'Reports', href: '/reports' },
  { label: 'Integrations', href: '/settings/integrations' },
  { label: 'Seats', href: '/seats' },
  { label: 'Settings', href: '/settings' },
  // Not on the board's list: the plan and its billing were reached only through Settings (note 015).
  // The page is the owner's, so the rail links it for the owner only (account-shell.ts `rail`).
  { label: 'Plan & billing', href: '/settings/plan' },
] as const satisfies readonly RailEntry[];

/** The rail of an account on the Agency tier, in the Menu board's order. With V2_AGENCY_TODAY off, Today has no page. */
export const AGENCY_NAV = [
  { label: 'Clients', href: '/agency' },
  { label: 'Today', href: null, group: MONITORING_GROUP },
  { label: 'Changes', href: '/changes', group: MONITORING_GROUP },
  { label: 'Alerts', href: '/alerts', group: MONITORING_GROUP },
  { label: 'Reports', href: '/reports' },
  { label: 'Integrations', href: '/settings/integrations' },
  { label: 'Seats', href: '/seats' },
  { label: 'Settings', href: '/settings' },
  // As on ACCOUNT_NAV: linked for the owner only.
  { label: 'Plan & billing', href: '/settings/plan' },
] as const satisfies readonly RailEntry[];

/** An entry of either rail, by its label with the switches off: how a page names its own entry. */
export type RailLabel =
  | (typeof ACCOUNT_NAV)[number]['label']
  | (typeof AGENCY_NAV)[number]['label'];

/** The form that emails a fix to a developer, wherever a fix offers it: one address, required. */
export function emailDeveloperAction(fixId: string, label: string, context: string): ActionView {
  return action(
    'emailDeveloper',
    label,
    { id: fixId },
    {
      context,
      inputs: [
        {
          kind: 'text',
          name: 'email',
          type: 'email',
          ...DASHBOARD_COPY.developerField,
          required: true,
        },
      ],
    },
  );
}
