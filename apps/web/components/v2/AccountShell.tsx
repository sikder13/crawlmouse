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

export interface RailLink {
  label: string;
  href: string;
  /** "5", "3 new"; null shows no count. */
  count: string | null;
  /** "Pro" beside the label; none when absent. */
  tag?: string | null;
  /** The rail entry this page is, or belongs to (`aria-current`). */
  current: boolean;
  /** The count names new things, drawn in the text colour rather than muted (Final-Dashboard). */
  fresh: boolean;
  /** The named group the link sits in ("Monitoring"); none when absent. */
  group?: string | null;
}

/** The rail's links in order, neighbours of one group together. */
function railSections(links: RailLink[]): { group: string | null; links: RailLink[] }[] {
  const sections: { group: string | null; links: RailLink[] }[] = [];
  for (const l of links) {
    const group = l.group ?? null;
    const last = sections.at(-1);
    if (last && last.group === group) last.links.push(l);
    else sections.push({ group, links: [l] });
  }
  return sections;
}

function RailAnchor({ link: l, currentIs }: { link: RailLink; currentIs: 'page' | 'location' }) {
  return (
    // A client-side navigation: the next page's loading screen shows at once, and the
    // document is not reloaded (issue #567).
    <Link
      href={l.href as Route}
      className={l.current ? `${styles.link} ${styles.current}` : styles.link}
      aria-current={l.current ? currentIs : undefined}
    >
      <span>{l.label}</span>
      {l.tag ? (
        <span className={styles.tag} data-v2-rail-tag="">
          {l.tag}
        </span>
      ) : null}
      {l.count ? (
        <span className={l.fresh ? `${styles.count} ${styles.fresh}` : styles.count}>
          {l.count}
        </span>
      ) : null}
    </Link>
  );
}

export interface AccountShellProps {
  /** The rail's links, in order. */
  nav: RailLink[];
  /** The plan's name beside the brand ("Agency" on the agency rail), or nothing. */
  badge?: string | null;
  /** Under the brand: the account acted in and the switch to another (AccountSwitcher), or nothing. */
  account?: ReactNode;
  /** The plan card under the links (the trial card), or nothing. */
  card?: ReactNode;
  /** The theme row at the foot of the rail. */
  theme?: ReactNode;
  /** Under Plan & billing in the foot: "Trial · 8 days left", the plan's name; or nothing. */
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
 * site header or footer. At phone widths the rail hides behind the top bar's menu button.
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
        <nav className={styles.nav} aria-label="Main">
          {railSections(links).map(({ group, links: section }) => {
            const items = section.map((l) => (
              <RailAnchor key={l.label} link={l} currentIs={currentIs} />
            ));
            if (!group) return items;
            const id = `${RAIL_ID}-${group.toLowerCase()}`;
            return (
              <div
                key={group}
                role="group"
                aria-labelledby={id}
                className={styles.group}
                data-v2-rail-group=""
              >
                <span id={id} className={styles.groupLabel}>
                  {group}
                </span>
                {items}
              </div>
            );
          })}
        </nav>
        {card ? <div className={styles.card}>{card}</div> : null}
        <div className={styles.foot} data-v2-rail-foot="">
          {plan ? (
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
              <span className={styles.email} data-v2-rail-email="" data-v2-addition="">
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
          <p className={styles.title} data-v2-page-title="">
            {title ?? here?.label ?? ''}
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
