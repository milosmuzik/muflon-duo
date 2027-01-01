import { NextRequest, NextResponse } from "next/server";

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
    // Known MBID for Ole Beich from earlier research
    const knownMbid = "02a1df23-ef1b-4891-b4ee-81d2b85024aa";

    const results: any = { searched: testName };

    // 1. Search
    try {
      const searchUrl = `https://musicbrainz.org/ws/2/artist/?query=artist:"${encodeURIComponent(
        testName
      )}"&fmt=json&limit=3`;
      const sRes = await fetch(searchUrl, { headers: { "User-Agent": USER_AGENT } });
      results.searchStatus = sRes.status;
      const sData = await sRes.json();
      results.searchCount = sData.count || 0;
      results.searchArtists = (sData.artists || []).slice(0, 2).map((a: any) => ({
        name: a.name,
        type: a.type,
        score: a.score,
        id: a.id,
      }));
    } catch (e: any) {
      results.searchError = e.message;
    }

    await sleep(1100);

    // 2. Direct MBID lookup
    try {
      const detailUrl = `https://musicbrainz.org/ws/2/artist/${knownMbid}?fmt=json`;
      const dRes = await fetch(detailUrl, { headers: { "User-Agent": USER_AGENT } });
      results.detailStatus = dRes.status;
      if (dRes.ok) {
        const dData = await dRes.json();
        results.detail = {
          name: dData.name,
          type: dData.type,
          lifeSpan: dData["life-span"] || null,
          begin: dData["life-span"]?.begin || null,
          end: dData["life-span"]?.end || null,
          ended: dData["life-span"]?.ended || null,
        };
      } else {
        results.detailError = `HTTP ${dRes.status}`;
      }
    } catch (e: any) {
      results.detailError = e.message;
    }

    return NextResponse.json({ ok: true, results }, { headers: CORS_HEADERS });
  } catch (error: any) {
    return NextResponse.json(
      { ok: false, error: error?.message || String(error) },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
