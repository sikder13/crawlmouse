import { Card } from '../../Card';
import { CheckGlyph } from '../../CheckGlyphRow';
import { StatusPill } from '../../StatusPill';
import { Table } from '../../Table';
import { VisuallyHidden } from '../../VisuallyHidden';
import type { ShellView } from '../../../../lib/v2/view/account-shell';
import {
  SITE_FIXES_ANCHOR,
  SITE_REMOVE_ANCHOR,
  SITE_SETTINGS_ANCHOR,
} from '../../../../lib/v2/view/account-actions';
import type { NoticeCode } from '../../../../lib/v2/account/route';
import { NOTICE_LINES } from '../../../../lib/v2/copy/notices';
import type { GradeCardView, SiteView } from '../../../../lib/v2/view/site';
import { COMING_SOON } from '../../../../lib/v2/features';
import { ComingMark } from '../agencies/Capability';
import { AccountFrame } from '../account/AccountFrame';
import { ActionControl } from '../account/ActionControl';
import { Facts } from '../account/Facts';
import { Notice, type NoticeView } from '../account/Notice';
import { MarkDone } from './MarkDone';
import { PublicLinkControl } from './PublicLink';
import { RemoveSite } from './RemoveSite';
import { SecretValue } from './SecretValue';
import { SettingForm } from './SettingForm';
import { CardHead } from '../account/parts';
import { verdictCell } from '../account/verdict-cells';
import { CopyText } from '../segment/CopyText';
import { AlertSwitch } from './AlertSwitch';
import { FullRenderControl } from '../full-render/FullRenderControl';
import type { FullRenderControlView } from '../../../../lib/v2/account/full-render-view';
import { FIX_PLACE_HEADER, SITE_COPY } from '../../../../lib/v2/copy/site';
import shared from '../account/AccountScreen.module.css';
import styles from './SiteScreen.module.css';

/** What a refused Save says beside its field: the line the notice of the same code carries. */
const SAVE_REFUSALS: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    (
      [
        'invalid_host',
        'host_refused',
        'staging_site',
        'site_exists',
        'upgrade_required',
        'role_refused',
        'invalid',
      ] as const satisfies readonly NoticeCode[]
    ).map((code) => [code, NOTICE_LINES[code](null)]),
  ),
  auth_required: SITE_COPY.save.signedOut,
};

