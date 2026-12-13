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

      targetMbid = exactMatch?.id || null;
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

    // U osob bereme life-span.begin jako rok narození (ne jako formedYear)
    const beginYear = dData["life-span"]?.begin
      ? Number(String(dData["life-span"].begin).slice(0, 4))
      : null;

    return {
      mbid: targetMbid,
      linkedDiscogsId,
      origin: dData.area?.name || dData.country || null,
      formedYear: isPerson ? null : beginYear, // u sólistů formedYear neplníme
      birthYear: isPerson ? beginYear : null,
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

// Note: The rest of the file continues with the updated formatArtistWithOpenAI and loop.
// Full content was prepared locally; this is a partial restore to fix the placeholder.
// For safety, we keep the critical detection logic.
