import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma"; // Uprav cestu podle tvého projektu (např. @/prisma nebo ../lib/prisma)

// CORS hlavičky pro volání z externích webů (radiomuflon.cz / .com)
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders });
}

// Pomocná funkce pro zjištění dne, měsíce a roku ve správném časovém pásmu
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

// Formátování české věty pro kalendář
function formatCalendarSentenceCs(event: {
  year: number;
  type: string;
  isDeceased: boolean;
  descriptionCs: string;
}, currentYear: number): string {
  const years = currentYear - event.year;
  const desc = event.descriptionCs.trim();

  if (years <= 0) {
    return `${desc} (${event.year}).`;
  }

  if (event.type === "MEMBER_BIRTH") {
    return event.isDeceased
      ? `Dnes by se ${desc} dožil ${years} let (${event.year}).`
      : `Dnes slaví ${years}. narozeniny ${desc} (${event.year}).`;
  }

  return `Dnes je ${years}. výročí ${desc} (${event.year}).`;
}

// Formátování anglické věty pro kalendář
function formatCalendarSentenceEn(event: {
  year: number;
  type: string;
  isDeceased: boolean;
  descriptionEn: string;
}, currentYear: number): string {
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

// Anglické řadové číslovky (1st, 2nd, 3rd, 4th...)
function getOrdinalEn(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const langParam = (searchParams.get("lang") || "cs").toLowerCase();
    const isCz = langParam === "cs" || langParam === "cz";

    const rawArtist = searchParams.get("artist")?.trim() || "";
    const title = searchParams.get("title")?.trim() || "";

    const { day, month, year: currentYear } = getDateParts(isCz);

    // 1. NAČTENÍ KALENDÁŘE PRO DNEŠNÍ DEN
    const rawEvents = await prisma.calendarEvent.findMany({
      where: {
        month,
        day,
        ...(isCz ? {} : { isCzOnly: false }), // Na .com skryjeme čistě české události
      },
      orderBy: {
        year: "asc", // Od nejstaršího výročí po nejnovější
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

    // 2. NAČTENÍ SKLADBY A KAPELY (pokud přišly v parametrech)
    let story = null;

    if (rawArtist && title) {
      // Hledáme skladbu podle přesného názvu a rawArtist (case-insensitive)
      // Fallback: pokud se neshoduje rawArtist (např. kvůli "feat."), zkusíme najít přes mainArtist.name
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
        // Spojíme unikátní ověřené zdroje ze skladby i kapely
        const combinedSources = Array.from(
          new Set([...(track.sources || []), ...(artist.sources || [])])
        );

        story = {
          trackId: track.id,
          artist: artist.name,
          rawArtist: track.rawArtist,
          featured: track.featured,
          title: track.title,
          album: track.album,
          releaseYear: track.releaseYear,
          // Text ke skladbě (pokud není, web může zobrazit perex/bio kapely)
          trackTrivia: isCz ? track.triviaCs : track.triviaEn,
          // Informace o kapele
          artistInfo: {
            origin: artist.origin,
            formedYear: artist.formedYear,
            members: artist.members,
            perex: isCz ? artist.perexCs : artist.perexEn,
            bio: isCz ? artist.bioCs : artist.bioEn,
            trivia: isCz ? artist.triviaCs : artist.triviaEn,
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
          // Krátká cache na Vercel Edge (60s), aby se ušetřily dotazy do DB při špičce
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
