import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { CalendarEventType } from "@prisma/client";
import { isAllowedSource, filterAllowedSources } from "@/lib/source-whitelist";

export const dynamic = "force-dynamic";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, x-bot-token",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(request: NextRequest) {
  try {
    // Simple token auth
    const token = request.headers.get("x-bot-token");
    if (!token || token !== process.env.BOT_TOKEN) {
      return NextResponse.json(
        { ok: false, error: "Unauthorized" },
        { status: 401, headers: CORS_HEADERS }
      );
    }

    const body = await request.json();

    const {
      month,
      day,
      year,
      type,
      descriptionCs,
      descriptionEn,
      isCzOnly = false,
      isDeceased = false,
      deathYear = null,
      artistName,
      sources = [],
    } = body;

    // Basic validation
    if (
      !month ||
      !day ||
      !year ||
      !descriptionCs ||
      !descriptionEn ||
      !type
    ) {
      return NextResponse.json(
        { ok: false, error: "Missing required fields: month, day, year, type, descriptionCs, descriptionEn" },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    const validTypes: CalendarEventType[] = [
      "ALBUM_RELEASE",
      "MEMBER_BIRTH",
      "MEMBER_DEATH",
      "TOUR_CONCERT",
    ];

    if (!validTypes.includes(type)) {
      return NextResponse.json(
        { ok: false, error: "Invalid type" },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1950 || year > new Date().getFullYear()) {
      return NextResponse.json(
        { ok: false, error: "Invalid date values" },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    // Optional deathYear validation (only meaningful for deceased MEMBER_BIRTH)
    let parsedDeathYear: number | null = null;
    if (deathYear != null) {
      const dy = Number(deathYear);
      if (!Number.isInteger(dy) || dy < 1950 || dy > new Date().getFullYear()) {
        return NextResponse.json(
          { ok: false, error: "Invalid deathYear" },
          { status: 400, headers: CORS_HEADERS }
        );
      }
      parsedDeathYear = dy;
    }

    // Whitelist validation for sources
    const sourceList = Array.isArray(sources) ? sources.filter(Boolean) : [];
    if (sourceList.length === 0) {
      return NextResponse.json(
        { ok: false, error: "At least one source is required" },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    const invalidSources = sourceList.filter((url: string) => !isAllowedSource(url));
    if (invalidSources.length > 0) {
      return NextResponse.json(
        {
          ok: false,
          error: "One or more sources are not on the approved whitelist",
          invalidSources,
        },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    const validSources = filterAllowedSources(sourceList);

    // Optional: link to existing artist
    let artistId: string | undefined;
    if (artistName) {
      const artist = await prisma.artist.findFirst({
        where: { name: { equals: artistName, mode: "insensitive" } },
        select: { id: true },
      });
      if (artist) artistId = artist.id;
    }

    // Upsert-like: skip if exact duplicate exists
    const existing = await prisma.calendarEvent.findFirst({
      where: {
        month,
        day,
        year,
        type,
        descriptionEn,
      },
    });

    if (existing) {
      return NextResponse.json(
        { ok: true, skipped: true, id: existing.id, message: "Already exists" },
        { headers: CORS_HEADERS }
      );
    }

    const event = await prisma.calendarEvent.create({
      data: {
        month,
        day,
        year,
        type,
        descriptionCs: descriptionCs.trim(),
        descriptionEn: descriptionEn.trim(),
        isCzOnly: Boolean(isCzOnly),
        isDeceased: Boolean(isDeceased),
        deathYear: parsedDeathYear,
        artistId,
        sources: validSources,
      },
    });

    return NextResponse.json(
      { ok: true, id: event.id, created: true },
      { headers: CORS_HEADERS }
    );
  } catch (error) {
    console.error("Bot calendar error:", error);
    return NextResponse.json(
      { ok: false, error: "Internal error" },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
