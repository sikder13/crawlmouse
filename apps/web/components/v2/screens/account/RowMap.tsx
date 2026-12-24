import type { RowMapView } from '../../../../lib/v2/view/open-map';
import { ActionControl } from './ActionControl';
import shared from './AccountScreen.module.css';

/** A site row's "Open link map" button, or why the site has no map yet. */
export function RowMap({ map }: { map: RowMapView }) {
  return (
    <span className={shared.rowMap} data-v2-addition="" data-v2-row-map="">
      {map.open ? (
        <ActionControl action={map.open} />
      ) : (
        <span className={shared.rowMapWhy}>{map.why}</span>
      )}
    </span>
  );
}
