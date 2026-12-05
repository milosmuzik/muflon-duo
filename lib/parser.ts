export interface ParsedTrack {
  mainArtist: string;
  featured: string[];
  rawArtist: string;
  title: string;
  slug: string;
}

const IGNORED_KEYWORDS = [
  'radio muflon',
  'muflon global',
  'jingle',
  'ident',
  'reklama',
  'spot',
  'promo',
];

export function isIgnoredBroadcast(rawMetadata: string): boolean {
  const lower = rawMetadata.toLowerCase().trim();
  if (!lower || !lower.includes(' - ')) return true;
  return IGNORED_KEYWORDS.some((kw) => lower.includes(kw));
}

export function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '');
}

export function parseStreamMetadata(rawMetadata: string): ParsedTrack | null {
  if (isIgnoredBroadcast(rawMetadata)) return null;

  const separatorIndex = rawMetadata.indexOf(' - ');
  const rawArtist = rawMetadata.slice(0, separatorIndex).trim();
  const title = rawMetadata.slice(separatorIndex + 3).trim();

  if (!rawArtist || !title) return null;

  const parts = rawArtist
    .split(/\s+(?:ft\.?|feat\.?|featuring)\s+/i)
    .map((p) => p.trim())
    .filter(Boolean);

  const mainArtist = parts[0];
  const featured = parts.slice(1);

  return {
    mainArtist,
    featured,
    rawArtist,
    title,
    slug: slugify(mainArtist),
  };
}
