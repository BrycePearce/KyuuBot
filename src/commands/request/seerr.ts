import got from 'got';

interface SearchResult {
  mediaType: string;
  id: number;
  title?: string;
  name?: string;
  releaseDate?: string;
  firstAirDate?: string;
}

export interface Title {
  mediaType: 'movie' | 'tv';
  id: number;
  label: string;
}

enum MediaStatus {
  Pending = 2,
  Processing,
  PartiallyAvailable,
  Available,
  Blocklisted,
}

interface Season {
  seasonNumber: number;
}

interface Details {
  seasons?: Season[];
  mediaInfo?: {
    status: number;
    seasons?: (Season & { status: number })[];
    requests?: { is4k: boolean; status: number; seasons: Season[] }[];
  };
}

export function existingStatus(status?: number) {
  switch (status) {
    case MediaStatus.Pending:
    case MediaStatus.Processing:
      return 'already requested';
    case MediaStatus.Available:
      return 'already available';
    case MediaStatus.Blocklisted:
      return 'blocked in Seerr';
    default:
      return undefined;
  }
}

export function requestableSeasons(details: Details) {
  const statuses = new Map(details.mediaInfo?.seasons?.map((s) => [s.seasonNumber, s.status]));
  const requested = new Set(
    details.mediaInfo?.requests
      ?.filter((r) => !r.is4k && (r.status === 1 || r.status === 2))
      .flatMap((r) => r.seasons.map((s) => s.seasonNumber))
  );
  return (details.seasons ?? [])
    .map((s) => s.seasonNumber)
    .filter((n) => n > 0 && !requested.has(n) && !existingStatus(statuses.get(n)))
    .sort((a, b) => a - b);
}

export function seerrClient(key: string) {
  const base = 'https://requests.edoncloud.com';
  const api = got.extend({
    prefixUrl: base + '/api/v1/',
    headers: { 'X-Api-Key': key },
    timeout: { request: 10000 },
    retry: { limit: 0 },
    followRedirect: false,
  });
  return {
    async search(query: string): Promise<Title[]> {
      // Seerr validates the raw query string and rejects form-style "+" spaces.
      const encoded = encodeURIComponent(query).replace(
        /[!'()*]/g,
        (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()
      );
      const { results } = await api.get(`search?query=${encoded}`).json<{ results: SearchResult[] }>();
      return results
        .flatMap((result): Title[] => {
          const { id, mediaType } = result;
          if (mediaType !== 'movie' && mediaType !== 'tv') return [];
          const name = result.title || result.name;
          if (!name) return [];
          const year = (result.releaseDate || result.firstAirDate)?.slice(0, 4);
          return [{ id, mediaType, label: year ? `${name} (${year})` : name }];
        })
        .slice(0, 25);
    },
    details: (title: Title) => api.get(`${title.mediaType}/${title.id}`).json<Details>(),
    link: (title: Title) => `${base}/${title.mediaType}/${title.id}`,
    async submit(title: Title, seasons?: number[]) {
      const request = await api
        .post('request', {
          json: { mediaType: title.mediaType, mediaId: title.id, seasons },
        })
        .json<{ id: number }>();
      if (!Number.isInteger(request?.id)) throw new Error('Seerr did not return a request ID');
    },
  };
}
