import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { parseStreamMetadata } from '@/lib/parser';

export const dynamic = 'force-dynamic';

const GLOBAL_MOUNT_ID = 'azitrwnfmumuv';

async function fetchZenoTitle(mountId: string): Promise<string | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(
      `https://api.zeno.fm/mounts/metadata/subscribe/${mountId}`,
      {
        headers: { Accept: 'text/event-stream' },
        signal: controller.signal,
        cache: 'no-store',
      }
    );

    if (!res.body) return null;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    for (let i = 0; i < 6; i++) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const dataLine = buffer
        .split('\n')
        .find((line) => line.startsWith('data:'));

      if (dataLine) {
        const jsonStr = dataLine.replace(/^data:\s*/, '').trim();
        const payload = JSON.parse(jsonStr);
        await reader.cancel();
        return payload.streamTitle || null;
      }
    }

    await reader.cancel();
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function GET() {
  const rawTitle = await fetchZenoTitle(GLOBAL_MOUNT_ID);

  if (!rawTitle) {
    return NextResponse.json({ status: 'no_metadata', rawTitle: null });
  }

  const parsed = parseStreamMetadata(rawTitle);
  if (!parsed) {
    return NextResponse.json({ status: 'ignored_or_jingle', rawTitle });
  }

  const lastPlay = await prisma.playHistory.findFirst({
    where: { stream: 'GLOBAL' },
    orderBy: { playedAt: 'desc' },
    include: { track: true },
  });

  if (
    lastPlay &&
    lastPlay.track.title === parsed.title &&
    lastPlay.track.rawArtist === parsed.rawArtist
  ) {
    return NextResponse.json({
      status: 'unchanged',
      nowPlaying: `${parsed.rawArtist} - ${parsed.title}`,
    });
  }

  const artist = await prisma.artist.upsert({
    where: { name: parsed.mainArtist },
    update: {},
    create: {
      name: parsed.mainArtist,
      slug: parsed.slug,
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
      mainArtistId: artist.id,
      featured: parsed.featured,
      rawArtist: parsed.rawArtist,
    },
  });

  const play = await prisma.playHistory.create({
    data: {
      stream: 'GLOBAL',
      trackId: track.id,
    },
  });

  return NextResponse.json({
    status: 'recorded',
    playId: play.id,
    nowPlaying: `${parsed.rawArtist} - ${parsed.title}`,
    mainArtist: parsed.mainArtist,
    featured: parsed.featured,
  });
}
