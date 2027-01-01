import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ArtistType, CalendarEventType } from '@prisma/client';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MB_HEADERS = {
  'User-Agent': 'RadioMuflon/1.0 (info@radiomuflon.com)',
  Accept: 'application/json',
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function parseFullDate(dateStr?: string | null, rejectJan1Placeholder = false): { year: number; month: number; day: number } | null {
  if (!dateStr) return null;
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;

  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);

  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  // MusicBrainz often stores year-only releases as YYYY-01-01. Skip those for albums.
  if (rejectJan1Placeholder && month === 1 && day === 1) return null;

  return { year, month, day };
}

async function searchMusicBrainzArtist(artistName: string) {
  try {
    const query = encodeURIComponent(`artist:"${artistName}"`);
    const url = `https://musicbrainz.org/ws/2/artist/?query=${query}&fmt=json&limit=1`;

    const res = await fetch(url, { headers: MB_HEADERS, cache: 'no-store' });
    if (!res.ok) return null;

    const data = await res.json();
    const match = data?.artists?.[0];
    if (!match || !match.id || (match.score && match.score < 85)) return null;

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

    return {
      mbid: match.id as string,
      artistType,
      origin,
      formedYear,
      mbUrl: `https://musicbrainz.org/artist/${match.id}`,
    };
  } catch {
    return null;
  }
}

