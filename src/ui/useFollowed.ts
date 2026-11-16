import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { FollowedDocuments, type FollowedDocument, type Storage } from 'drive-doc-sync';
import { planModel } from '../domain/document';
import type { PlanDoc } from '../domain/schema';

/**
 * A plan with more records than this is not drawn: real plans have a few hundred, and a
 * larger one (a broken or hostile file) would make every redraw of my calendar slow.
 */
export const MAX_FOLLOWED_RECORDS = 2000;

export type FollowedPlan = FollowedDocument<PlanDoc>;

const NONE: readonly FollowedPlan[] = [];

/**
 * The plans I follow (PPL-3), loaded read-only from `storage` and kept current: reloaded when
 * the page comes back into view, retried when the browser comes back online. Only signed in:
 * the demo follows nobody. Only the plans the calendar draws are loaded, so a long list of
 * hidden people costs nothing.
 */
export function useFollowed(
  storage: Storage<PlanDoc>,
  calendarIds: readonly string[],
): { plans: readonly FollowedPlan[]; refresh: () => void } {
  const plans = useMemo(
    () => (storage.kind === 'drive' ? new FollowedDocuments(storage, planModel, MAX_FOLLOWED_RECORDS) : null),
    [storage],
  );
  const key = JSON.stringify(calendarIds);
  const snapshot = useSyncExternalStore(plans?.subscribe ?? noSubscribe, plans?.getSnapshot ?? noSnapshot);

  useEffect(() => {
    void plans?.set(JSON.parse(key) as string[]);
  }, [plans, key]);

  useEffect(() => {
    if (!plans) return;
    const onVisible = () => document.visibilityState === 'visible' && void plans.refresh();
    const onOnline = () => void plans.refresh();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
      plans.dispose();
    };
  }, [plans]);

  return { plans: snapshot, refresh: () => void plans?.refresh() };
}

const noSubscribe = () => () => {};
const noSnapshot = () => NONE;
