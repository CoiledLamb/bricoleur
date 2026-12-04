import { createBenchId } from 'brutalbench/bus';
import type { BoardDocument, SpecimenCard } from '../types';

const DB_NAME = 'bricoleur-board-v1';
const DB_VERSION = 1;
const BOARDS_STORE = 'boards';
const BLOBS_STORE = 'blobs';
const DEFAULT_BOARD_ID = 'default';

interface StoredBoardRecord {
  id: string;
  updatedAt: number;
  doc: BoardDocument;
}

export interface StoredLocalBlob {
  id: string;
  name: string;
  mimeType: string;
  blob: Blob;
  addedAt: number;
}

export interface PortableBoardFile {
  v: 2;
  format: 'bricoleur-board';
  exportedAt: number;
  doc: BoardDocument;
  blobs: Record<string, { name: string; mimeType: string; dataUrl: string }>;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
const memoryBlobs = new Map<string, StoredLocalBlob>();
const objectUrlCache = new Map<string, string>();

function openBoardDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(BOARDS_STORE)) {
          db.createObjectStore(BOARDS_STORE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(BLOBS_STORE)) {
          db.createObjectStore(BLOBS_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

function txPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveBoardDoc(doc: BoardDocument): Promise<boolean> {
  const db = await openBoardDb();
  if (!db) {
    try {
      window.localStorage.setItem('bricoleur-board-fallback', JSON.stringify(doc));
      return true;
    } catch {
      return false;
    }
  }

  try {
    const tx = db.transaction(BOARDS_STORE, 'readwrite');
    const rec: StoredBoardRecord = {
      id: DEFAULT_BOARD_ID,
      updatedAt: Date.now(),
      doc,
    };
    await txPromise(tx.objectStore(BOARDS_STORE).put(rec));
    return true;
  } catch {
    return false;
  }
}

export async function loadBoardDoc(): Promise<BoardDocument | null> {
  const db = await openBoardDb();
  if (db) {
    try {
      const tx = db.transaction(BOARDS_STORE, 'readonly');
      const rec = (await txPromise(tx.objectStore(BOARDS_STORE).get(DEFAULT_BOARD_ID))) as
        | StoredBoardRecord
        | undefined;
      if (rec?.doc && rec.doc.v === 2 && Array.isArray(rec.doc.items)) {
        return rec.doc;
      }
    } catch {
      // Fall through to localStorage fallback
    }
  }

  try {
    const raw = window.localStorage.getItem('bricoleur-board-fallback');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BoardDocument;
    if (parsed && parsed.v === 2 && Array.isArray(parsed.items)) return parsed;
  } catch {
    // Ignore parse errors
  }
  return null;
}

export async function putLocalBlob(
  blob: Blob,
  name: string,
  preferredId?: string
): Promise<StoredLocalBlob> {
  const rec: StoredLocalBlob = {
    id: preferredId ?? createBenchId('blob'),
    name,
    mimeType: blob.type || 'image/png',
    blob,
    addedAt: Date.now(),
  };

  memoryBlobs.set(rec.id, rec);
  const prevUrl = objectUrlCache.get(rec.id);
  if (prevUrl) URL.revokeObjectURL(prevUrl);
  objectUrlCache.set(rec.id, URL.createObjectURL(blob));

  const db = await openBoardDb();
  if (db) {
    try {
      const tx = db.transaction(BLOBS_STORE, 'readwrite');
      await txPromise(tx.objectStore(BLOBS_STORE).put(rec));
    } catch {
      // Non-fatal in private browsing
    }
  }

  return rec;
}

export async function getLocalBlob(blobId: string): Promise<StoredLocalBlob | null> {
  const cached = memoryBlobs.get(blobId);
  if (cached) return cached;

  const db = await openBoardDb();
  if (!db) return null;
  try {
    const tx = db.transaction(BLOBS_STORE, 'readonly');
    const rec = (await txPromise(tx.objectStore(BLOBS_STORE).get(blobId))) as
      | StoredLocalBlob
      | undefined;
    if (rec?.blob) {
      memoryBlobs.set(blobId, rec);
      return rec;
    }
  } catch {
    // Non-fatal
  }
  return null;
}

export async function resolveLocalBlobUrl(blobId: string): Promise<string | null> {
  const existing = objectUrlCache.get(blobId);
  if (existing) return existing;

  const rec = await getLocalBlob(blobId);
  if (!rec) return null;
  const url = URL.createObjectURL(rec.blob);
  objectUrlCache.set(blobId, url);
  return url;
}

export function getCachedBlobUrl(blobId: string): string | null {
  return objectUrlCache.get(blobId) ?? null;
}

export async function hydrateBoardBlobs(doc: BoardDocument): Promise<void> {
  const ids = new Set<string>();
  for (const item of doc.items) {
    if (item.kind === 'specimen' && (item.source.kind === 'blob' || item.source.kind === 'bench')) {
      ids.add(item.source.blobId);
    }
  }
  await Promise.all(Array.from(ids).map((id) => resolveLocalBlobUrl(id)));
}

export async function pruneUnusedBlobs(doc: BoardDocument): Promise<void> {
  const activeIds = new Set<string>();
  for (const item of doc.items) {
    if (item.kind === 'specimen' && (item.source.kind === 'blob' || item.source.kind === 'bench')) {
      activeIds.add(item.source.blobId);
    }
  }

  for (const [id, url] of Array.from(objectUrlCache.entries())) {
    if (!activeIds.has(id)) {
      URL.revokeObjectURL(url);
      objectUrlCache.delete(id);
      memoryBlobs.delete(id);
    }
  }

  const db = await openBoardDb();
  if (!db) return;
  try {
    const tx = db.transaction(BLOBS_STORE, 'readwrite');
    const store = tx.objectStore(BLOBS_STORE);
    const keys = (await txPromise(store.getAllKeys())) as string[];
    for (const k of keys) {
      if (!activeIds.has(k)) {
        store.delete(k);
      }
    }
  } catch {
    // Non-fatal cleanup
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function dataUrlToBlob(dataUrl: string, fallbackMime = 'image/png'): Promise<Blob> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  if (blob.type) return blob;
  return new Blob([blob], { type: fallbackMime });
}

export async function serializeBoardToPortableJson(doc: BoardDocument): Promise<string> {
  const blobs: PortableBoardFile['blobs'] = {};
  const specimens = doc.items.filter((it): it is SpecimenCard => it.kind === 'specimen');

  for (const spec of specimens) {
    if (spec.source.kind === 'blob' || spec.source.kind === 'bench') {
      const id = spec.source.blobId;
      if (blobs[id]) continue;
      const rec = await getLocalBlob(id);
      if (rec) {
        try {
          const dataUrl = await blobToDataUrl(rec.blob);
          blobs[id] = {
            name: rec.name,
            mimeType: rec.mimeType,
            dataUrl,
          };
        } catch {
          // Skip unreadable blob
        }
      }
    }
  }

  const payload: PortableBoardFile = {
    v: 2,
    format: 'bricoleur-board',
    exportedAt: Date.now(),
    doc,
    blobs,
  };
  return JSON.stringify(payload, null, 2);
}

export async function parseAndHydratePortableBoard(jsonText: string): Promise<BoardDocument> {
  const parsed = JSON.parse(jsonText) as Partial<PortableBoardFile> & Partial<BoardDocument>;

  if (parsed.format === 'bricoleur-board' && parsed.doc && parsed.doc.v === 2) {
    if (parsed.blobs && typeof parsed.blobs === 'object') {
      for (const [id, entry] of Object.entries(parsed.blobs)) {
        if (!entry?.dataUrl) continue;
        try {
          const blob = await dataUrlToBlob(entry.dataUrl, entry.mimeType || 'image/png');
          await putLocalBlob(blob, entry.name || 'Imported Plate', id);
        } catch {
          // Skip malformed embedded blob
        }
      }
    }
    return parsed.doc;
  }

  if (parsed.v === 2 && Array.isArray(parsed.items)) {
    return parsed as BoardDocument;
  }

  throw new Error('Unsupported .bricoleur.json format');
}
