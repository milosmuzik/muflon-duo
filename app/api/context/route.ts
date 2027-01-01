import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders });
}

function getDateParts(isCz: boolean) {
  const timeZone = isCz ? "Europe/Prague" : "UTC";
  const now = new Date();
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  });

  const parts = formatter.formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value || 0);

  return {
    day: get("day"),
    month: get("month"),
    year: get("year"),
  };
}

function formatCalendarSentenceCs(
  event: {
    year: number;
    type: string;
    isDeceased: boolean;
    descriptionCs: string;
  },
  currentYear: number
): string {
  const years = currentYear - event.year;
  const desc = event.descriptionCs.trim();

  if (years <= 0) {
    return `${desc} (${event.year}).`;
  }

  if (event.type === "MEMBER_BIRTH" && event.isDeceased) {
    const cleanDesc = desc.replace(/^narození\s+/i, "");
    return `Dnes by oslavil(a) ${years}. narozeniny – ${cleanDesc} (${event.year}).`;
  }

  return `Dnes je ${years}. výročí ${desc} (${event.year}).`;
}

function formatCalendarSentenceEn(
  event: {
    year: number;
    type: string;
    isDeceased: boolean;
    descriptionEn: string;
  },
  currentYear: number
): string {
  const years = currentYear - event.year;
  const desc = event.descriptionEn.trim();

  if (years <= 0) {
    return `${desc} (${event.year}).`;
  }

  if (event.type === "MEMBER_BIRTH") {
    return event.isDeceased
      ? `Today marks what would have been the ${getOrdinalEn(years)} birthday of ${desc} (${event.year}).`
      : `Today marks the ${getOrdinalEn(years)} birthday of ${desc} (${event.year}).`;
  }

  return `Today marks the ${getOrdinalEn(years)} anniversary of ${desc} (${event.year}).`;
}

function getOrdinalEn(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/**
 * Returns null if the trivia is just a restatement of the structured origin
 * (already shown in the header as "Původ: ...").
 */
function filterRedundantTrivia(
  trivia: string | null | undefined,
  origin: string | null | undefined,
  artistName: string
): string | null {
  if (!trivia || !origin) return trivia || null;

  const t = trivia.toLowerCase();
  const o = origin.toLowerCase();
  const name = artistName.toLowerCase();

  // Short trivia that mainly just says where they are from
  const originWords = o.split(/[\s,]+/).filter((w) => w.length > 2);
  const mentionsOrigin = originWords.some((w) => t.includes(w));
  const isShort = trivia.length < 120;
  const looksLikeOriginOnly =
    isShort &&
    mentionsOrigin &&
    (t.includes("pocház") ||
      t.includes("from ") ||
      t.includes("based in") ||
      t.includes("formed in") ||
      t.includes("založen") ||
      t.includes("z italsk") ||
      t.includes("z americk") ||
      t.includes("z britsk") ||
      t.includes("z švédsk") ||
      t.includes("z německ") ||
      t.includes("z finsk") ||
      t.includes("z norsk") ||
      t.includes("z polsk") ||
      t.includes("z česk"));

  // Also catch exact patterns like "X pocházejí z Y."
  const simpleOriginPattern = new RegExp(
    `^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+(pocház[eě]j[ií]?|is from|are from|comes? from|based in|formed in)\\s`,
    "i"
  );

  if (looksLikeOriginOnly || simpleOriginPattern.test(trivia.trim())) {
    return null;
  }

  return trivia;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const langParam = (searchParams.get("lang") || "cs").toLowerCase();
    const isCz = langParam === "cs" || langParam === "cz";

    const rawArtist = searchParams.get("artist")?.trim() || "";
    const title = searchParams.get("title")?.trim() || "";

    const { day, month, year: currentYear } = getDateParts(isCz);

    const rawEvents = await prisma.calendarEvent.findMany({
      where: {
        month,
        day,
        ...(isCz ? {} : { isCzOnly: false }),
      },
      orderBy: {
        year: "asc",
      },
    });

    const calendar = rawEvents.map((ev) => ({
      id: ev.id,
      year: ev.year,
      type: ev.type,
      text: isCz
        ? formatCalendarSentenceCs(ev, currentYear)
        : formatCalendarSentenceEn(ev, currentYear),
      sources: ev.sources,
    }));

    let story = null;

    if (rawArtist && title) {
      const track = await prisma.track.findFirst({
        where: {
          title: { equals: title, mode: "insensitive" },
          OR: [
            { rawArtist: { equals: rawArtist, mode: "insensitive" } },
            { mainArtist: { name: { equals: rawArtist, mode: "insensitive" } } },
          ],
        },
        include: {
          mainArtist: true,
        },
      });

      if (track) {
        const artist = track.mainArtist;
        const combinedSources = Array.from(
          new Set([...(track.sources || []), ...(artist.sources || [])])
        );

        const rawTrivia = isCz ? artist.triviaCs : artist.triviaEn;
        const filteredTrivia = filterRedundantTrivia(rawTrivia, artist.origin, artist.name);

        story = {
          trackId: track.id,
          artist: artist.name,
          rawArtist: track.rawArtist,
          featured: track.featured,
          title: track.title,
          album: track.album,
          releaseYear: track.releaseYear,
          trackTrivia: isCz ? track.triviaCs : track.triviaEn,
          artistInfo: {
            origin: artist.origin,
            formedYear: artist.formedYear,
            members: artist.members,
            perex: isCz ? artist.perexCs : artist.perexEn,
            bio: isCz ? artist.bioCs : artist.bioEn,
            trivia: filteredTrivia,
          },
          sources: combinedSources,
        };
      }
    }

    return NextResponse.json(
      {
        meta: {
          lang: isCz ? "cs" : "en",
          date: `${currentYear}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
          timezone: isCz ? "Europe/Prague" : "UTC",
        },
        story,
        calendar,
      },
      {
        status: 200,
        headers: {
          ...corsHeaders,
          "Cache-Control": "public, s-maxage=60, stale-while-revalidate=120",
        },
      }
    );
  } catch (error) {
    console.error("API /api/context error:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500, headers: corsHeaders }
    );
  }
}
