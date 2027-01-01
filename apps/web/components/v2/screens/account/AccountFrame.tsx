import type { Route } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { AccountBlock, AccountShell } from '../../AccountShell';
import { AccountSwitcher } from '../../AccountSwitcher';
import { ThemeControl } from '../../ThemeControl';
import { TrialCard } from '../../TrialCard';
import type { ShellView } from '../../../../lib/v2/view/account-shell';
import { ActionControl } from './ActionControl';
import shared from './AccountScreen.module.css';

/**
 * An account screen's frame: the rail, its account switcher (for a person with several seats), its
 * trial or plan card and theme row, then the page.
 */
export function AccountFrame({
  shell,
  currentIs,
  title,
  actions,
  known = true,
  planOnPage = false,
  children,
}: {
  shell: ShellView;
  /** True on a page that draws the plan card itself: the rail then leaves its own card out. */
  planOnPage?: boolean;
  /** False while the reader's account is not read (the error page): the menu alone is drawn. */
  known?: boolean;
  /** The top bar's title where no rail item is this page's (an agency page shown to a non-agency). */
  title?: string;
  /** The page's actions in the top bar ("Add a site" on the dashboard). */
  actions?: ReactNode;
  /** `location` on a page under its rail entry (a site page, under Sites). */
  currentIs?: 'page' | 'location';
  children: ReactNode;
}) {
  const t = shell.trial;
  const p = shell.plan;
  return (
    <AccountShell
      nav={shell.nav}
      badge={shell.badge}
      account={
        !known ? null : shell.switcher ? (
          <AccountSwitcher switcher={shell.switcher} />
        ) : (
          <AccountBlock account={shell.me.account} line={shell.me.line} />
        )
      }
      email={shell.me.email}
      currentIs={currentIs}
      title={title}
      planLine={shell.planLine}
      actions={actions}
      card={
        planOnPage ? null : p ? (
          <TrialCard
            title={p.title}
            left={p.counts}
            leftIsDetail
            note={p.note}
            aside={p.billing ? <Link href={p.billing.href as Route}>{p.billing.label}</Link> : null}
          />
        ) : t ? (
          <TrialCard
            title={t.title}
            left={t.left}
            note={t.note}
            aside={t.billing ? <Link href={t.billing.href as Route}>{t.billing.label}</Link> : null}
          >
            {t.keep ? <ActionControl action={t.keep} size="md" /> : null}
          </TrialCard>
        ) : null
      }
      theme={known ? <ThemeControl initial={shell.theme} action={shell.themeAction.href} /> : null}
    >
      {shell.standing ? (
        <p className={shared.standing} data-v2-addition="" data-v2-standing="">
          {shell.standing.text}
          {shell.standing.link ? (
            <>
              {' '}
              <Link href={shell.standing.link.href as Route}>{shell.standing.link.label}</Link>
            </>
          ) : null}
        </p>
      ) : null}
      {children}
    </AccountShell>
  );
}
