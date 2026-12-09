import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { PageShell } from '../../PageShell';
import { Table } from '../../Table';
import { LOG_IN, MARKETING_NAV } from '../../footer-links';
import type { CheckPageView } from '../../../../lib/v2/view/check-pages';
import { AuditForm } from '../home/AuditForm';
import layout from '../../layout.module.css';
import home from '../home/HomeScreen.module.css';
import check from './CheckPageScreen.module.css';

/**
 * A `/check` page (CC-29 D8), drawn to D2's v2-tools.html: the question as the h1, its line, the
 * home's audit form (the one orange element) and the limits line, left-aligned at reading width;
 * the explanation with the crawler table in a card; and the closing card with the form again,
 * neutral. The form is the home's `AuditForm`, unchanged; `CheckPageScreen.module.css` sets the
 * page's sizes, and Home's own styles are not touched.
 */
export function CheckPageScreen({ data, start = false }: { data: CheckPageView; start?: boolean }) {
  return (
    <PageShell
      nav={MARKETING_NAV}
      actions={
        <Button variant="quiet" href={LOG_IN.href}>
          {LOG_IN.label}
        </Button>
      }
    >
      <main className={check.page}>
        <section className={layout.wrap}>
          <div className={check.top} data-v2-check-top="">
            <Heading level={1} size="xl">
              {data.h1}
            </Heading>
            <p className={check.line}>{data.sub}</p>
            <AuditForm
              fieldId="url"
              label={data.formLabel}
              primary
              start={start}
              className={check.form}
            />
            <p className={check.limits}>{data.heroNote}</p>
          </div>
        </section>

        <section className={`${layout.wrap} ${check.body}`} data-v2-check-body="">
          <Heading level={2} size="l">
            {data.heading}
          </Heading>
          {data.blocks.map((block) =>
            block.kind === 'paragraph' ? (
              <p key={block.text}>{block.text}</p>
            ) : (
              <Card key={block.label} className={`${home.tableCard} ${check.crawlerTable}`}>
                <Table
                  label={block.label}
                  columns={block.columns.map((header) => ({ header }))}
                  rows={block.rows}
                  rowHeader
                />
              </Card>
            ),
          )}
        </section>

        <section className={`${layout.wrap} ${check.end}`} data-v2-check-closing="">
          <Card tone="sunken" className={check.closingCard}>
            <Heading level={2} size="m">
              {data.closing}
            </Heading>
            <AuditForm fieldId="url2" primary={false} start={start} className={check.form} />
          </Card>
        </section>
      </main>
    </PageShell>
  );
}
