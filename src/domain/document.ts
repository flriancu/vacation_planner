import type { DocumentModel } from 'drive-doc-sync';
import { absorb } from './absorb';
import { hasLocalWins, merge } from './merge';
import { migrate, skippedCount, toFile } from './migrate';
import { live, type PlanDoc } from './schema';

/** What drive-doc-sync tells the user once a plan is open, besides "the demo's blocks were added". */
export type PlanNotice = 'skipped' | 'floating';

/** The plan as drive-doc-sync sees it: how it is read, written, merged and counted. Pure. */
export const planModel: DocumentModel<PlanDoc, PlanNotice> = {
  read: (raw) => migrate(raw),
  write: toFile,
  merge,
  hasLocalWins,
  absorb,
  owner: (doc) => doc.owner.googleSub,
  replaces: (doc) => doc.settings.replaces ?? [],
  withReplaces: (doc, fileIds) => ({ ...doc, settings: { ...doc.settings, replaces: [...fileIds] } }),
  // What a device copy or the demo holds that is worth keeping: my blocks.
  contentCount: (doc) => live(doc.blocks).length,
  // What is drawn from a followed plan: its live records (deletions cost nothing).
  size: (doc) => live(doc.blocks).length + live(doc.people).length + live(doc.leaveTypes).length + live(doc.following).length,
  // Old floating days were turned into annual leave on loading: save that once, so the file no
  // longer holds them and the notice doesn't come back on every open.
  needsResave: (opened) => (opened.converted ?? 0) > 0,
  openNotices: (opened, current) => {
    const notices: { kind: PlanNotice; count: number }[] = [];
    if (opened.converted) notices.push({ kind: 'floating', count: opened.converted });
    const skipped = skippedCount(current);
    if (skipped) notices.push({ kind: 'skipped', count: skipped });
    return notices;
  },
};
