import { memo, type ReactNode } from 'react';
import { CtaLink } from '../analytics/CtaLink';
import { BrandLink } from './BrandLink';
import { HeaderScroll } from './HeaderScroll';
import { NavMenu } from './NavMenu';
import { SiteFooter, type ServiceStatus } from './SiteFooter';
import { isGroup, type FooterGates, type NavEntry } from './footer-links';
import layout from './layout.module.css';
import styles from './PageShell.module.css';

export interface PageShellProps {
  /**
   * `marketing`: 72px header, sticky glass, with a rule under it once the page has scrolled.
   * `app`: 64px header with a hairline under it.
   */
  header?: 'marketing' | 'app';
  /**
   * Links, and groups that open as a menu (NavMenu). The marketing header's entries are
   * MARKETING_NAV in footer-links.ts; a planned entry renders as text.
   */
  nav?: NavEntry[];
  /** Buttons at the right of the header. */
  actions?: ReactNode;
  footer?: boolean;
  /** What the footer's Status link shows (SiteFooter); the shell fetches nothing. */
  status?: ServiceStatus;
  /** Shown after the footer's line (SiteFooter `lineMark`). */
  footerLineMark?: ReactNode;
  /**
   * Which of the footer's gated links are links (SiteFooter `gates`). A server page leaves it out and
   * the footer reads the flags; a client page passes it, since it cannot read them.
   */
  footerGates?: FooterGates;
  /** Draw the footer's theme switch (SiteFooter `themeSwitch`): Home only, note 092. */
  footerThemeSwitch?: boolean;
  children: ReactNode;
}

function NavItem({ entry }: { entry: NavEntry }) {
  if (isGroup(entry)) return <NavMenu group={entry} />;
  if (entry.planned) {
    return (
      <span className={styles.planned} data-v2-planned="">
        {entry.label}
      </span>
    );
  }
  return (
    <CtaLink href={entry.href} ctaId={navCtaId(entry.label)} location="nav">
      {entry.label}
    </CtaLink>
  );
}

/** A nav link's `cta_id` (A-2): its label as a lowercase slug, "For agencies" → `nav_for_agencies`. */
export const navCtaId = (label: string): string =>
  `nav_${label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')}`;

/**
 * The brand and the footer change with nothing a page does, so a page that renders many times a
 * second (the crawl screen) does not build them again each time.
 */
const Brand = memo(BrandLink);
const Footer = memo(SiteFooter);

/** Where the skip link lands: just after the header, so the next Tab enters the page. */
const CONTENT_ID = 'v2-content';

/** The page frame: canvas colours, the header with the brand, and the footer. */
export function PageShell({
  header = 'marketing',
  nav,
  actions,
  footer = true,
  status,
  footerLineMark,
  footerGates,
  footerThemeSwitch,
  children,
}: PageShellProps) {
  return (
    <div className={styles.shell} data-v2-shell="">
      <a href={`#${CONTENT_ID}`} className={styles.skip}>
        Skip to content
      </a>
      <header className={`${styles.header} ${styles[header]}`}>
        {header === 'marketing' ? <HeaderScroll /> : null}
        <div className={`${layout.wrap} ${layout.row} ${styles.bar}`}>
          <Brand />
          {nav && nav.length ? (
            <nav className={`${layout.row} ${styles.nav}`} aria-label="Primary">
              {nav.map((entry) => (
                <NavItem key={entry.label} entry={entry} />
              ))}
            </nav>
          ) : null}
          {actions ? <div className={`${layout.row} ${styles.actions}`}>{actions}</div> : null}
        </div>
      </header>
      <span id={CONTENT_ID} tabIndex={-1} className={styles.content} />
      {children}
      {footer ? (
        <Footer
          status={status}
          lineMark={footerLineMark}
          gates={footerGates}
          themeSwitch={footerThemeSwitch}
        />
      ) : null}
    </div>
  );
}
