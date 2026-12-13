import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// Tento endpoint byl nahrazen hlavním cronem /api/cron/enrich
// Ponechán jen jako deprecated stub, aby se nerozbil build.
export async function POST() {
  return NextResponse.json(
    {
      ok: false,
      error: 'Tento endpoint je deprecated. Použijte /api/cron/enrich?key=muflon2027',
      deprecated: true,
    },
    { status: 410 }
  );
}

export async function GET() {
  return NextResponse.json(
    {
      ok: false,
      error: 'Tento endpoint je deprecated. Použijte /api/cron/enrich?key=muflon2027',
      deprecated: true,
    },
    { status: 410 }
  );
}
