import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

const USER_AGENT = "RadioMuflon/2.0 (https://radiomuflon.com; info@radiomuflon.com)";
const GEMINI_MODEL = "gemini-3.5-flash-lite"; // Osvědčený stabilní model pro JSON a překlady
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// 1. Získání sestavy z MusicBrainz
async function fetchMusicBrainzArtist(mbid: string | null, name: string) {
  try {
    let targetMbid = mbid;

    if (!targetMbid) {
      const searchUrl = `https://musicbrainz.org/ws/2/artist/?query=artist:(${encodeURIComponent(name)})&fmt=json&limit=1`;
      const sRes = await fetch(searchUrl, { headers: { "User-Agent": USER_AGENT } });
      if (!sRes.ok) return null;
      const sData = await sRes.json();
      targetMbid = sData.artists?.[0]?.id || null;
      await sleep(1100);
    }

    if (!targetMbid) return null;

    const detailUrl = `https://musicbrainz.org/ws/2/artist/${targetMbid}?inc=artist-rels&fmt=json`;
    const dRes = await fetch(detailUrl, { headers: { "User-Agent": USER_AGENT } });
    if (!dRes.ok) return null;
    const dData = await dRes.json();

    const members: string[] = [];
    if (Array.isArray(dData.relations)) {
      for (const rel of dData.relations) {
        if (rel.type === "member of band" && !rel.ended && rel.artist?.name) {
          if (!members.includes(rel.artist.name)) {
            members.push(rel.artist.name);
          }
        }
      }
    }

    return {
      mbid: targetMbid,
      members: members.slice(0, 12),
      sourceUrl: `https://musicbrainz.org/artist/${targetMbid}`,
    };
  } catch {
    return null;
  }
}

// 2. Získání ověřené biografie z TheAudioDB
async function fetchAudioDbArtist(name: string) {
  try {
    const url = `https://www.theaudiodb.com/api/v1/json/2/search.php?s=${encodeURIComponent(name)}`;
    const res = await fetch(url);
    if (!res.ok) return { bioRaw: null, sourceUrl: null, status: `ADB HTTP ${res.status}` };
    const data = await res.json();
    const artist = data.artists?.[0];
    if (!artist || !artist.strBiographyEN) {
      return { bioRaw: null, sourceUrl: null, status: "ADB bez biografie" };
    }

    return {
      bioRaw: artist.strBiographyEN.trim(),
      sourceUrl: artist.idArtist ? `https://www.theaudiodb.com/artist/${artist.idArtist}` : null,
      status: "ADB OK",
    };
  } catch (e: any) {
    return { bioRaw: null, sourceUrl: null, status: `ADB err: ${e?.message}` };
  }
}

