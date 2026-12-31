import type { CSSProperties, ReactNode } from 'react';
import { CtaLink } from '../../../analytics/CtaLink';
import { PageShell } from '../../PageShell';
import { HeaderSlot } from '../../HeaderSlot';
import { checksPublicEnabled } from '../../../../lib/auth/flags';
import { MARKETING_NAV } from '../../footer-links';
import { linkMap, type MapNode } from '../../../../lib/v2/view/home-graph';
import type { HomeStory, Tone } from '../../../../lib/v2/view/home-story';
import { TRIAL_DAYS } from '../../../../lib/v2/copy/account';
import type { HomePlan } from '../../../../lib/v2/view/home-plans';
import type { RealAudit } from '../../../../lib/v2/real-audit';
import { comingLabel } from '../../../../lib/v2/view/agencies';
import { readout } from '../../../../lib/v2/view/readout';
import { HOME_COPY } from '../../../../lib/v2/copy/home';
import { count } from '../../../../lib/v2/words';
import { ClosingGrades } from '../closing/ClosingGrades';
import { CLOSING_COPY } from '../../../../lib/v2/copy/closing';
import { AuditForm, START_THE_AUDIT } from './AuditForm';
import type { Watching } from './home-page';
import { HomeMotion } from './HomeMotion';
import s from './Home.module.css';

/** The design's class names, through the module. A name with no rule adds nothing. */
const c = (names: string) =>
  names
    .split(' ')
    .map((n) => s[n])
    .filter(Boolean)
    .join(' ');

/** The dot-matrix grade (the design's readout), drawn finished; the page's script animates it. */
export function Readout({ text, className }: { text: string; className?: string }) {
  const r = readout(text);
  return (
    <svg
      className={`${c('mx')} ${className ?? ''}`}
      viewBox={r.viewBox}
      role="img"
      aria-label={r.label}
      data-mx={text}
    >
      {r.dots.map((d, i) => (
        <circle
          key={i}
          cx={d.cx}
          cy={d.cy}
          r={r.r}
          className={d.on ? c('on') : undefined}
          data-v={d.on ? 1 : 0}
          data-y={d.row}
        />
      ))}
    </svg>
  );
}

const FILL: Record<MapNode['kind'], string> = {
  hub: 'var(--v2-m2-hub)',
  n: 'var(--v2-m2-node)',
  js: 'var(--v2-m2-js)',
  orphan: 'var(--v2-m2-orphan)',
};

/** The map drawn finished: every page and link shown. `live` marks the marks the script reveals. */
function MapMarks({ nodes, live }: { nodes: MapNode[]; live: boolean }) {
  return (
    <>
      {nodes.map((n, i) =>
        n.parent === null ? null : (
          <line
            key={`e${i}`}
            className={c('edge2')}
            x1={nodes[n.parent]!.x}
            y1={nodes[n.parent]!.y}
            x2={n.x}
            y2={n.y}
            data-i={live ? n.order : undefined}
          />
        ),
      )}
      {nodes.map((n, i) =>
        n.kind === 'js' ? (
          <path
            key={`n${i}`}
            d={`M${n.x} ${n.y - 4}L${n.x + 4} ${n.y + 3}L${n.x - 4} ${n.y + 3}Z`}
            fill={FILL[n.kind]}
            data-n={live ? n.order : undefined}
          />
        ) : (
          <circle
            key={`n${i}`}
            cx={n.x}
            cy={n.y}
            r={n.r}
            fill={FILL[n.kind]}
            data-n={live ? n.order : undefined}
          />
        ),
      )}
    </>
  );
}

/** The atmosphere behind the hero: the same kind of map, very dim and larger than the window. */
function Atmosphere({ nodes }: { nodes: MapNode[] }) {
  const k = (v: number, off: number) => Math.round((v * 2.6 - off) * 10) / 10;
  return (
    <svg viewBox="0 0 1400 900" preserveAspectRatio="xMidYMid slice">
      {nodes.map((n, i) =>
        n.parent === null ? null : (
          <line
            key={`a${i}`}
            x1={k(n.x, 180)}
            y1={k(n.y, 160)}
            x2={k(nodes[n.parent]!.x, 180)}
            y2={k(nodes[n.parent]!.y, 160)}
          />
        ),
      )}
      {nodes.map((n, i) => (
        <circle key={`b${i}`} cx={k(n.x, 180)} cy={k(n.y, 160)} r={Math.round(n.r * 8) / 10} />
      ))}
    </svg>
  );
}

