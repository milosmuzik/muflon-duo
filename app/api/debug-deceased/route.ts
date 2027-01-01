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

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const testName = searchParams.get("name") || "Ole Beich";

    // Test MusicBrainz for the name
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
        // Try both plain and with inc
        const detailUrl = `https://musicbrainz.org/ws/2/artist/${person.id}?fmt=json`;
        const dRes = await fetch(detailUrl, { headers: { "User-Agent": USER_AGENT } });
        const dData = await dRes.json();

        mbResult = {
          searched: testName,
          mbid: person.id,
          matchedName: person.name,
          type: person.type,
          score: person.score,
          lifeSpan: dData["life-span"] || null,
          ended: dData["life-span"]?.ended || null,
          begin: dData["life-span"]?.begin || null,
          end: dData["life-span"]?.end || null,
          hasLifeSpanKey: "life-span" in dData,
          topLevelKeys: Object.keys(dData).slice(0, 15),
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
