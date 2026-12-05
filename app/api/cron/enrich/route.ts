import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

const USER_AGENT = "RadioMuflon/2.0 (https://radiomuflon.com; info@radiomuflon.com)";
const GEMINI_MODEL = "gemini-3.5-flash-lite";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Domény z muflon-duo-whitelist pro cílené dohledání, pokud chybí profil v Discogs
const WHITELIST_SEARCH_DOMAINS = [
  "metal-archives.com",
  "allmusic.com",
  "metalstorm.net",
  "blabbermouth.net",
  "loudersound.com",
  "bravewords.com",
  "loudwire.com",
  "metalhammer.co.uk",
  "revolvermag.com",
  "ultimateclassicrock.com",
  "spark-rockmagazine.cz",
  "fakker.cz",
];

// 1. MusicBrainz (Whitelist kat. 1 + extrakce oficiálních odkazů kat. 5)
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

    const detailUrl = `https://musicbrainz.org/ws/2/artist/${targetMbid}?inc=artist-rels+release-groups+url-rels&fmt=json`;
    const dRes = await fetch(detailUrl, { headers: { "User-Agent": USER_AGENT } });
    if (!dRes.ok) return null;
    const dData = await dRes.json();

    const members: string[] = [];
    const officialUrls: string[] = [];

    if (Array.isArray(dData.relations)) {
      for (const rel of dData.relations) {
        if (rel.type === "member of band" && !rel.ended && rel.artist?.name) {
          if (!members.includes(rel.artist.name)) {
            members.push(rel.artist.name);
          }
        }
        // Kategorie 5 whitelistu: oficiální web, Bandcamp, sociální sítě
        if (
          rel.url?.resource &&
          (rel.type === "official homepage" ||
            rel.type === "bandcamp" ||
            rel.type === "social network")
        ) {
          officialUrls.push(rel.url.resource);
        }
      }
    }

    const albums: string[] = [];
    if (Array.isArray(dData["release-groups"])) {
      const studioAlbums = dData["release-groups"]
        .filter(
          (rg: any) =>
            rg["primary-type"] === "Album" &&
            (!rg["secondary-types"] || rg["secondary-types"].length === 0) &&
            rg["first-release-date"]
        )
        .sort((a: any, b: any) =>
          String(a["first-release-date"]).localeCompare(String(b["first-release-date"]))
        );

      for (const alb of studioAlbums.slice(0, 12)) {
        const yr = String(alb["first-release-date"]).slice(0, 4);
        albums.push(`${alb.title} (${yr})`);
      }
    }

    return {
      mbid: targetMbid,
      origin: dData.area?.name || dData.country || null,
      formedYear: dData["life-span"]?.begin ? Number(String(dData["life-span"].begin).slice(0, 4)) : null,
      members: members.slice(0, 12),
      albums,
      officialUrls: officialUrls.slice(0, 5),
      sourceUrl: `https://musicbrainz.org/artist/${targetMbid}`,
    };
  } catch {
    return null;
  }
}

// 2. Discogs REST API (Whitelist kat. 1)
async function fetchDiscogsArtist(name: string) {
  try {
    const searchUrl = `https://api.discogs.com/database/search?q=${encodeURIComponent(name)}&type=artist&per_page=1`;
    const sRes = await fetch(searchUrl, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
      },
    });
    if (!sRes.ok) return { profile: null, members: [], sourceUrl: null, status: `Discogs HTTP ${sRes.status}` };

    const sData = await sRes.json();
    const hit = sData.results?.[0];
    if (!hit?.id) return { profile: null, members: [], sourceUrl: null, status: "Discogs nenalezen" };

    await sleep(1000);

    const detailUrl = `https://api.discogs.com/artists/${hit.id}`;
    const dRes = await fetch(detailUrl, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
      },
    });
    if (!dRes.ok) return { profile: null, members: [], sourceUrl: null, status: `Discogs detail HTTP ${dRes.status}` };

    const dData = await dRes.json();
    // Odstraníme interní Discogs značky jako [a=...] nebo [b]...[/b]
    const cleanProfile = dData.profile
      ? String(dData.profile)
          .replace(/\[a=([^\]]+)\]/g, "$1")
          .replace(/\[l=([^\]]+)\]/g, "$1")
          .replace(/\[[^\]]+\]/g, "")
          .trim()
      : null;

    const members: string[] = Array.isArray(dData.members)
      ? dData.members.filter((m: any) => m.active !== false && m.name).map((m: any) => m.name)
      : [];

    return {
      profile: cleanProfile && cleanProfile.length > 30 ? cleanProfile : null,
      members: members.slice(0, 12),
      sourceUrl: dData.uri || `https://www.discogs.com/artist/${hit.id}`,
      status: cleanProfile ? "Discogs OK" : "Discogs bez profilu",
    };
  } catch (e: any) {
    return { profile: null, members: [], sourceUrl: null, status: `Discogs err: ${e?.message}` };
  }
}

