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
    deathYear: number | null;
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
    const cleanDesc = desc.replace(/^narozen\u00ed\s+/i, "");
    const ageAtDeath = event.deathYear ? event.deathYear - event.year : null;
    const deathPart = event.deathYear
      ? `, bohu\u017eel zem\u0159el v roce ${event.deathYear}${ageAtDeath ? ` (ve v\u011bku ${ageAtDeath} let)` : ""}`
      : "";
    return `Dnes by se do\u017eil ${years} let \u2013 ${cleanDesc}${deathPart}.`;
  }

  return `Dnes je ${years}. v\u00fdro\u010d\u00ed ${desc} (${event.year}).`;
}

function formatCalendarSentenceEn(
  event: {
    year: number;
    type: string;
    isDeceased: boolean;
    deathYear: number | null;
    descriptionEn: string;
  },
  currentYear: number
): string {
  const years = currentYear - event.year;
  const desc = event.descriptionEn.trim();

  if (years <= 0) {
    return `${desc} (${event.year}).`;
  }

  if (event.type === "MEMBER_BIRTH" && event.isDeceased) {
    const cleanDesc = desc.replace(/^(the )?birth of\s+/i, "");
    const ageAtDeath = event.deathYear ? event.deathYear - event.year : null;
    const deathPart = event.deathYear
      ? ` He died in ${event.deathYear}${ageAtDeath ? ` at the age of ${ageAtDeath}` : ""}.`
      : "";
    return `Today marks what would have been the ${getOrdinalEn(years)} birthday of ${cleanDesc}.${deathPart}`;
  }

  if (event.type === "MEMBER_BIRTH") {
    return `Today marks the ${getOrdinalEn(years)} birthday of ${desc} (${event.year}).`;
  }

  return `Today marks the ${getOrdinalEn(years)} anniversary of ${desc} (${event.year}).`;
}

function getOrdinalEn(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/**
 * Returns null if the trivia is just a restatement of the structured origin.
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

  const originWords = o.split(/[\s,]+/).filter((w) => w.length > 2);
  const mentionsOrigin = originWords.some((w) => t.includes(w));
  const isShort = trivia.length < 120;
  const looksLikeOriginOnly =
    isShort &&
    mentionsOrigin &&
    (t.includes("poch\u00e1z") ||
      t.includes("from ") ||
      t.includes("based in") ||
      t.includes("formed in") ||
      t.includes("originates") ||
      t.includes("zalo\u017een") ||
      t.includes("z italsk") ||
      t.includes("z americk") ||
      t.includes("z britsk") ||
      t.includes("z \u0161v\u00e9dsk") ||
      t.includes("z n\u011bmeck") ||
      t.includes("z finsk") ||
      t.includes("z norsk") ||
      t.includes("z polsk") ||
      t.includes("z \u010desk"));

  const simpleOriginPattern = new RegExp(
    `^${name.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&")}\\s+(poch\u00e1z[e\u011b]j[i\u00ed]?|is from|are from|comes? from|based in|formed in|originates)\\s`,
    "i"
  );

  if (looksLikeOriginOnly || simpleOriginPattern.test(trivia.trim())) {
    return null;
  }

  return trivia;
}

/**
 * Strips a leading sentence from bio/perex if it only restates origin or formed year.
 * Keeps the rest of the text intact.
 */
function stripLeadingOriginSentence(
  text: string | null | undefined,
  origin: string | null | undefined,
  formedYear: number | null | undefined
): string | null {
  if (!text) return null;
  if (!origin && !formedYear) return text;

  // Split into sentences (rough)
  const sentences = text.split(/(?<=[.!?])\s+/);
  if (sentences.length === 0) return text;

  const first = sentences[0].toLowerCase();
  const o = (origin || "").toLowerCase();
  const originWords = o.split(/[\s,]+/).filter((w) => w.length > 2);
  const mentionsOrigin = originWords.length > 0 && originWords.some((w) => first.includes(w));
  const mentionsYear = formedYear && first.includes(String(formedYear));

  const isOriginLead =
    mentionsOrigin &&
    (first.includes("poch\u00e1z") ||
      first.includes("originates") ||
      first.includes("from ") ||
      first.includes("based in") ||
      first.includes("formed") ||
      first.includes("zalo\u017een") ||
      first.includes("vznik"));

  // Only strip if the first sentence is primarily about origin/year
  // and is reasonably short (not a long bio sentence with other info)
  if (isOriginLead && sentences[0].length < 180) {
    const rest = sentences.slice(1).join(" ").trim();
    return rest || null;
  }

  return text;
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

        const rawBio = isCz ? artist.bioCs : artist.bioEn;
        const rawPerex = isCz ? artist.perexCs : artist.perexEn;
        const cleanedBio = stripLeadingOriginSentence(rawBio, artist.origin, artist.formedYear);
        const cleanedPerex = stripLeadingOriginSentence(rawPerex, artist.origin, artist.formedYear);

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
            perex: cleanedPerex,
            bio: cleanedBio,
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
