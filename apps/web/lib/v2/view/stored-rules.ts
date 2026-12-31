/**
 * The Alerts page's Rules tab over stored rules (issue #757): the reader's own account shell around who
 * the rules reach, on the screen the boards' fixture is drawn on. Nothing here comes from that fixture.
 * The levels' descriptions and the list of what is coming are the fixed words of the sample's tab.
 *
 * It says what is set, never that a message arrived. On Free the sender skips the account, so nobody
 * is named. The weekly digest goes by email whatever channels the rules name (digest-functions.ts).
 *
 * Where webhooks are on for the reader, each webhook a site's urgent alert goes to has a row of its
 * own, and one for the recovery when it takes those.
 */
import { INCIDENTS_COPY as COPY, WEBHOOK_COMING } from '../copy/incidents';
import { COMING_SOON } from '../features';
import { dayDate, listOf, listSome } from '../format';
import { readerRole, viewAt, type AccountDataset, type Viewer } from './account';
import { accountShellView, type ShellView } from './account-shell';
import {
  ALERTS_LINKS,
  LEVELS,
  STATES,
  tabLinks,
  type AlertsLinks,
  type AlertsTabView,
  type PillView,
  type RuleView,
} from './incidents';

/** A webhook a site's urgent alert goes to, without its address. */
export interface RuleWebhook {
  id: string;
  /** Its host, or null where the reader's seat may not see it. */
  host: string | null;
  recovery: boolean;
}

/** A live site, and who can be told about it. An address is masked, or null when it cannot be shown. */
export interface RuleSite {
  id: string;
  host: string;
  /** The channels its enabled rules name. */
  channels: { email: boolean; slack: boolean };
  /** The seats that take alert email for it, whether or not its rules name email. */
  emails: readonly (string | null)[];
  /** Those of them with the weekly email on. */
  digest: readonly (string | null)[];
  /** The Slack channel written on the site, or null when none can be shown. */
  slackLabel: string | null;
  /** The webhook its urgent alert goes to; null when there is none, or webhooks are off. */
  webhook: RuleWebhook | null;
}

export interface StoredRules {
  sites: RuleSite[];
  /** How many rules are stored for the account and these sites, switched on or off. */
  rules: number;
  /** Whether Slack is connected; null when no account rule says. */
  slack: boolean | null;
  /** Whether a default rule is missing: the sender adds those before it sends. */
  defaultsDue: boolean;
  /** Whether every seat was read. A seat scoped to some sites reads its own and the owner's. */
  everyone: boolean;
  /** When each bounced email the Sent log lists was recorded, newest first. */
  bounced: string[];
  cut: { sites: boolean };
  /** Set where webhooks are on for the reader. `cut`: not all were read, so no site names one. */
  webhooks?: { cut: boolean };
}

const S = COPY.storedRules;

/** Each address once, with a count where several are masked to the same words. */
function people(labels: readonly (string | null)[]): string[] {
  const counts = new Map<string, number>();
  for (const label of labels) {
    const name = label ?? COPY.history.unnamed.email;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([name, n]) => (n > 1 ? S.sameWords(name, n) : name));
}

/** A row for each webhook the sites' alerts go to, naming its sites unless every site has the same. */
function webhookRows(
  sites: readonly RuleSite[],
  event: { key: string; level: PillView; trigger: string },
  goes: (webhook: RuleWebhook) => boolean,
): RuleView[] {
  const found = new Map<string, { webhook: RuleWebhook; hosts: string[] }>();
  for (const { host, webhook } of sites) {
    if (webhook === null || !goes(webhook)) continue;
    const row = found.get(webhook.id) ?? { webhook, hosts: [] };
    row.hosts.push(host);
    found.set(webhook.id, row);
  }
  return [...found.values()].map(({ webhook, hosts }, i) => {
    const name = webhook.host ?? S.webhookUnnamed;
    return {
      ...event,
      key: `${event.key}-webhook-${i}`,
      how: S.webhookHow,
      who: hosts.length === sites.length ? name : S.webhookFor(name, listSome(hosts, S.otherSites)),
    };
  });
}

/**
 * The page's frame with an address of someone else masked where the switcher names an account by it.
 * The reader's own address stays whole, there and at the rail's foot, as does the account block
 * (issue #807): every other page shows them so.
 */
export function withMaskedShell<T extends { shell: ShellView }>(
  data: T,
  mask: (text: string) => string,
): T {
  const { me, switcher } = data.shell;
  if (!switcher) return data;
  const masked = (label: string) => (label === me.email ? label : mask(label));
  const named = <A extends { label: string }>(a: A): A => ({ ...a, label: masked(a.label) });
  return {
    ...data,
    shell: {
      ...data.shell,
      switcher: {
        current: masked(switcher.current),
        others: switcher.others.map(named),
        visiting: switcher.visiting && {
          acting: masked(switcher.visiting.acting),
          switchTo: named(switcher.visiting.switchTo),
        },
      },
    },
  };
}

