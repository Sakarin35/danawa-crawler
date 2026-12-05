/**
 * Portable crawler normalization entrypoint.
 * The source lives inside the danawa-crawler Git repository, not in a sibling PC path.
 * Keep Firestore upsert protections in firebase-utils.ts / safe-upsert-core.ts.
 */
import type { Prepare } from './safe-upsert-core'
import { prepareCrawledPartUpdate } from './catalog-normalization/crawler-normalization-pipeline'

export function prepareFromLocalCatalog(): Prepare {
  return prepareCrawledPartUpdate as Prepare
}

/** Backward-compatible name for existing firebase-utils imports. No app directory lookup. */
export const prepareFromComputerzone = prepareFromLocalCatalog