// 3. Záchranná síť: Cílené vyhledání faktů z magazínů/databází z whitelistu (pokud Discogs nemá profil)
async function fetchWhitelistMagazineContext(artistName: string, officialUrls: string[]) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return { text: null, urls: [] };

  const siteFilter = WHITELIST_SEARCH_DOMAINS.map((d) => `site:${d}`).join(" OR ");
  const prompt = `Vyhledej ověřené informace o rockové/metalové kapele "${artistName}" výhradně z těchto povolených zdrojů: (${siteFilter}).
Vypiš stručně a čistě fakticky: odkud kapela pochází, kdy vznikla, jaký hraje styl, kdo v ní působí a jaká vydala hlavní alba. Pokud o kapele v těchto zdrojích nejsou prokazatelná fakta, napiš pouze "NENALEZENO".`;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          tools: [{ googleSearch: {} }],
          generationConfig: { temperature: 0.0 },
        }),
      }
    );

    if (!res.ok) return { text: null, urls: [] };
    const data = await res.json();
    const candidate = data.candidates?.[0];
    const text = candidate?.content?.parts?.[0]?.text?.trim() || "";

    if (!text || text.includes("NENALEZENO")) {
      return { text: null, urls: [] };
    }

    // Vytáhneme reálné URL z groundingMetadata a ověříme, že patří do whitelistu
    const chunks = candidate?.groundingMetadata?.groundingChunks || [];
    const verifiedUrls: string[] = [];
    for (const ch of chunks) {
      const uri = ch.web?.uri;
      if (
        uri &&
        (WHITELIST_SEARCH_DOMAINS.some((dom) => uri.includes(dom)) ||
          officialUrls.some((off) => uri.includes(off)))
      ) {
        if (!verifiedUrls.includes(uri)) verifiedUrls.push(uri);
      }
    }

    return { text, urls: verifiedUrls.slice(0, 4) };
  } catch {
    return { text: null, urls: [] };
  }
}

// 4. Songfacts (Whitelist kat. 1) - ověřená fakta o skladbě
async function fetchSongfactsTrack(artistName: string, trackTitle: string) {
  try {
    const slugify = (s: string) =>
      s
        .toLowerCase()
        .replace(/['’]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");

    const url = `https://www.songfacts.com/facts/${slugify(artistName)}/${slugify(trackTitle)}`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; RadioMuflon/2.0)",
      },
    });

    if (!res.ok) return null;
    const html = await res.text();

    // Vyčistíme HTML tagy z hlavního bloku faktů na Songfacts
    const textMatches = html.match(/<div class="inner">([\s\S]*?)<\/div>/gi);
    if (!textMatches || textMatches.length === 0) return null;

    const cleanFacts = textMatches
      .slice(0, 3)
      .map((block) => block.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
      .filter((t) => t.length > 40)
      .join("\n");

    if (!cleanFacts) return null;

    return {
      rawFacts: cleanFacts.slice(0, 2500),
      sourceUrl: url,
    };
  } catch {
    return null;
  }
}

