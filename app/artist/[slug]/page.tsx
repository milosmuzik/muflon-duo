import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export default async function ArtistPage({ params }: { params: { slug: string } }) {
  const headersList = headers();
  const host = headersList.get('host') || '';
  const isGlobal = !host.includes('radiomuflon.cz');

  const artist = await prisma.artist.findUnique({
    where: { slug: params.slug },
    include: {
      tracks: {
        orderBy: { title: 'asc' },
      },
    },
  });

  if (!artist) {
    notFound();
  }

  const perex = isGlobal ? artist.perexEn : artist.perexCs;
  const bio = isGlobal ? artist.bioEn : artist.bioCs;
  const trivia = isGlobal ? artist.triviaEn : artist.triviaCs;

  const isSolo = artist.artistType === 'MALE' || artist.artistType === 'FEMALE';

  const typeLabel = isGlobal
    ? artist.artistType === 'FEMALE'
      ? 'SOLO ARTIST (FEMALE)'
      : artist.artistType === 'MALE'
      ? 'SOLO ARTIST (MALE)'
      : 'BAND / PROJECT'
    : artist.artistType === 'FEMALE'
    ? 'SÓLOVÁ ZPĚVAČKA / HUDEBNICE'
    : artist.artistType === 'MALE'
    ? 'SÓLOVÝ ZPĚVÁK / HUDEBNÍK'
    : 'KAPELA / PROJEKT';

  const yearLabel = artist.formedYear
    ? isSolo
      ? isGlobal
        ? `Born ${artist.formedYear}`
        : `Narozen ${artist.formedYear}`
      : isGlobal
      ? `Est. ${artist.formedYear}`
      : `Od roku ${artist.formedYear}`
    : null;

  const membersLabel = isSolo
    ? isGlobal
      ? 'ASSOCIATED'
      : 'SPOJENO S'
    : isGlobal
    ? 'LINEUP / MEMBERS'
    : 'SESTAVA';

  return (
    <main style={{ maxWidth: 820, margin: '0 auto', padding: '40px 20px' }}>
      <nav style={{ marginBottom: 24 }}>
        <Link
          href="/"
          style={{
            color: '#facc15',
            textDecoration: 'none',
            fontWeight: 600,
          }}
        >
          ← {isGlobal ? 'Back to Live Stream' : 'Zpět na živé vysílání'}
        </Link>
      </nav>

      <header style={{ borderBottom: '2px solid #facc15', paddingBottom: 20, marginBottom: 28 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          <span
            style={{
              backgroundColor: '#facc15',
              color: '#0b0b0c',
              fontWeight: 800,
              padding: '4px 10px',
              borderRadius: 4,
              fontSize: 12,
            }}
          >
            {typeLabel}
          </span>
          {artist.origin && (
            <span
              style={{
                backgroundColor: '#27272a',
                color: '#e4e4e7',
                padding: '4px 10px',
                borderRadius: 4,
                fontSize: 12,
              }}
            >
              {artist.origin}
            </span>
          )}
          {yearLabel && (
            <span
              style={{
                backgroundColor: '#27272a',
                color: '#e4e4e7',
                padding: '4px 10px',
                borderRadius: 4,
                fontSize: 12,
              }}
            >
              {yearLabel}
            </span>
          )}
        </div>

        <h1 style={{ margin: '0 0 8px', fontSize: 36 }}>{artist.name}</h1>
        {perex && <p style={{ margin: 0, fontSize: 18, color: '#d4d4d8', lineHeight: 1.5 }}>{perex}</p>}
      </header>

      {bio && (
        <section style={{ marginBottom: 28, lineHeight: 1.7, color: '#e4e4e7', whiteSpace: 'pre-line' }}>
          <h2 style={{ fontSize: 14, color: '#a1a1aa', letterSpacing: 1, marginBottom: 10 }}>
            {isGlobal ? 'VERIFIED BIOGRAPHY' : 'OVĚŘENÁ BIOGRAFIE'}
          </h2>
          <p style={{ margin: 0 }}>{bio}</p>
        </section>
      )}

      {trivia && (
        <section
          style={{
            backgroundColor: '#16161a',
            borderLeft: '4px solid #facc15',
            padding: 16,
            borderRadius: 6,
            marginBottom: 28,
          }}
        >
          <strong style={{ color: '#facc15', display: 'block', marginBottom: 4, fontSize: 13 }}>
            {isGlobal ? 'TRIVIA' : 'ZAJÍMAVOST'}
          </strong>
          <span style={{ color: '#e4e4e7', lineHeight: 1.6 }}>{trivia}</span>
        </section>
      )}

      {artist.members.length > 0 && (
        <section style={{ marginBottom: 28 }}>
          <h2 style={{ fontSize: 14, color: '#a1a1aa', letterSpacing: 1, marginBottom: 10 }}>
            {membersLabel}
          </h2>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {artist.members.map((member) => (
              <span
                key={member}
                style={{
                  backgroundColor: '#16161a',
                  border: '1px solid #3f3f46',
                  padding: '6px 14px',
                  borderRadius: 20,
                  fontSize: 13,
                  color: '#e4e4e7',
                }}
              >
                {member}
              </span>
            ))}
          </div>
        </section>
      )}

      {artist.tracks.length > 0 && (
        <section style={{ marginBottom: 28 }}>
          <h2 style={{ fontSize: 14, color: '#a1a1aa', letterSpacing: 1, marginBottom: 10 }}>
            {isGlobal
              ? `PLAYLIST ROTATION (${artist.tracks.length})`
              : `V PLAYLISTU RÁDIA MUFLON (${artist.tracks.length})`}
          </h2>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {artist.tracks.map((t) => (
              <li
                key={t.id}
                style={{ padding: '10px 0', borderBottom: '1px solid #27272a', color: '#e4e4e7' }}
              >
                {t.title}
                {t.album && (
                  <span style={{ color: '#a1a1aa', fontSize: 13 }}>
                    {' '}
                    <span style={{ color: '#71717a' }}>—</span> {t.album}
                    {t.releaseYear ? <span style={{ color: '#71717a' }}> ({t.releaseYear})</span> : ''}
                  </span>
                )}
                {t.featured.length > 0 && (
                  <span style={{ color: '#a1a1aa', fontSize: 13 }}>
                    {' '}
                    (ft. {t.featured.join(', ')})
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {artist.sources.length > 0 && (
        <footer style={{ borderTop: '1px solid #27272a', paddingTop: 16, fontSize: 12, color: '#71717a' }}>
          <strong style={{ display: 'block', marginBottom: 6 }}>
            {isGlobal ? 'Verified Sources (muflon-duo-whitelist):' : 'Ověřené zdroje (muflon-duo-whitelist):'}
          </strong>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {artist.sources.map((src) => {
              let label = src.replace(/^https?:\/\/(www\.)?/, '').split('/')[0];
              if (src.includes('musicbrainz.org')) label = 'MusicBrainz';
              else if (src.includes('discogs.com')) label = 'Discogs';
              else if (src.includes('songfacts.com')) label = 'Songfacts';
              else if (src.includes('facebook.com')) label = 'Facebook';
              else if (src.includes('instagram.com')) label = 'Instagram';
              else if (src.includes('twitter.com') || src.includes('x.com')) label = 'X / Twitter';
              else if (src.includes('youtube.com')) label = 'YouTube';
              return (
                <li key={src} style={{ marginBottom: 4 }}>
                  <a href={src} target="_blank" rel="noopener noreferrer" style={{ color: '#a1a1aa' }}>
                    {label}
                  </a>
                </li>
              );
            })}
          </ul>
        </footer>
      )}
    </main>
  );
}
