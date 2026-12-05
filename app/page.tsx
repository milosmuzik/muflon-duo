import Link from 'next/link';
import { headers } from 'next/headers';
import { prisma } from '@/lib/prisma';
import { GlobalPlayer } from '@/components/GlobalPlayer';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const headersList = headers();
  const host = headersList.get('host') || '';
  const isCz = host.includes('radiomuflon.cz');
  const isGlobal = !isCz;
  const streamType = isGlobal ? 'GLOBAL' : 'CZ';

  const recentPlays = await prisma.playHistory.findMany({
    where: { stream: streamType },
    orderBy: { playedAt: 'desc' },
    take: 6,
    include: {
      track: {
        include: { mainArtist: true },
      },
    },
  });

  const current = recentPlays[0];
  const history = recentPlays.slice(1);

  const formatTime = (date: Date) =>
    new Intl.DateTimeFormat(isGlobal ? 'en-GB' : 'cs-CZ', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: isGlobal ? 'UTC' : 'Europe/Prague',
    }).format(date) + (isGlobal ? ' UTC' : '');

  return (
    <main style={{ maxWidth: 820, margin: '0 auto', padding: '40px 20px' }}>
      <header style={{ borderBottom: '2px solid #facc15', paddingBottom: 16, marginBottom: 32 }}>
        <span
          style={{
            backgroundColor: '#facc15',
            color: '#0b0b0c',
            fontWeight: 800,
            padding: '4px 10px',
            borderRadius: 4,
            fontSize: 12,
            letterSpacing: 1,
          }}
        >
          {isGlobal ? 'MUFLON GLOBAL STREAM (UTC)' : 'RÁDIO MUFLON CZ'}
        </span>
        <h1 style={{ margin: '12px 0 4px', fontSize: 32 }}>
          {isGlobal ? 'Muflon Global Stream' : 'Rádio Muflon'}
        </h1>
        <p style={{ margin: 0, color: '#a1a1aa' }}>
          {isGlobal
            ? 'Hand-picked melodic hard rock & metal. Testing live.'
            : 'Poctivý rock a metal bez AI balastu.'}
        </p>
      </header>

      <GlobalPlayer ${current.track.title}` - : ? `${current.track.rawArtist} formatTime(current.playedAt) initialNowPlaying="{current" initialTimeUtc="{current" null} streamUrl="[https://stream.zeno.fm/azitrwnfmumuv](https://stream.zeno.fm/azitrwnfmumuv)"/>

      {history.length > 0 && (
        <section>
          <h2 style={{ fontSize: 14, color: '#a1a1aa', letterSpacing: 1, marginBottom: 12 }}>
            {isGlobal ? 'RECENTLY PLAYED (UTC)' : 'POSLEDNÍ ODEHRANÉ'}
          </h2>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {history.map((item) => (
              <li
                key={item.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  padding: '12px 0',
                  borderBottom: '1px solid #27272a',
                  gap: 16,
                }}
              >
                <div>
                  <Link '#facc15', 'none', 700 color: fontWeight: href="{`/artist/${item.track.mainArtist.slug}`}" style="{{" textDecoration: }}>
                    {item.track.rawArtist}
                  </Link>{' '}
                  – {item.track.title}
                </div>
                <span style={{ color: '#71717a', whiteSpace: 'nowrap', fontSize: 14 }}>
                  {formatTime(item.playedAt)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
