import type { OpenFileTab } from '../types';
import { VALID_FILE_KINDS } from './fileDetect';

const DB_NAME = 'fvo-db';
const STORE_NAME = 'session';
const SESSION_KEY = 'workspace-v1';
const ACTIVE_TAB_KEY = 'fvo-active-tab-v1';

const MAX_SINGLE_TAB_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;

export interface PersistedSession {
  tabs: OpenFileTab[];
  activeTabId: string | null;
}

export function saveActiveTabId(activeTabId: string | null): void {
  try {
    if (activeTabId) {
      localStorage.setItem(ACTIVE_TAB_KEY, activeTabId);
    } else {
      localStorage.removeItem(ACTIVE_TAB_KEY);
    }
  } catch {
    // Ignore storage restrictions
  }
}

function loadSavedActiveTabId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_TAB_KEY);
  } catch {
    return null;
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function loadPersistedSession(): Promise<PersistedSession | null> {
  try {
    const db = await openDb();
    return await new Promise<PersistedSession | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(SESSION_KEY);
      req.onsuccess = () => {
        const val = req.result as PersistedSession | undefined;
        db.close();
        if (!val || !Array.isArray(val.tabs)) {
          resolve(null);
          return;
        }
        const validTabs = val.tabs.filter(
          (t) =>
            t &&
            typeof t.id === 'string' &&
            typeof t.kind === 'string' &&
            VALID_FILE_KINDS.has(t.kind) &&
            (t.buffer instanceof ArrayBuffer || t.blob instanceof Blob)
        );
        const preferredActive = loadSavedActiveTabId() ?? val.activeTabId;
        resolve({
          tabs: validTabs,
          activeTabId:
            preferredActive && validTabs.some((t) => t.id === preferredActive)
              ? preferredActive
              : validTabs[0]?.id ?? null,
        });
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  } catch {
    return null;
  }
}

let saveTimer: number | null = null;
let saveIdleId: number | null = null;

export function savePersistedSession(tabs: OpenFileTab[], activeTabId: string | null): void {
  saveActiveTabId(activeTabId);
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (saveIdleId !== null && typeof window.cancelIdleCallback === 'function') {
    window.cancelIdleCallback(saveIdleId);
    saveIdleId = null;
  }

  const run = () => {
    saveTimer = null;
    saveIdleId = null;
    void writeSessionNow(tabs, activeTabId);
  };

  if (typeof window.requestIdleCallback === 'function') {
    saveIdleId = window.requestIdleCallback(run, { timeout: 2000 });
  } else {
    saveTimer = window.setTimeout(run, 800);
  }
}

async function writeSessionNow(tabs: OpenFileTab[], activeTabId: string | null): Promise<void> {
  try {
    const persistable: OpenFileTab[] = [];
    let totalBytes = 0;

    for (const tab of tabs) {
      const byteSize = Math.max(tab.size, tab.buffer.byteLength, tab.blob?.size ?? 0);
      if (byteSize > MAX_SINGLE_TAB_BYTES) continue;
      if (totalBytes + byteSize > MAX_TOTAL_BYTES) continue;
      persistable.push(tab);
      totalBytes += byteSize;
    }

    const payload: PersistedSession = {
      tabs: persistable,
      activeTabId:
        activeTabId && persistable.some((t) => t.id === activeTabId)
          ? activeTabId
          : persistable[0]?.id ?? null,
    };

    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(payload, SESSION_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore storage quota or private-mode IndexedDB errors
  }
}

export async function clearPersistedSession(): Promise<void> {
  saveActiveTabId(null);
  try {
    if (saveTimer !== null) {
      window.clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (saveIdleId !== null && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(saveIdleId);
      saveIdleId = null;
    }
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(SESSION_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore errors
  }
}