const Pill = ({ tone, children }: { tone: Tone; children: ReactNode }) => (
  <span className={c(`pill ${tone}`)}>{children}</span>
);

/** A "coming" mark: rendered only where the switch marks a feature coming. */
const Coming = ({ label }: { label: string }) => (
  <span className={c('coming')} data-v2-coming="">
    {label}
  </span>
);

function AiParts({ story, legend }: { story: HomeStory; legend: 'g' | 'l' }) {
  const parts = story.ai.parts;
  // One bar per scored part, each as wide as its share of the points (CTO note 100).
  const columns: CSSProperties = { gridTemplateColumns: parts.map((p) => `${p.max}fr`).join(' ') };
  return (
    <>
      <div className={c('parts')} style={columns}>
        {parts.map((p) => (
          <div key={p.label}>
            <i style={{ width: `${Math.round((p.score / p.max) * 100)}%` }} />
          </div>
        ))}
      </div>
      {legend === 'g' ? (
        <div className={c('partg')}>
          {parts.map((p) => (
            <span key={p.label}>
              {p.label}{' '}
              <b className={c('tn')}>
                {p.score}/{p.max}
              </b>
            </span>
          ))}
          {story.ai.notInScore.map((line) => (
            <span key={line}>{line}</span>
          ))}
        </div>
      ) : (
        <div className={c('partl')} style={columns}>
          {parts.map((p) => (
            <span key={p.label}>
              {p.label} {p.score}/{p.max}
            </span>
          ))}
        </div>
      )}
    </>
  );
}

/** "AI readability" and its letter; "letter coming" while the switch marks the letter coming. */
function AiHead({ story }: { story: HomeStory }) {
  return (
    <div className={c('k2')} style={{ display: 'flex', justifyContent: 'space-between' }}>
      <span>{HOME_COPY.aiLabel}</span>
      {story.ai.soon ? (
        <Coming label={HOME_COPY.letterComing(comingLabel(story.features))} />
      ) : (
        <span>
          {story.ai.letter} · {story.ai.total}
        </span>
      )}
    </div>
  );
}

const GRID = (cols: number, text: boolean): CSSProperties => ({
  // Each track may shrink below its content (`minmax(0, …)`): a verdict pill wraps inside its
  // cell instead of widening the row past the frame.
  gridTemplateColumns: [
    '1.25fr',
    '1.3fr',
    ...Array(cols - 1).fill('1fr'),
    ...(text ? ['.55fr'] : []),
    '1.5fr',
  ]
    .map((fr) => `minmax(0, ${fr})`)
    .join(' '),
});

export interface HomeScreenProps {
  story: HomeStory;
  plans: HomePlan[];
  real: RealAudit;
  /** The forms start an audit; false (the preview), they post nowhere. */
  start?: boolean;
  /** Where the header's sign-up button goes; null, it is not shown. */
  signupHref: string | null;
  /** Step five's sentence, in place of the copy's own. */
  watched?: string;
  /** Step five's example alert and watching card, in place of the story's own. */
  watching?: Watching;
}

