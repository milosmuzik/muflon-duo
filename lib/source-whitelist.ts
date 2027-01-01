/**
 * Approved domains for calendar event sources.
 * Used by bot endpoint, enrichment, and calendar API.
 */
export const ALLOWED_DOMAINS = [
  // Databáze & Encyklopedie
  'metal-archives.com',
  'allmusic.com',
  'rateyourmusic.com',
  'metalstorm.net',
  'musicbrainz.org',
  'discogs.com',
  'songfacts.com',
  'wikipedia.org',
  'en.wikipedia.org',
  // Tisk & Magazíny
  'decibelmagazine.com',
  'bravewords.com',
  'kerrang.com',
  'loudersound.com',
  'metalhammer.co.uk',
  'metal-hammer.de',
  'rockhard.de',
  'bleeding4metal.de',
  'spark-rockmagazine.cz',
  'rockandpop.cz',
  'burrn.online',
  'heavymag.com.au',
  // Zpravodajství & Portály
  'blabbermouth.net',
  'loudwire.com',
  'metalinjection.net',
  'angrymetalguy.com',
  'revolvermag.com',
  'ultimateclassicrock.com',
  'thisdayinmusic.com',
  'metalassault.com',
  'fakker.cz',
  'everythingisnoise.net',
  'themetalvoice.com',
  'thecurrent.org',
  // Regionální zdroje
  'roadiecrew.com',
  'whiplash.net',
  'natalie.mu',
  'barks.jp',
  'rockinon.com',
  'swedenrock.com',
  'swedenrockmagazine.com',
  'gaffa.dk',
  'impe.fi',
  'heavymetal.no',
  'legacy.de',
  'rockhard.fr',
  'metalhammer.it',
  'mariskalrock.com',
  'rockmetal.pl',
  // Oficiální kanály a sociální sítě
  'facebook.com',
  'instagram.com',
  'x.com',
  'twitter.com',
  'youtube.com',
  'tiktok.com',
  'threads.net',
  'bandcamp.com',
  'soundcloud.com',
] as const;

export function isAllowedSource(url: string): boolean {
  try {
    const hostname = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    return ALLOWED_DOMAINS.some(
      (domain) => hostname === domain || hostname.endsWith('.' + domain)
    );
  } catch {
    return false;
  }
}

export function filterAllowedSources(urls: string[]): string[] {
  return urls.filter((url) => isAllowedSource(url));
}

export function hasValidSources(urls: string[] | null | undefined): boolean {
  if (!urls || urls.length === 0) return false;
  return urls.some((url) => isAllowedSource(url));
}
