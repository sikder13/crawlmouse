import { FixScreen } from '../../../../../components/v2/screens/fix/FixScreen';
import { previewOnly } from '../../_preview/guard';
import { fixCardState, fixCardsPreview } from '../../_preview/fix-cards';

type FixCardsSearchParams = Promise<{ state?: string | string[] }>;

async function FixCards({ searchParams }: { searchParams: FixCardsSearchParams }) {
  const { data, ticket, proof } = fixCardsPreview(fixCardState((await searchParams).state));
  return <FixScreen data={data} ticket={ticket} proof={proof} />;
}

/**
 * The kept fix page's mounted cards, `?state=open|resolved|reopened|locked`, `resolved` when none
 * is named (_preview/fix-cards.ts).
 */
export default function FixCardsPreview(props: { searchParams: FixCardsSearchParams }) {
  // The guard runs first, before anything is read from the request.
  previewOnly();
  return <FixCards searchParams={props.searchParams} />;
}