async function fetchPersonLifeSpan(personMbid: string) {
  try {
    const url = `https://musicbrainz.org/ws/2/artist/${personMbid}?fmt=json`;
    const res = await fetch(url, { headers: MB_HEADERS, cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      lifeSpan: data['life-span'] || {},
      gender: (data.gender || '').toLowerCase(),
    };
  } catch {
    return null;
  }
}

async function fetchArtistDetailsAndEvents(
  mbid: string,
  artistId: string,
  artistName: string,
  artistType: ArtistType,
  isCzOnly: boolean
) {
  try {
    const url = `https://musicbrainz.org/ws/2/artist/${mbid}?inc=release-groups+artist-rels&fmt=json`;
    const res = await fetch(url, { headers: MB_HEADERS, cache: 'no-store' });
    if (!res.ok) return [];

    const data = await res.json();
    const eventsToCreate: {
      month: number;
      day: number;
      year: number;
      type: CalendarEventType;
      isCzOnly: boolean;
      isDeceased: boolean;
      artistId: string;
      descriptionCs: string;
      descriptionEn: string;
      sources: string[];
    }[] = [];

    const artistMbUrl = `https://musicbrainz.org/artist/${mbid}`;

    // 1. Původní studiová alba
    const releaseGroups = Array.isArray(data['release-groups']) ? data['release-groups'] : [];
    for (const rg of releaseGroups) {
      if (rg['primary-type'] !== 'Album') continue;
      if (Array.isArray(rg['secondary-types']) && rg['secondary-types'].length > 0) continue;

      const parsed = parseFullDate(rg['first-release-date'], true);
      if (!parsed || !rg.title) continue;

      const rgUrl = rg.id ? `https://musicbrainz.org/release-group/${rg.id}` : artistMbUrl;
      const subjectCs = artistType === 'BAND' ? `skupiny ${artistName}` : `interpreta ${artistName}`;

      eventsToCreate.push({
        month: parsed.month,
        day: parsed.day,
        year: parsed.year,
        type: 'ALBUM_RELEASE',
        isCzOnly,
        isDeceased: false,
        artistId,
        descriptionCs: `vydání alba „${rg.title}“ ${subjectCs}`,
        descriptionEn: `the release of ${artistName}'s album "${rg.title}"`,
        sources: [rgUrl],
      });
    }

    // 2. Sólista
    if (artistType === 'MALE' || artistType === 'FEMALE') {
      const lifeSpan = data['life-span'] || {};
      const birth = parseFullDate(lifeSpan.begin);
      const death = parseFullDate(lifeSpan.end);
      const isDeceased = Boolean(lifeSpan.ended || death);
      const roleCs = artistType === 'FEMALE' ? 'zpěvačky a hudebnice' : 'zpěváka a hudebníka';

      if (birth) {
        eventsToCreate.push({
          month: birth.month,
          day: birth.day,
          year: birth.year,
          type: 'MEMBER_BIRTH',
          isCzOnly,
          isDeceased,
          artistId,
          descriptionCs: `narození ${roleCs} ${artistName}`,
          descriptionEn: `the birth of ${artistName}`,
          sources: [artistMbUrl],
        });
      }

      if (death) {
        eventsToCreate.push({
          month: death.month,
          day: death.day,
          year: death.year,
          type: 'MEMBER_DEATH',
          isCzOnly,
          isDeceased: true,
          artistId,
          descriptionCs: `úmrtí ${roleCs} ${artistName}`,
          descriptionEn: `the passing of ${artistName}`,
          sources: [artistMbUrl],
        });
      }
    }

    // 3. Členové kapely (včetně dotažení chybějícího life-span z profilu člena)
    if (artistType === 'BAND' && Array.isArray(data.relations)) {
      const seenMemberIds = new Set<string>();
      const memberRels = data.relations.filter(
        (rel: { type?: string; artist?: { type?: string; id?: string } }) =>
          rel.type === 'member of band' && rel.artist && rel.artist.type === 'Person' && rel.artist.id
      );

      // Omezíme na max. 8 hlavních členů na kapelu, ať nevyčerpáme 60s limit Vercelu
      for (const rel of memberRels.slice(0, 8)) {
        const member = rel.artist;
        if (seenMemberIds.has(member.id)) continue;
        seenMemberIds.add(member.id);

        let lifeSpan = member['life-span'] || {};
        let gender = (member.gender || '').toLowerCase();

        // Pokud v relaci chybí kompletní datum narození/úmrtí, stáhneme přímo profil člena
        if (!parseFullDate(lifeSpan.begin)) {
          await sleep(1050);
          const fullPerson = await fetchPersonLifeSpan(member.id);
          if (fullPerson) {
            lifeSpan = fullPerson.lifeSpan;
            if (fullPerson.gender) gender = fullPerson.gender;
          }
        }

        const birth = parseFullDate(lifeSpan.begin);
        const death = parseFullDate(lifeSpan.end);
        const isDeceased = Boolean(lifeSpan.ended || death);
        const memberUrl = `https://musicbrainz.org/artist/${member.id}`;
        const roleCs = gender === 'female' ? 'členky' : 'člena';

        if (birth) {
          eventsToCreate.push({
            month: birth.month,
            day: birth.day,
            year: birth.year,
            type: 'MEMBER_BIRTH',
            isCzOnly,
            isDeceased,
            artistId,
            descriptionCs: `narození ${member.name}, ${roleCs} skupiny ${artistName}`,
            descriptionEn: `the birth of ${member.name} (${artistName})`,
            sources: [memberUrl],
          });
        }

        if (death) {
          eventsToCreate.push({
            month: death.month,
            day: death.day,
            year: death.year,
            type: 'MEMBER_DEATH',
            isCzOnly,
            isDeceased: true,
            artistId,
            descriptionCs: `úmrtí ${member.name}, ${roleCs} skupiny ${artistName}`,
            descriptionEn: `the passing of ${member.name} (${artistName})`,
            sources: [memberUrl],
          });
        }
      }
    }

    return eventsToCreate;
  } catch {
    return [];
  }
}

export async function POST() {
  try {
    // Bezpečná dávka 4 kapel na 1 požadavek (kvůli 1s limitu MusicBrainz na profily členů)
    const pending = await prisma.artist.findMany({
      where: {
        calendarSyncedAt: null,
      },
      take: 4,
      orderBy: { name: 'asc' },
    });

    const totalRemainingBefore = await prisma.artist.count({
      where: { calendarSyncedAt: null },
    });

    if (pending.length === 0) {
      return NextResponse.json({
        ok: true,
        processed: 0,
        createdEvents: 0,
        remaining: 0,
        done: true,
      });
    }

    let updated = 0;
    let totalCreatedEvents = 0;

    for (const artist of pending) {
      let mbid = artist.mbid;
      let artistType = artist.artistType;
      let origin = artist.origin;
      let formedYear = artist.formedYear;
      let mbUrl = mbid ? `https://musicbrainz.org/artist/${mbid}` : null;

      if (!mbid) {
        const searchResult = await searchMusicBrainzArtist(artist.name);
        await sleep(1050);

        if (searchResult) {
          mbid = searchResult.mbid;
          artistType = searchResult.artistType;
          origin = searchResult.origin;
          formedYear = searchResult.formedYear;
          mbUrl = searchResult.mbUrl;
        }
      }

      if (mbid) {
        const events = await fetchArtistDetailsAndEvents(
          mbid,
          artist.id,
          artist.name,
          artistType,
          artist.isCzOnly
        );
        await sleep(1050);

        if (events.length > 0) {
          const created = await prisma.calendarEvent.createMany({
            data: events,
            skipDuplicates: true,
          });
          totalCreatedEvents += created.count;
        }
      }

      await prisma.artist.update({
        where: { id: artist.id },
        data: {
          mbid,
          artistType,
          origin,
          formedYear,
          sources: mbUrl ? Array.from(new Set([...artist.sources, mbUrl])) : artist.sources,
          calendarSyncedAt: new Date(),
        },
      });

      updated++;
    }

    const remaining = Math.max(0, totalRemainingBefore - pending.length);

    return NextResponse.json({
      ok: true,
      processed: updated,
      createdEvents: totalCreatedEvents,
      remaining,
      done: remaining === 0,
    });
  } catch (error) {
    console.error('MusicBrainz calendar batch error:', error);
    return NextResponse.json({ error: 'Chyba při komunikaci s MusicBrainz.' }, { status: 500 });
  }
}

export async function GET(request: Request) {
  const authHeader = request.headers.get('authorization');
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  return POST();
}
