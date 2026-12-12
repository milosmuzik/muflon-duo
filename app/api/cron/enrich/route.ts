import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const maxDuration = 300;

const USER_AGENT = "RadioMuflon/2.0 (https://radiomuflon.com; info@radiomuflon.com)";
const OPENAI_MODEL = "gpt-6-luna";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Normalizace názvu kapely pro spolehlivé porovnání (řeší apostrofy, tečky, "The", atd.)
function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’`´]/g, "")
    .replace(/^the\s+/i, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function isSameArtistName(a: string, b: string): boolean {
  const normA = normalizeName(a);
  const normB = normalizeName(b);
  if (!normA || !normB) return false;
  return normA === normB;
}

const OFFICIAL_SOCIAL_DOMAINS = [
  "facebook.com",
  "instagram.com",
  "x.com",
  "twitter.com",
  "youtube.com",
  "tiktok.com",
  "threads.net",
  "bandcamp.com",
  "soundcloud.com",
];

// 1. MusicBrainz: Hledá až 5 kandidátů, ověřuje přesnou shodu jména a vytahuje Discogs ID z relací
async function fetchMusicBrainzArtist(mbid: string | null, name: string) {
  try {
    let targetMbid = mbid;

    if (!targetMbid) {
      // Hledáme přesný výraz v uvozovkách i bez apostrofů
      const cleanQueryName = name.replace(/['’]/g, "");
      const searchUrl = `https://musicbrainz.org/ws/2/artist/?query=artist:"${encodeURIComponent(
        name
      )}" OR artist:"${encodeURIComponent(cleanQueryName)}"&fmt=json&limit=5`;

      const sRes = await fetch(searchUrl, { headers: { "User-Agent": USER_AGENT } });
      if (!sRes.ok) return null;
      const sData = await sRes.json();

      const candidates = Array.isArray(sData.artists) ? sData.artists : [];
      // Vybereme pouze kandidáta, jehož normalizovaný název přesně sedí (zabrání záměně Mammoth WVH vs Mammoth Mammoth)
      const exactMatch = candidates.find(
        (c: any) => Number(c.score || 0) >= 85 && isSameArtistName(c.name, name)
      );

      targetMbid = exactMatch?.id || null;
      await sleep(1100);
    }

    if (!targetMbid) return null;

    const detailUrl = `https://musicbrainz.org/ws/2/artist/${targetMbid}?inc=artist-rels+release-groups+url-rels&fmt=json`;
    const dRes = await fetch(detailUrl, { headers: { "User-Agent": USER_AGENT } });
    if (!dRes.ok) return null;
    const dData = await dRes.json();

    // Pojistka: i u existujícího MBID zkontrolujeme, že nejde o jinou kapelu
    if (dData.name && !isSameArtistName(dData.name, name)) {
      return null;
    }

    const members: string[] = [];
    const officialUrls: string[] = [];
    let linkedDiscogsId: string | null = null;

    if (Array.isArray(dData.relations)) {
      for (const rel of dData.relations) {
        if (rel.type === "member of band" && !rel.ended && rel.artist?.name) {
          if (!members.includes(rel.artist.name)) {
            members.push(rel.artist.name);
          }
        }
        const urlRes: string | undefined = rel.url?.resource;
        if (urlRes) {
          // Získáme přímý odkaz na správný Discogs profil z MusicBrainz relací
          const discogsMatch = urlRes.match(/discogs\.com\/artist\/(\d+)/i);
          if (discogsMatch) {
            linkedDiscogsId = discogsMatch[1];
          }

          if (
            rel.type === "official homepage" ||
            rel.type === "bandcamp" ||
            OFFICIAL_SOCIAL_DOMAINS.some((dom) => urlRes.includes(dom))
          ) {
            if (!officialUrls.includes(urlRes)) {
              officialUrls.push(urlRes);
            }
          }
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
      linkedDiscogsId,
      origin: dData.area?.name || dData.country || null,
      formedYear: dData["life-span"]?.begin ? Number(String(dData["life-span"].begin).slice(0, 4)) : null,
      members: members.slice(0, 12),
      albums,
      officialUrls: officialUrls.slice(0, 6),
      sourceUrl: `https://musicbrainz.org/artist/${targetMbid}`,
    };
  } catch {
    return null;
  }
}