// 3. Získání alba a roku vydání skladby z MusicBrainz
async function fetchMusicBrainzTrack(artistName: string, trackTitle: string) {
  try {
    const query = `recording:(${trackTitle}) AND artist:(${artistName})`;
    const url = `https://musicbrainz.org/ws/2/recording/?query=${encodeURIComponent(query)}&fmt=json&limit=10`;
    const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
    if (!res.ok) return null;
    const data = await res.json();

    const recordings = data.recordings || [];
    for (const rec of recordings) {
      const releases = rec.releases || [];
      // Preferujeme čistá studiová alba (bez kompilací/samplerů)
      const bestRelease =
        releases.find(
          (r: any) =>
            r.status === "Official" &&
            r["release-group"]?.["primary-type"] === "Album" &&
            (!r["release-group"]?.["secondary-types"] || r["release-group"]["secondary-types"].length === 0) &&
            r.date
        ) ||
        releases.find(
          (r: any) =>
            r.status === "Official" &&
            r["release-group"]?.["primary-type"] === "Album" &&
            r.date
        ) ||
        releases.find((r: any) => r.status === "Official" && r.date) ||
        releases[0];

      if (bestRelease && bestRelease.title) {
        const yearMatch = bestRelease.date ? String(bestRelease.date).match(/^(\d{4})/) : null;
        return {
          album: bestRelease.title,
          releaseYear: yearMatch ? Number(yearMatch[1]) : null,
          sourceUrl: `https://musicbrainz.org/recording/${rec.id}`,
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

// 4. Zpracování a překlad přes Gemini (nulová tolerance halucinací)
async function processArtistWithGemini(
  artistName: string,
  rawBio: string | null,
  origin: string | null,
  formedYear: number | null
) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return { data: null, status: "Chybí GEMINI_API_KEY v env" };
  if (!rawBio) return { data: null, status: "Chybí zdrojový text" };

  const prompt = `Jsi hudební redaktor rockového rádia. Zpracuj POUZE níže uvedená ověřená zdrojová fakta o kapele "${artistName}".
PŘÍSNÝ ZÁKAZ VYMÝŠLENÍ: Nesmíš přidat žádné informace, roky, alba ani fakta, která nejsou přímo obsažena ve zdrojovém textu níže. Pokud text neobsahuje zajímavost, vrať u trivia null.

Zdrojová fakta:
- Země původu: ${origin || "neuvedeno"}
- Rok vzniku: ${formedYear || "neuvedeno"}
- Ověřená biografie (EN):
${rawBio}

Vrať čistý JSON bez markdown značek s přesně těmito klíči:
{
  "perexCs": "Stručné představení kapely v češtině (1-2 věty).",
  "perexEn": "Concise introduction of the band in English (1-2 sentences).",
  "bioCs": "Čtivá, věcná biografie kapely v češtině (2-3 odstavce, vycházející výhradně ze zdrojového textu).",
  "bioEn": "Clean, factual biography of the band in English (2-3 paragraphs, strictly based on source text).",
  "triviaCs": "Jedna konkrétní zajímavost ze zdrojového textu v češtině (nebo null, pokud v textu nic výrazného není).",
  "triviaEn": "One specific trivia fact from the source text in English (or null)."
}`;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.0,
            responseMimeType: "application/json",
          },
        }),
      }
    );

    if (!res.ok) {
      const errBody = await res.text();
      return { data: null, status: `Gemini HTTP ${res.status}: ${errBody.slice(0, 120)}` };
    }

    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return { data: null, status: "Prázdná odpověď z Gemini" };

    return { data: JSON.parse(text), status: "AI OK" };
  } catch (e: any) {
    return { data: null, status: `Gemini err: ${e?.message}` };
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const key = searchParams.get("key");

  if (key !== "muflon2027") {
    return NextResponse.json({ error: "Neplatný klíč" }, { status: 401 });
  }

  const log: string[] = [];

  try {
    // 1. DOPLNĚNÍ KAPEL (3 kapely v jedné dávce)
    const artistsToEnrich = await prisma.artist.findMany({
      where: {
        isVerified: false,
      },
      take: 3,
      orderBy: { createdAt: "asc" },
    });

    for (const artist of artistsToEnrich) {
      const mbData = await fetchMusicBrainzArtist(artist.mbid, artist.name);
      await sleep(1100);
      const adbData = await fetchAudioDbArtist(artist.name);

      const newSources = new Set(artist.sources || []);
      if (mbData?.sourceUrl) newSources.add(mbData.sourceUrl);
      if (adbData?.sourceUrl) newSources.add(adbData.sourceUrl);

      const aiRes = await processArtistWithGemini(
        artist.name,
        adbData.bioRaw,
        artist.origin,
        artist.formedYear
      );

      await prisma.artist.update({
        where: { id: artist.id },
        data: {
          mbid: artist.mbid || mbData?.mbid || null,
          members: mbData?.members && mbData.members.length > 0 ? mbData.members : artist.members,
          perexCs: aiRes.data?.perexCs || artist.perexCs,
          perexEn: aiRes.data?.perexEn || artist.perexEn,
          bioCs: aiRes.data?.bioCs || adbData.bioRaw || artist.bioCs,
          bioEn: aiRes.data?.bioEn || adbData.bioRaw || artist.bioEn,
          triviaCs: aiRes.data?.triviaCs || artist.triviaCs,
          triviaEn: aiRes.data?.triviaEn || artist.triviaEn,
          sources: Array.from(newSources),
          isVerified: true,
        },
      });

      log.push(
        `Kapela: ${artist.name} | sestava: ${mbData?.members?.length || 0} | ${adbData.status} | ${aiRes.status}`
      );
      await sleep(1100);
    }

    // 2. DOPLNĚNÍ SKLADEB (3 skladby v jedné dávce)
    const tracksToEnrich = await prisma.track.findMany({
      where: {
        album: null,
        releaseYear: null,
      },
      include: { mainArtist: true },
      take: 3,
      orderBy: { createdAt: "asc" },
    });

    for (const track of tracksToEnrich) {
      const mbTrack = await fetchMusicBrainzTrack(track.mainArtist.name, track.title);

      const newSources = new Set(track.sources || []);
      if (mbTrack?.sourceUrl) newSources.add(mbTrack.sourceUrl);

      await prisma.track.update({
        where: { id: track.id },
        data: {
          album: mbTrack?.album ?? "",
          releaseYear: mbTrack?.releaseYear ?? null,
          sources: Array.from(newSources),
        },
      });

      log.push(
        mbTrack
          ? `Skladba: ${track.mainArtist.name} – ${track.title} -> ${mbTrack.album} (${mbTrack.releaseYear})`
          : `Skladba bez shody v MB: ${track.mainArtist.name} – ${track.title}`
      );
      await sleep(1100);
    }

    const remainingArtists = await prisma.artist.count({ where: { isVerified: false } });
    const remainingTracks = await prisma.track.count({ where: { album: null, releaseYear: null } });

    return NextResponse.json({
      status: "ok",
      processed: log,
      remaining: {
        artists: remainingArtists,
        tracks: remainingTracks,
      },
    });
  } catch (error) {
    console.error("Enrich cron error:", error);
    return NextResponse.json({ error: "Chyba při zpracování dávky" }, { status: 500 });
  }
}
