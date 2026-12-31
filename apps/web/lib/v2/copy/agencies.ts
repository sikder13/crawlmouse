/**
 * The words of For agencies (CC-29 D4), from Final-Agencies with FACTS Part 2 applied: A1 (AI
 * readability), A2 (Pro has two seats), A5 ("estimated" on first appearance), A7 ("client report
 * page"), C4 (SPF, DKIM and a DMARC record). Prices come from `prices.ts` and limits from `GATES`,
 * passed in by `lib/v2/view/agencies.ts`; nothing here types either.
 *
 * Each piece of copy carries the capabilities it names (`capabilities`), which the view checks
 * against its table of what is built; a capability that is not built is marked "coming" wherever it
 * is named. Changes from the artboard, and why:
 * - The h1 no longer promises "an audit with your name on it": branded audits are not built, and a
 *   heading is the one place a "coming" mark cannot sit. It says what Agency does today.
 * - The hero note drops "5 seats": it was dropped while inviting a seat was not built. CC-31 built
 *   it; the note was left as it is, and the comparison table gives the seats.
 * - The one-pager preview drops the competitor's grade: a public report carries none.
 *
 * What a sprint feature changes stands beside the sentence it replaces; the view shows it only while
 * every feature it names is on for everyone (`SprintPublic`).
 */
import type { CapabilityKey } from '../view/agencies';
import { capitalise, numberWord, plural } from '../words';

export interface Tagged {
  text: string;
  capabilities: readonly CapabilityKey[];
}

/** The sample agency of the one-pager preview (FACTS: Summit Digital is a sample agency). */
export const SAMPLE_AGENCY = { name: 'Summit Digital', host: 'audits.summitdigital.co' } as const;

