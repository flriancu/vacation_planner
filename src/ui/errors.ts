import {
  AuthExpiredError,
  DocumentMissingError,
  DocumentRemovedError,
  DriveError,
  FileGoneError,
  OtherOwnerError,
  PickerLoadError,
  SaveConflictError,
  UnsupportedDocumentError,
} from 'drive-doc-sync';
import type { MessageKey } from '../i18n';

/** What went wrong, in the user's words (the technical text goes under "Technical details"). */
export function errorMessage(e: unknown): MessageKey {
  if (e instanceof AuthExpiredError) return 'err.auth';
  if (e instanceof PickerLoadError) return 'err.picker';
  if (e instanceof DocumentRemovedError) return 'err.removed';
  if (e instanceof DocumentMissingError) return 'err.missingCopy';
  if (e instanceof FileGoneError) return e.reason === 'trashed' ? 'err.removed' : 'err.missing';
  if (e instanceof OtherOwnerError) return 'err.owner';
  if (e instanceof UnsupportedDocumentError) {
    // UnsupportedPlanError's reasons, plus `json` and `tooBig` from drive-doc-sync.
    const keys: Record<string, MessageKey> = { json: 'err.json', notPlan: 'err.notPlan', version: 'err.version', tooBig: 'err.fileTooBig' };
    return keys[e.reason] ?? 'err.notPlan';
  }
  if (e instanceof SaveConflictError) return 'err.conflict';
  if (e instanceof DriveError) {
    if (e.status === 0) return 'err.network';
    if (e.rateLimited) return 'err.google';
    if (e.status === 403) return 'err.forbidden';
    if (e.status === 413) return 'err.tooBig';
    if (e.status === 404) return 'err.missing';
    return 'err.google';
  }
  return 'err.generic';
}

export function errorDetail(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
