/**
 * Optional, zero-dependency Cloudflare Worker CORS image relay for BRICOLEUR.
 *
 * BRICOLEUR runs 100% static out of the box using CORS-safe IIIF & Wikimedia hosts.
 * Deploy this standalone ~35-line worker ONLY if you also want to pull live images
 * from non-CORS archival hosts (The Met, Cleveland Museum of Art, LOC, NYPL, IA).
 *
 * Deploy: `npx wrangler deploy worker/cors-relay.ts`
 * Then paste your worker URL into BRICOLEUR -> ARCHIVE -> Relay URL.
 */

const ALLOWED_HOSTS = new Set([
  'images.metmuseum.org',
  'openaccess-cdn.clevelandart.org',
  'tile.loc.gov',
  'www.loc.gov',
  'archive.org',
  'images.nypl.org',
  'ids.si.edu',
  'upload.wikimedia.org',
  'www.artic.edu',
  'api.nga.gov',
]);

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }
    const { searchParams } = new URL(request.url);
    const rawTarget = searchParams.get('url');
    if (!rawTarget) return new Response('Missing ?url=', { status: 400, headers: corsHeaders() });

    let target: URL;
    try {
      target = new URL(rawTarget);
    } catch {
      return new Response('Invalid URL', { status: 400, headers: corsHeaders() });
    }

    if (target.protocol !== 'https:' || !ALLOWED_HOSTS.has(target.hostname)) {
      return new Response('Host not allowlisted', { status: 403, headers: corsHeaders() });
    }

    const upstream = await fetch(target.toString(), {
      headers: { 'User-Agent': 'BricoleurRelay/1.0 (Public Domain Print Studio)' },
    });
    if (!upstream.ok) {
      return new Response(`Upstream ${upstream.status}`, { status: upstream.status, headers: corsHeaders() });
    }

    const ct = upstream.headers.get('content-type') || 'application/octet-stream';
    if (!ct.startsWith('image/')) {
      return new Response('Non-image response rejected', { status: 415, headers: corsHeaders() });
    }

    return new Response(upstream.body, {
      status: 200,
      headers: {
        ...corsHeaders(),
        'Content-Type': ct,
        'Cache-Control': 'public, max-age=86400',
      },
    });
  },
};

function corsHeaders(): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}