// 2. Discogs REST API: Preferuje přímé ID z MusicBrainz, jinak ověřuje přesnou shodu jména
async function fetchDiscogsArtist(name: string, linkedDiscogsId: string | null) {
  const token = process.env.DISCOGS_TOKEN;
  if (!token) {
    return { profile: null, members: [], sourceUrl: null, status: "Discogs (bez tokenu)" };
  }

  const headers = {
    "User-Agent": USER_AGENT,
    Authorization: `Discogs token=${token}`,
    Accept: "application/json",
  };

  try {
    let artistId = linkedDiscogsId;

    if (!artistId) {
      const searchUrl = `https://api.discogs.com/database/search?q=${encodeURIComponent(
        name
      )}&type=artist&per_page=5`;
      const sRes = await fetch(searchUrl, { headers });
      if (!sRes.ok) {
        return { profile: null, members: [], sourceUrl: null, status: `Discogs HTTP ${sRes.status}` };
      }

      const sData = await sRes.json();
      const results = Array.isArray(sData.results) ? sData.results : [];
      // Discogs přidává k jmenovcům čísla jako "Mammoth (2)" -> očistíme před porovnáním
      const exactHit = results.find((r: any) => {
        const cleanTitle = String(r.title || "").replace(/\s*\(\d+\)$/, "");
        return isSameArtistName(cleanTitle, name);
      });

      if (!exactHit?.id) {
        return { profile: null, members: [], sourceUrl: null, status: "Discogs nenalezen (shoda jména)" };
      }
      artistId = String(exactHit.id);
      await sleep(1000);
    }

    const detailUrl = `https://api.discogs.com/artists/${artistId}`;
    const dRes = await fetch(detailUrl, { headers });
    if (!dRes.ok) {
      return { profile: null, members: [], sourceUrl: null, status: `Discogs detail HTTP ${dRes.status}` };
    }

    const dData = await dRes.json();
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
      sourceUrl: dData.uri || `https://www.discogs.com/artist/${artistId}`,
      status: cleanProfile ? "Discogs OK" : "Discogs bez profilu",
    };
  } catch (e: any) {
    return { profile: null, members: [], sourceUrl: null, status: `Discogs err: ${e?.message}` };
  }
}

// 3. Songfacts (Whitelist kat. 1)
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

