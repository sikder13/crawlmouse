/**
 * Pricing (Final-Pricing, CC-29 D2) as data: the three plans on the chosen interval, the Agency Plus
 * row, and each plan's button for this viewer. Pure: the page reads the viewer (lib/v2/pricing/read.ts)
 * and the flags, and passes them in.
 *
 * A button is offered only where the route it reaches would act (correctness B2, Q24):
 * - Signed out, Free and Pro go to Sign-up (one email creates the account and starts the Pro trial)
 *   while V2_ACCOUNT_DOOR serves it, and to v1's sign-in (`/login`) otherwise; Agency goes to the
 *   Agency trial page while Agency is on sale (`agencyOnSale`), and otherwise to the same free start.
 * - Signed in, the default account's tier is "Your plan", and only the account's owner changes it.
 *   Pro offers its trial when `trialRefusal` lets the account start one and V2_CHECKS_PUBLIC serves
 *   the trial's route. Otherwise a paid plan is decided by CC-03's `checkoutRefusal`: no refusal is
 *   the checkout; `subscription_open` is the billing portal for that account, when `portalRefusal`
 *   lets it open; any other refusal is no button.
 * - Beside Pro's trial, `buy` is Pro bought directly, monthly on either interval (#498): the checkout
 *   for an account that may start the trial, and the same sign-up or sign-in as the trial for a
 *   visitor with no account, who pays from the account after it.
 * - With V2_PRO_TO_AGENCY_UPGRADE on for the viewer, an account that pays for Pro (`upgradeRefusal`)
 *   gets the upgrade of its own subscription to Agency, on the page's interval, in place of the trial,
 *   which would be a second account beside a Pro that keeps billing.
 * - Agency is "Your plan" when one of the viewer's agency accounts is on Agency; while Agency is not
 *   on sale, a note that it opens shortly; on the agency account whose trial was used (one trial a
 *   person), the paid plan as above; otherwise the trial.
 * The one orange button (DESIGN-LOCK rule 3) is the first of Pro, Agency and Free that is a button.
 */
import type { Interval } from '../../billing/catalog';
import { checkoutRefusal } from '../../billing/checkout-refusal';
import { portalRefusal } from '../../billing/portal-v2';
import { usd } from '../../billing/prices';
import { upgradeRefusal, type FollowedPlan } from '../../billing/upgrade-refusal';
import { trialRefusal, type EntitlementSnapshot } from '../../billing/state-machine';
import { GATES, type PaidTier, type Tier } from '../../entitlement-v2';
import { ALL_SHOWN, type Features } from '../features';
import { NO_SPRINT, type SprintPublic } from '../sprint-public';
import { comingLabel, footerComing, shown, taggedWith, type TaggedView } from './agencies';
import { agencyTrialPath } from './agency-trial';
import { AGENCY_TRIAL_COPY as TRIAL } from '../copy/agency-trial';
import { UPGRADE_COPY } from '../copy/upgrade';
import {
  BUY_COPY,
  PRICING_COPY as COPY,
  compareGroups,
  per,
  planCopy,
  priceOf,
  pricingHref,
  type FaqCopy,
  type PlanRow,
} from '../copy/pricing';

/** An account a paid button may act on, as CC-03's refusals read it. */
export interface PricingAccount {
  id: string;
  snapshot: EntitlementSnapshot;
  /** The account's Stripe customer, which the portal needs; null when Stripe does not know it. */
  customer: string | null;
}

export type PricingViewer =
  | { kind: 'signed_out' }
  | {
      kind: 'signed_in';
      /**
       * The viewer's default account: whether the viewer owns it and its tier now, besides what the
       * refusals read. Null when the viewer has no account, or several and no default.
       */
      account:
        | (PricingAccount & {
            owner: boolean;
            tier: Tier;
            /**
             * The subscription it follows, by its mirror; null when it follows none. Read, and so set,
             * only with V2_PRO_TO_AGENCY_UPGRADE on for the viewer.
             */
            followed?: (FollowedPlan & { interval: Interval }) | null;
          })
        | null;
      agency: {
        /** One of the viewer's agency accounts is on Agency now (paid, trial or grace). */
        held: boolean;
        /**
         * The viewer's agency trial is used (lib/v2/pricing/used-trial.ts); `account` is that owned
         * agency account, null when it is deleted. Null when no trial is used.
         */
        used: { account: PricingAccount | null } | null;
      };
    };

