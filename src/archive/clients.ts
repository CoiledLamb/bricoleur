import type { ArchivePlateResult } from '../types';

const RELAY_STORAGE_KEY = 'bricoleur-cors-relay-url';

export function getCorsRelayUrl(): string {
  try {
    return window.localStorage.getItem(RELAY_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setCorsRelayUrl(url: string): void {
  try {
    const clean = url.trim();
    if (!clean) window.localStorage.removeItem(RELAY_STORAGE_KEY);
    else window.localStorage.setItem(RELAY_STORAGE_KEY, clean);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Rewrites a URL through the user's optional zero-dependency Cloudflare Worker
 * relay when configured, or returns the original URL directly for CORS-safe hosts.
 */
export function resolveFetchableImageUrl(rawUrl: string, forceRelay = false): string {
  const relay = getCorsRelayUrl();
  if (!relay) return rawUrl;
  const isKnownCorsSafe =
    rawUrl.startsWith('data:') ||
    rawUrl.startsWith('blob:') ||
    rawUrl.includes('artic.edu/iiif/') ||
    rawUrl.includes('upload.wikimedia.org/') ||
    rawUrl.includes('api.nga.gov/iiif/');
  if (isKnownCorsSafe && !forceRelay) return rawUrl;
  const sep = relay.includes('?') ? '&' : '?';
  return `${relay}${sep}url=${encodeURIComponent(rawUrl)}`;
}

/**
 * Searches the Art Institute of Chicago Open Access API (CC0 public domain only)
 * with CORS-verified IIIF image URLs. Defaults toward Prints & Drawings when requested.
 */
export async function searchAicPublicDomain(
  query: string,
  opts?: { printsOnly?: boolean; limit?: number }
): Promise<ArchivePlateResult[]> {
  const limit = opts?.limit ?? 18;
  const q = query.trim() || 'engraving';
  const params = new URLSearchParams({
    q,
    limit: String(limit),
    fields: 'id,title,artist_title,date_display,image_id,is_public_domain,artwork_type_title',
  });
  params.set('query[term][is_public_domain]', 'true');
  if (opts?.printsOnly) {
    params.set('query[match][department_title]', 'Prints and Drawings');
  }

  const res = await fetch(`https://api.artic.edu/api/v1/artworks/search?${params.toString()}`);
  if (!res.ok) throw new Error(`AIC API error (${res.status})`);
  const json = (await res.json()) as {
    data?: Array<{
      id: number;
      title?: string;
      artist_title?: string;
      date_display?: string;
      image_id?: string | null;
      is_public_domain?: boolean;
    }>;
    config?: { iiif_url?: string };
  };

  const iiifBase = json.config?.iiif_url || 'https://www.artic.edu/iiif/2';
  const items = (json.data ?? []).filter((d) => d.image_id && d.is_public_domain !== false);

  return items.map((d) => ({
    id: `aic-${d.id}`,
    title: d.title || 'Untitled Plate',
    creator: d.artist_title || 'Unknown Artist',
    date: d.date_display || undefined,
    url: `${iiifBase}/${d.image_id}/full/1200,/0/default.jpg`,
    thumbUrl: `${iiifBase}/${d.image_id}/full/400,/0/default.jpg`,
    archiveUrl: `https://www.artic.edu/artworks/${d.id}`,
    provider: 'aic',
    license: 'CC0 Public Domain (AIC)',
  }));
}

/**
 * Searches Wikimedia Commons (`origin=*`) for historical engravings, woodcuts,
 * book illustrations, and diagrams. Serves directly from `upload.wikimedia.org` (CORS `*`).
 */
export async function searchWikimediaCommons(
  query: string,
  opts?: { illustrationBias?: boolean; limit?: number }
): Promise<ArchivePlateResult[]> {
  const limit = opts?.limit ?? 18;
  const baseQuery = query.trim() || 'woodcut diagram';
  const searchStr = opts?.illustrationBias
    ? `${baseQuery} (engraving OR woodcut OR illustration OR plate OR diagram) filetype:bitmap`
    : `${baseQuery} filetype:bitmap`;

  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    origin: '*',
    generator: 'search',
    gsrnamespace: '6',
    gsrsearch: searchStr,
    gsrlimit: String(limit),
    prop: 'imageinfo',
    iiprop: 'url|extmetadata|size|mime',
    iiurlwidth: '500',
  });

  const res = await fetch(`https://commons.wikimedia.org/w/api.php?${params.toString()}`);
  if (!res.ok) throw new Error(`Wikimedia API error (${res.status})`);
  const json = (await res.json()) as {
    query?: {
      pages?: Record<
        string,
        {
          pageid: number;
          title: string;
          imageinfo?: Array<{
            url?: string;
            thumburl?: string;
            descriptionurl?: string;
            mime?: string;
            width?: number;
            height?: number;
            extmetadata?: Record<string, { value?: string }>;
          }>;
        }
      >;
    };
  };

  const pages = Object.values(json.query?.pages ?? {});
  const results: ArchivePlateResult[] = [];

  for (const p of pages) {
    const info = p.imageinfo?.[0];
    if (!info?.url) continue;
    if (info.mime && !/^image\/(jpeg|png|webp|gif)/i.test(info.mime)) continue;
    const meta = info.extmetadata ?? {};
    const licenseRaw = stripHtml(meta.LicenseShortName?.value || meta.License?.value || 'Wikimedia');
    const creatorRaw = stripHtml(meta.Artist?.value || 'Archival Source').slice(0, 64);
    const titleClean = p.title.replace(/^File:/i, '').replace(/\.[^.]+$/, '').replace(/_/g, ' ');

    results.push({
      id: `wiki-${p.pageid}`,
      title: titleClean,
      creator: creatorRaw || 'Archival Source',
      date: stripHtml(meta.DateTimeOriginal?.value || '').slice(0, 24) || undefined,
      url: info.url,
      thumbUrl: info.thumburl || info.url,
      archiveUrl: info.descriptionurl,
      provider: 'wikimedia',
      license: licenseRaw || 'Public Domain / Open',
    });
  }

  return results;
}

function stripHtml(raw: string): string {
  return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

const loadedImageCache = new Map<string, Promise<HTMLImageElement>>();

/**
 * Loads an image with `crossOrigin = 'anonymous'` so canvas pixel reads (Ink Lift,
 * MIMEOGRAPHIST density maps, and PNG exports) never taint the canvas.
 */
export function loadCorsSafeImage(url: string): Promise<HTMLImageElement> {
  const fetchUrl = resolveFetchableImageUrl(url);
  const existing = loadedImageCache.get(fetchUrl);
  if (existing) return existing;

  const p = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    if (!fetchUrl.startsWith('blob:') && !fetchUrl.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = (err) => {
      loadedImageCache.delete(fetchUrl);
      reject(err);
    };
    img.src = fetchUrl;
  });

  if (loadedImageCache.size > 32) {
    const first = loadedImageCache.keys().next().value;
    if (first) loadedImageCache.delete(first);
  }
  loadedImageCache.set(fetchUrl, p);
  return p;
}
