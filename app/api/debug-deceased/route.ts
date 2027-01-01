import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const USER_AGENT = "RadioMuflon/2.0 (https://radiomuflon.com; info@radiomuflon.com)";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

function extractNameFromDescription(descriptionEn: string, descriptionCs?: string): string | null {
  let m = descriptionEn.match(/(?:the )?birth of\s+(.+?)(?:\s*\(|$)/i);
  if (m) return m[1].trim();

  if (descriptionCs) {
    m = descriptionCs.match(/narození\s+(?:zpěváka|zpěvačky|hudebníka|hudebnice)?\s*(.+?)(?:\s*\(|$)/i);
    if (m) return m[1].trim();
  }
  return null;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const testName = searchParams.get("name") || "Ole Beich";
    const limit = Math.min(Number(searchParams.get("limit")) || 5, 10);

    // 1. Sample of existing MEMBER_BIRTH events
    const events = await prisma.calendarEvent.findMany({
      where: { type: "MEMBER_BIRTH" },
      take: limit,
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        descriptionEn: true,
        descriptionCs: true,
        isDeceased: true,
        deathYear: true,
      },
    });

    const samples = events.map((ev) => ({
      descriptionEn: ev.descriptionEn,
      descriptionCs: ev.descriptionCs,
      extracted: extractNameFromDescription(ev.descriptionEn, ev.descriptionCs),
      isDeceased: ev.isDeceased,
      deathYear: ev.deathYear,
    }));

    // 2. Test MusicBrainz for a specific name
    let mbResult: any = null;
    try {
      const searchUrl = `https://musicbrainz.org/ws/2/artist/?query=artist:"${encodeURIComponent(
        testName
      )}"&fmt=json&limit=3`;
      const sRes = await fetch(searchUrl, { headers: { "User-Agent": USER_AGENT } });
      const sData = await sRes.json();
      const candidates = Array.isArray(sData.artists) ? sData.artists : [];
      const person = candidates.find((c: any) => c.type === "Person") || candidates[0];

      if (person?.id) {
        await sleep(1100);
        const detailUrl = `https://musicbrainz.org/ws/2/artist/${person.id}?fmt=json`;
        const dRes = await fetch(detailUrl, { headers: { "User-Agent": USER_AGENT } });
        const dData = await dRes.json();
        mbResult = {
          searched: testName,
          matchedName: person.name,
          type: person.type,
          score: person.score,
          lifeSpan: dData["life-span"],
          end: dData["life-span"]?.end || null,
        };
      } else {
        mbResult = { searched: testName, error: "no candidates", candidates: candidates.slice(0, 2) };
      }
    } catch (e: any) {
      mbResult = { searched: testName, error: e.message };
    }

    return NextResponse.json(
      {
        ok: true,
        samples,
        musicBrainzTest: mbResult,
      },
      { headers: CORS_HEADERS }
    );
  } catch (error: any) {
    return NextResponse.json(
      { ok: false, error: error?.message || String(error) },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