/**
 * The flags the buttons' routes are served under: V2_ACCOUNT_DOOR, V2_CHECKS_PUBLIC, V2_BILLING and
 * V2_AGENCY_SALES.
 */
export interface PricingFlags {
  accountDoor: boolean;
  checksPublic: boolean;
  /** Off (RC-01): nothing reaches checkout, the portal or the Agency trial. */
  billing: boolean;
  /**
   * `agencySalesOpen()`. Off, the checkout refuses Agency and `/agency-trial` redirects, so Agency
   * reads as it does with billing off while Pro is sold as normal (F-251).
   */
  agencySales: boolean;
  /**
   * V2_DIRECT_BUY for this person (S-644). On, Pro and Agency each have a buy button on the page's
   * interval; off or absent, the page is as it was, with Pro's monthly purchase alone (#498).
   */
  directBuy?: boolean;
  /** V2_PRO_TO_AGENCY_UPGRADE for this person. Off or absent, the page is as it was. */
  upgrade?: boolean;
}

/** Whether the page sells Agency: billing is on and Agency sales are open. */
export const agencyOnSale = (flags: PricingFlags): boolean => flags.billing && flags.agencySales;

interface ActionText {
  label: string;
  note: string;
}

export type PlanAction =
  | (ActionText & { kind: 'link'; href: string; primary: boolean })
  | (ActionText & {
      kind: 'form';
      action: string;
      fields: Readonly<Record<string, string>>;
      primary: boolean;
    })
  /** Not a button: the plan the account is on, or one it already includes. */
  | (ActionText & { kind: 'current' })
  /**
   * Not a button: a plan not on sale yet, drawn as the design file's dimmed, disabled button
   * (pricing-hifi.html, the Agency card and the table's last row).
   */
  | (ActionText & { kind: 'waiting' })
  /** Not a button and no label: a sentence where a button would be. */
  | { kind: 'note'; note: string };

/** An action that is a button. */
export type PlanButton = Extract<PlanAction, { kind: 'link' | 'form' }>;

export interface PlanView {
  tier: Tier;
  name: string;
  tag: string;
  /** Who the plan is for. */
  who: string;
  /** The plan's sites (`GATES`), drawn as that many dots. */
  sites: number;
  /** Yearly only: the saving against twelve monthly payments; null on Free and monthly. */
  saved: string | null;
  price: string;
  per: string;
  description: TaggedView;
  rows: (TaggedView & Pick<PlanRow, 'label'>)[];
  action: PlanAction;
  /**
   * The plan bought directly: with V2_DIRECT_BUY, Pro's and Agency's on the page's interval; without
   * it, Pro's monthly purchase beside a trial `action`. Null otherwise.
   */
  buy: PlanButton | null;
  /** One line under both buttons, in place of each button's own note; null keeps those. */
  note: string | null;
}

/**
 * Every sentence that names a capability is a `TaggedView` (For agencies' table): the page marks it
 * "coming" (`comingLabel`) when one of its capabilities is not built.
 */
