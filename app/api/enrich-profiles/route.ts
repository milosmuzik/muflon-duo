import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { enrichSingleArtistEnToCs } from '@/lib/artist-enricher';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const batchSize = Math.min(Math.max(Number(body.limit) || 5, 1), 15);

    const pending = await prisma.artist.findMany({
      where: { isVerified: false },
      take: batchSize,
      orderBy: { name: 'asc' },
    });

    const totalRemainingBefore = await prisma.artist.count({
      where: { isVerified: false },
    });

    if (pending.length === 0) {
      return NextResponse.json({
        ok: true,
        processed: [],
        remaining: 0,
        done: true,
      });
    }

    const processedNames: string[] = [];

    for (const artist of pending) {
      try {
        await enrichSingleArtistEnToCs(artist.id);
        processedNames.push(artist.name);
      } catch (err) {
        console.error(`Failed enriching ${artist.name}:`, err);
      }
    }

    const remaining = await prisma.artist.count({
      where: { isVerified: false },
    });

    return NextResponse.json({
      ok: true,
      processed: processedNames,
      remaining,
      done: remaining === 0,
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || 'Chyba při generování profilů.' },
      { status: 500 }
    );
  }
}