/** The approved Home (note 057): the example audit as a demo, its story in steps, the plans. */
export function HomeScreen({
  story,
  plans,
  real,
  start = false,
  signupHref,
  watched,
  watching,
}: HomeScreenProps) {
  /** The site's mark: "Coming soon" while the switch marks a feature so, else "coming". */
  const mark = comingLabel(story.features);
  const map = linkMap(story.mapShape);
  const atmo = linkMap(story.mapShape, 11);
  const fix = story.fix;
  const fixLine = [
    fix.minutes === null ? null : HOME_COPY.aboutMinutesSentence(fix.minutes),
    fix.aiEffect > 0 && !story.ai.hidden
      ? `+${fix.aiEffect} ${HOME_COPY.aiLabel}, estimated`
      : null,
    fix.seoEffect > 0 ? `+${fix.seoEffect} Technical SEO, estimated` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const showAi = !story.ai.hidden;
  // The closing block's grades, as Product's (notes 101, 110): Technical SEO, and AI readability
  // unless the switch hides it. Product's rule: shown while the letter is marked coming, too.
  const closingGrades = [
    { label: CLOSING_COPY.technical, ...story.seo },
    ...(showAi ? [{ label: CLOSING_COPY.ai, letter: story.ai.letter, score: story.ai.total }] : []),
  ];
  const templates = story.templates;
  const nojs = story.features.nojs;
  const grid = GRID(templates.length, nojs);
  const step = (n: number) => String(n).padStart(2, '0');
  let chapter = 0;
  const next = () => step(++chapter);
  const finds: { n: string; what: string; detail: string; color: string; soon?: boolean }[] = [
    {
      n: count(story.orphans),
      what: HOME_COPY.finds.orphans,
      detail: HOME_COPY.finds.orphansDetail,
      color: 'var(--v2-m2-orphan)',
    },
    ...(story.emptyPages
      ? [
          {
            n: count(story.emptyPages.count),
            what: HOME_COPY.finds.empty(story.emptyPages.noun),
            detail: HOME_COPY.finds.emptyDetail,
            color: 'var(--v2-m2-warn)',
            soon: story.nojsSoon,
          },
        ]
      : []),
    {
      n: `${story.aiSearchNothing.count} of ${story.aiSearchNothing.of}`,
      what: HOME_COPY.finds.nothing,
      detail: story.aiSearchNothing.who,
      color: 'var(--v2-m2-bad)',
    },
  ];

  return (
    <div className={c('m2')} data-v2-home="">
      <PageShell
        nav={MARKETING_NAV}
        footerThemeSwitch
        actions={
          <HeaderSlot
            settings={checksPublicEnabled()}
            signup={
              signupHref ? (
                <CtaLink
                  className={c('btn inv')}
                  href={signupHref}
                  ctaId="start_free"
                  location="nav"
                >
                  {HOME_COPY.startFree}
                </CtaLink>
              ) : null
            }
          />
        }
      >
        <main>
          <div className={c('fs')}>
            <div className={c('atmo')} aria-hidden="true">
              <Atmosphere nodes={atmo} />
            </div>
            <div className={c('lede')} data-h="lede">
              <h1>{HOME_COPY.h1}</h1>
              <p className={c('sub')}>{HOME_COPY.sub}</p>
              <AuditForm
                fieldId="url"
                label={START_THE_AUDIT}
                primary
                start={start}
                className={c('form heroform')}
                inputClassName={c('fstack')}
                buttonClassName={c('btn acc')}
              />
              <p className={c('foot')}>{HOME_COPY.formNote}</p>
              <div className={c('lane lane-out')} data-h="lane" aria-hidden="true">
                <div className={c('lc')} data-h="c1">
                  <span className={c('d')} style={{ background: 'var(--v2-m2-sec)' }} />
                  <span data-h="c1t">
                    {count(story.pages)} pages read · <span className={c('tn')}>{story.clock}</span>
                  </span>
                </div>
                <div className={c('lc')} data-h="c2">
                  <span className={c('d')} style={{ background: 'var(--v2-m2-orphan)' }} />
                  {HOME_COPY.lane.orphans(story.orphans)}
                </div>
                <div className={c('lc')} data-h="c3">
                  <span className={c('d')} style={{ background: 'var(--v2-m2-bad)' }} />
                  {story.lane.blocked}
                </div>
                <div className={c('lc')} data-h="c4">
                  <span className={c('d')} style={{ background: 'var(--v2-m2-ok)' }} />
                  Technical SEO: {story.seo.letter} · {story.seo.score}
                </div>
              </div>
            </div>
            <div className={c('stage2')}>
              <div
                className={c('win2')}
                data-h="win"
                role="group"
                aria-label={HOME_COPY.demoLabel(story.domain)}
              >
                <div className={c('chrome2')}>
                  <span className={c('brand')} style={{ fontSize: '15px' }} data-v2-brand="">
                    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                      <circle cx="6.5" cy="7" r="3.2" fill="var(--v2-m2-acc)" />
                      <circle cx="17.5" cy="7" r="3.2" fill="var(--v2-m2-acc)" />
                      <circle cx="12" cy="15" r="5.2" fill="var(--v2-m2-acc)" />
                    </svg>
                    <span>
                      crawl<b>mouse</b>
                    </span>
                  </span>
                  <span className={c('badge')}>
                    <span className={c('pulse')} />
                    {HOME_COPY.example}
                  </span>
                  <span className={c('host')}>{story.domain}</span>
                  <span className={c('steps2')} data-h="steps2">
                    <span data-s="crawl" className={c('done')}>
                      Crawl
                    </span>
                    <span data-s="crawlers" className={c('done')}>
                      Crawlers
                    </span>
                    <span data-s="reveal" className={c('done')}>
                      Grade
                    </span>
                    <button type="button" className={c('replay2 on')} data-h="replay">
                      {HOME_COPY.replay}
                    </button>
                  </span>
                </div>
                <div className={c('body2')}>
                  <div className={c('sc s-crawl gone')} data-h="s-crawl" aria-hidden="true">
                    <div className={c('l')}>
                      <div className={c('k2')}>Auditing {story.domain}</div>
                      <div className={c('fact count')}>
                        Reading page{' '}
                        <span className={c('tn')} data-h="pg">
                          {count(story.pages)}
                        </span>{' '}
                        of {count(story.pages)}
                      </div>
                      <div className={c('supp')}>
                        <span className={c('tn')} data-h="lk">
                          {count(story.links)}
                        </span>{' '}
                        links ·{' '}
                        <span className={c('tn')} data-h="el">
                          {story.clock}
                        </span>{' '}
                        elapsed
                      </div>
                      <div className={c('now')}>
                        <span className={c('sp')} />
                        <span data-h="nowt">{story.crawlSteps[story.crawlSteps.length - 1]}</span>
                      </div>
                    </div>
                    <svg
                      className={c('map')}
                      data-h="map"
                      viewBox="0 0 640 430"
                      preserveAspectRatio="xMidYMid meet"
                      aria-hidden="true"
                    >
                      <MapMarks nodes={map} live />
                    </svg>
                  </div>
                  <div className={c('sc s-crawlers gone')} data-h="s-crawlers" aria-hidden="true">
                    <div>
                      <div className={c('k2')}>{HOME_COPY.crawlersScene}</div>
                      <div className={c('fact')}>{story.lane.crawlersFact}</div>
                      <div className={c('supp')}>{story.lane.crawlersSupp}</div>
                    </div>
                    <div className={c('cr2')} data-h="cr2">
                      {story.aiRows.map((r) => (
                        <div className={c('r')} key={r.ua}>
                          <div className={c('rt')}>
                            <span>
                              {r.ua}
                              <span className={c('g')}>{r.groupLabel}</span>
                            </span>
                            <span
                              className={c(`pill ${r.overall.tone}`)}
                              data-tone={r.overall.tone}
                              data-label={r.overall.label}
                            >
                              {r.overall.label}
                            </span>
                          </div>
                          <div className={c('rb on')}>
                            {r.text !== null ? (
                              <>
                                <b className={c('tn')}>{r.text}</b> text read ·{' '}
                              </>
                            ) : null}
                            {r.cause}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className={c('sc s-reveal on settled')} data-h="s-reveal">
                    <svg
                      className={c('ghostmap on')}
                      data-h="ghostmap"
                      viewBox="0 0 640 430"
                      preserveAspectRatio="xMidYMid meet"
                      aria-hidden="true"
                    >
                      <MapMarks nodes={map} live={false} />
                    </svg>
                    <div className={c('rv')}>
                      <div className={c('rvl')}>
                        <div className={c('k2')}>Technical SEO · {story.domain}</div>
                        <div className={c('gl on')} data-h="gl" aria-hidden="true">
                          {story.seo.letter}
                        </div>
                        <Readout text={story.seo.letter} />
                        <div className={c('meter2')}>
                          <i data-h="m2" style={{ width: `${story.seo.score}%` }} />
                        </div>
                        <div className={c('sc79')}>
                          <span className={c('tn')} data-h="n2">
                            {story.seo.score}
                          </span>{' '}
                          / 100 · {count(story.pages)} pages
                        </div>
                      </div>
                      <div className={c('finds done')} data-h="finds">
                        {finds.map((f) => (
                          <div key={f.what} className={c('on')}>
                            <b className={c('tn')}>{f.n}</b>
                            <span>
                              {f.what}
                              {f.soon ? (
                                <>
                                  {' '}
                                  <Coming label={mark} />
                                </>
                              ) : null}
                              <br />
                              <em>{f.detail}</em>
                            </span>
                            <i style={{ background: f.color }} />
                          </div>
                        ))}
                        {showAi ? (
                          <p className={c('ai2')}>
                            {HOME_COPY.aiLabel} ·{' '}
                            {story.ai.soon ? (
                              <Coming label={HOME_COPY.letterComing(comingLabel(story.features))} />
                            ) : (
                              <>
                                {story.ai.letter} · {story.ai.total}
                              </>
                            )}
                          </p>
                        ) : null}
                      </div>
                      <div className={c('setr')}>
                        {showAi ? (
                          <div className={c('sk')}>
                            <AiHead story={story} />
                            <AiParts story={story} legend="g" />
                          </div>
                        ) : null}
                        <div className={c('sk')}>
                          <div className={c('k2')}>{HOME_COPY.fixOneThing}</div>
                          <div className={c('t')}>{fix.title}</div>
                          <p>{fixLine}</p>
                        </div>
                        <div className={c('sk mini')}>
                          {finds.map((f) => (
                            <span key={f.what}>
                              <b className={c('tn')}>{f.n}</b> {f.what}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className={c('story')} data-h="story">
            <svg className={c('thread')} data-h="thread" aria-hidden="true" />
            <section className={c('chap loopintro')} data-node="">
              <div className={c('wrap')}>
                <div className={c('hd')}>
                  <div>
                    <span className={c('pillk nosec')}>
                      <b>{HOME_COPY.loop.kicker}</b> {HOME_COPY.loop.kickerNote(nojs ? 5 : 4)}
                    </span>
                    <h2>{HOME_COPY.loop.h2}</h2>
                  </div>
                  <p>{HOME_COPY.loop.sub(story.domain)}</p>
                </div>
              </div>
            </section>

            <section className={c('chap')} data-node="">
              <div className={c('wrap')}>
                <div className={c('hd')}>
                  <div>
                    <span className={c('pillk')}>
                      <b>{next()}</b> Audit
                    </span>
                    <h2>{HOME_COPY.audit.h2}</h2>
                  </div>
                  <p>{HOME_COPY.audit.sub}</p>
                </div>
                <div className={c('frame')}>
                  <div className={c('fhd')}>
                    <span className={c('badge')}>{HOME_COPY.example}</span>
                    <span>
                      Crawler access · {count(story.pagesSampled)} of {count(story.pages)} pages,{' '}
                      {templates.length} templates · {story.testedAt}
                    </span>
                  </div>
                  <div className={c('fbd')} style={{ padding: '6px 8px' }}>
                    <div
                      className={c('tbl')}
                      style={{ margin: '0' }}
                      role="table"
                      aria-label={HOME_COPY.audit.tableLabel}
                      data-h="tbl"
                    >
                      <div className={c('tr h')} style={grid} role="row">
                        <span role="columnheader">Crawler</span>
                        {templates.map((t) => (
                          <span role="columnheader" key={t.label}>
                            {t.pages > 1 ? `${t.label} · ${count(t.pages)}` : t.label}
                          </span>
                        ))}
                        {nojs ? (
                          <span className={c('pct')} role="columnheader">
                            Text read
                            {story.nojsSoon ? (
                              <>
                                {' '}
                                <Coming label={mark} />
                              </>
                            ) : null}
                          </span>
                        ) : null}
                        <span role="columnheader">Cause</span>
                      </div>
                      {story.groups.map((g) => (
                        <div key={g.key} role="rowgroup">
                          <div className={c('tr g')} role="row">
                            <span role="cell" aria-colspan={templates.length + (nojs ? 3 : 2)}>
                              <b>{g.title}</b>
                              {g.note === null ? null : <> · {g.note}</>}
                            </span>
                          </div>
                          {g.rows.map((r) => (
                            <div className={c('tr big')} style={grid} key={r.ua} role="row">
                              <span role="cell">{r.ua}</span>
                              {r.cells.map((cell, i) => (
                                <span role="cell" key={i}>
                                  <Pill tone={cell.tone}>{cell.label}</Pill>
                                </span>
                              ))}
                              {r.text !== null ? (
                                <span className={c('pct')} role="cell">
                                  {r.text}
                                </span>
                              ) : null}
                              <span className={c('cause')} role="cell">
                                {r.cause}
                              </span>
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {nojs ? (
              <section className={c('chap')} data-node="">
                <div className={c('wrap')}>
                  <div className={c('hd')}>
                    <div>
                      <span className={c('pillk')}>
                        <b>{next()}</b> Grade
                      </span>
                      <h2>{HOME_COPY.words.h2}</h2>
                    </div>
                    <p>
                      {HOME_COPY.words.sub}
                      {story.nojsSoon ? (
                        <>
                          {' '}
                          <Coming label={mark} />
                        </>
                      ) : null}
                    </p>
                  </div>
                  <div className={c('frame')}>
                    <div className={c('fhd')}>
                      <span className={c('badge')}>{HOME_COPY.example}</span>
                      <span>{story.words.path} · without JavaScript</span>
                    </div>
                    <div className={c('cmpbar in')} data-h="cmpbar">
                      <div>
                        <span className={c('k2')}>Browser</span>
                        <i style={{ '--v2-m2-w': '100%' } as CSSProperties} />
                        <b className={c('tn')}>{count(story.words.browser)}</b>
                      </div>
                      <div>
                        <span className={c('k2')}>{story.words.bot}</span>
                        <i
                          className={c('low')}
                          style={{ '--v2-m2-w': `${story.words.share}%` } as CSSProperties}
                        />
                        <b className={c('tn')}>{count(story.words.botWords)}</b>
                      </div>
                    </div>
                    <div className={c('sbs')}>
                      <div>
                        <div className={c('k')}>
                          <span>A browser renders</span>
                        </div>
                        <div className={c('w')}>
                          {count(story.words.browser)} <span className={c('micro mut')}>words</span>
                        </div>
                        <div className={c('render')} style={{ height: '200px' }}>
                          <div className={c('img')} aria-hidden="true" />
                          <p className={c('h5')}>{story.words.title}</p>
                        </div>
                      </div>
                      <div>
                        <div className={c('k')}>
                          <span>{story.words.bot} receives</span>
                        </div>
                        <div className={c('w low')}>
                          {count(story.words.botWords)}{' '}
                          <span className={c('micro mut')}>words · {story.words.share}%</span>
                        </div>
                        <div className={c('raw')} style={{ height: '200px' }}>
                          {`${story.words.rawHead}\n`}
                          {story.words.shellRoot ? (
                            <span className={c('hl')}>{story.words.shellRoot}</span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </section>
            ) : null}

            <section className={c('chap')} data-node="">
              <div className={c('wrap')}>
                <div className={c('hd')}>
                  <div>
                    <span className={c('pillk')}>
                      <b>{next()}</b> Fix
                    </span>
                    <h2>{HOME_COPY.fix.h2}</h2>
                  </div>
                  <p>
                    {HOME_COPY.fix.sub(fix.rank, fix.of)}
                    <br />
                    <span className={c('carry')}>
                      <span className={c('dot')} />
                      {[
                        fix.title,
                        fix.minutes === null ? null : HOME_COPY.aboutMinutes(fix.minutes),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </p>
                </div>
                <div className={c('frame')}>
                  <div className={c('fhd')}>
                    <span className={c('badge')}>{HOME_COPY.example}</span>
                    <span>
                      Fix {fix.rank}
                      {fixLine ? ` · ${fixLine.replace(/^about [^·]* · /i, '')}` : ''} ·{' '}
                      {count(fix.pages)} pages
                    </span>
                  </div>
                  <div className={c('fbd')}>
                    <div
                      className={c('packet')}
                      data-h="ppacket"
                      style={{ height: 'auto', margin: '0' }}
                    >
                      {fix.packet.map((sec) => (
                        <div key={sec.heading}>
                          <div className={c('k ln on')}>{sec.heading}</div>
                          {sec.lines.map((line, i) => (
                            <div className={c('ln on')} key={i}>
                              {line}
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <section className={c('chap')} data-node="">
              <div className={c('wrap')}>
                <div className={c('hd')}>
                  <div>
                    <span className={c('pillk')}>
                      <b>{next()}</b> Proof
                    </span>
                    <h2>{HOME_COPY.proof.h2}</h2>
                  </div>
                  <p>{HOME_COPY.proof.sub}</p>
                </div>
                <div className={c('ba2')}>
                  <div>
                    <div className={c('micro mut')}>{HOME_COPY.proof.before(fix.rank)}</div>
                    <div className={c('big tn')} style={{ fontFamily: 'var(--v2-m2-num)' }}>
                      {story.proof.read} of {story.proof.of}
                    </div>
                    <div className={c('row')}>{HOME_COPY.proof.what}</div>
                    <div className={c('row')}>{story.proof.notReading}</div>
                  </div>
                  <div>
                    <div className={c('micro mut')}>{HOME_COPY.proof.closesLabel}</div>
                    <div className={c('big ok')}>{HOME_COPY.proof.closes}</div>
                    <div className={c('big tn')} style={{ fontFamily: 'var(--v2-m2-num)' }}>
                      {story.proof.of} of {story.proof.of}
                    </div>
                    <div className={c('row')}>{HOME_COPY.proof.what}</div>
                    <div className={c('row')}>{HOME_COPY.proof.closesNote(fix.verify.expect)}</div>
                  </div>
                </div>
              </div>
            </section>

            <section className={c('chap')} data-node="">
              <div className={c('wrap')}>
                <div className={c('hd')}>
                  <div>
                    <span className={c('pillk')}>
                      <b>{next()}</b> Watched
                    </span>
                    <h2>{HOME_COPY.watched.h2}</h2>
                  </div>
                  <p>{watched ?? HOME_COPY.watched.sub}</p>
                </div>
                <div className={c('split2')}>
                  <div className={c('alert')} style={{ maxWidth: 'none', margin: '0' }}>
                    <div className={c('hd')}>
                      <span>From alerts@crawlmouse.com · {watching?.from ?? story.alert.from}</span>
                      <span>Example</span>
                    </div>
                    <div className={c('bd')}>
                      <p className={c('h4')}>{story.alert.title}</p>
                      {watching ? (
                        <dl className={c('alertParts')}>
                          {watching.parts.map((p) => (
                            <div key={p.label}>
                              <dt>{p.label}</dt>
                              <dd>{p.text}</dd>
                            </div>
                          ))}
                        </dl>
                      ) : (
                        <p className={c('micro mut')} style={{ marginTop: '6px' }}>
                          {story.alert.cause}
                        </p>
                      )}
                      <div className={c('diff')}>
                        {story.alert.diff.removed.map((l) => (
                          <div className={c('del')} key={`-${l}`}>
                            - {l}
                          </div>
                        ))}
                        {story.alert.diff.added.map((l) => (
                          <div className={c('add')} key={`+${l}`}>
                            + {l}
                          </div>
                        ))}
                      </div>
                      <div
                        style={{ display: 'flex', gap: '8px', marginTop: '14px' }}
                        aria-hidden="true"
                      >
                        <span className={c('btn sm')}>Open the diff</span>
                        <span className={c('btn sm')}>Copy the fix</span>
                      </div>
                    </div>
                  </div>
                  <div className={c('frame')}>
                    <div className={c('fhd')}>
                      <span className={c('badge')}>{HOME_COPY.exampleAccount}</span>
                      <span>Watching</span>
                    </div>
                    <div className={c('fbd mon')} style={{ gridTemplateColumns: '1fr' }}>
                      <div className={c('card')}>
                        <div className={c('k')}>{watching?.card.label ?? 'Next check'}</div>
                        <div className={c('v')}>
                          {watching ? (
                            watching.card.looks
                          ) : (
                            <>
                              {story.watch.next} · {story.watch.cadence}
                            </>
                          )}
                        </div>
                        {story.watch.rules.map((r, i) => (
                          <div
                            className={c('rule')}
                            key={r.label}
                            style={i === 0 ? { marginTop: '10px' } : undefined}
                          >
                            <span>{r.label}</span>
                            {r.soon ? (
                              <Coming label={mark} />
                            ) : (
                              <span className={c('sw')} aria-label="on" role="img" />
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <section className={c('chap')} data-node="">
              <div className={c('wrap')}>
                <div className={c('realcard')}>
                  <div className={c('rl')}>
                    <span className={c('tag cm')}>{HOME_COPY.real.tag}</span>
                    <h3>{real.host}</h3>
                    <p className={c('mut')}>{real.dateLabel} · production</p>
                  </div>
                  <div className={c('rs')}>
                    <div>
                      <b className={c('tn')}>{count(real.pages)}</b>
                      <span>pages</span>
                    </div>
                    <div className={c('roc')}>
                      <Readout text={real.letter} />
                      <span>Technical SEO {real.score}</span>
                    </div>
                    <div>
                      <b className={c('tn')}>
                        {real.crawlersAllowed} of {real.crawlers}
                      </b>
                      <span>crawlers allowed</span>
                    </div>
                    <div>
                      <b className={c('tn')}>{real.fixesOpen}</b>
                      <span>{real.fixesOpen === 1 ? 'fix open' : 'fixes open'}</span>
                    </div>
                  </div>
                  <div className={c('rn')}>
                    <p>{HOME_COPY.real.note(real)}</p>
                  </div>
                </div>
              </div>
            </section>

            <section className={c('chap')} data-node="">
              <div className={c('wrap')}>
                <div className={c('hd')}>
                  <div>
                    <span className={c('pillk nosec')}>
                      <b>Pricing</b>
                    </span>
                    <h2>{HOME_COPY.pricing.h2}</h2>
                  </div>
                  <p>{HOME_COPY.pricing.sub(TRIAL_DAYS)}</p>
                </div>
                <div
                  className={c(plans.some((p) => p.buy) ? 'cards3 direct' : 'cards3')}
                  style={{ marginTop: '0' }}
                >
                  {plans.map((p) => (
                    <div
                      className={c(p.featured ? 'pc pro' : 'pc')}
                      key={p.name}
                      data-v2-plan={p.name}
                    >
                      <div className={c('pt')}>
                        <span className={c('nm')}>{p.name}</span>
                        <span className={c(p.featured ? 'pop' : 'mut micro')}>{p.tag}</span>
                      </div>
                      <div className={c('pp')}>
                        <span className={c('amt tn')}>{p.price}</span>
                        <span className={c('per')}>a month</span>
                      </div>
                      <div className={c('sitedots')}>
                        <span className={c('k2')}>Sites</span>
                        <span className={c('dr')} aria-hidden="true">
                          {Array.from({ length: p.sites }, (_, i) => (
                            <i key={i} />
                          ))}
                        </span>
                        <b className={c('tn')}>{p.sites}</b>
                      </div>
                      <p className={c('pd')}>{p.body}</p>
                      {p.action === null ? (
                        p.closedLabel === null ? null : (
                          <span
                            className={c('btn')}
                            aria-disabled="true"
                            style={{ opacity: '.6', cursor: 'default' }}
                          >
                            {p.closedLabel}
                          </span>
                        )
                      ) : (
                        <CtaLink
                          className={c(p.featured ? 'btn acc' : 'btn')}
                          href={p.action.href}
                          ctaId={`plan_${p.name.toLowerCase()}`}
                          location="home_plans"
                        >
                          {p.action.label}
                        </CtaLink>
                      )}
                      {p.buy ? (
                        <>
                          <CtaLink
                            className={c('btn outlined')}
                            href={p.buy.href}
                            ctaId={`buy_${p.name.toLowerCase()}`}
                            location="home_plans"
                          >
                            {p.buy.label}
                          </CtaLink>
                          <CtaLink
                            className={c('sec-link buyyear')}
                            href={p.buy.yearly.href}
                            ctaId={`buy_${p.name.toLowerCase()}_yearly`}
                            location="home_plans"
                          >
                            {p.buy.yearly.label}
                          </CtaLink>
                          <p className={c('buynote')}>{p.buy.note}</p>
                        </>
                      ) : null}
                      <ul className={c('lim')}>
                        {p.lines.map((l) => (
                          <li key={l.text}>
                            <LimitLine text={l.text} />
                            {l.soon ? (
                              <>
                                {' '}
                                <Coming label={mark} />
                              </>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
                <p className={c('micro mut')} style={{ marginTop: '16px', textAlign: 'center' }}>
                  <CtaLink
                    className={c('sec-link')}
                    href="/pricing"
                    ctaId="compare_plans"
                    location="home_plans"
                  >
                    {HOME_COPY.pricing.compare}
                  </CtaLink>
                </p>
              </div>
            </section>

            <section className={c('close2')} data-node="">
              <div className={c('wrap')}>
                <ClosingGrades
                  c={c}
                  host={story.domain}
                  yours={
                    <>
                      Yours · <span data-h="yourdom">yourdomain.com</span>
                    </>
                  }
                  grades={closingGrades}
                  readout={(text) => <Readout text={text} />}
                />
                <h2>{HOME_COPY.close.h2}</h2>
                <p className={c('lead')} style={{ margin: '14px auto 0' }}>
                  {HOME_COPY.formNote}.
                </p>
                <AuditForm
                  fieldId="url2"
                  primary
                  start={start}
                  className={c('form heroform')}
                  inputClassName={c('fstack')}
                  buttonClassName={c('btn acc')}
                />
              </div>
            </section>
          </div>
        </main>
      </PageShell>
      <HomeMotion
        story={{
          pages: story.pages,
          links: story.links,
          seconds: story.seconds,
          clock: story.clock,
          crawlSteps: story.crawlSteps,
          seo: story.seo,
        }}
      />
    </div>
  );
}

/** "**5** sites · up to 2,000 pages": the leading figure or word set bold, as the design sets it. */
function LimitLine({ text }: { text: string }) {
  const m = /^([\d,]+|monthly|weekly|every)( .*)$/.exec(text);
  if (!m) return <>{text}</>;
  return (
    <>
      <b>{m[1]}</b>
      {m[2]}
    </>
  );
}
