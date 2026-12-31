import { Fragment, type ReactNode } from 'react';
import type { PlanAction, PlanView, PricingView } from '@/lib/v2/view/pricing';
import type { TaggedView } from '@/lib/v2/view/agencies';
import { PRICING_COPY } from '@/lib/v2/copy/pricing';
import { CtaLink } from '../../../analytics/CtaLink';
import { PageShell } from '../../PageShell';
import { HeaderSlot } from '../../HeaderSlot';
import { checksPublicEnabled } from '../../../../lib/auth/flags';
import { VisuallyHidden } from '../../VisuallyHidden';
import { MARKETING_NAV } from '../../footer-links';
import { ScrollRegion } from '../../ScrollRegion';
import { Capability, ComingMark } from '../agencies/Capability';
import { AuditForm, START_THE_AUDIT } from '../home/AuditForm';
import { AgencyPlusForm, type ContactState } from './AgencyPlusForm';
import { IntervalSwap } from './IntervalSwap';
import { PricingMotion } from './PricingMotion';
import s from './Pricing.module.css';

export const AGENCY_PLUS_ANCHOR = 'agency-plus';
const COMPARE_ANCHOR = 'compare';

/** The design's class names, through the module. A name with no rule adds nothing. */
const c = (names: string) =>
  names
    .split(' ')
    .map((n) => s[n])
    .filter(Boolean)
    .join(' ');

/** Tagged sentences, a space between them, each with its "coming" mark when it needs one. */
function Sentences({ items, coming }: { items: TaggedView[]; coming: string }) {
  return (
    <>
      {items.map((t, i) => (
        <Fragment key={t.text}>
          {i > 0 ? ' ' : null}
          <Capability item={t} comingLabel={coming} />
        </Fragment>
      ))}
    </>
  );
}

/**
 * A plan's button, as `pricingView` decided it: a link, a form that posts to a billing route, the
 * plan the account is on, a plan not on sale yet (dimmed and disabled), or a sentence where a button
 * would be. `small` is the feature table's, which repeats the cards' buttons; its Pro button keeps
 * the accent, as pricing-hifi.html's last table row draws it (note 111). `outlined` is the direct
 * purchase's, beside the trial: a control-coloured edge and no fill.
 */
