import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const USER_AGENT = "RadioMuflon/2.0 (https://radiomuflon.com; info@radiomuflon.com)";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, x-bot-token",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

function extractNameFromDescription(descriptionEn: string, descriptionCs?: string): string | null {
  // EN: "birth of Ole Beich" or "the birth of Ole Beich (L.A. Guns)"
  let m = descriptionEn.match(/(?:the )?birth of\s+(.+?)(?:\s*\(|$)/i);
  if (m) return m[1].trim();

  // Fallback CS: "narození zpěváka Ole Beich" or similar
  if (descriptionCs) {
    m = descriptionCs.match(/narození\s+(?:zpěváka|zpěvačky|hudebníka|hudebnice)?\s*(.+?)(?:\s*\(|$)/i);
    if (m) return m[1].trim();
  }

  return null;
}

async function lookupDeathYear(name: string): Promise<number | null> {
  try {
    // Clean name: remove extra spaces, common suffixes
    const cleanName = name.replace(/\s+/g, " ").trim();

    const searchUrl = `https://musicbrainz.org/ws/2/artist/?query=artist:"${encodeURIComponent(
      cleanName
    )}"&fmt=json&limit=5`;
    const sRes = await fetch(searchUrl, { headers: { "User-Agent": USER_AGENT } });
    if (!sRes.ok) return null;
    const sData = await sRes.json();
    const candidates = Array.isArray(sData.artists) ? sData.artists : [];

    // Prefer Person type, but accept high-score matches even if type is missing
    const person =
      candidates.find((c: any) => c.type === "Person" && Number(c.score || 0) >= 60) ||
      candidates.find((c: any) => Number(c.score || 0) >= 85);

    if (!person?.id) return null;

    await sleep(1100);

    const detailUrl = `https://musicbrainz.org/ws/2/artist/${person.id}?fmt=json`;
    const dRes = await fetch(detailUrl, { headers: { "User-Agent": USER_AGENT } });
    if (!dRes.ok) return null;
    const dData = await dRes.json();

    const end = dData["life-span"]?.end;
    if (!end) return null;
    const year = Number(String(end).slice(0, 4));
    return Number.isInteger(year) && year >= 1950 && year <= new Date().getFullYear() ? year : null;
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const limit = Math.min(Number(body.limit) || 20, 50);

    const events = await prisma.calendarEvent.findMany({
      where: {
        type: "MEMBER_BIRTH",
        OR: [{ isDeceased: false }, { deathYear: null }],
      },
      take: limit,
      orderBy: { createdAt: "asc" },
    });

    let updated = 0;
    const log: string[] = [];

    for (const ev of events) {
      const name = extractNameFromDescription(ev.descriptionEn, ev.descriptionCs);
      if (!name) {
        log.push(`skip (no name): ${ev.descriptionEn.slice(0, 80)}`);
        continue;
      }

      const deathYear = await lookupDeathYear(name);
      if (deathYear) {
        await prisma.calendarEvent.update({
          where: { id: ev.id },
          data: {
            isDeceased: true,
            deathYear,
          },
        });
        updated++;
        log.push(`updated: ${name} → died ${deathYear}`);
      } else {
        log.push(`alive or unknown: ${name}`);
      }
    }

    return NextResponse.json(
      {
        ok: true,
        scanned: events.length,
        updated,
        log,
        message: `Scanned ${events.length} MEMBER_BIRTH events, updated ${updated} with death years from MusicBrainz.`,
      },
      { headers: CORS_HEADERS }
    );
  } catch (error: any) {
    console.error("cleanup-deceased error:", error);
    return NextResponse.json(
      {
        ok: false,
        error: "Cleanup failed",
        detail: error?.message || String(error),
        code: error?.code,
      },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
