import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-bot-token',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(request: Request) {
  try {
    const token = request.headers.get('x-bot-token');
    if (!token || token !== process.env.BOT_TOKEN) {
      return NextResponse.json(
        { ok: false, error: 'Unauthorized' },
        { status: 401, headers: CORS_HEADERS }
      );
    }

    // Delete ALBUM_RELEASE events that landed on Jan 1 (typical MusicBrainz year-only placeholder)
    // and have empty or no sources, or are known bad ones.
    const result = await prisma.calendarEvent.deleteMany({
      where: {
        month: 1,
        day: 1,
        type: 'ALBUM_RELEASE',
        OR: [
          { sources: { isEmpty: true } },
          { descriptionCs: { contains: 'skladby' } },
        ],
      },
    });

    return NextResponse.json(
      { ok: true, deleted: result.count, message: `Removed ${result.count} Jan 1 placeholder album events.` },
      { headers: CORS_HEADERS }
    );
  } catch (error) {
    console.error('Cleanup error:', error);
    return NextResponse.json(
      { ok: false, error: 'Cleanup failed' },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
