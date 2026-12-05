import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

function toSlug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function parseArtistField(rawArtist: string): { mainArtist: string; featured: string[] } {
  const match = rawArtist.match(/^(.+?)\s+(?:ft\.|feat\.|featuring)\s+(.+)$/i);
  if (!match) {
    return { mainArtist: rawArtist.trim(), featured: [] };
  }
  const mainArtist = match[1].trim();
  const featured = match[2]
    .split(/\s*(?:&|,|\band\b)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);

  return { mainArtist, featured };
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const linesText: string = body.playlist || '';
    const isCzOnly: boolean = Boolean(body.isCzOnly);

    if (!linesText.trim()) {
      return NextResponse.json({ error: 'Chybí obsah playlistu.' }, { status: 400 });
    }

    const lines = linesText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const parsedTracks: { rawArtist: string; mainArtist: string; featured: string[]; title: string }[] = [];
    const uniqueArtists = new Map<string, string>();

    for (const line of lines) {
      const sepIndex = line.indexOf(' - ');
      if (sepIndex === -1) continue;

      const rawArtist = line.slice(0, sepIndex).trim();
      const title = line.slice(sepIndex + 3).trim();
      if (!rawArtist || !title) continue;

      const { mainArtist, featured } = parseArtistField(rawArtist);
      parsedTracks.push({ rawArtist, mainArtist, featured, title });

      if (!uniqueArtists.has(mainArtist)) {
        uniqueArtists.set(mainArtist, toSlug(mainArtist));
      }
    }

    await prisma.artist.createMany({
      data: Array.from(uniqueArtists.entries()).map(([name, slug]) => ({
        name,
        slug,
        isCzOnly,
      })),
      skipDuplicates: true,
    });

    // Pokud se importuje ENG playlist, ujistíme se, že kapely v něm nejsou zamčené jako CZ_ONLY
    if (!isCzOnly && uniqueArtists.size > 0) {
      await prisma.artist.updateMany({
        where: { name: { in: Array.from(uniqueArtists.keys()) } },
        data: { isCzOnly: false },
      });
    }

    const allArtists = await prisma.artist.findMany({
      select: { id: true, name: true },
    });
    const artistIdByName = new Map(allArtists.map((a) => [a.name, a.id]));

    const trackData = parsedTracks
      .map((t) => {
        const mainArtistId = artistIdByName.get(t.mainArtist);
        if (!mainArtistId) return null;
        return {
          title: t.title,
          rawArtist: t.rawArtist,
          mainArtistId,
          featured: t.featured,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    await prisma.track.createMany({
      data: trackData,
      skipDuplicates: true,
    });

    return NextResponse.json({
      ok: true,
      isCzOnly,
      importedArtists: uniqueArtists.size,
      importedTracks: trackData.length,
    });
  } catch (error) {
    console.error('Seed playlist error:', error);
    return NextResponse.json({ error: 'Chyba při importu playlistu.' }, { status: 500 });
  }
}
