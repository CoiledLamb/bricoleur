import type {
  ArchivePlateResult,
  ArchiveSearchPage,
  ForageCorpus,
  OrientationFilter,
} from '../types';

const RELAY_STORAGE_KEY = 'bricoleur-cors-relay-url';
const IA_BOOKS_CATEGORY = 'Files_from_Internet_Archive_Book_Images_Flickr_stream';

/**
 * Vintage archival vocabulary expansion so modern queries hit 17th–early-20th-century
 * book captions and museum catalog records without needing a backend CLIP server.
 */
const ARCHIVAL_SYNONYMS: Record<string, string> = {
  space: '(astronomy OR planetary OR comet OR nebula OR celestial OR solar)',
  cosmos: '(astronomy OR celestial OR constellation OR planetary OR zodiac)',
  galaxy: '(nebula OR astronomy OR constellation OR celestial)',
  monster: '(serpent OR dragon OR leviathan OR chimera OR hydra OR monster)',
  creature: '(serpent OR beast OR dragon OR quadruped OR animal)',
  beast: '(quadruped OR lion OR serpent OR dragon OR beast)',
  robot: '(automaton OR mechanism OR clockwork OR engine OR machine)',
  machine: '(engine OR mechanism OR apparatus OR locomotive OR dynamo OR machine)',
  mech: '(mechanism OR engine OR apparatus OR clockwork OR gear)',
  skeleton: '(skeleton OR skull OR anatomy OR osteology OR cranium)',
  skull: '(skull OR cranium OR skeleton OR anatomy)',
  bones: '(skeleton OR osteology OR skull OR anatomy)',
  ghost: '(apparition OR spectre OR demon OR witch OR occult)',
  occult: '(alchemy OR zodiac OR astrology OR cabala OR occult OR talisman)',
  magic: '(alchemy OR conjuring OR occult OR astrology OR illusion)',
  flower: '(botanical OR flora OR blossom OR herbarium OR flower)',
  plant: '(botanical OR flora OR fern OR foliage OR herbarium)',
  tree: '(arboretum OR botanical OR oak OR palm OR foliage OR tree)',
  building: '(architecture OR elevation OR facade OR cathedral OR monument)',
  city: '(metropolis OR skyline OR panorama OR architecture OR street)',
  tower: '(tower OR spire OR campanile OR lighthouse OR monument)',
  bug: '(entomology OR beetle OR moth OR butterfly OR insect)',
  insect: '(entomology OR beetle OR moth OR butterfly OR arachnid)',
  fish: '(ichthyology OR whale OR fish OR nautilus OR coral OR octopus)',
  ocean: '(maritime OR nautical OR whale OR ship OR wave OR coral)',
  sea: '(maritime OR nautical OR vessel OR serpent OR coral OR shell)',
  bird: '(ornithology OR eagle OR owl OR raven OR crow OR plumage)',
  map: '(cartography OR atlas OR hemisphere OR globe OR chart OR map)',
  world: '(hemisphere OR globe OR cartography OR atlas OR terrestrial)',
  geometry: '(geometry OR polyhedron OR perspective OR diagram OR sphere OR theorem)',
  math: '(geometry OR diagram OR trigonometry OR polyhedron OR calculus)',
  eye: '(ophthalmic OR eye OR anatomy OR optics OR lens)',
  hand: '(palmistry OR hand OR anatomy OR gesture)',
  heart: '(heart OR cardiac OR anatomy OR circulatory)',
};

export const SHUFFLE_SEEDS = [
  'serpent',
  'astronomy',
  'anatomy',
  'alchemy',
  'botanical',
  'architecture',
  'celestial',
  'entomology',
  'nautilus',
  'automaton',
  'cartography',
  'polyhedron',
  'fossil',
  'horology',
  'optics',
  'labyrinth',
  'volcano',
  'cathedral',
  'comet',
  'herbarium',
];

export function expandArchivalQuery(rawQuery: string, enabled: boolean): string {
  const clean = rawQuery.trim();
  if (!enabled || !clean) return clean;
  // Don't rewrite quoted phrases or explicit boolean queries
  if (clean.includes('"') || /\b(OR|AND|incategory:|intitle:)\b/.test(clean)) return clean;

  const words = clean.toLowerCase().split(/\s+/);
  if (words.length === 1 && ARCHIVAL_SYNONYMS[words[0]]) {
    return ARCHIVAL_SYNONYMS[words[0]];
  }
  return clean;
}

