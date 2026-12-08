import type { CSSProperties, ReactNode } from 'react';
import { PageShell } from '../../PageShell';
import { HeaderSlot } from '../../HeaderSlot';
import palette from '../../PublicPalette.module.css';
import { VisuallyHidden } from '../../VisuallyHidden';
import { MARKETING_NAV } from '../../footer-links';
import { PRODUCT_COPY as COPY } from '../../../../lib/v2/copy/product';
import { clock } from '../../../../lib/v2/format';
import { count } from '../../../../lib/v2/words';
import type { HeroKey, ProductView } from '../../../../lib/v2/view/product';
import type { PlanAction } from '../../../../lib/v2/view/pricing';
import { ComingMark } from '../agencies/Capability';
import { AuditForm, START_THE_AUDIT } from '../home/AuditForm';
import { CrawlerTable } from './CrawlerTable';
import { EvidenceSwitch } from './EvidenceSwitch';
import { ProductMotion } from './ProductMotion';
import { Readout } from './Readout';
import { c } from './classes';
import s from './ProductScreen.module.css';

/** How the page's audit forms start an audit: live, the preview's (posting nowhere), or a link home. */
export type ProductAudit = 'live' | 'preview' | 'home-link';

/** The element the motion script works inside. */
const ROOT_ID = 'product-story';

/** The log's axis is marked every half minute. */
const TICK_MS = 30_000;

const fraction = (f: number): CSSProperties => ({ ['--v2-m2-f' as string]: f.toFixed(3) });

const Mark = ({ label }: { label: string | null }) =>
  label ? (
    <>
      {' '}
      <span className={c('coming')}>{label}</span>
    </>
  ) : null;