export interface PricingView {
  /** The reader is signed in: the header offers their Sites in place of Log in (CC-39 D2). */
  signedIn: boolean;
  /** The indexed h1: the approved design's line (owner's approval of the design, 7 Dec; note 059). */
  h1: string;
  /** The artboard's line under the h1 (Q33): it names the monitoring (SEO R2-N2). */
  title: TaggedView;
  lead: TaggedView[];
  interval: Interval;
  intervals: { interval: Interval; label: string; href: string; current: boolean }[];
  /** The yearly toggle's tag ("two months free"). */
  saveTag: string;
  plans: PlanView[];
  crawlers: TaggedView[];
  annual: TaggedView[];
  /** With V2_DIRECT_BUY, the line under the cards in place of `annual`; null without it. */
  cancel: { text: string; link: string; href: string; compare: string } | null;
  agencyPlus: {
    name: string;
    limits: TaggedView;
    price: string;
    link: string;
    formTitle: string;
    reply: TaggedView;
    /**
     * Whether the contact form is offered: its route answers 404 unless V2_CHECKS_PUBLIC is on as well
     * as V2_BILLING (the mailer runs under the former). Without it the card gives the inbox to write to.
     */
    form: boolean;
    inbox: { before: string; address: string; after: string };
  };
  after: {
    title: string;
    lead: TaggedView[];
    columns: readonly string[];
    rows: [string, TaggedView][];
  };
  why: { title: string; text: TaggedView[] };
  included: { title: string; items: { title: string; text: TaggedView }[] };
  compare: {
    title: string;
    lead: string;
    groups: { name: string; rows: CompareRow[] }[];
  };
  close: { title: string; lead: string };
  /** The closing audit form starts a check (V2_CHECKS_PUBLIC), as Home's does. */
  startsAudit: boolean;
  faq: {
    title: string;
    /** `link` follows the answer: the refund question's, to /refunds. */
    items: { q: string; a: TaggedView; link?: { text: string; href: string } }[];
  };
  comingLabel: string;
  /** The footer line's "coming" label (`footerComing`). */
  footerComing: string | null;
}

/**
 * A row of the feature table: its label (tagged, so a row naming an unbuilt capability is marked
 * coming in each plan that has it), and each plan's cell. A cell is a phrase, `true` for "included",
 * or null where the plan does not have it. Every figure is read from `GATES`, the prices and the
 * trial length.
 */
export interface CompareRow {
  label: TaggedView;
  cells: Record<Tier, string | true | null>;
}

const PRO_TRIAL_START = '/api/billing/pro-trial/start';
const CHECKOUT = '/api/billing/checkout';
const PORTAL = '/api/billing/portal';
const UPGRADE = '/api/billing/upgrade';
const SIGNUP = '/signup';
/** v1's sign-in, which creates the account on a first sign-in. */
const LOGIN = '/login';

/** The page Pricing's cancelling line links to (app/refunds/page.tsx). */
export const REFUNDS_HREF = '/refunds';

type Unranked =
  | Omit<Extract<PlanAction, { kind: 'link' }>, 'primary'>
  | Omit<Extract<PlanAction, { kind: 'form' }>, 'primary'>
  | Extract<PlanAction, { kind: 'current' | 'waiting' | 'note' }>;

const isButton = (a: Unranked): boolean => a.kind === 'link' || a.kind === 'form';

const link = (href: string, text: ActionText): Unranked => ({ kind: 'link', href, ...text });
const form = (action: string, fields: Record<string, string>, text: ActionText): Unranked => ({
  kind: 'form',
  action,
  fields,
  ...text,
});

/**
 * The paid button for `plan` on `account`: CC-03's checkout when `checkoutRefusal` lets it, the
 * account's billing portal when the refusal is `subscription_open` and `portalRefusal` lets it
 * open, and otherwise no button.
 */
function paidAction(
  account: PricingAccount,
  plan: PaidTier,
  interval: Interval,
  text: ActionText,
  billing: boolean,
): Unranked {
  if (!billing) return { kind: 'note', note: COPY.buttons.opensShortly.note };
  const refusal = checkoutRefusal(account.snapshot, plan);
  if (refusal === null) return form(CHECKOUT, { plan, interval, accountId: account.id }, text);
  if (refusal.error === 'subscription_open' && portalRefusal(account.customer) === null) {
    return form(PORTAL, { accountId: account.id }, COPY.buttons.portal);
  }
  return { kind: 'note', note: COPY.buttons.unavailable.note };
}

