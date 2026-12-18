import {
  RouteSkeleton,
  type SkeletonShape,
} from '../../../../components/v2/screens/support/RouteSkeleton';

/**
 * A signed-in segment's loading state (U-1), as its `loading.tsx` draws it: one preview per shape of
 * the shared skeleton, so the visual harness has a baseline of each at 390 and 1280 px, light and
 * dark. The label is the one its segments' `loading.tsx` passes.
 */
export function LoadingPreview({ shape, label }: { shape: SkeletonShape; label: string }) {
  return <RouteSkeleton shape={shape} label={label} />;
}