// 5. MusicBrainz skladba -> studiové album a rok
async function fetchMusicBrainzTrack(artistName: string, trackTitle: string) {
  try {
    const cleanTitle = trackTitle.replace(/['’]/g, "");
    const query = `recording:(${cleanTitle}) AND artist:(${artistName})`;
    const url = `https://musicbrainz.org/ws/2/recording/?query=${encodeURIComponent(query)}&fmt=json&limit=15`;
    const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
    if (!res.ok) return null;
    const data = await res.json();

    const recordings = data.recordings || [];
    let fallbackRelease: any = null;
    let fallbackRecId: string | null = null;

    for (const rec of recordings) {
      const releases = rec.releases || [];
      const studioAlbum = releases.find(
        (r: any) =>
          r.status === "Official" &&
          r["release-group"]?.["primary-type"] === "Album" &&
          (!r["release-group"]?.["secondary-types"] || r["release-group"]["secondary-types"].length === 0) &&
          r.date &&
          !/hits|best of|sampler|live|collection|anthology/i.test(r.title)
      );

      if (studioAlbum) {
        const yearMatch = String(studioAlbum.date).match(/^(\d{4})/);
        return {
          album: studioAlbum.title,
          releaseYear: yearMatch ? Number(yearMatch[1]) : null,
          sourceUrl: `https://musicbrainz.org/recording/${rec.id}`,
        };
      }

      if (!fallbackRelease && releases.length > 0) {
        fallbackRelease = releases.find((r: any) => r.status === "Official" && r.date) || releases[0];
        fallbackRecId = rec.id;
      }
    }

    if (fallbackRelease && fallbackRelease.title) {
      const yearMatch = fallbackRelease.date ? String(fallbackRelease.date).match(/^(\d{4})/) : null;
      return {
        album: fallbackRelease.title,
        releaseYear: yearMatch ? Number(yearMatch[1]) : null,
        sourceUrl: fallbackRecId ? `https://musicbrainz.org/recording/${fallbackRecId}` : null,
      };
    }

    return null;
  } catch {
    return null;
  }
}

// 6. Gemini formátování a překlad (100% bez halucinací, pouze z dodaných whitelist dat)
async function formatArtistWithGemini(params: {
  artistName: string;
  origin: string | null;
  formedYear: number | null;
  members: string[];
  albums: string[];
  verifiedText: string | null;
}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return { data: null, status: "Chybí GEMINI_API_KEY" };

  const hasData =
    params.verifiedText ||
    params.origin ||
    params.formedYear ||
    params.members.length > 0 ||
    params.albums.length > 0;
  if (!hasData) return { data: null, status: "Bez ověřených dat" };

  const prompt = `Jsi hudební redaktor rockového rádia. Zpracuj POUZE níže uvedená ověřená fakta z whitelistu o kapele "${params.artistName}".
PŘÍSNÝ ZÁKAZ VYMÝŠLENÍ: Nesmíš přidat žádné informace, roky, alba ani fakta, která nejsou výslovně uvedena níže.

Ověřená data:
- Země původu: ${params.origin || "neuvedeno"}
- Rok vzniku: ${params.formedYear || "neuvedeno"}
- Sestava: ${params.members.length > 0 ? params.members.join(", ") : "neuvedeno"}
- Studiová alba: ${params.albums.length > 0 ? params.albums.join(", ") : "neuvedeno"}
- Ověřený text ze zdrojů whitelistu:
${params.verifiedText || "pouze strukturovaná fakta výše"}

Vrať čistý JSON bez markdown značek s přesně těmito klíči:
{
  "perexCs": "Stručné, věcné představení kapely v češtině (1-2 věty).",
  "perexEn": "Concise, factual introduction of the band in English (1-2 sentences).",
  "bioCs": "Věcný profil kapely v češtině (1-2 odstavce, vycházející výhradně ze zadaných údajů).",
  "bioEn": "Factual profile of the band in English (1-2 paragraphs, strictly based on provided facts).",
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
      return { data: null, status: `Gemini HTTP ${res.status}: ${errBody.slice(0, 100)}` };
    }

    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return { data: null, status: "Prázdná odpověď z Gemini" };

    return { data: JSON.parse(text), status: "AI OK" };
  } catch (e: any) {
    return { data: null, status: `Gemini err: ${e?.message}` };
  }
}

async function formatTrackTriviaWithGemini(artistName: string, trackTitle: string, songfactsRaw: string) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !songfactsRaw) return null;

  const prompt = `Zpracuj POUZE níže uvedená ověřená fakta ze Songfacts ke skladbě "${artistName} – ${trackTitle}".
Nesmíš přidat žádné vlastní informace mimo dodaný text.
Text ze Songfacts:
${songfactsRaw}

Vrať čistý JSON:
{
  "triviaCs": "Stručná, čtivá zajímavost o skladbě v češtině (2-3 věty).",
  "triviaEn": "Concise, engaging trivia about the song in English (2-3 sentences)."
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
    if (!res.ok) return null;
    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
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
      where: { isVerified: false },
      take: 3,
      orderBy: { createdAt: "asc" },
    });

    for (const artist of artistsToEnrich) {
      const mbData = await fetchMusicBrainzArtist(artist.mbid, artist.name);
      await sleep(1100);
      const discogsData = await fetchDiscogsArtist(artist.name);

      const newSources = new Set(artist.sources || []);
      if (mbData?.sourceUrl) newSources.add(mbData.sourceUrl);
      if (discogsData.sourceUrl) newSources.add(discogsData.sourceUrl);
      if (mbData?.officialUrls) {
        mbData.officialUrls.forEach((u) => newSources.add(u));
      }

      let verifiedText = discogsData.profile;
      let textSourceLabel = discogsData.status;

      // Pokud Discogs nemá profil, zapojíme záchrannou síť magazínů a databází z whitelistu
      if (!verifiedText) {
        const magContext = await fetchWhitelistMagazineContext(
          artist.name,
          mbData?.officialUrls || []
        );
        if (magContext.text) {
          verifiedText = magContext.text;
          magContext.urls.forEach((u) => newSources.add(u));
          textSourceLabel = `Whitelist Magazíny (${magContext.urls.length} URL)`;
        }
      }

      const finalOrigin = artist.origin || mbData?.origin || null;
      const finalFormedYear = artist.formedYear || mbData?.formedYear || null;
      const finalMembers =
        mbData?.members && mbData.members.length > 0
          ? mbData.members
          : discogsData.members.length > 0
          ? discogsData.members
          : artist.members;

      const aiRes = await formatArtistWithGemini({
        artistName: artist.name,
        origin: finalOrigin,
        formedYear: finalFormedYear,
        members: finalMembers,
        albums: mbData?.albums || [],
        verifiedText,
      });

      await prisma.artist.update({
        where: { id: artist.id },
        data: {
          mbid: artist.mbid || mbData?.mbid || null,
          origin: finalOrigin,
          formedYear: finalFormedYear,
          members: finalMembers,
          perexCs: aiRes.data?.perexCs || artist.perexCs,
          perexEn: aiRes.data?.perexEn || artist.perexEn,
          bioCs: aiRes.data?.bioCs || artist.bioCs,
          bioEn: aiRes.data?.bioEn || artist.bioEn,
          triviaCs: aiRes.data?.triviaCs || artist.triviaCs,
          triviaEn: aiRes.data?.triviaEn || artist.triviaEn,
          sources: Array.from(newSources),
          isVerified: true,
        },
      });

      log.push(
        `Kapela: ${artist.name} | sestava: ${finalMembers.length} | ${textSourceLabel} | ${aiRes.status}`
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
      const sfTrack = await fetchSongfactsTrack(track.mainArtist.name, track.title);

      const newSources = new Set(track.sources || []);
      if (mbTrack?.sourceUrl) newSources.add(mbTrack.sourceUrl);
      if (sfTrack?.sourceUrl) newSources.add(sfTrack.sourceUrl);

      let sfTrivia = null;
      if (sfTrack?.rawFacts) {
        sfTrivia = await formatTrackTriviaWithGemini(
          track.mainArtist.name,
          track.title,
          sfTrack.rawFacts
        );
      }

      await prisma.track.update({
        where: { id: track.id },
        data: {
          album: mbTrack?.album ?? "",
          releaseYear: mbTrack?.releaseYear ?? null,
          triviaCs: sfTrivia?.triviaCs || track.triviaCs,
          triviaEn: sfTrivia?.triviaEn || track.triviaEn,
          sources: Array.from(newSources),
        },
      });

      log.push(
        `Skladba: ${track.mainArtist.name} – ${track.title} -> ${
          mbTrack ? `${mbTrack.album} (${mbTrack.releaseYear})` : "bez alba"
        }${sfTrivia ? " + Songfacts" : ""}`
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
