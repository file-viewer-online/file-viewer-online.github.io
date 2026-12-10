const LEGACY_DB_NAME = 'fvo-db';
const LEGACY_ACTIVE_TAB_KEY = 'fvo-active-tab-v1';

/**
 * Purge any previously persisted session storage so user files never remain on disk
 * after refreshing or closing the browser. Preserves theme preference (`fvo-theme`).
 */
export function purgeLegacySessionStorage(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(LEGACY_ACTIVE_TAB_KEY);
    }
  } catch {
    // Ignore storage restrictions
  }

  try {
    if (typeof indexedDB !== 'undefined') {
      indexedDB.deleteDatabase(LEGACY_DB_NAME);
    }
  } catch {
    // Ignore private-mode IndexedDB errors
  }
}