function freeAction(viewer: PricingViewer, flags: PricingFlags): Unranked {
  const account = viewer.kind === 'signed_in' ? viewer.account : null;
  if (account === null) {
    return flags.accountDoor
      ? link(SIGNUP, COPY.buttons.free)
      : link(LOGIN, COPY.buttons.freeSignIn);
  }
  if (account.tier === 'free') return { kind: 'current', ...COPY.buttons.current };
  return {
    kind: 'note',
    note: flags.billing ? COPY.buttons.freeBelow.note : COPY.buttons.freeBelowBillingOff.note,
  };
}

/**
 * Pro bought directly, beside its trial (#498): the checkout for `to` when it is an account
 * `checkoutRefusal` lets buy, or a link to the sign-up or sign-in `to` names. Monthly whichever
 * interval the page shows, and never the orange button, which stays the trial's (rule 3). Null
 * while billing is off, and while V2_CHECKS_PUBLIC is: a visitor who signs up then pays from Plan &
 * billing, which that flag serves.
 */
function directBuy(
  flags: PricingFlags,
  to: PricingAccount | string,
  note: string,
): PlanButton | null {
  if (!flags.billing || !flags.checksPublic) return null;
  const text = { label: COPY.buttons.proDirect.label, note, primary: false };
  if (typeof to === 'string') return { kind: 'link', href: to, ...text };
  if (checkoutRefusal(to.snapshot, 'pro') !== null) return null;
  return {
    kind: 'form',
    action: CHECKOUT,
    fields: { plan: 'pro', interval: 'month', accountId: to.id },
    ...text,
  };
}

/**
 * Pro's button, and whether the page offers Pro's no-card trial (`trial`), which Pro's tag, the
 * card question and the trial section follow (SEO R2-N1):
 * - the button starts the trial (Sign-up, or the trial route), or signs in to v1's sign-in while
 *   V2_CHECKS_PUBLIC serves the trial route this page then offers: offered;
 * - the button takes a card (Checkout, the portal) or signs in with no trial route: not offered;
 * - no button (the plan held, or not the owner): offered while either flag serves a way to start it.
 *
 * `buy` is the direct purchase beside a trial button (`directBuy`); null with any other button.
 */
function proAction(
  viewer: PricingViewer,
  interval: Interval,
  now: Date,
  flags: PricingFlags,
): { action: Unranked; trial: boolean; buy: PlanButton | null } {
  const trial = flags.billing
    ? { label: COPY.buttons.proTrial.label, note: COPY.buttons.proTrial.note(interval) }
    : COPY.buttons.proTrialBillingOff;
  const account = viewer.kind === 'signed_in' ? viewer.account : null;
  if (account === null) {
    if (flags.accountDoor) {
      return {
        action: link(SIGNUP, trial),
        trial: true,
        buy: directBuy(flags, SIGNUP, COPY.buttons.proDirect.noteSignUp),
      };
    }
    // Back to this page after the sign-in, where the trial and the purchase are then offered.
    const back = `${LOGIN}?next=${encodeURIComponent(pricingHref(interval))}`;
    return flags.checksPublic
      ? {
          action: link(back, COPY.buttons.proSignInTrial),
          trial: true,
          buy: directBuy(flags, back, COPY.buttons.proDirect.noteSignIn),
        }
      : {
          action: link(LOGIN, {
            label: COPY.buttons.proSignIn.label,
            note: COPY.buttons.proSignIn.note(interval),
          }),
          trial: false,
          buy: null,
        };
  }
  const offered = flags.accountDoor || flags.checksPublic;
  if (account.tier === 'pro') {
    return { action: { kind: 'current', ...COPY.buttons.current }, trial: offered, buy: null };
  }
  if (account.tier === 'agency') {
    return { action: { kind: 'current', ...COPY.buttons.included }, trial: offered, buy: null };
  }
  if (!account.owner) {
    return {
      action: { kind: 'note', note: COPY.buttons.notOwner.note },
      trial: offered,
      buy: null,
    };
  }
  if (flags.checksPublic && trialRefusal(account.snapshot, now) === null) {
    return {
      action: form(PRO_TRIAL_START, { accountId: account.id }, trial),
      trial: true,
      buy: directBuy(flags, account, COPY.buttons.proDirect.note),
    };
  }
  return {
    buy: null,
    action: paidAction(
      account,
      'pro',
      interval,
      {
        label: COPY.buttons.proBuy.label,
        note: COPY.buttons.proBuy.note(interval),
      },
      flags.billing,
    ),
    trial: false,
  };
}

