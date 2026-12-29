import {
  HttpClient,
  AllmangaProvider,
  GogoanimeProvider,
  MangadexProvider,
  AnilistMeta,
  MappingClient,
} from 'anime-sdk';

const http = new HttpClient({ timeoutMs: 15000 });
const mapping = new MappingClient(http);

const providers = {
  allmanga: new AllmangaProvider(http),
  gogoanime: new GogoanimeProvider(http),
  mangadex: new MangadexProvider(http),
};

const anilist = new AnilistMeta(http, { mappingClient: mapping });

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
    },
  });

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path === '/health' || path === '/') {
        return json({ status: 'ok', runtime: 'cloudflare-workers-test' });
      }

      if (path === '/api/v1/search') {
        const q = url.searchParams.get('q');
        const provider = (url.searchParams.get('provider') || 'allmanga').toLowerCase();
        if (!q) return json({ error: 'Missing query parameter: q' }, 400);
        const p = providers[provider];
        if (!p) return json({ error: 'Unknown provider', available: Object.keys(providers) }, 400);
        const results = await p.search(q);
        return json({ results, provider });
      }

      if (path === '/api/v1/meta/search') {
  const q = url.searchParams.get('q');

  if (!q) {
    return json({ error: 'Missing query parameter: q' }, 400);
  }

  const response = await fetch('https://graphql.anilist.co', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'User-Agent': 'AnimeLibrary/1.0'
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
      variables: { search: q }
    })
  });

  const data = await response.json();

  if (!response.ok) {
    return json({
      error: 'AniList request failed',
      status: response.status,
      details: data
    }, response.status);
  }

  return json({
    results: data.data?.Page?.media || [],
    meta: 'anilist'
  });
      }

      return json({ error: 'Route not found' }, 404);
    } catch (err) {
      return json({ error: err?.message || String(err) }, 500);
    }
  },
};