export function storedRulesView(
  d: AccountDataset,
  viewer: Viewer,
  stored: StoredRules,
  links: AlertsLinks = ALERTS_LINKS,
): AlertsTabView {
  const v = viewAt(d, viewer);
  const { sites, slack, bounced, everyone } = stored;
  const free = v.tier === 'free';
  // The account's switch for change notes stops its alert email and its digest.
  const mails = !free && v.account.email_prefs.change_notes;
  const nobody = everyone ? COPY.nobody : S.nobodySeen;
  const none = stored.rules === 0;

  const told = sites.map((s) => {
    const emails = mails && s.channels.email ? people(s.emails) : [];
    const slacks = !free && slack && s.channels.slack ? [S.slack(s.slackLabel)] : [];
    const digest = mails ? people(s.digest) : [];
    return {
      key: s.id,
      host: s.host,
      by: [...(emails.length ? ['email'] : []), ...(slacks.length ? ['Slack'] : [])],
      urgent: listOf([...emails, ...slacks]) || nobody,
      digest: listOf(digest) || nobody,
    };
  });
  const by = ['email', 'Slack'].filter((c) => told.some((t) => t.by.includes(c)));
  /** What every site has in common, or that they differ. */
  const across = (of: (t: (typeof told)[number]) => string) => {
    const values = new Set(told.map(of));
    return values.size > 1 ? S.differs : ([...values][0] ?? nobody);
  };
  const urgent = across((t) => t.urgent);
  const digest = across((t) => t.digest);
  const differs = urgent === S.differs || digest === S.differs;
  const channelSet = sites.some((s) => s.channels.email || (slack && s.channels.slack));

  const title = free
    ? S.freeTitle
    : sites.length === 0
      ? S.noSite
      : none
        ? S.noRule
        : !channelSet
          ? S.noChannel
          : by.length === 0
            ? everyone
              ? S.nobodyTitle
              : S.nobodySeenTitle
            : urgent === S.differs
              ? S.differsTitle
              : S.title(urgent);
  const notSent = free
    ? S.freeHow
    : none
      ? S.noRuleHow
      : !channelSet
        ? S.noChannelHow
        : S.nobodyHow;
  const { rules } = COPY;
  return {
    shell: accountShellView(v, 'Alerts', { role: readerRole(v) ?? 'developer' }),
    tabs: tabLinks('rules', links),
    test: null,
    tab: 'rules',
    head: {
      meta: COPY.storedList.sites(sites.length),
      title,
      lead: [
        free ? S.freeLead : COPY.rulesLead,
        ...(slack === null ? [] : [slack ? S.slackOn : S.slackOff]),
        ...(bounced.length
          ? [S.bounced(bounced.length, dayDate(bounced[0]!, v.account.timezone))]
          : []),
      ].join(' '),
      primary: bounced.length ? { label: COPY.checkEmail, href: COPY.emailHref } : null,
      verdicts: [],
    },
    rows: [
      {
        key: 'urgent',
        level: LEVELS.urgent,
        trigger: rules.urgent.trigger,
        how: by.length ? rules.urgent.how(listOf(by)) : notSent,
        // With no rule stored the sender adds the default ones first, so "Nobody" would not hold.
        who: none && !free ? COPY.nobodyYet : urgent,
      },
      ...webhookRows(
        sites,
        { key: 'urgent', level: LEVELS.urgent, trigger: rules.urgent.trigger },
        () => true,
      ),
      {
        key: 'worth_knowing',
        level: LEVELS.worth_knowing,
        trigger: rules.worthKnowing.trigger,
        how: free ? S.freeHow : rules.worthKnowing.how,
        who: digest,
      },
      {
        key: 'for_the_record',
        level: LEVELS.for_the_record,
        trigger: rules.forTheRecord.trigger,
        how: rules.forTheRecord.how,
        who: COPY.nobody,
      },
      {
        key: 'recovered',
        level: STATES.recovered,
        trigger: rules.recovered.trigger,
        how: free ? S.freeHow : rules.recovered.how,
        who: free ? COPY.nobody : rules.recovered.who,
      },
      ...webhookRows(
        sites,
        { key: 'recovered', level: STATES.recovered, trigger: rules.recovered.trigger },
        (webhook) => webhook.recovery,
      ),
    ],
    bySite: differs
      ? told.map(({ key, host, urgent, digest }) => ({ key, host, urgent, digest }))
      : [],
    notes: [
      ...(!free && sites.length && stored.defaultsDue ? [S.defaultsDue] : []),
      ...(!free && sites.length && !v.account.email_prefs.change_notes ? [S.notesOff] : []),
      ...(!free && !everyone ? [S.notEveryone] : []),
      ...(stored.cut.sites ? [S.sitesCut(sites.length)] : []),
      ...(stored.webhooks?.cut ? [S.webhooksCut] : []),
    ].join(' '),
    coming: COPY.coming
      .filter((label) => !(stored.webhooks && label === WEBHOOK_COMING))
      .map((label) => ({ label, mark: COMING_SOON })),
  };
}