function PlanAct({
  action,
  small = false,
  outlined = false,
  noted = false,
  ctaId,
}: {
  action: PlanAction;
  small?: boolean;
  outlined?: boolean;
  /** The card writes one line under both its buttons, so this one's own is left out. */
  noted?: boolean;
  /** What a link's `cta_clicked` names it: `plan_pro` (A-2), or `buy_pro` for the direct purchase. */
  ctaId: string;
}) {
  if (action.kind === 'note') return <p className={c('pn')}>{action.note}</p>;
  const primary = (action.kind === 'link' || action.kind === 'form') && action.primary;
  const cls = c(
    `btn ${small ? 'sm' : ''} ${primary ? 'acc' : ''} ${outlined ? 'outlined' : ''} ${action.kind === 'waiting' ? 'off' : ''}`,
  );
  const button =
    action.kind === 'link' ? (
      <CtaLink
        className={cls}
        href={action.href}
        data-v2-primary={primary ? '' : undefined}
        ctaId={ctaId}
        location="pricing"
      >
        {action.label}
      </CtaLink>
    ) : action.kind === 'form' ? (
      <form method="post" action={action.action}>
        {Object.entries(action.fields).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <button type="submit" className={cls} data-v2-primary={primary ? '' : undefined}>
          {action.label}
        </button>
      </form>
    ) : (
      <span className={cls} aria-disabled="true">
        {action.label}
      </span>
    );
  return (
    <>
      {button}
      {small || noted ? null : <p className={c('pn')}>{action.note}</p>}
    </>
  );
}

function PlanCard({ plan, coming }: { plan: PlanView; coming: string }) {
  return (
    <div
      className={c(`pc ${plan.tier === 'pro' ? 'pro' : ''}`)}
      role="group"
      aria-labelledby={`plan-${plan.tier}`}
      // A tab stop of its own before its button, as in the approved file (note 097), with its focus ring.
      tabIndex={0}
    >
      <div className={c('pt')}>
        <h2 className={c('nm')} id={`plan-${plan.tier}`}>
          {plan.name}
        </h2>
        <span className={c(plan.tier === 'pro' ? 'pop' : 'mut micro')}>{plan.tag}</span>
      </div>
      <div className={c('pp')}>
        <span className={c('amt tn')} data-v2-bill="price">
          {plan.price}
        </span>
        <span className={c('per')} data-v2-bill="per">
          {plan.per}
        </span>
        {plan.saved ? (
          <span className={c('saved')} data-v2-bill="saved">
            {plan.saved}
          </span>
        ) : null}
      </div>
      <p className={c('who')}>{plan.who}</p>
      <div className={c('sitedots')}>
        <span className={c('k2')}>{PRICING_COPY.sites}</span>
        <span className={c('dr')} aria-hidden="true">
          {Array.from({ length: plan.sites }, (_, i) => (
            <i key={i} />
          ))}
        </span>
        <b className={c('tn')}>{plan.sites}</b>
      </div>
      <Capability as="p" className={c('pd')} item={plan.description} comingLabel={coming} />
      <PlanAct action={plan.action} noted={plan.note !== null} ctaId={`plan_${plan.tier}`} />
      {plan.buy ? (
        <PlanAct action={plan.buy} outlined noted={plan.note !== null} ctaId={`buy_${plan.tier}`} />
      ) : null}
      {plan.note ? <p className={c('pn')}>{plan.note}</p> : null}
      <ul className={c('lim')}>
        {plan.rows.map((row) => (
          <li key={row.label} data-capability={row.capabilities.join(' ')}>
            <b>{row.label}</b> {row.text}
            {row.coming ? (
              <>
                {' '}
                <ComingMark label={coming} />
              </>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A feature table cell: the phrase, "included", or a dash; marked when its row is coming. */
function Cell({
  value,
  coming,
  label,
}: {
  value: string | true | null;
  coming: boolean;
  label: string;
}): ReactNode {
  if (value === null) {
    return (
      <>
        <span aria-hidden="true">—</span>
        <VisuallyHidden>Not included</VisuallyHidden>
      </>
    );
  }
  return (
    <>
      {value === true ? (
        <>
          {/* Drawn, not a glyph: a lone ✓ is text axe cannot judge for contrast. */}
          <svg className={c('ck')} width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <path d="M2.5 7.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.8" />
          </svg>
          <VisuallyHidden>Included</VisuallyHidden>
        </>
      ) : (
        value
      )}
      {coming ? (
        <>
          {' '}
          <ComingMark label={label} />
        </>
      ) : null}
    </>
  );
}

/**
 * Final-Pricing as approved on 7 Dec (note 057): the three plans on the chosen interval, Agency Plus
 * with its request form, what every plan includes, the feature table, what happens when the trial
 * ends, why the first audit is free, the questions, and a closing audit form. Every sentence and
 * number comes from `pricingView`; `contact` fixes the request form's state for previews.
 */
/** The page under the header, for one interval: what the Monthly / Yearly switch swaps. */
function PricingBody({ view, contact }: { view: PricingView; contact?: ContactState }) {
  const coming = view.comingLabel;
  const tiers = view.plans.map((p) => p.tier);
  return (
    <>
      <div className={c('wrap prh')}>
        <h1>{view.h1}</h1>
        <p className={c('sub')}>
          <Sentences items={view.lead} coming={coming} />
        </p>
        <nav className={c('bill')} aria-label="Billing interval">
          {view.intervals.map((i) => (
            <a
              key={i.interval}
              href={i.href}
              className={c(i.current ? 'on' : '')}
              aria-current={i.current ? 'page' : undefined}
              data-v2-interval={i.interval}
            >
              {i.label}
              {i.interval === 'year' ? <span className={c('save')}>{view.saveTag}</span> : null}
            </a>
          ))}
        </nav>
      </div>

      <div className={c('wrap')}>
        <section className={c('cards3')} aria-label="Plans">
          {view.plans.map((plan) => (
            <PlanCard key={plan.tier} plan={plan} coming={coming} />
          ))}
        </section>
        {view.cancel ? (
          <div className={c('cancelnote mut')}>
            <p>
              {view.cancel.text} <a href={view.cancel.href}>{view.cancel.link}</a>
            </p>
            <a href={`#${COMPARE_ANCHOR}`}>{view.cancel.compare}</a>
          </div>
        ) : (
          <p className={c('yearnote micro mut')}>
            <Sentences items={view.annual} coming={coming} />
          </p>
        )}

        <div className={c('plus')}>
          <div>
            <span className={c('nm')}>{view.agencyPlus.name}</span>
            <span className={c('fg2')}>
              <Capability item={view.agencyPlus.limits} comingLabel={coming} />
              {' · '}
              {view.agencyPlus.price}
            </span>
          </div>
          <a className={c('btn sm')} href={`#${AGENCY_PLUS_ANCHOR}`}>
            {view.agencyPlus.link}
          </a>
        </div>
        <section
          id={AGENCY_PLUS_ANCHOR}
          className={c(contact ? 'req on' : 'req')}
          aria-labelledby="req-title"
        >
          <div>
            <h2 className={c('reqt')} id="req-title">
              {view.agencyPlus.formTitle}
            </h2>
            {view.agencyPlus.form ? (
              <Capability
                as="p"
                className={c('micro mut')}
                item={view.agencyPlus.reply}
                comingLabel={coming}
              />
            ) : null}
          </div>
          {view.agencyPlus.form ? (
            <AgencyPlusForm initial={contact} />
          ) : (
            <p className={c('fg2')}>
              {view.agencyPlus.inbox.before}{' '}
              <a href={`mailto:${view.agencyPlus.inbox.address}`}>
                {view.agencyPlus.inbox.address}
              </a>{' '}
              {view.agencyPlus.inbox.after}
            </p>
          )}
        </section>
      </div>

      <section className={c('every')} aria-labelledby="every-title">
        <div className={c('wrap')}>
          <div className={c('evk')}>
            <h2 className={c('tag cm')} id="every-title">
              {view.included.title}
            </h2>
          </div>
          <div className={c('evg')}>
            {view.included.items.map((item) => (
              // The title names what the text does, so it sits inside what carries the tags.
              <div key={item.title} data-capability={item.text.capabilities.join(' ')}>
                <b>{item.title}</b>
                <Capability as="p" item={item.text} comingLabel={coming} />
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className={c('cmpw')} id={view.cancel ? COMPARE_ANCHOR : undefined}>
        <div className={c('wrap')}>
          <h2>{view.compare.title}</h2>
          <p className={c('lead')}>{view.compare.lead}</p>
          <ScrollRegion className={c('tscroll')} label={view.compare.title}>
            <table className={c('ptab mat')}>
              <caption className={c('vh')}>{view.compare.title}</caption>
              <thead>
                <tr>
                  <th scope="col">
                    <VisuallyHidden>{PRICING_COPY.compare.feature}</VisuallyHidden>
                  </th>
                  {view.plans.map((p) => (
                    <th key={p.tier} scope="col" className={c(p.tier === 'pro' ? 'pro' : '')}>
                      {p.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {view.compare.groups.map((g) => (
                  <Fragment key={g.name}>
                    <tr className={c('grp')}>
                      <td colSpan={tiers.length + 1}>{g.name}</td>
                    </tr>
                    {g.rows.map((r) => (
                      <tr key={r.label.text} data-capability={r.label.capabilities.join(' ')}>
                        <th scope="row">{r.label.text}</th>
                        {tiers.map((t) => (
                          <td
                            key={t}
                            className={c(
                              `${t === 'pro' ? 'pro' : ''} ${r.cells[t] === null ? 'no' : t === 'pro' ? 'y' : ''}`,
                            )}
                          >
                            <Cell value={r.cells[t]} coming={r.label.coming} label={coming} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </Fragment>
                ))}
                <tr className={c('acts')}>
                  <td />
                  {view.plans.map((p) => (
                    <td key={p.tier} className={c(p.tier === 'pro' ? 'pro' : '')}>
                      <PlanAct action={p.action} small ctaId={`plan_${p.tier}`} />
                      {p.buy ? (
                        <div className={c('buy')}>
                          <PlanAct action={p.buy} small outlined ctaId={`buy_${p.tier}`} />
                        </div>
                      ) : null}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </ScrollRegion>
        </div>
      </section>

      <section className={c('ends')}>
        <div className={c('wrap grid2')}>
          <div>
            <h2>{view.after.title}</h2>
            <p className={c('lead')}>
              <Sentences items={view.after.lead} coming={coming} />
            </p>
          </div>
          <dl className={c('panel')}>
            {view.after.rows.map(([what, happens]) => (
              <div key={what} className={c('er')}>
                <dt>{what}</dt>
                <dd>
                  <Capability item={happens} comingLabel={coming} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section>
        <div className={c('wrap grid2')}>
          <div>
            <h2>{view.why.title}</h2>
            <p className={c('lead')}>
              <Sentences items={view.why.text} coming={coming} />
            </p>
          </div>
          <div className={c('faq')}>
            <h2 className={c('vh')}>{view.faq.title}</h2>
            {view.faq.items.map((item, i) => (
              <details key={item.q} open={i === 0}>
                <summary>{item.q}</summary>
                {item.link ? (
                  <p>
                    <Capability item={item.a} comingLabel={coming} />{' '}
                    <a href={item.link.href}>{item.link.text}</a>
                  </p>
                ) : (
                  <Capability as="p" item={item.a} comingLabel={coming} />
                )}
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className={c('final')}>
        <div className={c('wrap')}>
          <h2>{view.close.title}</h2>
          <p className={c('lead')}>{view.close.lead}</p>
          <AuditForm
            fieldId="pricing-url"
            label={START_THE_AUDIT}
            primary
            start={view.startsAudit}
            className={c('form')}
            inputClassName={c('fstack')}
            buttonClassName={c('btn acc')}
          />
        </div>
      </section>
    </>
  );
}

export function PricingScreen({
  view,
  other,
  contact,
}: {
  view: PricingView;
  /** The same page on the other interval, so the switch can swap in place (IntervalSwap). */
  other?: PricingView;
  contact?: ContactState;
}) {
  const byInterval = (i: 'month' | 'year') => (view.interval === i ? view : (other ?? view));
  return (
    <div className={c(view.cancel ? 'm2 direct' : 'm2')} data-v2-pricing="">
      <PricingMotion card={s.pc ?? ''} lit={s.lit ?? ''} rm={s.rm ?? ''} />
      <PageShell
        nav={MARKETING_NAV}
        footerLineMark={view.footerComing ? <ComingMark label={view.footerComing} /> : null}
        actions={<HeaderSlot signedIn={view.signedIn} settings={checksPublicEnabled()} />}
      >
        <main>
          {other ? (
            <IntervalSwap
              initial={view.interval}
              month={<PricingBody view={byInterval('month')} contact={contact} />}
              year={<PricingBody view={byInterval('year')} contact={contact} />}
              fading={s.swapping ?? ''}
              className={s.swap}
            />
          ) : (
            <PricingBody view={view} contact={contact} />
          )}
        </main>
      </PageShell>
    </div>
  );
}
