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

  const today = new Date();
  const todayEvents = await prisma.calendarEvent.findMany({
    where: {
      month: today.getMonth() + 1,
      day: today.getDate(),
    },
    take: 4,
    include: { artist: true },
    orderBy: { year: 'desc' },
  });

  const current = recentPlays[0];
  const history = recentPlays.slice(1);

  const formatTime = (date: Date) =>
    new Intl.DateTimeFormat(isGlobal ? 'en-GB' : 'cs-CZ', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: isGlobal ? 'UTC' : 'Europe/Prague',
    }).format(date) + (isGlobal ? ' UTC' : '');

  const initialNowPlaying = current
    ? (() => {
        const typeShort = current.track.mainArtist.artistType === 'FEMALE'
          ? (isGlobal ? 'solo' : 'sólo')
          : current.track.mainArtist.artistType === 'MALE'
          ? (isGlobal ? 'solo' : 'sólo')
          : (isGlobal ? 'band' : 'kapela');
        return `${current.track.rawArtist} (${typeShort}) - ${current.track.title}`;
      })()
    : null;
  const initialTimeUtc = current ? formatTime(current.playedAt) : null;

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

      <GlobalPlayer
        streamUrl="https://stream.zeno.fm/azitrwnfmumuv"
        initialNowPlaying={initialNowPlaying}
        initialTimeUtc={initialTimeUtc}
      />

      <div style={{ marginTop: 16, marginBottom: 8 }}>
        <Link
          href="/artists"
          style={{
            color: '#facc15',
            textDecoration: 'none',
            fontWeight: 600,
            fontSize: 14,
          }}
        >
          {isGlobal ? 'Browse artists →' : 'Seznam kapel a sólistů →'}
        </Link>
      </div>

      {todayEvents.length > 0 && (
        <section style={{ marginTop: 24, marginBottom: 24, backgroundColor: '#16161a', padding: 16, borderRadius: 8, borderLeft: '4px solid #facc15' }}>
          <h2 style={{ margin: '0 0 8px', fontSize: 14, color: '#facc15', letterSpacing: 1 }}>
            {isGlobal ? 'ON THIS DAY' : 'DNES V HISTORII'}
          </h2>
          <ul style={{ margin: 0, paddingLeft: 18, color: '#e4e4e7', fontSize: 14 }}>
            {todayEvents.map((ev) => (
              <li key={ev.id} style={{ marginBottom: 4 }}>
                {ev.year} — {isGlobal ? ev.descriptionEn : ev.descriptionCs}
                {ev.artist && (
                  <Link href={`/artist/${ev.artist.slug}`} style={{ color: '#facc15', marginLeft: 6 }}>
                    {ev.artist.name}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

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
                <div style={{ flex: 1, minWidth: 0 }}>
                  <Link
                    href={`/artist/${item.track.mainArtist.slug}`}
                    style={{
                      color: '#facc15',
                      textDecoration: 'none',
                      fontWeight: 700,
                    }}
                  >
                    {item.track.rawArtist}
                  </Link>
                  <span style={{ color: '#a1a1aa', fontSize: 13 }}>
                    {' '}
                    ({item.track.mainArtist.artistType === 'BAND' ? (isGlobal ? 'band' : 'kapela') : (isGlobal ? 'solo' : 'sólo')})
                  </span>
                  {' '}– {item.track.title}
                  {item.track.featured.length > 0 && (
                    <span style={{ color: '#a1a1aa', fontSize: 13 }}>
                      {' '}(ft. {item.track.featured.join(', ')})
                    </span>
                  )}
                  {item.track.album && (
                    <div style={{ color: '#71717a', fontSize: 12, marginTop: 2 }}>
                      {item.track.album}{item.track.releaseYear ? ` (${item.track.releaseYear})` : ''}
                    </div>
                  )}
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