// 4. MusicBrainz skladba: Hledá PŘÍSNĚ podle MBID kapely (arid) + časová pojistka podle roku vzniku kapely
async function fetchMusicBrainzTrack(params: {
  artistMbid: string | null;
  artistName: string;
  formedYear: number | null;
  trackTitle: string;
}) {
  try {
    const cleanTitle = params.trackTitle.replace(/['’"]/g, "");
    // Pokud známe MBID kapely, hledáme VÝHRADNĚ v její diskografii (arid:)
    const query = params.artistMbid
      ? `recording:"${cleanTitle}" AND arid:${params.artistMbid}`
      : `recording:"${cleanTitle}" AND artist:"${params.artistName.replace(/['’"]/g, "")}"`;

    const url = `https://musicbrainz.org/ws/2/recording/?query=${encodeURIComponent(query)}&fmt=json&limit=25`;
    const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
    if (!res.ok) return null;
    const data = await res.json();

    const recordings = data.recordings || [];
    const studioCandidates: { title: string; date: string; year: number; recId: string }[] = [];
    let fallbackRelease: { title: string; year: number | null; recId: string } | null = null;

    // Minimální přípustný rok vydání (rok vzniku kapely - 1, případně 1965)
    const minValidYear = params.formedYear ? params.formedYear - 1 : 1965;

    for (const rec of recordings) {
      // Pokud jsme neměli MBID, ověříme shodu jména interpreta u nahrávky
      if (!params.artistMbid) {
        const creditNames: string[] = (rec["artist-credit"] || []).map((ac: any) => ac.name || ac.artist?.name || "");
        const matchesArtist = creditNames.some((cn) => isSameArtistName(cn, params.artistName));
        if (!matchesArtist) continue;
      }

      const releases = rec.releases || [];
      for (const r of releases) {
        if (r.status !== "Official" || !r.title) continue;

        const yearMatch = r.date ? String(r.date).match(/^(\d{4})/) : null;
        const year = yearMatch ? Number(yearMatch[1]) : null;

        // Časová pojistka: zahodíme alba vydaná před vznikem kapely (konec chyb z roku 1959)
        if (year && year < minValidYear) continue;

        const isPrimaryAlbum = r["release-group"]?.["primary-type"] === "Album";
        const hasNoSecondaryTypes =
          !r["release-group"]?.["secondary-types"] || r["release-group"]["secondary-types"].length === 0;
        const isNotCompilationTitle = !/hits|best of|sampler|live|collection|anthology|remaster/i.test(r.title);

        if (isPrimaryAlbum && hasNoSecondaryTypes && r.date && year && isNotCompilationTitle) {
          studioCandidates.push({
            title: r.title,
            date: String(r.date),
            year,
            recId: rec.id,
          });
        } else if (!fallbackRelease && year && isNotCompilationTitle) {
          fallbackRelease = { title: r.title, year, recId: rec.id };
        }
      }
    }

    if (studioCandidates.length > 0) {
      studioCandidates.sort((a, b) => a.date.localeCompare(b.date));
      const earliest = studioCandidates[0];
      return {
        album: earliest.title,
        releaseYear: earliest.year,
        sourceUrl: `https://musicbrainz.org/recording/${earliest.recId}`,
      };
    }

    if (fallbackRelease) {
      return {
        album: fallbackRelease.title,
        releaseYear: fallbackRelease.year,
        sourceUrl: `https://musicbrainz.org/recording/${fallbackRelease.recId}`,
      };
    }

    return null;
  } catch {
    return null;
  }
}

// 5. AI formátování kapely (čistý stylistický výstup bez hlášení "neuvedeno")
async function formatArtistWithOpenAI(params: {
  artistName: string;
  origin: string | null;
  formedYear: number | null;
  members: string[];
  albums: string[];
  verifiedText: string | null;
}) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return { data: null, status: "Chybí OPENAI_API_KEY" };

  const hasData =
    params.verifiedText ||
    params.origin ||
    params.formedYear ||
    params.members.length > 0 ||
    params.albums.length > 0;
  if (!hasData) return { data: null, status: "Bez ověřených dat" };

  const prompt = `Jsi hudební redaktor rockového rádia. Zpracuj POUZE níže uvedená ověřená fakta z whitelistu o kapele "${params.artistName}".
PŘÍSNÝ ZÁKAZ VYMÝŠLENÍ: Nesmíš přidat žádné informace, roky, alba ani fakta, která nejsou výslovně uvedena níže.
DŮLEŽITÉ STYLOVÉ PRAVIDLO: Nikdy nepiš věty typu „Země původu není uvedena“ nebo „Alba nejsou známa“. Pracuj přirozeně jen s těmi údaji, které jsou k dispozici. Pokud je údajů málo, napiš jen krátký, věcný perex a stručné bio bez prázdné vaty.

Ověřená data:
- Země původu: ${params.origin || "chybí"}
- Rok vzniku: ${params.formedYear || "chybí"}
- Sestava: ${params.members.length > 0 ? params.members.join(", ") : "chybí"}
- Studiová alba: ${params.albums.length > 0 ? params.albums.join(", ") : "chybí"}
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
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        temperature: 0.3,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (!res.ok) {
      const errBody = await res.text();
      return { data: null, status: `AI HTTP ${res.status}: ${errBody.slice(0, 100)}` };
    }

    const data = await res.json();
    const text = data.choices?.[0]?.message?.content;
    if (!text) return { data: null, status: "Prázdná odpověď z OpenAI" };

    return { data: JSON.parse(text), status: "AI OK" };
  } catch (e: any) {
    return { data: null, status: `AI err: ${e?.message}` };
  }
}

// 6. Opravený AI překlad zajímavostí ze Songfacts (opraveno čtení OpenAI choices)
async function formatTrackTriviaWithOpenAI(artistName: string, trackTitle: string, songfactsRaw: string) {
  const apiKey = process.env.OPENAI_API_KEY;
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
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        temperature: 0.3,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    // OPRAVA: správná cesta k odpovědi OpenAI API
    const text = data.choices?.[0]?.message?.content;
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
  const startedAt = Date.now();
  const TIME_BUDGET_MS = 200_000;

  try {
    // 1. DOPLNĚNÍ KAPEL
    const artistsToEnrich = await prisma.artist.findMany({
      where: { isVerified: false },
      take: 4,
      orderBy: { createdAt: "asc" },
    });

    for (const artist of artistsToEnrich) {
      if (Date.now() - startedAt > TIME_BUDGET_MS) break;

      const mbData = await fetchMusicBrainzArtist(artist.mbid, artist.name);
      await sleep(1100);
      const discogsData = await fetchDiscogsArtist(artist.name, mbData?.linkedDiscogsId || null);

      const newSources = new Set(artist.sources || []);
      if (mbData?.sourceUrl) newSources.add(mbData.sourceUrl);
      if (discogsData.sourceUrl) newSources.add(discogsData.sourceUrl);
      if (mbData?.officialUrls) {
        mbData.officialUrls.forEach((u) => newSources.add(u));
      }

      const verifiedText = discogsData.profile;
      const textSourceLabel = discogsData.status;

      const finalOrigin = artist.origin || mbData?.origin || null;
      const finalFormedYear = artist.formedYear || mbData?.formedYear || null;
      const finalMembers =
        mbData?.members && mbData.members.length > 0
          ? mbData.members
          : discogsData.members.length > 0
          ? discogsData.members
          : artist.members;

      const aiRes = await formatArtistWithOpenAI({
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
        `Kapela: ${artist.name} | MB: ${mbData ? "OK" : "nenalezen"} | sestava: ${finalMembers.length} | ${textSourceLabel} | ${aiRes.status}`
      );
      await sleep(1100);
    }

    // 2. DOPLNĚNÍ SKLADEB (zpracujeme primárně ty, u kterých už máme ověřenou kapelu)
    const tracksToEnrich = await prisma.track.findMany({
      where: {
        album: null,
        releaseYear: null,
      },
      include: { mainArtist: true },
      take: 8,
      orderBy: [{ mainArtist: { isVerified: "desc" } }, { createdAt: "asc" }],
    });

    for (const track of tracksToEnrich) {
      if (Date.now() - startedAt > TIME_BUDGET_MS) break;

      const mbTrack = await fetchMusicBrainzTrack({
        artistMbid: track.mainArtist.mbid,
        artistName: track.mainArtist.name,
        formedYear: track.mainArtist.formedYear,
        trackTitle: track.title,
      });
      const sfTrack = await fetchSongfactsTrack(track.mainArtist.name, track.title);

      const newSources = new Set(track.sources || []);
      if (mbTrack?.sourceUrl) newSources.add(mbTrack.sourceUrl);
      if (sfTrack?.sourceUrl) newSources.add(sfTrack.sourceUrl);

      let sfTrivia = null;
      if (sfTrack?.rawFacts) {
        sfTrivia = await formatTrackTriviaWithOpenAI(
          track.mainArtist.name,
          track.title,
          sfTrack.rawFacts
        );
      }

      await prisma.track.update({
        where: { id: track.id },
        data: {
          // Prázdný řetězec "" značí "zkontrolováno, album nenalezeno", aby se skladba nezacyklila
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
      model: OPENAI_MODEL,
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