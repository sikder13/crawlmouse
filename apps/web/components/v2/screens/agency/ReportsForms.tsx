'use client';

import { Button } from '../../Button';
import { Field } from '../../Field';
import { Select } from '../../Select';
import { CLIENT_REPORTS_COPY } from '../../../../lib/v2/copy/client-reports';
import { NOTE_MAX } from '../../../../lib/v2/reports/client-report-options';
import type { ClientChangeView, ReportFormsView } from '../../../../lib/v2/view/agency-reports';
import { PostForm } from '../account/PostForm';
import styles from './AgencyScreen.module.css';

const F = CLIENT_REPORTS_COPY.form;

/** The client's name, its contact address and, where the reader's records hold it, its owning seat. */
export function ClientForm({ client }: { client: ClientChangeView['client'] }) {
  return (
    <PostForm action={client.action} method={client.method} className={styles.form}>
      <h3 className={styles.legend}>{F.clientLegend}</h3>
      <Field id="client-name" label={F.name} name="clientName" defaultValue={client.name} />
      <Field
        id="client-email"
        label={F.email}
        type="email"
        name="contactEmail"
        placeholder={F.emailPlaceholder}
        defaultValue={client.email}
        autoComplete="off"
        describedBy="client-email-hint"
      />
      <p id="client-email-hint" className={styles.hint}>
        {F.emailHint}
      </p>
      {client.seats ? (
        <Select
          id="client-seat"
          label={F.seat}
          name="ownerSeatId"
          options={client.seats}
          defaultValue={client.seat}
        />
      ) : null}
      <div>
        <Button type="submit">{F.saveClient}</Button>
      </div>
    </PostForm>
  );
}

/** S-531: the report's sections, its intro note, its cover page, and a name to keep them under. */
export function ReportOptionsForm({ options }: { options: ReportFormsView['options'] }) {
  return (
    <PostForm action={options.action} method={options.method} className={styles.form}>
      <h3 className={styles.legend}>{F.reportLegend}</h3>
      <div
        className={styles.stack}
        role="group"
        aria-label={F.reportLegend}
        aria-describedby="report-sections-hint"
      >
        {options.sections.map((s) => (
          <label key={s.name} className={styles.check}>
            <input type="checkbox" name={s.name} defaultChecked={s.shown} />
            <span>{s.label}</span>
          </label>
        ))}
      </div>
      <p id="report-sections-hint" className={styles.hint}>
        {F.sectionsHint}
      </p>
      <label className={styles.check}>
        <input type="checkbox" name="coverPage" defaultChecked={options.cover} />
        <span>{F.cover}</span>
      </label>
      <div className={`${styles.stack} ${styles.wide}`}>
        <label htmlFor="report-note" className={styles.label}>
          {F.note}
        </label>
        <textarea
          id="report-note"
          name="introNote"
          rows={5}
          maxLength={NOTE_MAX}
          className={styles.text}
          defaultValue={options.note}
          aria-describedby="report-note-hint"
        />
      </div>
      <p id="report-note-hint" className={styles.hint}>
        {F.noteHint}
      </p>
      <Field
        id="report-template-name"
        label={F.templateName}
        name="templateName"
        autoComplete="off"
        describedBy="report-template-name-hint"
      />
      <p id="report-template-name-hint" className={styles.hint}>
        {F.templateNameHint}
      </p>
      <div>
        <Button type="submit">{F.saveReport}</Button>
      </div>
    </PostForm>
  );
}

/** S-531: one of the account's templates, copied to this client. */
export function ReportTemplateForm({
  template,
}: {
  template: NonNullable<ReportFormsView['template']>;
}) {
  return (
    <PostForm action={template.action} method={template.method} className={styles.form}>
      <h3 className={styles.legend}>{F.templateLegend}</h3>
      <Select
        id="report-template"
        label={F.template}
        name="templateId"
        options={template.templates}
      />
      <p className={styles.hint}>{F.templateHint}</p>
      <div>
        <Button type="submit">{F.applyTemplate}</Button>
      </div>
    </PostForm>
  );
}

/** How often the report goes, on which weekday, at what time in which zone, and whether it goes unchanged. */
export function ScheduleForm({ schedule }: { schedule: ClientChangeView['schedule'] }) {
  return (
    <PostForm action={schedule.action} method={schedule.method} className={styles.form}>
      <h3 className={styles.legend}>{F.scheduleLegend}</h3>
      <Select
        id="schedule-cadence"
        label={F.cadence}
        name="cadence"
        options={schedule.cadences}
        defaultValue={schedule.cadence}
      />
      <Select
        id="schedule-weekday"
        label={F.weekday}
        name="isoWeekday"
        options={schedule.weekdays}
        defaultValue={schedule.weekday}
      />
      <div className={styles.stack}>
        <label htmlFor="schedule-time" className={styles.label}>
          {F.time}
        </label>
        <input
          id="schedule-time"
          type="time"
          name="timeLocal"
          className={styles.time}
          defaultValue={schedule.time}
          required
        />
      </div>
      <Select
        id="schedule-zone"
        label={F.zone}
        name="timezone"
        options={schedule.zones}
        defaultValue={schedule.zone}
      />
      <p className={styles.hint}>{F.zoneHint}</p>
      <label className={styles.check}>
        <input type="checkbox" name="sendWhenUnchanged" defaultChecked={schedule.unchanged} />
        <span>{F.unchanged}</span>
      </label>
      <div>
        <Button type="submit" variant={schedule.primary ? 'primary' : 'default'}>
          {F.saveSchedule}
        </Button>
      </div>
    </PostForm>
  );
}