/** A chapter's head: its number and name (the thread's node), the h2, and the lead. */
function Head({
  n,
  kicker,
  h2,
  lead,
  carry,
}: {
  n: string;
  kicker: string;
  h2: string;
  lead?: string;
  carry?: string;
}) {
  return (
    <div className={c('hd')}>
      <div>
        <span className={c('pillk')} data-kicker="">
          <b>{n}</b> {kicker}
        </span>
        <h2>{h2}</h2>
      </div>
      {lead || carry ? (
        <p>
          {lead}
          {carry ? (
            <>
              {lead ? <br /> : null}
              <span className={c('carry')}>
                <span className={c('dot')} />
                {carry}
              </span>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

/** A framed example: the badge saying it is an example, and what it shows. */
function Frame({
  badge,
  head,
  className = '',
  fill = false,
  children,
  extra,
}: {
  badge: string;
  head: ReactNode;
  className?: string;
  fill?: boolean;
  children: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <div
      className={c(`frame ${className}${fill ? ' go' : ''}`)}
      {...(fill ? { 'data-fill': '' } : {})}
    >
      <div className={c('fhd')}>
        <span className={c('badge')}>{badge}</span>
        <span>{head}</span>
        {extra}
      </div>
      {children}
    </div>
  );
}

/**
 * An audit form. The hero's is the page's one orange element (rule 3: its button is the primary
 * action); the repeats are neutral, the closing one drawn inverted so it still reads as the end.
 */
function Form({
  audit,
  fieldId,
  look,
  label,
}: {
  audit: ProductAudit;
  fieldId: string;
  look: 'primary' | 'inverted' | 'plain';
  label?: string;
}) {
  const button = c(look === 'primary' ? 'btn acc' : look === 'inverted' ? 'btn inv' : 'btn');
  if (audit === 'home-link')
    return (
      <a className={button} href="/">
        {COPY.hero.start}
      </a>
    );
  return (
    <AuditForm
      fieldId={fieldId}
      label={label}
      primary={look === 'primary'}
      start={audit === 'live'}
      className={c('form')}
      inputClassName={c('fieldwrap')}
      buttonClassName={button}
    />
  );
}

function PlanButton({ action }: { action: PlanAction }) {
  if (action.kind === 'link')
    return (
      // The page's orange element is the hero's audit button, so the plan /pricing ranks first is
      // drawn inverted here rather than orange.
      <a className={c(`btn sm${action.primary ? ' inv' : ''}`)} href={action.href}>
        {action.label}
      </a>
    );
  // A signed-out reader is never on a plan; a form needs an account. Neither is drawn here.
  if (action.kind === 'note') return <span className={c('micro mut')}>{action.note}</span>;
  return null;
}

/**
 * The Product page (note 030, the approved `product-v2.html`, headline 1): the example audit's own
 * record, chapter by chapter, from what each crawler got back to the plans. Every figure comes from
 * `productView`, every example is labelled as one, and the hero's form starts a real audit through
 * `POST /api/checks` when `audit` is 'live'.
 */
export function ProductScreen({
  data,
  audit = 'preview',
  hero = 'thin',
}: {
  data: ProductView;
  audit?: ProductAudit;
  /** The hero's state on first paint: the preview's `?s=`; the page opens on 'thin'. */
  hero?: HeroKey;
}) {
  const ex = data.example;
  const g = data.grade;
  const ch = COPY.chapters;
  const h1 = COPY.hero.h1(data.hero.h1.rendered, data.hero.h1.got);
  const log = data.log;
  const at = (ms: number) => `${((ms / log.totalMs) * 100).toFixed(2)}%`;
  const ticks = Array.from(
    { length: Math.floor(log.totalMs / TICK_MS) + 1 },
    (_, i) => i * TICK_MS,
  );
  const ai = g.ai;
  return (
    <div className={palette.pal}>
      <PageShell
        nav={MARKETING_NAV}
        footerLineMark={data.footerComing ? <ComingMark label={data.footerComing} /> : null}
        actions={<HeaderSlot />}
      >
        <main className={s.m2} data-v2-product="">
          <div className={c('story')} id={ROOT_ID}>
            <svg className={c('thread')} data-thread="" aria-hidden="true" />

            <div className={c('wrap phero')}>
              <div className={c('ph-top')}>
                <div className={c('k2 exlab')}>
                  <span className={c('dot')} />
                  {ex.label} · {ex.host} · {ex.date}
                </div>
                <h1>
                  {h1[0]}
                  <span className={c('tn')}>{h1[1]}</span>
                  {h1[2]}
                  <span className={c('tn hot fact')}>{h1[3]}</span>
                  {h1[4]}
                </h1>
                <div className={c('ph-sub')}>
                  <p className={c('sub')}>{data.hero.sub}</p>
                  <div className={c('ctas')}>
                    <Form
                      audit={audit}
                      fieldId="product-url"
                      look="primary"
                      label={START_THE_AUDIT}
                    />
                    <a className={c('btn ghost')} href="#access">
                      {COPY.hero.seeExample}
                    </a>
                  </div>
                </div>
              </div>
              <div data-thread-from="">
                <EvidenceSwitch
                  states={data.hero.states}
                  initial={hero}
                  nojsMark={data.hero.nojsMark}
                />
              </div>
            </div>

            <section className={c('chap')} id="access" data-node="">
              <div className={c('wrap')}>
                <Head
                  n={ch.access.n}
                  kicker={ch.access.kicker}
                  h2={ch.access.h2}
                  lead={ch.access.lead}
                  carry={`${COPY.example}: ${ex.host}, ${ex.date}`}
                />
                <CrawlerTable rows={data.crawlers} />
              </div>
            </section>

            <section className={c('chap')} id="grade" data-node="">
              <div className={c('wrap')}>
                <Head
                  n={ch.grade.n}
                  kicker={ch.grade.kicker}
                  h2={ch.grade.h2}
                  lead={ch.grade.lead}
                />
                <div className={c('g2')}>
                  <Frame badge={ex.label} head={`${ex.host} · ${ex.date}`} className="gcard">
                    <div className={c('fbd')}>
                      <div className={c('g2-ro')}>
                        <div>
                          <span className={c('k2')}>{COPY.grade.technical}</span>
                          <Readout text={g.technical.letter} />
                          <span className={c('tn fg2')}>{g.technical.score} / 100</span>
                        </div>
                        {ai ? (
                          <div>
                            <span className={c('k2')}>
                              {COPY.grade.ai}
                              <Mark label={g.aiMark} />
                            </span>
                            <Readout text={ai.letter} />
                            <span className={c('tn fg2')}>{ai.score} / 100</span>
                          </div>
                        ) : null}
                      </div>
                      {ai ? (
                        <div className={c('gparts go')} data-fill="">
                          {g.parts.map((p) => (
                            <div key={p.key} className={c('gp')}>
                              <b>{p.name}</b>
                              <span className={c('d')}>{p.what}</span>
                              <span className={c('m')} style={fraction(p.score / p.max)}>
                                <i />
                              </span>
                              <span className={c('s tn')}>
                                {p.score} / {p.max}
                              </span>
                            </div>
                          ))}
                          <div className={c('gp sum')}>
                            <b>{COPY.grade.scored}</b>
                            <span className={c('d')}>{COPY.grade.scoredWhat}</span>
                            <span className={c('s tn')}>
                              {ai.got} / {ai.outOf} → {ai.score}
                            </span>
                          </div>
                        </div>
                      ) : null}
                      {g.quotable.length ? (
                        <div className={c('qfind')}>
                          <div className={c('qh')}>
                            <span className={c('k2')}>{COPY.grade.quotableHead}</span>
                          </div>
                          {g.quotable.map((q) => (
                            <div key={q.text} className={c('qr')}>
                              <span>{q.text}</span>
                              <span className={c('tn')}>
                                {count(q.passing)} {COPY.grade.of} {count(q.total)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </Frame>
                  {g.templates.length ? (
                    <Frame
                      badge={ex.label}
                      head={
                        <>
                          {COPY.grade.tableHead}
                          <Mark label={data.hero.nojsMark} />
                        </>
                      }
                      className="tcard"
                      fill
                    >
                      <div className={c('fbd')}>
                        <div className={c('tt-h')}>
                          <span>{COPY.grade.cols.template}</span>
                          <span>{COPY.grade.cols.text}</span>
                          <span className={c('r')}>{COPY.grade.cols.share}</span>
                        </div>
                        {g.templates.map((t) => (
                          <div key={t.label} className={c('tt-r')}>
                            <div className={c('tt-t')}>
                              <b>{t.label}</b>
                              <span className={c('tn mut')}>{COPY.grade.pages(t.pages)}</span>
                              <span className={c(`pill ${t.tone}`)}>{t.state}</span>
                            </div>
                            {t.examples.map((e) => (
                              <div key={e.path} className={c('tt-p')}>
                                <span className={c('u')}>{e.path}</span>
                                <span className={c('bar')} style={fraction(e.share)}>
                                  <i className={c(e.tone)} />
                                </span>
                                <span className={c('tn w')}>
                                  {COPY.grade.words(e.raw, e.rendered)}
                                </span>
                                <span className={c('tn r')}>{Math.round(e.share * 100)}%</span>
                              </div>
                            ))}
                            {t.jsOnly.map((path) => (
                              <div key={path} className={c('tt-p js')}>
                                <span className={c('u')}>{path}</span>
                                <span className={c('note')}>{COPY.grade.jsOnly}</span>
                              </div>
                            ))}
                          </div>
                        ))}
                        <p className={c('tt-foot')}>
                          {COPY.grade.foot(g.siteShare, g.sampled, g.templates.length)}
                        </p>
                      </div>
                    </Frame>
                  ) : null}
                </div>
              </div>
            </section>

            <section className={c('chap')} id="fix" data-node="">
              <div className={c('wrap')}>
                <Head
                  n={ch.fix.n}
                  kicker={ch.fix.kicker}
                  h2={ch.fix.h2}
                  lead={ch.fix.lead}
                  carry={COPY.fix.carry(data.fix.rank, data.fix.of)}
                />
                <Frame
                  badge={ex.label}
                  head={COPY.fix.crumb(ex.host, data.fix.section, data.fix.rank, data.fix.of)}
                >
                  <div className={c('fbd')}>
                    <div className={c('fix')}>
                      <div>
                        <h3>{data.fix.title}</h3>
                        <div className={c('stat')}>
                          <div>
                            {COPY.fix.pages}
                            <b>{count(data.fix.pages)}</b>
                          </div>
                          {data.fix.effort ? (
                            <div>
                              {COPY.fix.effort}
                              <b>{data.fix.effort}</b>
                            </div>
                          ) : null}
                        </div>
                        <div className={c('packet')}>
                          {data.fix.packet.map((part) => (
                            <div key={part.head}>
                              <div className={c('k ln on')}>{part.head}</div>
                              {part.lines.map((l) => (
                                <div key={l} className={c('ln on')}>
                                  {l}
                                </div>
                              ))}
                            </div>
                          ))}
                        </div>
                      </div>
                      <div className={c('card shipped')}>
                        <b>{COPY.fix.shippedHead}</b>
                        <p>{COPY.fix.shipped}</p>
                        <span className={c('btn sm')}>{COPY.fix.markDone}</span>
                        <p>{COPY.fix.take}</p>
                      </div>
                    </div>
                  </div>
                </Frame>
              </div>
            </section>

            {data.recheck ? (
              <section className={c('chap')} id="proven" data-node="">
                <div className={c('wrap')}>
                  <Head
                    n={ch.proven.n}
                    kicker={ch.proven.kicker}
                    h2={ch.proven.h2}
                    lead={ch.proven.lead}
                  />
                  <div className={c('ba2')}>
                    <div>
                      <div className={c('micro mut')}>{COPY.recheck.before(data.recheck.fix)}</div>
                      <div className={c('big')}>{data.recheck.title}</div>
                      <div className={c('row')}>{COPY.recheck.done(data.recheck.done)}</div>
                      <div className={c('row')}>{data.recheck.before}</div>
                    </div>
                    <div>
                      <div className={c('micro mut')}>{COPY.recheck.after}</div>
                      <div className={c('big')}>{data.recheck.after}</div>
                      <div className={c('row')}>
                        {COPY.recheck.rechecked(data.recheck.rechecked)}
                      </div>
                    </div>
                  </div>
                </div>
              </section>
            ) : null}

            <section className={c('chap')} id="watched" data-node="">
              <div className={c('wrap')}>
                <Head
                  n={ch.watched.n}
                  kicker={ch.watched.kicker}
                  h2={ch.watched.h2}
                  lead={ch.watched.lead}
                />
                <div className={c('split2')}>
                  <Frame badge={COPY.watch.account} head={COPY.watch.head}>
                    <div className={c('fbd mon')}>
                      <div className={c('card')}>
                        <div className={c('k')}>{COPY.watch.scheduleHead}</div>
                        <div className={c('v')}>{data.watch.schedule}</div>
                        {data.watch.rules.map((r) => (
                          <div key={r.text} className={c('rule')}>
                            <span>
                              {r.text}
                              <Mark label={r.mark} />
                            </span>
                            <span className={c(`sw${r.on ? '' : ' off'}`)}>
                              <VisuallyHidden>{r.on ? 'on' : 'off'}</VisuallyHidden>
                            </span>
                          </div>
                        ))}
                        {data.watch.slack ? (
                          <div className={c('rule')}>
                            <span>
                              {COPY.watch.slack}
                              <Mark label={data.watch.slack.mark} />
                            </span>
                            <span className={c(`sw${data.watch.slack.on ? '' : ' off'}`)}>
                              <VisuallyHidden>{data.watch.slack.on ? 'on' : 'off'}</VisuallyHidden>
                            </span>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </Frame>
                  <div className={c('alert')}>
                    <div className={c('hd')}>
                      <span>{COPY.watch.from(data.watch.email.from)}</span>
                      <span>{COPY.example}</span>
                    </div>
                    <div className={c('bd')}>
                      <h3 className={c('h4')}>{data.watch.email.subject}</h3>
                      <p className={c('micro mut')}>{data.watch.email.cause}</p>
                      <div className={c('diff')}>
                        {data.watch.email.added.map((l) => (
                          <div key={l} className={c('add')}>
                            + {l}
                          </div>
                        ))}
                      </div>
                      <div className={c('alert-acts')}>
                        <span className={c('btn sm')}>{COPY.watch.openDiff}</span>
                        <span className={c('btn sm')}>{COPY.watch.copyFix}</span>
                      </div>
                    </div>
                  </div>
                </div>
                <div className={c('promises')}>
                  {data.promises.map((p) => (
                    <div key={p.head}>
                      <b>
                        {p.head}
                        <Mark label={p.mark} />
                      </b>
                      <p>{p.text}</p>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <section className={c('chap')} id="audit" data-node="">
              <div className={c('wrap')}>
                <Head
                  n={ch.audit.n}
                  kicker={ch.audit.kicker}
                  h2={ch.audit.h2(log.total)}
                  lead={ch.audit.lead(log.pages)}
                />
                <Frame
                  badge={ex.label}
                  head={`${ex.host} · ${COPY.log.head}`}
                  className="tlog"
                  fill
                  extra={<span className={c('tl-tot tn')}>{log.total}</span>}
                >
                  <div className={c('tl-axis')} aria-hidden="true">
                    <span className={c('ax')} />
                    {log.lines
                      .filter((l) => l.at !== null)
                      .map((l) => (
                        <i
                          key={l.what}
                          className={l.tone ? c(l.tone) : undefined}
                          style={{ left: at(l.at!) }}
                        />
                      ))}
                    <span
                      className={c('crawlspan')}
                      style={{ left: at(log.crawlFrom), right: at(log.totalMs - log.crawlTo) }}
                    />
                    {ticks.map((t) => (
                      <em key={t} style={{ left: at(t) }}>
                        {clock(t)}
                      </em>
                    ))}
                    <em className={c('end')} style={{ left: '100%' }}>
                      {clock(log.totalMs)}
                    </em>
                  </div>
                  <ol className={c('tl-lines')} data-log="">
                    {log.lines.map((l) => (
                      <li key={l.what} className={c(`${l.tone ?? ''} on`)}>
                        <span className={c('lt tn')}>{l.time}</span>
                        <span className={c('lw')}>{l.what}</span>
                        <span className={c('lx')}>{l.text}</span>
                      </li>
                    ))}
                  </ol>
                </Frame>
                <div className={c('cta-band')}>
                  <div>
                    <b>{COPY.log.ctaHead}</b>
                    <p className={c('micro mut')}>{log.cta}</p>
                  </div>
                  <Form audit={audit} fieldId="product-url-2" look="plain" />
                </div>
              </div>
            </section>

            {data.agency ? (
              <section className={c('chap')} id="agencies" data-node="">
                <div className={c('wrap')}>
                  <Head
                    n={ch.agencies.n}
                    kicker={ch.agencies.kicker}
                    h2={ch.agencies.h2}
                    lead={data.agency.lead}
                  />
                  <div className={c('agsplit')}>
                    <Frame
                      badge={COPY.agency.example}
                      head={data.agency.clients}
                      className="agwin"
                      extra={
                        <span className={c('ag-brand')}>
                          {COPY.agency.brand}
                          <Mark label={data.agency.brandMark} />
                        </span>
                      }
                    >
                      <div className={c('tbl')} role="table" aria-label={data.agency.clients}>
                        <div className={c('tr h')} role="row">
                          {COPY.agency.cols
                            .filter((_, i) => i !== 2 || data.aiShown)
                            .map((col) => (
                              <span key={col} role="columnheader">
                                {col}
                              </span>
                            ))}
                        </div>
                        {data.agency.rows.map((r) => (
                          <div key={r.host} className={c('tr')} role="row">
                            <span role="cell">
                              <b>{r.host}</b>
                              <span className={c('grp')}>{r.client}</span>
                            </span>
                            <span role="cell">
                              {r.technical.letter} {r.technical.score}
                            </span>
                            {data.aiShown ? (
                              <span role="cell" className={r.ai ? undefined : c('mut')}>
                                {r.ai
                                  ? `${r.ai.letter} ${r.ai.score}`
                                  : [COPY.agency.withheld, r.aiNote].filter(Boolean).join(' · ')}
                              </span>
                            ) : null}
                            <span role="cell" className={r.sinceTone ? undefined : c('mut')}>
                              {r.sinceTone ? (
                                <span className={c(`pill ${r.sinceTone}`)}>{r.since}</span>
                              ) : (
                                r.since
                              )}
                            </span>
                            <span role="cell" className={c('mut')}>
                              {r.report}
                            </span>
                          </div>
                        ))}
                      </div>
                    </Frame>
                    <Frame
                      badge={COPY.agency.exampleReport}
                      head={data.agency.report.head}
                      className="report"
                    >
                      <div className={c('fbd')}>
                        <div className={c('rp-top')}>
                          <div>
                            <div className={c('k2')}>
                              {COPY.agency.preparedFor(data.agency.report.client)}
                            </div>
                            <div className={c('rp-h')}>{data.agency.report.host}</div>
                            <div className={c('micro mut')}>{data.agency.report.week}</div>
                          </div>
                          <Readout
                            text={data.agency.rows[0]!.technical.letter}
                            className={c('rp-mx')}
                          />
                        </div>
                        {data.agency.report.opened ? (
                          <div className={c('rp-row')}>
                            <span className={c('pill thin')}>{COPY.agency.openedTag}</span>
                            <div>
                              <b>{data.agency.report.opened.text}</b>
                              <div className={c('micro mut')}>
                                {data.agency.report.opened.detected}
                              </div>
                            </div>
                          </div>
                        ) : null}
                        {data.agency.report.withheld && data.aiShown ? (
                          <div className={c('rp-row')}>
                            <span className={c('pill grey')}>{COPY.agency.withheldTag}</span>
                            <div>
                              <b>{COPY.grade.ai}</b>
                              <div className={c('micro mut')}>{data.agency.report.withheld}</div>
                            </div>
                          </div>
                        ) : null}
                        <div className={c('rp-foot micro mut')}>
                          {COPY.agency.brandLine}
                          <Mark label={data.agency.brandMark} />
                        </div>
                      </div>
                    </Frame>
                  </div>
                </div>
              </section>
            ) : null}

            <section className={c('chap')} id="how" data-node="">
              <div className={c('wrap')}>
                <Head n={ch.how.n} kicker={ch.how.kicker} h2={ch.how.h2} lead={ch.how.lead} />
                <div className={c('how')}>
                  {COPY.how.map((h) => (
                    <div key={h.head} className={c('card')}>
                      <b>{h.head}</b>
                      <p>{h.text}</p>
                    </div>
                  ))}
                </div>
                <table className={c('cmp')}>
                  <thead>
                    <tr>
                      <th>
                        <VisuallyHidden>{COPY.compareCorner}</VisuallyHidden>
                      </th>
                      {COPY.compare.cols.map((col, i) => (
                        <th key={col} scope="col" className={i === 2 ? c('us') : undefined}>
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {COPY.compare.rows.map(([label, ...cells]) => (
                      <tr key={label}>
                        <td>{label}</td>
                        {cells.map((cell, i) => (
                          <td
                            key={COPY.compare.cols[i]}
                            data-l={COPY.compare.cols[i]}
                            className={i === 2 ? c('us') : undefined}
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className={c('chap')} id="plans" data-node="">
              <div className={c('wrap')}>
                <Head
                  n={ch.plans.n}
                  kicker={ch.plans.kicker}
                  h2={ch.plans.h2}
                  lead={ch.plans.lead(data.plans.trialLengthDays)}
                />
                <table className={c('ptab')}>
                  <thead>
                    <tr>
                      <th>
                        <VisuallyHidden>{COPY.plans.corner}</VisuallyHidden>
                      </th>
                      {data.plans.head.map((h, i) => (
                        <th key={h.name} scope="col" className={i === 1 ? c('pro') : undefined}>
                          {h.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.plans.rows.map((r, ri) => (
                      <tr key={r.label} className={ri === 0 ? c('price-row') : undefined}>
                        <td>{r.label}</td>
                        {r.cells.map((cell, i) => (
                          <td
                            key={data.plans.head[i]!.name}
                            data-l={data.plans.head[i]!.name}
                            className={i === 1 ? c('pro') : undefined}
                          >
                            {cell.text}
                            <Mark label={cell.mark} />
                          </td>
                        ))}
                      </tr>
                    ))}
                    <tr>
                      <td>
                        <VisuallyHidden>{COPY.plans.choose}</VisuallyHidden>
                      </td>
                      {data.plans.actions.map((a, i) => (
                        <td
                          key={data.plans.head[i]!.name}
                          data-l={data.plans.head[i]!.name}
                          className={i === 1 ? c('pro') : undefined}
                        >
                          <PlanButton action={a} />
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
                <div className={c('faq')}>
                  {data.faq.map((f, i) => (
                    <details key={f.q} open={i === 0}>
                      <summary>{f.q}</summary>
                      <p>{f.a}</p>
                    </details>
                  ))}
                </div>
              </div>
            </section>

            <section className={c('final close2')} id="start" data-node="">
              <div className={c('wrap')}>
                <div className={c('echo')} aria-hidden="true">
                  <div className={c('ec')}>
                    <div className={c('k2')}>
                      {COPY.closing.example} · {ex.host}
                    </div>
                    <div className={c('eL')}>
                      <Readout text={data.closing.technical} />
                    </div>
                    <div className={c('meter2')}>
                      <i style={{ width: `${data.closing.score}%` }} />
                    </div>
                    <div className={c('sc79 tn')}>{data.closing.score} / 100</div>
                  </div>
                  <div className={c('ec you')}>
                    <div className={c('k2')}>{COPY.closing.yours}</div>
                    <div className={c('eL')}>
                      <Readout text="withheld" />
                    </div>
                    <div className={c('meter2')}>
                      <i />
                    </div>
                    <div className={c('sc79 prose')}>{COPY.closing.away}</div>
                  </div>
                </div>
                <h2>{COPY.closing.h2}</h2>
                <Form audit={audit} fieldId="product-url-3" look="inverted" />
              </div>
            </section>
          </div>
          <ProductMotion rootId={ROOT_ID} />
        </main>
      </PageShell>
    </div>
  );
}