/**
 * The default account's own subscription moved from Pro to Agency, for its owner, where the upgrade
 * route would open it; null where it would not, and then Agency is offered as before. V2_CHECKS_PUBLIC
 * serves the page Stripe sends the owner back to.
 */
function upgradeAction(
  viewer: PricingViewer,
  interval: Interval,
  flags: PricingFlags,
): Unranked | null {
  if (!flags.upgrade || !agencyOnSale(flags) || !flags.checksPublic) return null;
  const account = viewer.kind === 'signed_in' ? viewer.account : null;
  const followed = account?.followed ?? null;
  if (account === null || followed === null || !account.owner) return null;
  if (upgradeRefusal(account.snapshot.state, followed) !== null) return null;
  return form(
    UPGRADE,
    { interval, accountId: account.id },
    { label: UPGRADE_COPY.action, note: UPGRADE_COPY.note(followed.interval, interval) },
  );
}

function agencyAction(viewer: PricingViewer, interval: Interval, flags: PricingFlags): Unranked {
  const trial = link(agencyTrialPath(interval), COPY.buttons.agencyTrial);
  if (viewer.kind === 'signed_out') {
    if (agencyOnSale(flags)) return trial;
    return { kind: 'waiting', ...COPY.buttons.agencyWaiting };
  }
  if (viewer.agency.held || viewer.account?.tier === 'agency') {
    return { kind: 'current', ...COPY.buttons.current };
  }
  if (!flags.billing) return { kind: 'note', note: COPY.buttons.opensShortly.note };
  // Pro is on sale, so "paid plans open shortly" would be false; only Agency waits.
  if (!flags.agencySales) return { kind: 'note', note: COPY.buttons.agencyOpensShortly.note };
  const upgrade = upgradeAction(viewer, interval, flags);
  if (upgrade !== null) return upgrade;
  const used = viewer.agency.used;
  if (used === null) {
    const own = viewer.account;
    const pays =
      own !== null &&
      own.owner &&
      own.snapshot.subscriptionId !== null &&
      (own.snapshot.state === 'pro' || own.snapshot.state === 'past_due');
    if (!pays) return trial;
    const { label, note } = COPY.buttons.agencyTrial;
    return link(agencyTrialPath(interval), { label, note: `${note}. ${TRIAL.proKeepsBilling}` });
  }
  if (used.account === null) return { kind: 'note', note: COPY.buttons.agencyUsed.note };
  return paidAction(
    used.account,
    'agency',
    interval,
    {
      label: COPY.buttons.agencyBuy.label,
      note: COPY.buttons.agencyBuy.note(interval),
    },
    flags.billing,
  );
}

/**
 * V2_DIRECT_BUY's button for `plan`, on the page's interval (S-644), never the orange one:
 * - a visitor, or a person with no account: the sign-in, which returns to this page on the same
 *   interval, where the button is then the checkout;
 * - the owner of the default account: the checkout, when `checkoutRefusal` lets the account buy the
 *   plan. That includes an account on its no-card trial, which buying ends.
 * Null where the checkout would refuse: billing off, Agency not on sale, not the owner, the plan
 * held, or a subscription open. Null too when `action`, the plan's own button, is that checkout
 * already, and while V2_CHECKS_PUBLIC is off, which serves Plan & billing after a purchase.
 */
