import type { Route } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { SignOutForm } from '../auth/SignOutForm';
import { BrandLink } from './BrandLink';
import { FeedbackButton } from './FeedbackButton';
import { ShellMenu } from './ShellMenu';
import { StatusPill } from './StatusPill';
import shell from './PageShell.module.css';
import styles from './AccountShell.module.css';

/** The rail's sign-out button (D-23): a word the shell writes itself, on every account rail (§2). */
export const SIGN_OUT = 'Log out';

/** The rail link drawn in the rail's foot, over the plan line, rather than among the links. */
export const PLAN_LINK = 'Plan & billing';

/** The skip link's words: the first tab stop of the frame, before the rail. */
export const SKIP_TO_PAGE = 'Skip to the page';

/** The rail's id: the menu button's target and the `:target` that opens it without script. */
export const ACCOUNT_RAIL_ID = 'account-rail';
const RAIL_ID = ACCOUNT_RAIL_ID;

/** The mark on an entry whose page is not built yet: a word, never a control. */
export const COMING = 'coming';

export interface RailLink {
  label: string;
  /** Null for an entry whose page is not built yet: it reads "coming" and is not a link. */
  href: string | null;
  /** The heading it sits under, shared with its neighbours; none when absent. */
  group?: string | null;
  /** "5", "1 open"; null shows no count. */
  count: string | null;
  /** "Pro" beside the label; none when absent. */
  tag?: string | null;
  /** The rail entry this page is, or belongs to (`aria-current`). */
  current: boolean;
  /** The count names open incidents, drawn in the urgent colour. */
  urgent?: boolean;
}

export interface AccountShellProps {
  /** The rail's links, in order. */
  nav: RailLink[];
  /** The plan's name beside the brand ("Agency" on the agency rail), or nothing. */
  badge?: string | null;
  /** Under the brand: the account acted in and the switch to another (AccountSwitcher), or nothing. */
  account?: ReactNode;
  /** The plan card under the links (the trial card), in view whatever the links scroll to; or nothing. */
  card?: ReactNode;
  /** The theme row at the foot of the rail. */
  theme?: ReactNode;
  /** Under Plan & billing in the foot: "Trial · 8 days left", "Free"; or nothing. */
  planLine?: string | null;
  /** The top bar's title; by default the current rail link's label. */
  title?: string;
  /** The page's actions, in the top bar's right end, the primary one last. */
  actions?: ReactNode;
  /** The reader's address, at the foot beside Log out; none where it is not known. */
  email?: string | null;
  /**
   * `page` when this page is the rail entry itself (/dashboard); `location` when it sits under it
   * (a site page, under Sites).
   */
  currentIs?: 'page' | 'location';
  children: ReactNode;
}

/**
 * The signed-in frame (the d1 v2-* files' `.app3`): the rail of the account's pages beside a column
 * of the top bar and the page. It shares PageShell's canvas, type and element defaults, and has no
 * site header or footer. Under 1024px the rail hides behind the top bar's menu button.
 */
/**
 * The account under the logo for a seat with one account (v2-alerts.html `.acct`): its name, its
 * plan and sites. A seat with several accounts has the switcher in this place instead.
 */
export function AccountBlock({ account, line }: { account: string; line: string }) {
  return (
    <div className={styles.accountBlock} data-v2-account-block="" data-v2-addition="">
      <b>{account}</b>
      <span>{line}</span>
    </div>
  );
}

/** One entry of the rail: a link, or a coming entry's words with no control. */
function RailItem({ entry: l, currentIs }: { entry: RailLink; currentIs: 'page' | 'location' }) {
  const className = l.current ? `${styles.link} ${styles.current}` : styles.link;
  const current = l.current ? currentIs : undefined;
  if (l.href === null) {
    return (
      <div
        className={`${className} ${styles.coming}`}
        aria-current={current}
        data-v2-rail-coming=""
      >
        <span>{l.label}</span>
        <span className={styles.tag} data-v2-coming="">
          {COMING}
        </span>
      </div>
    );
  }
  return (
    // A client-side navigation: the next page's loading screen shows at once, and the
    // document is not reloaded (issue #567).
    <Link href={l.href as Route} className={className} aria-current={current}>
      <span>{l.label}</span>
      {l.tag ? (
        <span className={styles.tag} data-v2-rail-tag="">
          {l.tag}
        </span>
      ) : null}
      {l.count ? (
        <span className={l.urgent ? `${styles.count} ${styles.urgent}` : styles.count}>
          {l.count}
        </span>
      ) : null}
    </Link>
  );
}

