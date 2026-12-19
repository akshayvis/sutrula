export type DestinationPhoto = {
  url: string;
  author: string;
  source: string;
  license: string;
  licenseUrl: string;
};

const newOrleansPhoto: DestinationPhoto = {
  url: '/destinations/new-orleans.jpg',
  author: 'Luke Harold',
  source: 'https://commons.wikimedia.org/wiki/File:Jackson_Square_towards_Cathedral,_New_Orleans_October_2024.jpg',
  license: 'CC0',
  licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
};

const photoRequests = new Map<string, Promise<DestinationPhoto | null>>();

type PageImage = { title: string; pageimage?: string; pageprops?: { disambiguation?: string } };
type ImageInfo = { thumburl?: string; descriptionurl?: string; extmetadata?: Record<string, { value: string }> };

async function wikiQuery<T>(host: string, params: Record<string, string>): Promise<T> {
  const url = new URL(`https://${host}/w/api.php`);
  url.search = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', origin: '*', ...params }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(8000), referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error('Destination image lookup failed');
  return response.json() as Promise<T>;
}

function safeHttpsUrl(value: string | undefined, host: string) {
  try {
    const parsed = new URL(value ?? '');
    return parsed.protocol === 'https:' && parsed.hostname === host ? parsed.href : null;
  } catch { return null; }
}

async function findDestinationPhoto(destination: string): Promise<DestinationPhoto | null> {
  const result = await wikiQuery<{ query?: { pages?: PageImage[] } }>('en.wikipedia.org', {
    generator: 'search', gsrsearch: destination, gsrlimit: '1', prop: 'pageimages|pageprops',
    piprop: 'name', pilicense: 'free',
  });
  const page = result.query?.pages?.[0];
  if (!page?.pageimage || page.pageprops?.disambiguation !== undefined) return null;
  const city = destination.split(',')[0].trim().toLowerCase();
  if (!city || !page.title.toLowerCase().includes(city)) return null;

  const commons = await wikiQuery<{ query?: { pages?: { imageinfo?: ImageInfo[] }[] } }>('commons.wikimedia.org', {
    titles: `File:${page.pageimage}`, prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '640',
    iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl',
  });
  const info = commons.query?.pages?.[0]?.imageinfo?.[0];
  const url = safeHttpsUrl(info?.thumburl, 'upload.wikimedia.org') ?? safeHttpsUrl(info?.thumburl, 'thumb.wikimedia.org');
  const source = safeHttpsUrl(info?.descriptionurl, 'commons.wikimedia.org');
  const licenseUrl = safeHttpsUrl(info?.extmetadata?.LicenseUrl?.value, 'creativecommons.org');
  const license = info?.extmetadata?.LicenseShortName?.value ?? '';
  const artistMarkup = info?.extmetadata?.Artist?.value ?? '';
  const author = new DOMParser().parseFromString(artistMarkup, 'text/html').body.textContent?.trim();
  if (!url || !source || !licenseUrl || !license || !author) return null;
  return { url, source, author, license, licenseUrl };
}

export function destinationPhoto(destination: string) {
  // For multi-city trips, use the primary destination as the cover.
  const primary = destination.split(/\s*[·;|]\s*/)[0].trim();
  if (/^new orleans(?:\s*,|$|\s+la\b)/i.test(primary)) return Promise.resolve(newOrleansPhoto);
  if (!primary) return Promise.resolve(null);
  const key = primary.toLowerCase();
  let request = photoRequests.get(key);
  if (!request) {
    request = findDestinationPhoto(primary).catch(() => null);
    photoRequests.set(key, request);
  }
  return request;
}
