import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

const WHITELIST_DOMAINS = [
  'musicbrainz.org',
  'setlist.fm',
  'metal-archives.com',
  'discogs.com',
  'songfacts.com',
  'theaudiodb.com',
  'blabbermouth.net',
  'loudwire.com',
  'kerrang.com',
  'metalhammer.com',
  'bravewords.com',
  'spark-rockmagazine.cz',
  'fakker.cz',
  'bandzone.cz',
];

function isAllowedSource(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    return WHITELIST_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

function parseFullDate(dateStr: string): { year: number; month: number; day: number } | null {
  const match = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const linesText: string = body.concerts || '';
    const isCzOnly: boolean = Boolean(body.isCzOnly);

    if (!linesText.trim()) {
      return NextResponse.json({ error: 'Chybí data ke zpracování.' }, { status: 400 });
    }

    const lines = linesText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const allArtists = await prisma.artist.findMany({
      select: { id: true, name: true, isCzOnly: true },
    });
    const artistByName = new Map(allArtists.map((a) => [a.name.toLowerCase(), a]));

    const eventsToInsert: {
      month: number;
      day: number;
      year: number;
      type: 'TOUR_CONCERT';
      isCzOnly: boolean;
      isDeceased: boolean;
      artistId: string | null;
      descriptionCs: string;
      descriptionEn: string;
      sources: string[];
    }[] = [];

    const errors: string[] = [];

    lines.forEach((line, idx) => {
      const parts = line.split('|').map((p) => p.trim());
      if (parts.length < 5) {
        errors.push(`Řádek ${idx + 1}: neúplný formát (vyžadováno 5 částí oddělených |).`);
        return;
      }

      const [dateStr, bandName, descriptionCs, descriptionEn, sourceUrl] = parts;
      const parsedDate = parseFullDate(dateStr);
      if (!parsedDate) {
        errors.push(`Řádek ${idx + 1}: neplatné datum "${dateStr}" (musí být YYYY-MM-DD).`);
        return;
      }

      if (!descriptionCs || !descriptionEn) {
        errors.push(`Řádek ${idx + 1}: chybí český nebo anglický popis události.`);
        return;
      }

      if (!isAllowedSource(sourceUrl)) {
        errors.push(`Řádek ${idx + 1}: zdroj "${sourceUrl}" není na povoleném whitelistu.`);
        return;
      }

      const matchedArtist = artistByName.get(bandName.toLowerCase()) || null;
      const finalIsCzOnly = matchedArtist ? matchedArtist.isCzOnly : isCzOnly;

      eventsToInsert.push({
        month: parsedDate.month,
        day: parsedDate.day,
        year: parsedDate.year,
        type: 'TOUR_CONCERT',
        isCzOnly: finalIsCzOnly,
        isDeceased: false,
        artistId: matchedArtist?.id ?? null,
        descriptionCs,
        descriptionEn,
        sources: [sourceUrl],
      });
    });

    if (eventsToInsert.length === 0) {
      return NextResponse.json(
        { error: errors[0] || 'Žádný platný řádek k uložení.', details: errors },
        { status: 400 }
      );
    }

    const created = await prisma.calendarEvent.createMany({
      data: eventsToInsert,
      skipDuplicates: true,
    });

    return NextResponse.json({
      ok: true,
      inserted: created.count,
      skippedOrDuplicate: eventsToInsert.length - created.count,
      errors,
    });
  } catch (error) {
    console.error('Import concerts error:', error);
    return NextResponse.json({ error: 'Chyba při ukládání koncertů.' }, { status: 500 });
  }
}