export const AGENCIES_COPY = {
  title: 'For agencies',
  description: (p: { price: string; sites: number; days: number }) =>
    `Audit a prospect’s site free before the first call. Agency is ${p.price} a month for ${p.sites} client sites, with a ${p.days}-day trial; branded client reports are coming.`,
  /** The description while the Goal 1 switch hides `agency_white_label` or `agency_domain`. */
  descriptionUnbranded: (p: { price: string; sites: number; days: number }) =>
    `Audit a prospect’s site free before the first call. Agency is ${p.price} a month for ${p.sites} client sites, with a ${p.days}-day trial.`,
  /** RC-01: the description while V2_BILLING is off, when the trial cannot be started. */
  descriptionBillingOff: (p: { price: string; sites: number }) =>
    `Audit a prospect’s site free before the first call. Agency is ${p.price} a month for ${p.sites} client sites; the agency trial opens soon.`,
  /** RC-01: the hero's action while V2_BILLING is off. */
  opensSoon: {
    start: 'Start free',
    before: 'The agency trial opens soon. To hear when it does, write to',
    after: 'with your agency’s name.',
  },
  h1: 'Audit a prospect’s site before the first call.',
  hero: [
    (crawlers: string): Tagged => ({
      text: `Crawlmouse audits any site as ${crawlers} AI crawlers. A small site takes a few minutes.`,
      capabilities: ['free_audit'],
    }),
    (): Tagged => ({
      text: 'Agency puts that audit on your domain, under your logo, with a one-page summary you can attach to a proposal, and re-checks every client site weekly so the report to them writes itself.',
      capabilities: ['client_report_page', 'one_pagers', 'weekly_checks', 'client_reports'],
    }),
  ],
  heroWatched: {
    text: 'Win the work, add the site, and Agency watches it every day. You hear first when a client’s site breaks, each client’s alerts go to that client’s own channel, and every month there is a proof report to show them.',
    capabilities: ['daily_watch', 'incidents', 'client_routing', 'proof_reports'],
  } as Tagged,
  trial: (days: number): Tagged => ({
    text: `Start a ${days}-day trial`,
    capabilities: ['agency_trial'],
  }),
  trialNote: (p: { days: number; price: string; sites: number }): Tagged => ({
    text: `Card required; nothing charged for ${p.days} days, then ${p.price} a month · ${p.sites} client sites · cancel any day, two clicks`,
    capabilities: ['agency_trial', 'sites', 'cancel'],
  }),
  prospect: {
    title: { text: 'Try it on a prospect’s site now, free.', capabilities: ['free_audit'] },
    lines: [
      { text: 'The audit is complete without an account.', capabilities: ['free_audit'] },
      { text: 'The branded one-pager comes with Agency.', capabilities: ['one_pagers'] },
    ],
    formLabel: 'Audit a prospect’s site',
    /** While public checks are off the audit form has no route to post to: v1's home audits. */
    homeLink: 'Audit it from the home page',
  },
  /** The Today board's example, in the one-pager's frame. */
  today: {
    title: {
      text: 'Which clients need you this morning',
      capabilities: ['today_board'],
    } as Tagged,
    sub: {
      text: 'One board for every client site. The ones that changed are on top, with what changed, since when, and who was told.',
      capabilities: ['today_board'],
    } as Tagged,
  },
  onePager: {
    title: {
      text: 'The prospect one-pager, as the client receives it',
      capabilities: ['one_pagers'],
    },
    sub: {
      text: 'Made from any public audit in one click. Your logo, your domain, your sender address.',
      capabilities: ['one_pagers', 'client_report_page', 'sender_address'],
    },
    label: `Preview · ${SAMPLE_AGENCY.name}, a sample agency`,
    /** Its capabilities: the whole preview is the one-pager on the client report page. */
    capabilities: ['one_pagers', 'client_report_page'],
    /** The caption over the fixes the preview lists, counting them. */
    fixesCaption: (n: number) =>
      `${capitalise(numberWord(n))} ${plural(n, 'fix', 'fixes')}, effects estimated`,
    estimates: 'Effects are estimates from the audit’s formula.',
    footer: (path: string) =>
      `Full audit with evidence, on your client report page: ${path} · Prepared by ${SAMPLE_AGENCY.name}`,
  },
  compare: {
    title: 'Agency against Pro',
    /** The first column's header, read out but not drawn (the artboard leaves it blank). */
    what: 'What you get',
    plan: (name: string, price: string) => `${name} · ${price}`,
    none: '—',
    rows: {
      sites: { text: 'Sites', capabilities: ['sites'] },
      seats: { text: 'Seats', capabilities: ['seats'] },
      competitors: { text: 'Competitors per site', capabilities: ['competitors'] },
      domain: {
        text: 'Reports and client report pages on your domain, your logo',
        capabilities: ['client_report_page'],
        agency: 'CNAME, verified in Settings',
      },
      sender: {
        text: 'Emails from your address',
        capabilities: ['sender_address'],
        agency: 'SPF, DKIM and a DMARC record, verified in Settings',
      },
      onePagers: {
        text: 'Prospect one-pagers',
        capabilities: ['one_pagers'],
        agency: 'from any audit you run',
      },
      reports: {
        text: 'Scheduled client reports, sent for you',
        capabilities: ['client_reports'],
        agency: 'on a schedule you set',
      },
      matrix: {
        text: 'Client matrix',
        capabilities: ['client_matrix'],
        agency: 'every client on one screen',
      },
    },
    /** The rows as the Today board has them: these replace the ones of the same key above. */
    withToday: {
      sites: (p: { sites: number; max: number; extra: string }) =>
        `${p.sites}, to ${p.max} at ${p.extra} a site`,
      seats: (p: { seats: number; extra: string }) => `${p.seats}, more at ${p.extra} a seat`,
      domain: {
        text: 'Reports on your domain, your logo',
        capabilities: ['client_report_page'],
        agency: 'CNAME, verified in Settings',
      },
      sender: {
        text: 'Emails from your address',
        capabilities: ['sender_address'],
        agency: 'SPF, DKIM and DMARC, verified in Settings',
      },
    },
    added: {
      today: {
        text: 'Today board across clients',
        capabilities: ['today_board'],
        agency: 'every client on one screen',
      },
      routing: {
        text: 'Alerts routed per client',
        capabilities: ['client_routing', 'slack_alerts', 'webhooks'],
        agency: 'own Slack channel, webhook or contact for each client',
      },
      timeline: {
        text: 'Timeline history',
        capabilities: ['timeline'],
        pro: (days: number) => `${days} days`,
        agency: (months: number) => `${months} months`,
      },
      proof: {
        text: 'Proof report',
        capabilities: ['proof_reports'],
        pro: 'per site',
        agency: 'per client',
      },
      clientSeats: {
        text: 'Seats limited to chosen clients',
        capabilities: ['seats'],
        agency: 'yes',
      },
    },
  },
  uses: {
    title: 'How agencies use it',
    steps: [
      {
        text: 'Audit a prospect’s site, free, before the first call. Attach the one-pager to the proposal.',
        capabilities: ['free_audit', 'one_pagers'],
      },
      {
        text: 'Won the work? Add the site; it is checked weekly and the client gets a report from you, on your domain, on the schedule you set.',
        capabilities: ['sites', 'weekly_checks', 'client_reports', 'client_report_page'],
      },
      {
        text: 'When a check finds a change, you hear first: a plugin update that blocked ClaudeBot, a template that stopped rendering. The email is yours to forward or act on.',
        capabilities: ['change_emails'],
      },
    ],
    /** Each step as the features it names have it, in the same order. */
    watched: [
      {
        text: 'Audit a prospect’s site, free, before the first call. Share the report link with them.',
        capabilities: ['free_audit'],
      },
      {
        text: 'Won the work? Add the site. It is watched every day, its robots.txt is read every hour, and its alerts go to that client’s channel.',
        capabilities: ['sites', 'daily_watch', 'client_routing'],
      },
      {
        text: 'When something breaks, you hear first, with the likely cause and the next step. When it is fixed, the proof report shows the client what was caught and how long it lasted.',
        capabilities: ['incidents', 'proof_reports'],
      },
    ],
  },
  cost: {
    title: 'What it costs against doing it by hand',
    price: (p: { price: string; sites: number; perSite: string }): Tagged => ({
      text: `${p.price} a month for ${p.sites} sites is ${p.perSite} a site a month.`,
      capabilities: ['sites'],
    }),
    rest: (seats: string): Tagged => ({
      text: `Each is checked weekly, with the client report written for you; there is no per-report fee and no per-seat fee up to ${seats}.`,
      capabilities: ['weekly_checks', 'client_reports', 'seats'],
    }),
    restWatched: (seats: string): Tagged => ({
      text: `Each is watched daily and re-checked in full every week. There is no per-report fee and no per-seat fee up to ${seats}.`,
      capabilities: ['daily_watch', 'weekly_checks', 'seats'],
    }),
    compare: 'Compare all plans',
  },
  /** The mark beside a capability that is not built. */
  coming: 'coming',
} as const;
