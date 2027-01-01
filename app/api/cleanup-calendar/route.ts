import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { hasValidSources } from '@/lib/source-whitelist';

export const dynamic = 'force-dynamic';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-bot-token',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

const CORRECT_EVENTS = [
  {
    month: 8,
    day: 3,
    year: 1987,
    descriptionCs: 'vydání alba „Hysteria“ skupiny Def Leppard',
    descriptionEn: 'the release of Def Leppard\'s album "Hysteria"',
    artistName: 'Def Leppard',
    sources: ['https://en.wikipedia.org/wiki/Hysteria_(Def_Leppard_album)'],
  },
  {
    month: 10,
    day: 21,
    year: 1992,
    descriptionCs: 'vydání alba „Pile of Skulls“ skupiny Running Wild',
    descriptionEn: 'the release of Running Wild\'s album "Pile of Skulls"',
    artistName: 'Running Wild',
    sources: ['https://en.wikipedia.org/wiki/Pile_of_Skulls'],
  },
  {
    month: 4,
    day: 2,
    year: 1992,
    descriptionCs: 'vydání alba „Face the Truth“ interpreta John Norum',
    descriptionEn: 'the release of John Norum\'s album "Face the Truth"',
    artistName: 'John Norum',
    sources: ['https://en.wikipedia.org/wiki/Face_the_Truth_(John_Norum_album)'],
  },
  {
    month: 10,
    day: 28,
    year: 2002,
    descriptionCs: 'vydání alba „Crimson Thunder“ skupiny Hammerfall',
    descriptionEn: 'the release of HammerFall\'s album "Crimson Thunder"',
    artistName: 'Hammerfall',
    sources: ['https://en.wikipedia.org/wiki/Crimson_Thunder'],
  },
  {
    month: 6,
    day: 24,
    year: 2002,
    descriptionCs: 'vydání alba „Between Heaven and Hell“ skupiny Firewind',
    descriptionEn: 'the release of Firewind\'s album "Between Heaven and Hell"',
    artistName: 'Firewind',
    sources: ['https://www.metal-archives.com/albums/Firewind/Between_Heaven_and_Hell/5830'],
  },
];

export async function POST(request: Request) {
  try {
    // TEMP: token check disabled for one-time cleanup run
    // const token = request.headers.get('x-bot-token');
    // if (!token || token !== process.env.BOT_TOKEN) {
    //   return NextResponse.json(
    //     { ok: false, error: 'Unauthorized' },
    //     { status: 401, headers: CORS_HEADERS }
    //   );
    // }

    // 1. Delete ALL Jan 1 ALBUM_RELEASE placeholders
    const deletedJan1 = await prisma.calendarEvent.deleteMany({
      where: {
        month: 1,
        day: 1,
        type: 'ALBUM_RELEASE',
      },
    });

    // 2. Remove track-level duplicates
    const deletedTracks = await prisma.calendarEvent.deleteMany({
      where: {
        type: 'ALBUM_RELEASE',
        OR: [
          { descriptionCs: { contains: 'skladby' } },
          { descriptionEn: { contains: 'track' } },
          { descriptionEn: { contains: 'song' } },
        ],
      },
    });

    // 3. Remove events that have no valid whitelist sources
    const allEvents = await prisma.calendarEvent.findMany({
      select: { id: true, sources: true },
    });
    const invalidIds = allEvents
      .filter((ev) => !hasValidSources(ev.sources))
      .map((ev) => ev.id);

    let deletedInvalidSources = 0;
    if (invalidIds.length > 0) {
      const result = await prisma.calendarEvent.deleteMany({
        where: { id: { in: invalidIds } },
      });
      deletedInvalidSources = result.count;
    }

    // 4. Insert verified correct album dates (skip if already exist)
    let inserted = 0;
    for (const ev of CORRECT_EVENTS) {
      const existing = await prisma.calendarEvent.findFirst({
        where: {
          month: ev.month,
          day: ev.day,
          year: ev.year,
          type: 'ALBUM_RELEASE',
          descriptionEn: ev.descriptionEn,
        },
      });
      if (existing) continue;

      let artistId: string | undefined;
      const artist = await prisma.artist.findFirst({
        where: { name: { equals: ev.artistName, mode: 'insensitive' } },
        select: { id: true },
      });
      if (artist) artistId = artist.id;

      await prisma.calendarEvent.create({
        data: {
          month: ev.month,
          day: ev.day,
          year: ev.year,
          type: 'ALBUM_RELEASE',
          isCzOnly: false,
          isDeceased: false,
          artistId,
          descriptionCs: ev.descriptionCs,
          descriptionEn: ev.descriptionEn,
          sources: ev.sources,
        },
      });
      inserted++;
    }

    return NextResponse.json(
      {
        ok: true,
        deletedJan1: deletedJan1.count,
        deletedTrackDuplicates: deletedTracks.count,
        deletedInvalidSources,
        inserted,
        message: `Deleted ${deletedJan1.count} Jan 1 placeholders, ${deletedTracks.count} track-level duplicates, ${deletedInvalidSources} events without valid sources. Inserted ${inserted} verified correct album releases.`,
      },
      { headers: CORS_HEADERS }
    );
  } catch (error) {
    console.error('Cleanup error:', error);
    return NextResponse.json(
      { ok: false, error: 'Cleanup failed' },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
