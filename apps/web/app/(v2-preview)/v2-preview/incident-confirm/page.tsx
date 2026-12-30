import { IncidentConfirm } from '../../../../components/v2/screens/alerts/IncidentConfirm';
import { PreviewFrame, PreviewSection } from '../_preview/PreviewFrame';
import { previewOnly } from '../_preview/guard';

/** A sample's id: the preview is inert, and no incident has it. */
const SAMPLE = '00000000-0000-4000-8000-000000000000';

export default function IncidentConfirmPreview() {
  previewOnly();
  return (
    <PreviewFrame title="IncidentConfirm">
      <PreviewSection title="From the email's “I’m on it”">
        <IncidentConfirm incidentId={SAMPLE} action="acknowledge" />
      </PreviewSection>
      <PreviewSection title="From the email's “This is intended”">
        <IncidentConfirm incidentId={SAMPLE} action="accept" />
      </PreviewSection>
    </PreviewFrame>
  );
}