function buyButton(
  plan: PaidTier,
  viewer: PricingViewer,
  interval: Interval,
  flags: PricingFlags,
  action: Unranked,
): PlanButton | null {
  if (!flags.directBuy || !flags.billing || !flags.checksPublic) return null;
  if (
    plan === 'agency' &&
    (!flags.agencySales || (viewer.kind === 'signed_in' && viewer.agency.held))
  )
    return null;
  if (action.kind === 'form' && action.action === CHECKOUT) return null;
  const text = {
    label: BUY_COPY.label(plan, interval),
    note: BUY_COPY.startsToday,
    primary: false,
  };
  const account = viewer.kind === 'signed_in' ? viewer.account : null;
  if (account === null) {
    const back = `${LOGIN}?next=${encodeURIComponent(pricingHref(interval))}`;
    return { kind: 'link', href: back, ...text };
  }
  if (!account.owner || checkoutRefusal(account.snapshot, plan) !== null) return null;
  return {
    kind: 'form',
    action: CHECKOUT,
    fields: { plan, interval, accountId: account.id },
    ...text,
  };
}

/** The first actionable of Pro, Agency and Free carries the orange; the rest are default buttons. */
function ranked(actions: Record<Tier, Unranked>): Record<Tier, PlanAction> {
  const order: Tier[] = ['pro', 'agency', 'free'];
  const first = order.find((t) => actions[t].kind === 'link' || actions[t].kind === 'form');
  const out = {} as Record<Tier, PlanAction>;
  for (const tier of order) {
    const a = actions[tier];
    out[tier] = a.kind === 'link' || a.kind === 'form' ? { ...a, primary: tier === first } : a;
  }
  return out;
}

/** Agency's rows with what is built first, so its "coming" marks sit together at the end. */
const builtFirst = <R extends { coming: boolean }>(tier: Tier, rows: R[]): R[] =>
  tier === 'agency' ? [...rows.filter((r) => !r.coming), ...rows.filter((r) => r.coming)] : rows;

