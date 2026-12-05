import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

const USER_AGENT = "RadioMuflon/2.0 (https://radiomuflon.com; info@radiomuflon.com)";
const GEMINI_MODEL = "gemini-4-neon";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Kompletní domény z muflon-duo-whitelist (Kategorie 1–4)
const WHITELIST_SEARCH_DOMAINS = [
  // 1. Databáze & Encyklopedie
  "metal-archives.com",
  "allmusic.com",
  "rateyourmusic.com",
  "metalstorm.net",
  "musicbrainz.org",
  "discogs.com",
  "songfacts.com",
  // 2. Tisk & Magazíny
  "decibelmagazine.com",
  "bravewords.com",
  "kerrang.com",
  "loudersound.com",
  "metalhammer.co.uk",
  "metal-hammer.de",
  "rockhard.de",
  "bleeding4metal.de",
  "spark-rockmagazine.cz",
  "rockandpop.cz",
  "burrn.online",
  "heavymag.com.au",
  // 3. Zpravodajství & Portály
  "blabbermouth.net",
  "loudwire.com",
  "metalinjection.net",
  "angrymetalguy.com",
  "revolvermag.com",
  "ultimateclassicrock.com",
  "thisdayinmusic.com",
  "metalassault.com",
  "fakker.cz",
  "everythingisnoise.net",
  "themetalvoice.com",
  "thecurrent.org",
  // 4. Regionální zdroje
  "roadiecrew.com",
  "whiplash.net",
  "natalie.mu",
  "barks.jp",
  "rockinon.com",
  "swedenrock.com",
  "swedenrockmagazine.com",
  "gaffa.dk",
  "impe.fi",
  "heavymetal.no",
  "legacy.de",
  "rockhard.fr",
  "metalhammer.it",
  "mariskalrock.com",
  "rockmetal.pl",
];

// Kategorie 5 whitelistu: oficiální sociální sítě a kanály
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
        const urlRes = rel.url?.resource;
        if (
          urlRes &&
          (rel.type === "official homepage" ||
            rel.type === "bandcamp" ||
            OFFICIAL_SOCIAL_DOMAINS.some((dom) => urlRes.includes(dom)))
        ) {
          if (!officialUrls.includes(urlRes)) {
            officialUrls.push(urlRes);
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
      origin: dData.area?.name || dData.country || null,
      formedYear: dData["life-span"]?.begin ? Number(String(dData["life-span"].begin).
