import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { CalendarEventType } from '@prisma/client';
import { hasValidSources, filterAllowedSources } from '@/lib/source-whitelist';

export const dynamic = 'force-dynamic';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const MONTHS_CS = [
  '',
  'ledna',
  'února',
  'března',
  'dubna',
  'května',
  'června',
  'července',
  'srpna',
  'září',
  'října',
  'listopadu',
  'prosince',
];

const MONTHS_EN = [
  '',
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function getOrdinalEn(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function getDatePartsForTimezone(timeZone: string): { year: number; month: number; day: number } {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const [y, m, d] = formatter.format(now).split('-').map((val) => parseInt(val, 10));
  return { year: y, month: m, day: d };
}

function isRoundAnniversary(years: number): boolean {
  if (years <= 0) return false;
  return years % 5 === 0 || years === 1;
}

function getEventPriority(type: CalendarEventType, years: number): number {
  let score = 0;
  if (isRoundAnniversary(years)) score += 100;
  if (type === 'MEMBER_DEATH') score += 40;
  else if (type === 'TOUR_CONCERT') score += 30;
  else if (type === 'ALBUM_RELEASE') score += 20;
  else if (type === 'MEMBER_BIRTH') score += 10;
  // Mírné zvýhodnění starších klasických milníků při shodě
  score += Math.min(years, 60) * 0.1;
  return score;
}

function formatSentenceCs(
  day: number,
  month: number,
  year: number,
  anniversary: number,
  type: CalendarEventType,
  isDeceased: boolean,
  deathYear: number | null,
  descriptionCs: string
): string {
  const dateLabel = `${day}. ${MONTHS_CS[month]} ${year}`;

  if (anniversary === 0) {
    return `Dnes, ${dateLabel}, došlo k události: ${descriptionCs}.`;
  }

  if (type === 'MEMBER_BIRTH' && isDeceased) {
    const cleaned = descriptionCs.replace(/^narození\s+/i, '');
    const ageAtDeath = deathYear ? deathYear - year : null;
    const deathPart = deathYear
      ? `, bohužel zemřel v roce ${deathYear}${ageAtDeath ? ` (ve věku ${ageAtDeath} let)` : ''}`
      : '';
    return `Dnes by se dožil ${anniversary} let – ${cleaned}${deathPart}.`;
  }

  if (type === 'MEMBER_BIRTH' && !isDeceased) {
    const cleaned = descriptionCs.replace(/^narození\s+/i, '');
    return `Dnes slaví ${anniversary}. narozeniny ${cleaned} (narozen/a ${dateLabel}).`;
  }

  return `Dnes je ${anniversary}. výročí události: ${descriptionCs} (${dateLabel}).`;
}

function formatSentenceEn(
  day: number,
  month: number,
  year: number,
  anniversary: number,
  type: CalendarEventType,
  isDeceased: boolean,
  deathYear: number | null,
  descriptionEn: string
): string {
  const dateLabel = `${MONTHS_EN[month]} ${day}, ${year}`;

  if (anniversary === 0) {
    return `Today, ${dateLabel}, marks ${descriptionEn}.`;
  }

  if (type === 'MEMBER_BIRTH' && isDeceased) {
    const cleaned = descriptionEn.replace(/^(the )?birth of\s+/i, '');
    const ageAtDeath = deathYear ? deathYear - year : null;
    const deathPart = deathYear
      ? ` He died in ${deathYear}${ageAtDeath ? ` at the age of ${ageAtDeath}` : ''}.`
      : '';
    return `Today marks what would have been the ${getOrdinalEn(anniversary)} birthday of ${cleaned}.${deathPart}`;
  }

  if (type === 'MEMBER_BIRTH' && !isDeceased) {
    const cleaned = descriptionEn.replace(/^the birth of\s+/i, '');
    return `Today, ${cleaned} celebrates their ${getOrdinalEn(anniversary)} birthday (born ${dateLabel}).`;
  }

  return `Today marks the ${getOrdinalEn(anniversary)} anniversary of ${descriptionEn} on ${dateLabel}.`;
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const streamParam = (searchParams.get('stream') || 'global').toLowerCase();
    const isGlobal = streamParam === 'global';

    // CZ stream jede podle pražského času, Global jede podle UTC
    const timeZone = isGlobal ? 'UTC' : 'Europe/Prague';
    const { year: currentYear, month, day } = getDatePartsForTimezone(timeZone);

    const rawEvents = await prisma.calendarEvent.findMany({
      where: {
        month,
        day,
        ...(isGlobal ? { isCzOnly: false } : {}),
      },
      include: {
        artist: {
          select: {
            name: true,
            slug: true,
          },
        },
      },
    });

    // Odfiltrujeme případné nesmysly z budoucnosti, události bez platných zdrojů a spočítáme výročí + prioritu
    const enriched = rawEvents
      .map((ev) => {
        const anniversary = currentYear - ev.year;
        if (anniversary < 0) return null;

        // Validace zdrojů – událost musí mít alespoň jeden whitelistovaný zdroj
        if (!hasValidSources(ev.sources)) return null;

        const priority = getEventPriority(ev.type, anniversary);
        const text = isGlobal
          ? formatSentenceEn(
              day,
              month,
              ev.year,
              anniversary,
              ev.type,
              ev.isDeceased,
              ev.deathYear,
              ev.descriptionEn
            )
          : formatSentenceCs(
              day,
              month,
              ev.year,
              anniversary,
              ev.type,
              ev.isDeceased,
              ev.deathYear,
              ev.descriptionCs
            );

        return {
          id: ev.id,
          year: ev.year,
          anniversary,
          isRound: isRoundAnniversary(anniversary),
          type: ev.type,
          artistName: ev.artist?.name ?? null,
          artistSlug: ev.artist?.slug ?? null,
          text,
          sources: filterAllowedSources(ev.sources),
          priority,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => b.priority - a.priority)
      .slice(0, 7) // Maximálně 7 událostí na den
      .map(({ priority, ...rest }) => rest);

    return NextResponse.json(
      {
        ok: true,
        stream: isGlobal ? 'GLOBAL' : 'CZ',
        timeZone,
        date: { year: currentYear, month, day },
        count: enriched.length,
        emptyMessage: isGlobal
          ? 'No verified rock or metal anniversaries recorded for today.'
          : 'Dnes žádné ověřené hudební výročí nemáme.',
        events: enriched,
      },
      { headers: CORS_HEADERS }
    );
  } catch (error) {
    console.error('Calendar API error:', error);
    return NextResponse.json(
      { ok: false, error: 'Chyba při načítání kalendáře.' },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