/** The entries in order, each run that shares a heading gathered under it. */
function runsOf(links: readonly RailLink[]): { group: string | null; links: RailLink[] }[] {
  const runs: { group: string | null; links: RailLink[] }[] = [];
  for (const l of links) {
    const group = l.group ?? null;
    const last = runs.at(-1);
    if (last && last.group === group) last.links.push(l);
    else runs.push({ group, links: [l] });
  }
  return runs;
}

export function AccountShell({
  nav,
  badge,
  account,
  card,
  theme,
  planLine,
  title,
  actions,
  email = null,
  currentIs = 'page',
  children,
}: AccountShellProps) {
  const links = nav.filter((l) => l.label !== PLAN_LINK);
  const plan = nav.find((l) => l.label === PLAN_LINK) ?? null;
  const here = nav.find((l) => l.current);
  const pageTitle = title ?? here?.label ?? '';
  return (
    <div className={`${shell.shell} ${styles.frame}`} data-v2-shell="" data-v2-account-shell="">
      <a href="#account-main" className={styles.skip} data-v2-sr-only="">
        {SKIP_TO_PAGE}
      </a>
      <aside id={RAIL_ID} className={styles.rail} aria-label="Account">
        {badge ? (
          <div className={styles.brand}>
            <BrandLink app />
            <StatusPill state="neutral">{badge}</StatusPill>
          </div>
        ) : (
          <div className={styles.brand}>
            <BrandLink app />
          </div>
        )}
        {account ? <div className={styles.account}>{account}</div> : null}
        {/* What scrolls when the window is shorter than the rail: the account over it, and the plan
            card and the foot under it, stay where they are. */}
        <div className={styles.scroll} data-v2-rail-scroll="">
          <nav className={styles.nav} aria-label="Main">
            {runsOf(links).map(({ group, links: run }) => {
              const items = run.map((l) => (
                <RailItem key={l.label} entry={l} currentIs={currentIs} />
              ));
              if (group === null) return items;
              return (
                <div key={group} role="group" aria-label={group} className={styles.group}>
                  <p className={styles.groupLabel} aria-hidden="true" data-v2-rail-group="">
                    {group}
                  </p>
                  {items}
                </div>
              );
            })}
          </nav>
        </div>
        {card ? (
          <div className={styles.card} data-v2-rail-card="">
            {card}
          </div>
        ) : null}
        <div className={styles.foot} data-v2-rail-foot="">
          {plan?.href ? (
            <Link
              href={plan.href as Route}
              data-v2-rail-plan=""
              className={plan.current ? `${styles.plan} ${styles.current}` : styles.plan}
              aria-current={plan.current ? currentIs : undefined}
            >
              <span>{plan.label}</span>
              {planLine ? <span className={styles.planLine}>{planLine}</span> : null}
            </Link>
          ) : null}
          {theme ? <div className={styles.theme}>{theme}</div> : null}
          <FeedbackButton className={styles.footButton} />
          {/* Last in the rail (D-23, F-286): the logout route ends the session on the server,
              clears its cookies and sends the browser to the home page. */}
          <div className={styles.me} data-v2-rail-me="">
            {email ? (
              // Cut with an ellipsis where it is too long: the whole address is its text and title.
              <span
                className={styles.email}
                title={email}
                data-v2-rail-email=""
                data-v2-addition=""
              >
                {email}
              </span>
            ) : null}
            <span className={styles.signOut} data-v2-addition="">
              <SignOutForm>
                <button type="submit" className={styles.logOut}>
                  {SIGN_OUT}
                </button>
              </SignOutForm>
            </span>
          </div>
        </div>
      </aside>
      <div className={styles.content}>
        <header className={styles.bar} data-v2-top-bar="">
          <span className={styles.barBrand}>
            <BrandLink app repeat />
          </span>
          {/* Cut with an ellipsis where it is too long, as the email is: its title holds all of it. */}
          <p className={styles.title} title={pageTitle} data-v2-page-title="">
            {pageTitle}
          </p>
          {actions ? (
            <div className={styles.actions} data-v2-bar-actions="">
              {actions}
            </div>
          ) : null}
          <ShellMenu railId={RAIL_ID} />
        </header>
        <main id="account-main" className={styles.main}>
          {children}
        </main>
      </div>
    </div>
  );
}
