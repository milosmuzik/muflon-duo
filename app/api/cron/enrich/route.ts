import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const maxDuration = 300;

const USER_AGENT = "RadioMuflon/2.0 (https://radiomuflon.com; info@radiomuflon.com)";
const OPENAI_MODEL = "gpt-6-luna";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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

const COUNTRY_NAMES: Record<string, string> = {
  US: "United States",
  GB: "United Kingdom",
  CA: "Canada",
  DE: "Germany",
  SE: "Sweden",
  FI: "Finland",
  NO: "Norway",
  NL: "Netherlands",
  FR: "France",
  AU: "Australia",
  JP: "Japan",
  CZ: "Czech Republic",
  PL: "Poland",
  IT: "Italy",
  ES: "Spain",
  BR: "Brazil",
};

function countryFromCode(code: string | undefined | null): string | null {
  if (!code) return null;
  return COUNTRY_NAMES[code.toUpperCase()] || code;
}

// 1. MusicBrainz Artist
async function fetchMusicBrainzArtist(mbid: string | null, name: string) {
  try {
    let targetMbid = mbid;

    if (!targetMbid) {
      const cleanQueryName = name.replace(/['’]/g, "");
      const searchUrl = `https://musicbrainz.org/ws/2/artist/?query=artist:"${encodeURIComponent(
        name
      )}" OR artist:"${encodeURIComponent(cleanQueryName)}"&fmt=json&limit=5`;

      const sRes = await fetch(searchUrl, { headers: { "User-Agent": USER_AGENT } });
      if (!sRes.ok) return null;
      const sData = await sRes.json();

      const candidates = Array.isArray(sData.artists) ? sData.artists : [];
      const exactMatch = candidates.find(
        (c: any) => Number(c.score || 0) >= 85 && isSameArtistName(c.name, name)
      );
      const fallbackMatch = !exactMatch
        ? candidates.find((c: any) => Number(c.score || 0) >= 70 && isSameArtistName(c.name, name))
        : null;

      targetMbid = exactMatch?.id || fallbackMatch?.id || null;
      await sleep(1100);
    }

    if (!targetMbid) return null;

    const detailUrl = `https://musicbrainz.org/ws/2/artist/${targetMbid}?inc=artist-rels+release-groups+url-rels&fmt=json`;
    const dRes = await fetch(detailUrl, { headers: { "User-Agent": USER_AGENT } });
    if (!dRes.ok) return null;
    const dData = await dRes.json();

    if (dData.name && !isSameArtistName(dData.name, name)) {
      return null;
    }

    // Detekce typu (Person = sólista)
    const isPerson = dData.type === "Person";
    const gender = (dData.gender || "").toLowerCase();
    let detectedArtistType: "BAND" | "MALE" | "FEMALE" = "BAND";
    if (isPerson) {
      if (gender === "female") detectedArtistType = "FEMALE";
      else if (gender === "male") detectedArtistType = "MALE";
    }

    const members: string[] = [];
    const officialUrls: string[] = [];
    let linkedDiscogsId: string | null = null;

    if (Array.isArray(dData.relations) && !isPerson) {
      // Členy sbíráme jen u kapel (Group)
      for (const rel of dData.relations) {
        if (rel.type === "member of band" && !rel.ended && rel.artist?.name) {
          if (!members.includes(rel.artist.name)) {
            members.push(rel.artist.name);
          }
        }
        const urlRes: string | undefined = rel.url?.resource;
        if (urlRes) {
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
    } else if (Array.isArray(dData.relations)) {
      // U sólistů jen oficiální URL a Discogs ID
      for (const rel of dData.relations) {
        const urlRes: string | undefined = rel.url?.resource;
        if (urlRes) {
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

    // U osob bereme life-span.begin jako rok narození (uložíme do formedYear, UI rozliší podle artistType)
    const lifeSpanBegin = dData["life-span"]?.begin ? String(dData["life-span"].begin) : null;
    const beginYear = lifeSpanBegin ? Number(lifeSpanBegin.slice(0, 4)) : null;
    const beginMonth = lifeSpanBegin && lifeSpanBegin.length >= 7 ? Number(lifeSpanBegin.slice(5, 7)) : null;
    const beginDay = lifeSpanBegin && lifeSpanBegin.length >= 10 ? Number(lifeSpanBegin.slice(8, 10)) : null;

    return {
      mbid: targetMbid,
      linkedDiscogsId,
      origin:
        dData.area?.name ||
        dData["begin-area"]?.name ||
        countryFromCode(dData.country) ||
        countryFromCode(dData["begin-area"]?.["iso-3166-1-codes"]?.[0]) ||
        null,
      formedYear: beginYear, // u sólistů = rok narození, u kapel = rok vzniku
      birthYear: isPerson ? beginYear : null,
      birthMonth: isPerson ? beginMonth : null,
      birthDay: isPerson ? beginDay : null,
      artistType: detectedArtistType,
      isPerson,
      members: isPerson ? [] : members.slice(0, 12),
      albums,
      officialUrls: officialUrls.slice(0, 6),
      sourceUrl: `https://musicbrainz.org/artist/${targetMbid}`,
    };
  } catch {
    return null;
  }
}

// 2. Discogs Artist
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

// 3. Songfacts
async function fetchSongfactsTrack(artistName: string, trackTitle: string) {
  try {
    const slugify = (s: string) =>
      s
        .toLowerCase()
        .replace(/['’]/g, "")
        .replace(/&/g, "and")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");

    const artistSlug = slugify(artistName);
    const titleSlug = slugify(trackTitle);

    // Zkusíme několik variant URL (Songfacts má někdy zjednodušené slugy)
    const candidates = [
      `https://www.songfacts.com/facts/${artistSlug}/${titleSlug}`,
      `https://www.songfacts.com/facts/${artistSlug.replace(/^the-/, "")}/${titleSlug}`,
      `https://www.songfacts.com/facts/${artistSlug}/${titleSlug.replace(/-the-/g, "-")}`,
    ];

    for (const url of candidates) {
      const res = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; RadioMuflon/2.0)",
        },
      });

      if (!res.ok) continue;
      const html = await res.text();

      const textMatches = html.match(/<div class="inner">([\s\S]*?)<\/div>/gi);
      if (!textMatches || textMatches.length === 0) continue;

      const cleaned = textMatches
        .map((block) => block.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
        .filter((t) => t.length > 40);

      // Preferuj bloky s konkrétními fakty (roky, jména)
      const withFacts = cleaned.filter((t) => /\d{4}|born|formed|album|member/i.test(t));
      const selected = (withFacts.length > 0 ? withFacts : cleaned).slice(0, 3);
      const cleanFacts = selected.join("\n");

      if (cleanFacts) {
        return {
          rawFacts: cleanFacts.slice(0, 2500),
          sourceUrl: url,
        };
      }
    }

    return null;
  } catch {
    return null;
  }
}

// 4. MusicBrainz Track
async function fetchMusicBrainzTrack(params: {
  artistMbid: string | null;
  artistName: string;
  formedYear: number | null;
  trackTitle: string;
}) {
  try {
    const cleanTitle = params.trackTitle.replace(/['’"]/g, "");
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

    const minValidYear = params.formedYear ? params.formedYear - 1 : 1965;

    for (const rec of recordings) {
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
        } else if (year && isNotCompilationTitle && r.status === "Official") {
          const isSingleOrEp =
            r["release-group"]?.["primary-type"] === "Single" ||
            r["release-group"]?.["primary-type"] === "EP";
          if (!fallbackRelease || (isSingleOrEp && year <= (fallbackRelease.year || 9999))) {
            fallbackRelease = { title: r.title, year, recId: rec.id };
          }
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

// 5. AI formátování kapely
async function formatArtistWithOpenAI(params: {
  artistName: string;
  origin: string | null;
  formedYear: number | null;
  birthYear: number | null;
  artistType: "BAND" | "MALE" | "FEMALE";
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
    params.birthYear ||
    params.members.length > 0 ||
    params.albums.length > 0;
  if (!hasData) return { data: null, status: "Bez ověřených dat" };

  const isSolo = params.artistType !== "BAND";
  const typeLabelCs = isSolo
    ? params.artistType === "FEMALE"
      ? "sólistka (zpěvačka/hudebnice)"
      : "sólista (zpěvák/hudebník)"
    : "kapela";

  const typeLabelEn = isSolo
    ? params.artistType === "FEMALE"
      ? "female solo artist"
      : "male solo artist"
    : "band";

  const yearInfo = isSolo
    ? params.birthYear
      ? `rok narození: ${params.birthYear}`
      : "rok narození: neznámý"
    : params.formedYear
    ? `rok vzniku: ${params.formedYear}`
    : "rok vzniku: neznámý";

  const prompt = `Jsi hudební redaktor rockového a metalového rádia. Zpracuj POUZE níže uvedená ověřená fakta o ${typeLabelCs} "${params.artistName}".
PŘÍSNÝ ZÁKAZ VYMÝŠLENÍ: Nesmíš přidat žádné informace, roky, alba ani fakta, která nejsou výslovně uvedena níže.
DŮLEŽITÉ: Piš přirozeně, čtivě a plynule. Nikdy nepiš věty typu „chybí“, „není uvedeno“, „nejsou známa“ nebo „údaje nejsou k dispozici“. Pokud je údajů málo, napiš krátký, věcný text jen z toho, co máš. U sólistů používej správné rody a přirozené formulace (např. „americký zpěvák a kytarista“).

Typ: ${typeLabelEn}
Ověřená data:
- Původ: ${params.origin || "neuveden"}
- ${yearInfo}
- Sestava / členové: ${params.members.length > 0 ? params.members.join(", ") : "neuvedena"}
- Studiová alba: ${params.albums.length > 0 ? params.albums.join(", ") : "neuvedena"}
- Ověřený text:
${params.verifiedText || "pouze strukturovaná fakta výše"}

Vrať čistý JSON bez markdown značek s přesně těmito klíči:
{
  "perexCs": "Stručné, přirozené a čtivé představení v češtině (1-2 věty).",
  "perexEn": "Concise, natural and readable introduction in English (1-2 sentences).",
  "bioCs": "Čtivý, plynulý profil v češtině (1-2 odstavce, pouze z ověřených faktů). U sólistů používej správné rody.",
  "bioEn": "Readable, flowing profile in English (1-2 paragraphs, strictly based on provided facts).",
  "triviaCs": "Jedna konkrétní zajímavost ze zdrojového textu v češtině (nebo null, pokud nic výrazného není).",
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
        temperature: 1,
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

// 6. AI překlad zajímavostí ze Songfacts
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
        temperature: 1,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = data.choices?.[0]?.message?.content;
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

// Jednorázové automatické vyčištění chybných záznamů (spouští se parametrem ?key=muflon2027&reset=1)
async function resetBadRecords() {
  const resetArtists = await prisma.artist.updateMany({
    where: {
      OR: [
        { name: { in: ["Mammoth WVH", "Magnus Karlssons Free Fall", "Myles Kennedy", "Michael Romeo", "Mike Tramp"] } },
        { bioCs: { contains: "nejsou uvedeny", mode: "insensitive" } },
        { bioCs: { contains: "není uveden", mode: "insensitive" } },
        { bioCs: { contains: "nejsou známa", mode: "insensitive" } },
        // Sólisté, kteří mají naplněnou sestavu (špatná data ze starší logiky)
        {
          artistType: { in: ["MALE", "FEMALE"] },
          members: { isEmpty: false },
        },
      ],
    },
    data: {
      mbid: null,
      perexCs: null,
      perexEn: null,
      bioCs: null,
      bioEn: null,
      members: [],
      triviaCs: null,
      triviaEn: null,
      origin: null,
      formedYear: null,
      sources: [],
      isVerified: false,
      calendarSyncedAt: null,
    },
  });

  // Najdeme skladby s podezřelým rokem vydání (starší než kapela nebo před rokem 1965)
  const tracksWithArtists = await prisma.track.findMany({
    where: {
      OR: [
        { mainArtist: { name: { in: ["Any Given Day", "Mammoth WVH", "Magnus Karlssons Free Fall"] } } },
        { releaseYear: { not: null } },
      ],
    },
    select: {
      id: true,
      releaseYear: true,
      mainArtist: { select: { name: true, formedYear: true } },
    },
  });

  const badTrackIds = tracksWithArtists
    .filter((t) => {
      if (["Any Given Day", "Mammoth WVH", "Magnus Karlssons Free Fall"].includes(t.mainArtist.name)) {
        return true;
      }
      if (t.releaseYear !== null) {
        if (t.releaseYear < 1965) return true;
        if (t.mainArtist.formedYear && t.releaseYear < t.mainArtist.formedYear - 1) return true;
      }
      return false;
    })
    .map((t) => t.id);

  const resetTracks =
    badTrackIds.length > 0
      ? await prisma.track.updateMany({
          where: { id: { in: badTrackIds } },
          data: {
            album: null,
            releaseYear: null,
            triviaCs: null,
            triviaEn: null,
            sources: [],
          },
        })
      : { count: 0 };

  return {
    resetArtistsCount: resetArtists.count,
    resetTracksCount: resetTracks.count,
  };
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const key = searchParams.get("key");
  const reset = searchParams.get("reset");
  const reprocess = searchParams.get("reprocess");
  const reprocessTracks = searchParams.get("reprocessTracks");
  const reprocessOrigin = searchParams.get("reprocessOrigin");
  const reprocessBadBio = searchParams.get("reprocessBadBio");

  if (key !== "muflon2027") {
    return NextResponse.json({ error: "Neplatný klíč" }, { status: 401 });
  }

  try {
    // Cílené přepracování konkrétního umělce podle jména
    if (reprocess) {
      const names = reprocess.split(",").map((n) => n.trim()).filter(Boolean);
      const result = await prisma.artist.updateMany({
        where: { name: { in: names } },
        data: {
          isVerified: false,
          members: [],
          perexCs: null,
          perexEn: null,
          bioCs: null,
          bioEn: null,
          triviaCs: null,
          triviaEn: null,
          formedYear: null,
          origin: null,
        },
      });
      return NextResponse.json({
        status: "reprocess_queued",
        message: `Označeno k přepracování: ${result.count} záznamů`,
        names,
      });
    }

    // Reset skladeb bez alba pro znovuzpracování
    if (reprocessTracks === "1") {
      const result = await prisma.track.updateMany({
        where: { album: "" },
        data: { album: null, releaseYear: null },
      });
      return NextResponse.json({
        status: "tracks_reset",
        message: `Resetováno ${result.count} skladeb bez alba`,
      });
    }

    // Agresivní doplnění původu
    if (reprocessOrigin === "1") {
      const result = await prisma.artist.updateMany({
        where: {
          isVerified: true,
          OR: [{ origin: null }, { origin: "" }],
        },
        data: { isVerified: false },
      });
      return NextResponse.json({
        status: "origin_reprocess",
        message: `Označeno k doplnění původu: ${result.count} kapel`,
      });
    }

    // Reset bio se zakázanými frázemi
    if (reprocessBadBio === "1") {
      const result = await prisma.artist.updateMany({
        where: {
          OR: [
            { bioCs: { contains: "chybí", mode: "insensitive" } },
            { bioCs: { contains: "není uvedeno", mode: "insensitive" } },
            { bioCs: { contains: "nejsou známa", mode: "insensitive" } },
            { perexCs: { contains: "chybí", mode: "insensitive" } },
          ],
        },
        data: { isVerified: false, bioCs: null, bioEn: null, perexCs: null, perexEn: null },
      });
      return NextResponse.json({
        status: "bad_bio_reset",
        message: `Označeno k přepracování: ${result.count} záznamů se špatným bio`,
      });
    }

    // Pokud zavoláš cron s &reset=1, vyčistí rozbité záznamy a hned skončí
    if (reset === "1") {
      const cleanup = await resetBadRecords();
      return NextResponse.json({
        status: "reset_ok",
        message: "Chybné záznamy byly vyčištěny a při příštím běhu se znovu vygenerují.",
        ...cleanup,
      });
    }

    const log: string[] = [];
    const errors: string[] = [];
    const startedAt = Date.now();
    const TIME_BUDGET_MS = 200_000;

    // 1. DOPLNĚNÍ KAPEL
    const artistsToEnrich = await prisma.artist.findMany({
      where: { isVerified: false },
      take: 5,
      orderBy: { updatedAt: "desc" },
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

      const finalOrigin =
        artist.origin ||
        mbData?.origin ||
        (discogsData.profile && discogsData.profile.match(/\b(United States|United Kingdom|Canada|Germany|Sweden|Finland|Norway|Netherlands|France|Australia|Japan|Czech|Poland|Italy|Spain|Brazil)\b/i)?.[0]) ||
        null;
      // formedYear: u kapel rok vzniku, u sólistů rok narození (UI rozliší popisek)
      const finalArtistType = mbData?.artistType || artist.artistType || "BAND";
      const finalFormedYear = mbData?.formedYear || artist.formedYear || null;
      const validYear =
        finalFormedYear && finalFormedYear >= 1900 && finalFormedYear <= new Date().getFullYear()
          ? finalFormedYear
          : null;

      const finalMembers =
        finalArtistType === "BAND"
          ? Array.from(
              new Set(
                [...(mbData?.members || []), ...(discogsData.members || [])].map((m) =>
                  String(m).replace(/\s*\(\d+\)$/, "").trim()
                )
              )
            ).slice(0, 12)
          : []; // u sólistů vždy prázdná sestava

      const aiRes = await formatArtistWithOpenAI({
        artistName: artist.name,
        origin: finalOrigin,
        formedYear: validYear,
        birthYear: mbData?.birthYear || null,
        artistType: finalArtistType as "BAND" | "MALE" | "FEMALE",
        members: finalMembers,
        albums: mbData?.albums || [],
        verifiedText,
      });

      const badPhrases = ["chybí", "není uvedeno", "nejsou známa", "nejsou uvedeny", "není znám"];
      const bioText = (aiRes.data?.bioCs || "") + " " + (aiRes.data?.perexCs || "");
      const knownAlbums = (mbData?.albums || []).map((a: string) => a.toLowerCase());
      const mentionsUnknownAlbum =
        knownAlbums.length > 0 &&
        /\b(album|alba|albums)\b/i.test(bioText) &&
        !knownAlbums.some((a) => bioText.toLowerCase().includes(a.split(" (")[0]));
      const isGoodAi =
        aiRes.data &&
        bioText.length > 40 &&
        !badPhrases.some((p) => bioText.toLowerCase().includes(p)) &&
        !mentionsUnknownAlbum;

      await prisma.artist.update({
        where: { id: artist.id },
        data: {
          mbid: artist.mbid || mbData?.mbid || null,
          artistType: finalArtistType,
          origin: finalOrigin,
          formedYear: validYear,
          members: finalMembers,
          perexCs: isGoodAi ? aiRes.data?.perexCs : artist.perexCs,
          perexEn: isGoodAi ? aiRes.data?.perexEn : artist.perexEn,
          bioCs: isGoodAi ? aiRes.data?.bioCs : artist.bioCs,
          bioEn: isGoodAi ? aiRes.data?.bioEn : artist.bioEn,
          triviaCs: isGoodAi ? aiRes.data?.triviaCs : artist.triviaCs,
          triviaEn: isGoodAi ? aiRes.data?.triviaEn : artist.triviaEn,
          sources: Array.from(newSources),
          isVerified: true,
        },
      });

      // Základ kalendáře: u sólistů s rokem narození vytvořit událost
      if (
        (finalArtistType === "MALE" || finalArtistType === "FEMALE") &&
        finalFormedYear &&
        finalFormedYear > 1900
      ) {
        const existing = await prisma.calendarEvent.findFirst({
          where: {
            artistId: artist.id,
            type: "MEMBER_BIRTH",
            year: finalFormedYear,
          },
        });
        if (!existing) {
          await prisma.calendarEvent.create({
            data: {
              month: mbData?.birthMonth && mbData.birthMonth >= 1 && mbData.birthMonth <= 12 ? mbData.birthMonth : 1,
              day: mbData?.birthDay && mbData.birthDay >= 1 && mbData.birthDay <= 31 ? mbData.birthDay : 1,
              year: finalFormedYear,
              type: "MEMBER_BIRTH",
              artistId: artist.id,
              descriptionCs: `narození ${finalArtistType === "FEMALE" ? "zpěvačky" : "zpěváka"} ${artist.name}`,
              descriptionEn: `birth of ${artist.name}`,
              sources: [],
            },
          });
        }
      }

      log.push(
        `Kapela: ${artist.name} | typ: ${finalArtistType} | MB: ${mbData ? "OK" : "nenalezen"} | sestava: ${finalMembers.length} | ${textSourceLabel} | ${aiRes.status}`
      );
      if (!mbData || aiRes.status.includes("HTTP") || aiRes.status.includes("err")) {
        errors.push(`${artist.name}: ${!mbData ? "MB chybí" : ""} ${aiRes.status}`);
      }
      await sleep(1100);
    }

    // 2. DOPLNĚNÍ SKLADEB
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
          album: mbTrack?.album ?? "",
          releaseYear: mbTrack?.releaseYear ?? null,
          triviaCs: sfTrivia?.triviaCs || track.triviaCs,
          triviaEn: sfTrivia?.triviaEn || track.triviaEn,
          sources: Array.from(newSources),
        },
      });

      // Kalendář: událost vydání alba
      if (mbTrack?.releaseYear && mbTrack.releaseYear > 1950) {
        const existingAlbum = await prisma.calendarEvent.findFirst({
          where: {
            artistId: track.mainArtistId,
            type: "ALBUM_RELEASE",
            year: mbTrack.releaseYear,
            descriptionEn: { contains: track.title },
          },
        });
        if (!existingAlbum) {
          await prisma.calendarEvent.create({
            data: {
              month: 1,
              day: 1,
              year: mbTrack.releaseYear,
              type: "ALBUM_RELEASE",
              artistId: track.mainArtistId,
              descriptionCs: `vydání skladby ${track.title}${mbTrack.album ? ` z alba ${mbTrack.album}` : ""}`,
              descriptionEn: `release of ${track.title}${mbTrack.album ? ` from ${mbTrack.album}` : ""}`,
              sources: [],
            },
          });
        }
      }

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
      errors: errors.slice(0, 10),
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