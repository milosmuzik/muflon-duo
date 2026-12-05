import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ArtistType } from '@prisma/client';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function queryMusicBrainz(artistName: string) {
  try {
    const query = encodeURIComponent(`artist:"${artistName}"`);
    const url = `https://musicbrainz.org/ws/2/artist/?query=${query}&fmt=json&limit=1`;

    const res = await fetch(url, {
      headers: {
        'User-Agent': 'RadioMuflon/1.0 (info@radiomuflon.com)',
        Accept: 'application/json',
      },
      cache: 'no-store',
    });

    if (!res.ok) return null;

    const data = await res.json();
    const match = data?.artists?.[0];
    if (!match || (match.score && match.score < 85)) return null;

    let artistType: ArtistType = 'BAND';
    if (match.type === 'Person') {
      const gender = (match.gender || '').toLowerCase();
      if (gender === 'female') artistType = 'FEMALE';
      else if (gender === 'male') artistType = 'MALE';
    }

    const origin = match.area?.name || match.country || null;
    const beginStr = match['life-span']?.begin || '';
    const yearMatch = beginStr.match(/^(\d{4})/);
    const formedYear = yearMatch ? parseInt(yearMatch[1], 10) : null;
    const mbUrl = match.id ? `https://musicbrainz.org/artist/${match.id}` : null;

    return { artistType, origin, formedYear, mbUrl };
  } catch {
    return null;
  }
}

export async function POST() {
  try {
    // Najdeme interprety, kteří ještě nemají uložený zdroj z MusicBrainz
    const pending = await prisma.artist.findMany({
      where: {
        sources: { isEmpty: true },
      },
      take: 20,
      orderBy: { name: 'asc' },
    });

    const totalRemainingBefore = await prisma.artist.count({
      where: { sources: { isEmpty: true } },
    });

    if (pending.length === 0) {
      return NextResponse.json({
        ok: true,
        processed: 0,
        remaining: 0,
        done: true,
      });
    }

    let updated = 0;

    for (const artist of pending) {
      const mb = await queryMusicBrainz(artist.name);

      await prisma.artist.update({
        where: { id: artist.id },
        data: {
          artistType: mb?.artistType ?? 'BAND',
          origin: mb?.origin ?? null,
          formedYear: mb?.formedYear ?? null,
          // Uložíme buď URL z MusicBrainz, nebo značku, že už byl zkontrolován
          sources: mb?.mbUrl ? [mb.mbUrl] : ['https://musicbrainz.org'],
        },
      });

      updated++;
      // MusicBrainz vyžaduje max ~1 požadavek za sekundu
      await sleep(1100);
    }

    const remaining = Math.max(0, totalRemainingBefore - pending.length);

    return NextResponse.json({
      ok: true,
      processed: updated,
      remaining,
      done: remaining === 0,
    });
  } catch (error) {
    console.error('MusicBrainz batch error:', error);
    return NextResponse.json({ error: 'Chyba při komunikaci s MusicBrainz.' }, { status: 500 });
  }
}
