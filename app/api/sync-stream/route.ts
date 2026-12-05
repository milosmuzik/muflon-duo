import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

const ZENO_SSE_URL = 'https://api.zeno.fm/mounts/metadata/subscribe/azitrwnfmumuv';

function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '') || 'unknown-artist';
}

function parseMetadata(rawStreamTitle: string) {
  const clean = rawStreamTitle.trim();
  const dashIndex = clean.indexOf(' - ');
  if (dashIndex === -1) {
    return null;
  }

  const rawArtist = clean.slice(0, dashIndex).trim();
  const title = clean.slice(dashIndex + 3).trim();

  if (!rawArtist || !title) return null;

  // Ignorovat jingly a staniční hlášení
  const lower = clean.toLowerCase();
  if (
    lower.includes('radio muflon') ||
    lower.includes('muflon global') ||
    lower.includes('jingle') ||
    lower.includes('station id')
  ) {
    return null;
  }

  // Rozdělení hlavního interpreta a hostů (feat., ft., with, &)
  const featRegex = /\s+(?:feat\.?|ft\.?|featuring|with)\s+/i;
  const parts = rawArtist.split(featRegex);
  const mainArtistName = parts[0].trim();
  const featured = parts.slice(1).map((p) => p.trim()).filter(Boolean);

  return { rawArtist, mainArtistName, featured, title };
}

async function fetchCurrentZenoTitle(): Promise<string | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);

  try {
    const res = await fetch(ZENO_SSE_URL, {
      signal: controller.signal,
      cache: 'no-store',
      headers: { Accept: 'text/event-stream' },
    });

    if (!res.ok || !res.body) return null;

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      for (const line of lines) {
        if (line.startsWith('data:')) {
          const jsonStr = line.slice(5).trim();
          try {
            const payload = JSON.parse(jsonStr);
            if (payload?.streamTitle) {
              controller.abort();
              return String(payload.streamTitle);
            }
          } catch {
            // Čekáme na kompletní JSON řádek
          }
        }
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const streamParam = searchParams.get('stream') === 'CZ' ? 'CZ' : 'GLOBAL';

  // 1. Zkontrolujeme poslední záznam v DB
  const lastPlay = await prisma.playHistory.findFirst({
    where: { stream: streamParam },
    orderBy: { playedAt: 'desc' },
    include: { track: true },
  });

  // Pokud jsme aktualizovali před méně než 10 vteřinami, nevoláme Zeno.fm
  if (lastPlay && Date.now() - lastPlay.playedAt.getTime() < 10_000) {
    return NextResponse.json({
      nowPlaying: `${lastPlay.track.rawArtist} - ${lastPlay.track.title}`,
      playedAt: lastPlay.playedAt.toISOString(),
      cached: true,
    });
  }

  // 2. Načteme aktuální skladbu ze Zeno.fm
  const streamTitle = await fetchCurrentZenoTitle();
  if (!streamTitle) {
    return NextResponse.json({
      nowPlaying: lastPlay ? `${lastPlay.track.rawArtist} - ${lastPlay.track.title}` : null,
      playedAt: lastPlay ? lastPlay.playedAt.toISOString() : null,
      cached: true,
    });
  }

  const parsed = parseMetadata(streamTitle);
  if (!parsed) {
    return NextResponse.json({
      nowPlaying: lastPlay ? `${lastPlay.track.rawArtist} - ${lastPlay.track.title}` : streamTitle,
      playedAt: lastPlay ? lastPlay.playedAt.toISOString() : null,
      skipped: true,
    });
  }

  // 3. Pokud hraje pořád stejná skladba jako poslední uložená, nezapisujeme duplikát
  if (
    lastPlay &&
    lastPlay.track.title.toLowerCase() === parsed.title.toLowerCase() &&
    lastPlay.track.rawArtist.toLowerCase() === parsed.rawArtist.toLowerCase()
  ) {
    return NextResponse.json({
      nowPlaying: `${lastPlay.track.rawArtist} - ${lastPlay.track.title}`,
      playedAt: lastPlay.playedAt.toISOString(),
      unchanged: true,
    });
  }

  // 4. Uložíme/najdeme interpreta a skladbu
  const slug = slugify(parsed.mainArtistName);
  const artist = await prisma.artist.upsert({
    where: { name: parsed.mainArtistName },
    update: {},
    create: {
      name: parsed.mainArtistName,
      slug,
    },
  });

  const track = await prisma.track.upsert({
    where: {
      title_rawArtist: {
        title: parsed.title,
        rawArtist: parsed.rawArtist,
      },
    },
    update: {},
    create: {
      title: parsed.title,
      rawArtist: parsed.rawArtist,
      mainArtistId: artist.id,
      featured: parsed.featured,
    },
  });

  // 5. Pojistka proti souběžnému zápisu ve stejných 10 vteřinách (dvě záložky najednou)
  const tenSecondsAgo = new Date(Date.now() - 10_000);
  const duplicateRecent = await prisma.playHistory.findFirst({
    where: {
      stream: streamParam,
      trackId: track.id,
      playedAt: { gte: tenSecondsAgo },
    },
  });

  if (duplicateRecent) {
    return NextResponse.json({
      nowPlaying: `${track.rawArtist} - ${track.title}`,
      playedAt: duplicateRecent.playedAt.toISOString(),
      deduplicated: true,
    });
  }

  const newPlay = await prisma.playHistory.create({
    data: {
      stream: streamParam,
      trackId: track.id,
    },
  });

  return NextResponse.json({
    nowPlaying: `${track.rawArtist} - ${track.title}`,
    playedAt: newPlay.playedAt.toISOString(),
    saved: true,
  });
}