export function pricingView(
  viewer: PricingViewer,
  interval: Interval,
  now: Date,
  flags: PricingFlags,
  /** What the Goal 1 switch hides, read by the page (`shownFeatures()`); nothing by default. */
  features: Features = ALL_SHOWN,
  /** The sprint features on for everyone, read by the page (`sprintPublic()`); none by default. */
  on: SprintPublic = NO_SPRINT,
): PricingView {
  const tagged = taggedWith(features);
  const pro = proAction(viewer, interval, now, flags);
  const agency = agencyOnSale(flags);
  const copy = planCopy(interval, pro.trial, flags.billing, agency, features, on);
  const agencyOwn = agencyAction(viewer, interval, flags);
  // V2_DIRECT_BUY's page: the boards' tags, buttons and lines, where the plans are on sale.
  const direct = flags.directBuy === true && flags.billing && flags.checksPublic;
  if (direct && pro.trial) copy.pro.tag = BUY_COPY.tag.pro;
  if (direct && agency) copy.agency.tag = BUY_COPY.tag.agency;
  if (agencyOwn.kind === 'form' && agencyOwn.action === UPGRADE) {
    copy.agency.tag = UPGRADE_COPY.tag;
  }
  const buys: Record<Tier, PlanButton | null> = {
    free: null,
    pro: direct ? buyButton('pro', viewer, interval, flags, pro.action) : pro.buy,
    agency: buyButton('agency', viewer, interval, flags, agencyOwn),
  };
  // The one line under both buttons, only where the plan's own button starts its trial.
  const notes: Record<Tier, string | null> = {
    free: null,
    pro: direct && buys.pro !== null && pro.trial && isButton(pro.action) ? BUY_COPY.proNote : null,
    agency: buys.agency !== null && isButton(agencyOwn) ? BUY_COPY.agencyNote(interval) : null,
  };
  const actions = ranked({
    free: freeAction(viewer, flags),
    pro: pro.action,
    agency: agencyOwn,
  });
  const tiers: Tier[] = ['free', 'pro', 'agency'];
  return {
    signedIn: viewer.kind === 'signed_in',
    h1: COPY.h1,
    title: tagged(COPY.title),
    saveTag: COPY.saveTag(),
    lead: shown(COPY.lead(on).map(tagged)),
    interval,
    intervals: (['month', 'year'] as const).map((i) => ({
      interval: i,
      label: COPY.intervals[i],
      href: pricingHref(i),
      current: i === interval,
    })),
    plans: tiers.map((tier) => ({
      tier,
      name: copy[tier].name,
      tag: copy[tier].tag,
      who: COPY.who[tier],
      sites: GATES[tier].sites,
      saved: tier === 'free' || interval === 'month' ? null : COPY.saved(tier),
      description: tagged(copy[tier].description),
      rows: builtFirst(tier, shown(copy[tier].rows.map((r) => ({ label: r.label, ...tagged(r) })))),
      price: usd(priceOf(tier, interval)),
      per: per(interval),
      action: actions[tier],
      buy: buys[tier],
      note: notes[tier],
    })),
    crawlers: shown(COPY.crawlers(features.ai_letter).map(tagged)),
    annual: shown(COPY.annual(flags.billing, agency).map(tagged)),
    cancel: direct ? { ...BUY_COPY.cancel, href: REFUNDS_HREF } : null,
    agencyPlus: {
      name: COPY.agencyPlus.name,
      limits: tagged({ text: COPY.agencyPlus.limits(), capabilities: ['sites', 'seats'] }),
      price: COPY.agencyPlus.price(),
      link: COPY.agencyPlus.link,
      formTitle: COPY.agencyPlus.formTitle,
      reply: tagged(COPY.agencyPlus.reply),
      form: flags.checksPublic && flags.billing,
      inbox: {
        before: COPY.agencyPlus.inboxBefore,
        address: COPY.agencyPlus.inbox,
        after: COPY.agencyPlus.inboxAfter,
      },
    },
    after: {
      title: COPY.after.title(pro.trial, agency),
      lead: shown(COPY.after.lead(flags.billing).map(tagged)),
      columns: COPY.after.columns,
      rows: COPY.after
        .rows(interval, flags.billing, agency)
        .map(([what, happens]) => [what, tagged(happens)] as [string, TaggedView])
        .filter(([, happens]) => !happens.hidden),
    },
    why: { title: COPY.why.title, text: shown(COPY.why.text().map(tagged)) },
    included: {
      title: COPY.includedTitle,
      items: COPY.included(features.ai_letter)
        .map(({ title, text }) => ({ title, text: tagged(text) }))
        .filter(({ text }) => !text.hidden),
    },
    compare: {
      title: COPY.compare.title,
      lead: COPY.compare.lead,
      groups: compareGroups(
        interval,
        { pro: copy.pro.tag, agency: copy.agency.tag },
        features.pages_2000,
        on,
      ).map((g) => ({
        name: g.name,
        rows: g.rows
          .map(({ cells, ...label }) => ({ label: tagged(label), cells }))
          .filter((r) => !r.label.hidden),
      })),
    },
    close: { title: COPY.close.title, lead: COPY.close.lead() },
    startsAudit: flags.checksPublic,
    faq: {
      title: COPY.faq.title,
      items: [
        ...COPY.faq.items(pro.trial, flags.billing, agency, on),
        // The refund answer only where the page sells, as the cancelling line under the cards.
        ...COPY.faq.added({ ...on, directBuy: on.directBuy && direct }),
      ]
        .map(({ q, a, refunds }: FaqCopy) => ({
          q,
          a: tagged(a),
          ...(refunds ? { link: { text: BUY_COPY.cancel.link, href: REFUNDS_HREF } } : {}),
        }))
        .filter(({ a }) => !a.hidden),
    },
    comingLabel: comingLabel(features),
    footerComing: footerComing(features),
  };
}

/** The interval a request asks for: `?interval=year`, else monthly. */
export function intervalFrom(value: string | string[] | undefined): Interval {
  return value === 'year' ? 'year' : 'month';
}
