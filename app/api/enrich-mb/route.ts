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

// Ověří přesný formát YYYY-MM-DD (odfiltruje neúplná data typu "1986" nebo "1986-05")
function parseFullDate(dateStr?: string | null): { year: number; month: number; day: number } | null {
  if (!dateStr) return null;
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;

  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);

  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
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

async function fetchArtistDetailsAndEvents(
  mbid: string,
  artistId: string,
  artistName: string,
  artistType: ArtistType,
  isCzOnly: boolean
) {
  try {
    // Načteme původní alba (release-groups) a vazby na členy (artist-rels) v jednom dotazu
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

    // 1. Původní studiová alba (pouze primární typ "Album" bez vedlejších typů jako Live/Compilation/Remix)
    const releaseGroups = Array.isArray(data['release-groups']) ? data['release-groups'] : [];
    for (const rg of releaseGroups) {
      if (rg['primary-type'] !== 'Album') continue;
      if (Array.isArray(rg['secondary-types']) && rg['secondary-types'].length > 0) continue;

      const parsed = parseFullDate(rg['first-release-date']);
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

    // 2. Sólista (narození a případné úmrtí přímo z profilu)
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

    // 3. Členové kapely (z relací "member of band")
    if (artistType === 'BAND' && Array.isArray(data.relations)) {
      const seenMemberIds = new Set<string>();

      for (const rel of data.relations) {
        if (rel.type !== 'member of band' || !rel.artist || rel.artist.type !== 'Person') continue;
        const member = rel.artist;
        if (!member.id || seenMemberIds.has(member.id)) continue;
        seenMemberIds.add(member.id);

        const lifeSpan = member['life-span'] || {};
        const birth = parseFullDate(lifeSpan.begin);
        const death = parseFullDate(lifeSpan.end);
        const isDeceased = Boolean(lifeSpan.ended || death);
        const memberUrl = `https://musicbrainz.org/artist/${member.id}`;
        const gender = (member.gender || '').toLowerCase();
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
    // Najdeme interprety, kteří ještě nebyli synchronizováni pro kalendář (včetně nově přidaných kapel)
    const pending = await prisma.artist.findMany({
      where: {
        calendarSyncedAt: null,
      },
      take: 10, // Bezpečná dávka pro limit 60s a 1 req/s na MusicBrainz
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
      // Pokud už kapela má MBID, nemusíme ji znovu vyhledávat podle jména
      let mbid = artist.mbid;
      let artistType = artist.artistType;
      let origin = artist.origin;
      let formedYear = artist.formedYear;
      let mbUrl = mbid ? `https://musicbrainz.org/artist/${mbid}` : null;

      if (!mbid) {
        const searchResult = await searchMusicBrainzArtist(artist.name);
        await sleep(1100);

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
        await sleep(1100);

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
