import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { ArtistType } from '@prisma/client';

export const dynamic = 'force-dynamic';

export default async function ArtistsPage({
  searchParams,
}: {
  searchParams: { type?: string; q?: string };
}) {
  const typeFilter: ArtistType[] | undefined =
    searchParams.type === 'solo' ? ['MALE', 'FEMALE'] : searchParams.type === 'band' ? ['BAND'] : undefined;

  const artists = await prisma.artist.findMany({
    where: {
      isVerified: true,
      ...(typeFilter ? { artistType: { in: typeFilter as ArtistType[] } } : {}),
      ...(searchParams.q
        ? { name: { contains: searchParams.q, mode: 'insensitive' } }
        : {}),
    },
    orderBy: { name: 'asc' },
    take: 100,
  });

  return (
    <main style={{ maxWidth: 820, margin: '0 auto', padding: '40px 20px' }}>
      <nav style={{ marginBottom: 24 }}>
        <Link href="/" style={{ color: '#facc15', textDecoration: 'none', fontWeight: 600 }}>
          ← Zpět
        </Link>
      </nav>

      <h1 style={{ marginBottom: 16 }}>Kapely a sólisté</h1>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        <a href="/artists" style={{ padding: '6px 12px', background: !searchParams.type ? '#facc15' : '#27272a', color: !searchParams.type ? '#0b0b0c' : '#e4e4e7', borderRadius: 6, textDecoration: 'none' }}>Vše</a>
        <a href="/artists?type=solo" style={{ padding: '6px 12px', background: searchParams.type === 'solo' ? '#facc15' : '#27272a', color: searchParams.type === 'solo' ? '#0b0b0c' : '#e4e4e7', borderRadius: 6, textDecoration: 'none' }}>Sólisté</a>
        <a href="/artists?type=band" style={{ padding: '6px 12px', background: searchParams.type === 'band' ? '#facc15' : '#27272a', color: searchParams.type === 'band' ? '#0b0b0c' : '#e4e4e7', borderRadius: 6, textDecoration: 'none' }}>Kapely</a>
      </div>

      <form method="get" style={{ marginBottom: 20 }}>
        <input
          name="q"
          defaultValue={searchParams.q || ''}
          placeholder="Hledat jméno..."
          style={{ padding: '8px 12px', borderRadius: 6, border: '1px solid #3f3f46', background: '#16161a', color: '#e4e4e7', width: 260 }}
        />
        <button type="submit" style={{ marginLeft: 8, padding: '8px 14px', background: '#facc15', border: 'none', borderRadius: 6, fontWeight: 600 }}>
          Hledat
        </button>
      </form>

      <ul style={{ listStyle: 'none', padding: 0 }}>
        {artists.map((a) => (
          <li key={a.id} style={{ padding: '10px 0', borderBottom: '1px solid #27272a' }}>
            <Link href={`/artist/${a.slug}`} style={{ color: '#facc15', textDecoration: 'none', fontWeight: 600 }}>
              {a.name}
            </Link>
            <span style={{ color: '#71717a', fontSize: 13, marginLeft: 8 }}>
              {a.artistType === 'BAND' ? 'kapela' : 'sólo'}
              {a.origin ? ` · ${a.origin}` : ''}
              {a.formedYear ? ` · ${a.formedYear}` : ''}
            </span>
          </li>
        ))}
        {artists.length === 0 && <li style={{ color: '#71717a' }}>Nic nenalezeno.</li>}
      </ul>
    </main>
  );
}
