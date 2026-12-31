
import {
  HttpClient,
  AllmangaProvider,
  GogoanimeProvider,
  MangadexProvider,
} from 'anime-sdk';

// ==========================================
// HTTP CLIENT
// ==========================================

const http = new HttpClient({
  timeoutMs: 15000,

  // Use the native Fetch API in Cloudflare Workers
  transport: {
    fetch: (url, init) => fetch(url, init),
  },
});

// ==========================================
// PROVIDERS
// ==========================================

const providers = {
  allmanga: new AllmangaProvider(http),
  gogoanime: new GogoanimeProvider(http),
  mangadex: new MangadexProvider(http),
};

// ==========================================
// RESPONSE HELPERS
// ==========================================

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

function getProvider(name) {
  const providerName = (name || 'allmanga').toLowerCase();
  const provider = providers[providerName];

  if (!provider) {
    throw new Error(
      'Unknown provider: ' + providerName +
      '. Available: ' + Object.keys(providers).join(', ')
    );
  }

  return {
    name: providerName,
    provider,
  };
}

// ==========================================
// MAIN WORKER
// ==========================================

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;

    // CORS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: corsHeaders,
      });
    }

    if (request.method !== 'GET') {
      return json({
        success: false,
        error: 'Method not allowed',
      }, 405);
    }

    try {

      // ======================================
      // HEALTH CHECK
      // ======================================

      if (path === '/' || path === '/health') {
        return json({
          success: true,
          status: 'ok',
          runtime: 'cloudflare-workers',
          service: 'Blitz Anime API',
          version: '2.0.0',
          providers: Object.keys(providers),
          endpoints: [
            '/api/v1/search',
            '/api/v1/content',
            '/api/v1/stream',
            '/api/v1/meta/search',
          ],
        });
      }

      // ======================================
      // SEARCH ANIME
      // ======================================

      if (path === '/api/v1/search') {
        const q = url.searchParams.get('q')?.trim();
        const providerName =
          url.searchParams.get('provider') || 'allmanga';

        if (!q) {
          return json({
            success: false,
            error: 'Missing query parameter: q',
          }, 400);
        }

        const { provider } = getProvider(providerName);

        const results = await provider.search(q);

        return json({
          success: true,
          query: q,
          provider: providerName.toLowerCase(),
          count: Array.isArray(results) ? results.length : 0,
          results: Array.isArray(results) ? results : [],
        });
      }

      // ======================================
      // FETCH EPISODES
      // ======================================

      if (path === '/api/v1/content') {
        const mediaId = url.searchParams.get('mediaId')?.trim();

        const providerName =
          url.searchParams.get('provider') || 'allmanga';

        if (!mediaId) {
          return json({
            success: false,
            error: 'Missing parameter: mediaId',
          }, 400);
        }

        const { provider } = getProvider(providerName);

        const episodes =
          await provider.fetchContentUnits(mediaId);

        return json({
          success: true,
          mediaId,
          provider: providerName.toLowerCase(),
          count: Array.isArray(episodes) ? episodes.length : 0,
          episodes: Array.isArray(episodes) ? episodes : [],
        });
      }

      // ======================================
      // RESOLVE VIDEO STREAM
      // ======================================

      if (path === '/api/v1/stream') {
        const unitId = url.searchParams.get('unitId')?.trim();

        const providerName =
          url.searchParams.get('provider') || 'allmanga';

        const language =
          (url.searchParams.get('lang') || 'sub').toLowerCase();

        if (!unitId) {
          return json({
            success: false,
            error: 'Missing parameter: unitId',
          }, 400);
        }

        if (!['sub', 'dub', 'raw'].includes(language)) {
          return json({
            success: false,
            error: 'Invalid language',
            available: ['sub', 'dub', 'raw'],
          }, 400);
        }

        const { provider } = getProvider(providerName);

        const result =
          await provider.resolveStream(unitId, language);

        if (!result || result.type !== 'video') {
          return json({
            success: false,
            error: 'No video stream available',
            type: result?.type || null,
          }, 404);
        }

        const streams = Array.isArray(result.streams)
          ? result.streams
          : [];

        if (!streams.length) {
          return json({
            success: false,
            error: 'Provider returned no streams',
          }, 404);
        }

        // Keep the response shape expected by the Android app.
        return json({
          success: true,
          provider: providerName.toLowerCase(),
          language,
          stream: {
            type: 'video',
            streams,
          },
        });
      }

      // ======================================
      // ANILIST METADATA SEARCH
      // ======================================

      if (path === '/api/v1/meta/search') {
        const q = url.searchParams.get('q')?.trim();

        if (!q) {
          return json({
            success: false,
            error: 'Missing query parameter: q',
          }, 400);
        }

        const response = await fetch(
          'https://graphql.anilist.co',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Accept': 'application/json',
              'User-Agent': 'AnimeLibrary/1.0',
            },
            body: JSON.stringify({
              query: `
                query ($search: String) {
                  Page(perPage: 10) {
                    media(search: $search, type: ANIME) {
                      id
                      title {
                        romaji
                        english
                        native
                      }
                      coverImage {
                        large
                      }
                      episodes
                      format
                      averageScore
                    }
                  }
                }
              `,
              variables: {
                search: q,
              },
            }),
          }
        );

        const data = await response.json();

        if (!response.ok) {
          return json({
            success: false,
            error: 'AniList request failed',
            status: response.status,
            details: data,
          }, response.status);
        }

        if (data.errors) {
          return json({
            success: false,
            error: 'AniList GraphQL error',
            details: data.errors,
          }, 502);
        }

        return json({
          success: true,
          results: data.data?.Page?.media || [],
          meta: 'anilist',
        });
      }

      // ======================================
      // UNKNOWN ROUTE
      // ======================================

      return json({
        success: false,
        error: 'Route not found',
        path,
      }, 404);

    } catch (err) {

      return json({
        success: false,
        error: err?.message || String(err),
      }, 500);

    }
  },
};