export function matchesOrientation(
  aspectRatio: number | undefined,
  filter: OrientationFilter
): boolean {
  if (filter === 'all' || !aspectRatio || !Number.isFinite(aspectRatio)) return true;
  if (filter === 'portrait') return aspectRatio < 0.88;
  if (filter === 'landscape') return aspectRatio > 1.15;
  return aspectRatio >= 0.88 && aspectRatio <= 1.15;
}

export function getCorsRelayUrl(): string {
  try {
    return window.localStorage.getItem(RELAY_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function hasCorsRelay(): boolean {
  return getCorsRelayUrl().trim().length > 0;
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
    rawUrl.includes('upload.wikimedia.org/') ||
    rawUrl.includes('thumb.wikimedia.org/') ||
    rawUrl.includes('iiif.wellcomecollection.org/') ||
    rawUrl.includes('api.nga.gov/iiif/');
  if (isKnownCorsSafe && !forceRelay) return rawUrl;
  const sep = relay.includes('?') ? '&' : '?';
  return `${relay}${sep}url=${encodeURIComponent(rawUrl)}`;
}

interface WikimediaPage {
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

/**
 * Extracts the book title portion from an Internet Archive Book Images Commons filename,
 * e.g. "Snakes- curiosities and wonders of serpent life (1882) (14775930234)" ->
 * "Snakes- curiosities and wonders of serpent life (1882)".
 */
function makeSafeIaBookQuery(bookTitle: string): string {
  const words = bookTitle
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3)
    .slice(0, 5);
  if (words.length === 0) return bookTitle.replace(/"/g, '').slice(0, 40);
  return words.map((w) => `intitle:${w}`).join(' ');
}

function parseIaBookTitle(cleanTitle: string): string | undefined {
  const stripped = cleanTitle.replace(/\s*\(\d{7,13}\)\s*$/, '').trim();
  if (stripped.length >= 6 && stripped !== cleanTitle) {
    return stripped;
  }
  return undefined;
}

async function queryWikimediaSearch(
  searchStr: string,
  opts: {
    provider: 'ia-books' | 'wikimedia';
    limit?: number;
    offset?: number;
    orientation?: OrientationFilter;
    minDim?: number;
  }
): Promise<ArchiveSearchPage> {
  const limit = opts.limit ?? 28;
  const offset = opts.offset ?? 0;
  const minDim = opts.minDim ?? 340;
  const orientation = opts.orientation ?? 'all';

  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    origin: '*',
    generator: 'search',
    gsrnamespace: '6',
    gsrsearch: searchStr,
    gsrlimit: String(limit),
    gsroffset: String(offset),
    prop: 'imageinfo',
    iiprop: 'url|extmetadata|size|mime',
    iiurlwidth: '520',
  });

  const res = await fetch(`https://commons.wikimedia.org/w/api.php?${params.toString()}`);
  if (!res.ok) throw new Error(`Wikimedia API error (${res.status})`);
  const json = (await res.json()) as {
    continue?: { gsroffset?: number };
    query?: {
      pages?: Record<string, WikimediaPage>;
    };
  };

  const pages = Object.values(json.query?.pages ?? {});
  const items: ArchivePlateResult[] = [];

  for (const p of pages) {
    const info = p.imageinfo?.[0];
    if (!info?.url) continue;
    if (info.mime && !/^image\/(jpeg|png|webp|gif)/i.test(info.mime)) continue;
    const w = info.width ?? 0;
    const h = info.height ?? 0;
    if (w > 0 && h > 0 && Math.max(w, h) < minDim) continue;
    const aspectRatio = w > 0 && h > 0 ? w / h : undefined;
    if (!matchesOrientation(aspectRatio, orientation)) continue;

    const meta = info.extmetadata ?? {};
    const licenseRaw = stripHtml(meta.LicenseShortName?.value || meta.License?.value || 'Public Domain');
    const creatorRaw = stripHtml(meta.Artist?.value || (opts.provider === 'ia-books' ? 'Internet Archive Book' : 'Archival Source')).slice(0, 64);
    const titleClean = p.title.replace(/^File:/i, '').replace(/\.[^.]+$/, '').replace(/_/g, ' ');
    const bookTitle = opts.provider === 'ia-books' ? parseIaBookTitle(titleClean) : undefined;
    const yearMatch = titleClean.match(/\b(1[5-9]\d{2}|19[0-3]\d)\b/);

    items.push({
      id: `${opts.provider}-${p.pageid}`,
      title: bookTitle || titleClean,
      creator: creatorRaw || 'Archival Source',
      date: yearMatch?.[1] || stripHtml(meta.DateTimeOriginal?.value || '').slice(0, 16) || undefined,
      url: info.url,
      thumbUrl: info.thumburl || info.url,
      archiveUrl: info.descriptionurl,
      provider: opts.provider,
      license: licenseRaw || 'Public Domain',
      width: w || undefined,
      height: h || undefined,
      aspectRatio,
      bookTitle,
      bookQuery: bookTitle ? makeSafeIaBookQuery(bookTitle) : undefined,
    });
  }

  const nextOffset = json.continue?.gsroffset;
  return {
    items,
    hasMore: typeof nextOffset === 'number',
    nextOffset,
  };
}

/**
 * Searches the Internet Archive Book Images corpus on Wikimedia Commons — millions of
 * public-domain engravings, diagrams, and plates extracted from 1600s–1920s scanned books.
 */
export async function searchInternetArchiveBooks(
  query: string,
  opts?: {
    offset?: number;
    limit?: number;
    orientation?: OrientationFilter;
    smartExpand?: boolean;
    bookQuery?: string;
  }
): Promise<ArchiveSearchPage> {
  const baseTerm = opts?.bookQuery
    ? opts.bookQuery
    : expandArchivalQuery(query || 'woodcut', opts?.smartExpand ?? true);

  const searchStr = `incategory:"${IA_BOOKS_CATEGORY}" ${baseTerm} filetype:bitmap`;
  return queryWikimediaSearch(searchStr, {
    provider: 'ia-books',
    limit: opts?.limit ?? 30,
    offset: opts?.offset ?? 0,
    orientation: opts?.orientation ?? 'all',
    minDim: 340,
  });
}

/**
 * Searches Wikimedia Commons broadly for engravings, woodcuts, book illustrations,
 * maps, and diagrams (`upload.wikimedia.org`, CORS `*`).
 */
export async function searchWikimediaCommons(
  query: string,
  opts?: {
    illustrationBias?: boolean;
    offset?: number;
    limit?: number;
    orientation?: OrientationFilter;
    smartExpand?: boolean;
  }
): Promise<ArchiveSearchPage> {
  const baseQuery = expandArchivalQuery(query.trim() || 'woodcut engraving', opts?.smartExpand ?? true);
  const searchStr = opts?.illustrationBias
    ? `${baseQuery} (engraving OR woodcut OR illustration OR plate OR diagram OR etching) filetype:bitmap`
    : `${baseQuery} filetype:bitmap`;

  return queryWikimediaSearch(searchStr, {
    provider: 'wikimedia',
    limit: opts?.limit ?? 28,
    offset: opts?.offset ?? 0,
    orientation: opts?.orientation ?? 'all',
    minDim: 340,
  });
}

/**
 * Searches the Wellcome Collection Catalogue Images API (Public Domain Mark + CC0 only).
 * Both the API and `iiif.wellcomecollection.org` serve `Access-Control-Allow-Origin: *`
 * with zero API key needed.
 */
export async function searchWellcomeImages(
  query: string,
  opts?: {
    page?: number;
    pageSize?: number;
    orientation?: OrientationFilter;
    smartExpand?: boolean;
    workId?: string;
  }
): Promise<ArchiveSearchPage> {
  const page = opts?.page ?? 1;
  const pageSize = opts?.pageSize ?? 24;
  const orientation = opts?.orientation ?? 'all';

  const params = new URLSearchParams({
    'locations.license': 'pdm,cc0',
    pageSize: String(pageSize),
    page: String(page),
  });

  if (opts?.workId) {
    params.set('source.id', opts.workId);
  } else {
    const q = query.trim() || 'woodcut';
    // Wellcome's query engine works best with clean natural keywords (no Lucene parens)
    params.set('query', q);
  }

  const res = await fetch(`https://api.wellcomecollection.org/catalogue/v2/images?${params.toString()}`);
  if (!res.ok) throw new Error(`Wellcome API error (${res.status})`);
  const json = (await res.json()) as {
    totalResults?: number;
    totalPages?: number;
    results?: Array<{
      id: string;
      aspectRatio?: number;
      averageColor?: string;
      source?: { id?: string; title?: string };
      locations?: Array<{
        url?: string;
        credit?: string;
        license?: { label?: string; id?: string };
      }>;
      thumbnail?: { url?: string };
    }>;
  };

  const items: ArchivePlateResult[] = [];
  for (const r of json.results ?? []) {
    const infoUrl = r.locations?.[0]?.url || r.thumbnail?.url || '';
    if (!infoUrl || !infoUrl.includes('/info.json')) continue;
    const baseIiif = infoUrl.replace(/\/info\.json$/i, '');
    const ar = r.aspectRatio;
    if (!matchesOrientation(ar, orientation)) continue;

    const title = (r.source?.title || 'Wellcome Archival Plate').replace(/[:;.\s]+$/, '').trim();
    const workId = r.source?.id;

    items.push({
      id: `wellcome-${r.id}`,
      title,
      creator: r.locations?.[0]?.credit || 'Wellcome Collection',
      url: `${baseIiif}/full/1400,/0/default.jpg`,
      thumbUrl: `${baseIiif}/full/520,/0/default.jpg`,
      archiveUrl: workId ? `https://wellcomecollection.org/works/${workId}` : undefined,
      provider: 'wellcome',
      license: r.locations?.[0]?.license?.label || 'Public Domain (Wellcome)',
      aspectRatio: ar,
      bookTitle: title,
      bookQuery: workId ? `work:${workId}` : undefined,
      averageColor: r.averageColor,
    });
  }

  const totalPages = json.totalPages ?? page;
  return {
    items,
    hasMore: page < totalPages && items.length > 0,
    nextPage: page + 1,
    totalHits: json.totalResults,
  };
}

/**
 * Unified foraging dispatcher across `ia-books`, `wellcome`, and `wikimedia`.
 */
export async function searchForageCorpus(
  corpus: ForageCorpus,
  query: string,
  opts?: {
    offset?: number;
    page?: number;
    orientation?: OrientationFilter;
    smartExpand?: boolean;
    bookQuery?: string;
  }
): Promise<ArchiveSearchPage> {
  if (corpus === 'ia-books') {
    return searchInternetArchiveBooks(query, {
      offset: opts?.offset,
      orientation: opts?.orientation,
      smartExpand: opts?.smartExpand,
      bookQuery: opts?.bookQuery,
    });
  }
  if (corpus === 'wellcome') {
    const workId = opts?.bookQuery?.startsWith('work:')
      ? opts.bookQuery.slice(5)
      : undefined;
    return searchWellcomeImages(query, {
      page: opts?.page,
      orientation: opts?.orientation,
      smartExpand: opts?.smartExpand,
      workId,
    });
  }
  return searchWikimediaCommons(query, {
    illustrationBias: true,
    offset: opts?.offset,
    orientation: opts?.orientation,
    smartExpand: opts?.smartExpand,
  });
}

/**
 * Searches the Art Institute of Chicago Open Access API (CC0 public domain only).
 * Requires a configured Cloudflare Worker CORS relay (`worker/cors-relay.ts`) because
 * `www.artic.edu/iiif/2` blocks direct browser IIIF image fetches with HTTP 403.
 */
export async function searchAicPublicDomain(
  query: string,
  opts?: { printsOnly?: boolean; limit?: number }
): Promise<ArchivePlateResult[]> {
  if (!hasCorsRelay()) {
    throw new Error('AIC search requires a configured CORS relay URL');
  }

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
    license: 'CC0 Public Domain (AIC via Relay)',
  }));
}

function stripHtml(raw: string): string {
  return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

const loadedImageCache = new Map<string, Promise<HTMLImageElement>>();

/**
 * Loads an image with `crossOrigin = 'anonymous'` so canvas pixel reads (Ink Lift,
 * levels, palette sampling, and PNG exports) never taint the canvas.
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

  if (loadedImageCache.size > 40) {
    const first = loadedImageCache.keys().next().value;
    if (first) loadedImageCache.delete(first);
  }
  loadedImageCache.set(fetchUrl, p);
  return p;
}