/** One grade, as the locked page draws it: the letter, "79 · −1 since Thu", and its parts. */
export function GradeHalf({ g }: { g: GradeCardView }) {
  return (
    <div className={styles.half}>
      <div className={styles.label}>{g.label}</div>
      {g.letter !== null ? (
        <div className={styles.gradeRow}>
          <span className={g.tone === 'bad' ? `${styles.letter} ${shared.bad}` : styles.letter}>
            {g.letter}
          </span>
          <span className={shared.score}>
            {g.move ? `${g.score} · ${g.move}` : String(g.score)}
          </span>
        </div>
      ) : (
        <div className={styles.gradeRow}>
          <span className={styles.letter} aria-hidden="true">
            –
          </span>
          <span className={shared.score}>withheld</span>
        </div>
      )}
      {g.withheld ? <div className={styles.parts}>{g.withheld}</div> : null}
      {g.parts ? (
        <div className={styles.parts} data-v2-verdicts={g.verdicts.join(' ')}>
          {g.parts}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The site page (Final-Site): one site's grades and crawlers across its checks, its fixes, its
 * settings and the alert rules that apply to it.
 */
export function SiteScreen({
  data,
  shell,
  notice,
  fullRender = null,
}: {
  data: SiteView;
  shell: ShellView;
  /** A refused form's notice, on a live page. */
  notice?: NoticeView | null;
  /** Row 17: the full-render control or the plan line; none on a preview. */
  fullRender?: FullRenderControlView | null;
}) {
  const { header, grades, crawlers, fixes, history, read, settings, alerts } = data;
  // Remove is kept apart from the settings, in the last card of the page (issue #518).
  const rows = settings.rows.flatMap((r) =>
    r.group === 'remove' ? [] : [{ ...r, group: r.group }],
  );
  const remove = settings.rows.find((r) => r.group === 'remove');
  return (
    <AccountFrame shell={shell} currentIs="location" title={header.host}>
      <div className={styles.head}>
        <header className={shared.header}>
          <div>
            <h1 className={shared.title} data-v2-verdicts={header.verdicts.join(' ') || undefined}>
              {header.title}
            </h1>
            <div className={shared.line}>{header.line}</div>
          </div>
          <div className={shared.actions}>
            {header.actions.map((a) => (
              <ActionControl key={a.label} action={a} size="md" />
            ))}
          </div>
        </header>
        <Facts title={header.facts.title} rows={header.facts.rows} data-v2-site-facts="" />
      </div>
      {fullRender ? <FullRenderControl data={fullRender} /> : null}
      <Notice notice={notice} />

      <Card as="section" className={shared.panel}>
        <CardHead title={grades.title} sub={grades.sub}>
          {grades.actions.map((a) => (
            <ActionControl key={a.label} action={a} variant="quiet" />
          ))}
        </CardHead>
        <div className={`${shared.two} ${styles.halves}`}>
          {grades.cards.map((g) => (
            <GradeHalf key={g.label} g={g} />
          ))}
        </div>
        <div className={styles.grid}>
          <Table
            shade
            label="Crawler access by check"
            rowHeader
            columns={[
              { header: 'Crawler' },
              ...crawlers.columns.map((c, i) => ({
                header: (
                  <>
                    <span aria-hidden="true">{c}</span>
                    <VisuallyHidden>{crawlers.dates[i]!}</VisuallyHidden>
                  </>
                ),
              })),
              { header: 'Cause now' },
              { header: 'Pages tested', numeric: true, mono: true },
            ]}
            rows={crawlers.rows.map((r) => {
              const cells = r.verdicts.map((v) => verdictCell(v, r.group));
              return {
                key: r.ua,
                cells: [
                  <span key="u" className={styles.crawler}>
                    {r.changedNow ? <strong>{r.ua}</strong> : r.ua}
                    <span className={shared.muted}>{r.groupLabel}</span>
                  </span>,
                  ...cells.map((c, i) => <CheckGlyph key={i} cell={c} />),
                  <span key="c" className={r.cause === '—' ? shared.muted : undefined}>
                    {r.cause}
                  </span>,
                  r.pagesTested,
                ],
              };
            })}
          />
          <div className={shared.note}>{crawlers.note}</div>
        </div>
      </Card>

      {/* The Pro dashboard's "Fixes" row action links here. */}
      <Card as="section" className={`${shared.panel} ${styles.fixes}`} id={SITE_FIXES_ANCHOR}>
        <CardHead title={fixes.title} sub={fixes.rows.length ? fixes.sub : null}>
          {fixes.copyAll ? (
            <CopyText text={fixes.copyAll.text}>{fixes.copyAll.label}</CopyText>
          ) : null}
        </CardHead>
        {fixes.rows.length ? (
          <Table
            shade
            label="Fixes"
            columns={[
              { header: FIX_PLACE_HEADER, mono: true, muted: true },
              { header: 'Fix' },
              { header: 'Section' },
              { header: 'Effect, estimated', numeric: true, mono: true },
              { header: 'Status' },
              { header: <VisuallyHidden>Packet</VisuallyHidden>, numeric: true },
            ]}
            rows={[
              ...fixes.rows.map((f) => ({
                key: f.key,
                cells: [
                  String(f.place),
                  <span key="t">
                    {`${f.name} · `}
                    {f.isNew ? <strong>{f.title}</strong> : f.title}
                    {f.newLabel ? (
                      <>
                        {' '}
                        <StatusPill state="bad">{f.newLabel}</StatusPill>
                      </>
                    ) : null}
                    {f.note ? (
                      // The locked page hides this note on a phone (table.fx td:nth-child(2) .mut).
                      <span
                        className={`${shared.muted} ${shared.phoneSecondary}`}
                        data-v2-phone-secondary=""
                      >
                        {' '}
                        · {f.note}
                      </span>
                    ) : null}
                    {f.diff ? <div className={styles.diff}>{f.diff}</div> : null}
                  </span>,
                  f.section,
                  f.effect,
                  <span key="s" className={shared.muted}>
                    {f.status}
                  </span>,
                  <span key="p">
                    {f.markDone ? <MarkDone action={f.markDone} fixType={f.fixType} /> : null}
                    {f.packet ? <ActionControl action={f.packet} variant="quiet" /> : null}
                  </span>,
                ],
              })),
              ...(fixes.rest
                ? [
                    {
                      key: 'rest',
                      muted: true,
                      cells: [
                        fixes.rest.numbers,
                        fixes.rest.title,
                        '—',
                        fixes.rest.effect,
                        fixes.rest.status,
                        <ActionControl key="a" action={fixes.rest.show} variant="quiet" />,
                      ],
                    },
                  ]
                : []),
            ]}
          />
        ) : (
          <div className={shared.note}>{SITE_COPY.noFixes}</div>
        )}
        {fixes.proven ? (
          // Note 012: the fixes that stand verified, each linked to its "Fixed, and proven" card.
          <section className={styles.proven} aria-labelledby="site-proven" data-v2-addition="">
            <h3 id="site-proven" className={styles.provenTitle}>
              {fixes.proven.title}
            </h3>
            <ul className={styles.provenList}>
              {fixes.proven.rows.map((r) => (
                <li key={r.key}>
                  <span>{r.title}</span>
                  {r.lines ? <span className={styles.provenMut}>{r.lines.join(' · ')}</span> : null}
                  <a href={r.link.href}>
                    {r.link.label}
                    <VisuallyHidden>{`: ${r.title}`}</VisuallyHidden>
                  </a>
                </li>
              ))}
            </ul>
            {fixes.proven.bound ? <p className={styles.provenMut}>{fixes.proven.bound}</p> : null}
          </section>
        ) : null}
      </Card>

      <Card as="section" className={shared.panel} data-v2-site-history="">
        <CardHead title={history.title} sub={history.sub} />
        <Table
          shade
          label={history.title}
          rowHeader
          columns={[
            { header: 'Check', mono: true },
            { header: 'Why it ran' },
            { header: 'Technical SEO', mono: true },
            { header: 'AI readability', mono: true },
          ]}
          rows={history.rows.map((r) => ({
            key: r.key,
            cells: [r.when, r.why, r.seo, r.ai],
          }))}
        />
      </Card>

      {read ? (
        <Card as="section" className={shared.panel} data-v2-site-read="">
          <CardHead title={read.title} />
          <Table
            label={read.title}
            rowHeader
            columns={[
              { header: <VisuallyHidden>What</VisuallyHidden> },
              { header: <VisuallyHidden>What the check read</VisuallyHidden> },
            ]}
            rows={read.rows.map((r) => ({ key: r.label, cells: [r.label, r.value] }))}
          />
        </Card>
      ) : null}

      <section className={`${shared.two} ${shared.twoWide} ${styles.panels}`}>
        {/* The dashboard's set-up rows link here (D-15). */}
        <Card as="section" className={shared.panel} id={SITE_SETTINGS_ANCHOR}>
          <CardHead title="Settings for this site" />
          <Table
            shade
            label="Site settings"
            headersHidden
            rowHeader
            // A phone lays each row out as a flex line: the roles keep it read as a table.
            roles
            className={styles.settings}
            columns={[
              { header: 'Setting' },
              { header: 'Value' },
              { header: 'Change', numeric: true },
            ]}
            rows={rows.map((r) => ({
              key: r.label,
              muted: r.muted,
              group: {
                key: r.group,
                label: <span data-v2-addition="">{SITE_COPY.settingGroups[r.group]}</span>,
              },
              cells: [
                r.label,
                r.secret ? (
                  <SecretValue
                    key="v"
                    value={r.value}
                    secret={r.secret}
                    className={shared.mono ?? ''}
                  />
                ) : (
                  <span
                    key="v"
                    className={
                      [
                        r.mono ? shared.mono : '',
                        r.publicLink ? styles.linkValue : '',
                        // Only an address is cut: a row with no link says why in a sentence.
                        r.publicLink?.url ? styles.linkCut : '',
                      ]
                        .filter(Boolean)
                        .join(' ') || undefined
                    }
                  >
                    {r.value}
                  </span>
                ),
                r.publicLink ? (
                  <span key="a" className={styles.publicLink}>
                    <PublicLinkControl link={r.publicLink} open={r.action} />
                  </span>
                ) : r.action ? (
                  <SettingForm key="a" action={r.action} name={r.label} refusals={SAVE_REFUSALS} />
                ) : (
                  ''
                ),
              ],
            }))}
          />
        </Card>
        <Card as="section" className={shared.panel}>
          <CardHead title="Alerts for this site" />
          {alerts.rows.length ? (
            <Table
              shade
              label="Alert rules"
              headersHidden
              rowHeader
              columns={[
                { header: 'Rule' },
                { header: 'Last fired', numeric: true },
                { header: 'On', numeric: true },
              ]}
              rows={alerts.rows.map((r) => ({
                key: r.key,
                cells: [
                  <span key="l" data-v2-verdicts={r.verdicts.join(' ')}>
                    {r.label}
                  </span>,
                  r.fired ? (
                    <StatusPill key="f" state="bad">
                      {r.fired}
                    </StatusPill>
                  ) : (
                    <span key="f" className={shared.muted}>
                      {r.extra ?? ''}
                    </span>
                  ),
                  r.soon ? (
                    <ComingMark key="s" label={COMING_SOON} />
                  ) : (
                    <AlertSwitch key="s" on={r.on} label={r.label} action={r.toggle} />
                  ),
                ],
              }))}
            />
          ) : (
            <div className={shared.note}>{SITE_COPY.noAlerts}</div>
          )}
          {alerts.rows.length ? <div className={shared.foot}>{alerts.foot}</div> : null}
        </Card>
      </section>

      {remove?.action ? (
        <Card as="section" className={`${shared.panel} ${styles.remove}`} id={SITE_REMOVE_ANCHOR}>
          <CardHead title={remove.label} />
          <div className={styles.removeBody}>
            <span className={shared.muted}>{remove.value}</span>
            <RemoveSite host={header.host} action={remove.action} />
          </div>
        </Card>
      ) : null}
    </AccountFrame>
  );
}
