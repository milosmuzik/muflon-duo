import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";
import { ArtistType } from "@prisma/client";

export const dynamic = "force-dynamic";

export default async function StavPage({
  searchParams,
}: {
  searchParams: { key?: string; type?: string };
}) {
  if (searchParams?.key !== "muflon2027") {
    redirect("/");
  }

  const typeFilter: ArtistType[] | undefined = searchParams.type === "solo" ? ["MALE", "FEMALE"] : searchParams.type === "band" ? ["BAND"] : undefined;

  const [
    totalArtists,
    verifiedArtists,
    totalTracks,
    processedTracks,
    tracksWithAlbum,
    tracksWithTrivia,
    latestArtists,
    latestTracks,
    recentEvents,
  ] = await Promise.all([
    prisma.artist.count(),
    prisma.artist.count({ where: { isVerified: true } }),
    prisma.track.count(),
    prisma.track.count({
      where: {
        OR: [{ album: { not: null } }, { releaseYear: { not: null } }],
      },
    }),
    prisma.track.count({
      where: {
        AND: [{ album: { not: null } }, { album: { not: "" } }],
      },
    }),
    prisma.track.count({
      where: {
        triviaCs: { not: null },
      },
    }),
    prisma.artist.findMany({
      where: typeFilter
        ? { isVerified: true, artistType: { in: typeFilter } }
        : { isVerified: true },
      orderBy: { updatedAt: "desc" },
      take: 5,
    }),
    prisma.track.findMany({
      where: {
        OR: [{ album: { not: null } }, { releaseYear: { not: null } }],
      },
      include: { mainArtist: true },
      orderBy: { updatedAt: "desc" },
      take: 5,
    }),
    prisma.calendarEvent.findMany({
      orderBy: { createdAt: "desc" },
      take: 8,
      include: { artist: true },
    }),
  ]);

  const remainingArtists = totalArtists - verifiedArtists;
  const remainingTracks = totalTracks - processedTracks;

  const artistPercent =
    totalArtists > 0 ? Math.round((verifiedArtists / totalArtists) * 100) : 0;
  const trackPercent =
    totalTracks > 0 ? Math.round((processedTracks / totalTracks) * 100) : 0;

  const artistsPerHour = 36;
  const tracksPerHour = 48;
  const hoursLeftArtists = remainingArtists > 0 ? Math.ceil(remainingArtists / artistsPerHour) : 0;
  const hoursLeftTracks = remainingTracks > 0 ? Math.ceil(remainingTracks / tracksPerHour) : 0;

  return (
    <main className="min-h-screen bg-neutral-950 text-neutral-100 p-6 md:p-10 font-sans">
      <div className="max-w-5xl mx-auto space-y-8">
        <header className="border-b border-neutral-800 pb-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-yellow-400 tracking-tight">
              Rádio Muflon — Stav naplnění databáze
            </h1>
            <p className="text-neutral-400 text-sm mt-1">
              Automatický cron běží každých 5 minut (GitHub Actions). Batch: až 4 kapely na běh + skladby.
            </p>
          </div>
          <a
            href="/stav?key=muflon2027"
            className="inline-block bg-yellow-400 text-neutral-950 font-semibold px-4 py-2 rounded-lg text-sm hover:bg-yellow-300 transition text-center"
          >
            Obnovit data
          </a>
        </header>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-neutral-900 border border-neutral-800 rounded-xl p-6 space-y-4">
            <div className="flex justify-between items-baseline">
              <h2 className="text-xl font-bold text-white">Kapely (Artists)</h2>
              <span className="text-2xl font-extrabold text-yellow-400">{artistPercent} %</span>
            </div>
            <div className="w-full bg-neutral-800 rounded-full h-3 overflow-hidden">
              <div className="bg-yellow-400 h-3 rounded-full transition-all" style={{ width: `${artistPercent}%` }} />
            </div>
            <div className="grid grid-cols-3 gap-2 pt-2 text-sm">
              <div className="bg-neutral-950 p-3 rounded-lg border border-neutral-800/80">
                <div className="text-neutral-400 text-xs">Hotovo</div>
                <div className="text-lg font-bold text-emerald-400">{verifiedArtists}</div>
              </div>
              <div className="bg-neutral-950 p-3 rounded-lg border border-neutral-800/80">
                <div className="text-neutral-400 text-xs">Zbývá</div>
                <div className="text-lg font-bold text-amber-400">{remainingArtists}</div>
              </div>
              <div className="bg-neutral-950 p-3 rounded-lg border border-neutral-800/80">
                <div className="text-neutral-400 text-xs">Celkem</div>
                <div className="text-lg font-bold text-white">{totalArtists}</div>
              </div>
            </div>
            <p className="text-xs text-neutral-400">
              {remainingArtists > 0
                ? `Odhad dokončení kapel: cca ${hoursLeftArtists} hod. (${(hoursLeftArtists / 24).toFixed(1)} dne)`
                : "Všechny kapely jsou kompletě zpracované!"}
            </p>
          </div>

          <div className="bg-neutral-900 border border-neutral-800 rounded-xl p-6 space-y-4">
            <div className="flex justify-between items-baseline">
              <h2 className="text-xl font-bold text-white">Skladby (Tracks)</h2>
              <span className="text-2xl font-extrabold text-yellow-400">{trackPercent} %</span>
            </div>
            <div className="w-full bg-neutral-800 rounded-full h-3 overflow-hidden">
              <div className="bg-yellow-400 h-3 rounded-full transition-all" style={{ width: `${trackPercent}%` }} />
            </div>
            <div className="grid grid-cols-3 gap-2 pt-2 text-sm">
              <div className="bg-neutral-950 p-3 rounded-lg border border-neutral-800/80">
                <div className="text-neutral-400 text-xs">Zpracováno</div>
                <div className="text-lg font-bold text-emerald-400">{processedTracks}</div>
              </div>
              <div className="bg-neutral-950 p-3 rounded-lg border border-neutral-800/80">
                <div className="text-neutral-400 text-xs">Zbývá</div>
                <div className="text-lg font-bold text-amber-400">{remainingTracks}</div>
              </div>
              <div className="bg-neutral-950 p-3 rounded-lg border border-neutral-800/80">
                <div className="text-neutral-400 text-xs">Celkem</div>
                <div className="text-lg font-bold text-white">{totalTracks}</div>
              </div>
            </div>
            <div className="flex flex-wrap gap-4 text-xs text-neutral-400">
              <span>Nalezené album: <strong className="text-neutral-200">{tracksWithAlbum}</strong></span>
              <span>Příběh ze Songfacts: <strong className="text-neutral-200">{tracksWithTrivia}</strong></span>
            </div>
            <p className="text-xs text-neutral-400">
              {remainingTracks > 0
                ? `Odhad dokončení skladeb: cca ${hoursLeftTracks} hod. (${(hoursLeftTracks / 24).toFixed(1)} dne)`
                : "Všechny skladby jsou kompletě zpracované!"}
            </p>
          </div>
        </section>

        <section className="space-y-4">
          <h2 className="text-xl font-bold text-yellow-400">Posledních 5 zpracovaných kapel (kontrola kvality)</h2>
          <div className="flex gap-2 text-sm">
            <a href="/stav?key=muflon2027" className={`px-3 py-1 rounded ${!searchParams.type ? 'bg-yellow-400 text-neutral-950' : 'bg-neutral-800 text-neutral-300'}`}>Vše</a>
            <a href="/stav?key=muflon2027&type=solo" className={`px-3 py-1 rounded ${searchParams.type === 'solo' ? 'bg-yellow-400 text-neutral-950' : 'bg-neutral-800 text-neutral-300'}`}>Sólisté</a>
            <a href="/stav?key=muflon2027&type=band" className={`px-3 py-1 rounded ${searchParams.type === 'band' ? 'bg-yellow-400 text-neutral-950' : 'bg-neutral-800 text-neutral-300'}`}>Kapely</a>
          </div>
          <div className="space-y-3">
            {latestArtists.map((artist) => {
              const isSolo = artist.artistType === "MALE" || artist.artistType === "FEMALE";
              const typeShort =
                artist.artistType === "FEMALE" ? "sólistka" : artist.artistType === "MALE" ? "sólista" : "kapela";
              const yearInfo = artist.formedYear
                ? isSolo
                  ? `, nar. ${artist.formedYear}`
                  : `, zal. ${artist.formedYear}`
                : "";

              return (
                <div key={artist.id} className="bg-neutral-900 border border-neutral-800 rounded-xl p-5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-lg font-bold text-white">
                      {artist.name}{" "}
                      <span className="text-sm font-normal text-neutral-400">
                        ({typeShort}, {artist.origin || "původ neuveden"}{yearInfo})
                      </span>
                    </h3>
                    <span className="text-xs bg-neutral-800 text-neutral-300 px-2.5 py-1 rounded">
                      {isSolo ? "Spojení" : "Sestava"}: {artist.members.length}
                    </span>
                  </div>

                  {artist.perexCs && (
                    <p className="text-sm text-neutral-200">
                      <span className="text-yellow-400 font-semibold">CZ:</span> {artist.perexCs}
                    </p>
                  )}
                  {artist.perexEn && (
                    <p className="text-sm text-neutral-400">
                      <span className="text-neutral-300 font-semibold">EN:</span> {artist.perexEn}
                    </p>
                  )}

                  {artist.sources.length > 0 && (
                    <div className="pt-1 flex flex-wrap gap-2">
                      {artist.sources.map((src, i) => (
                        <a
                          key={i}
                          href={src}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs text-yellow-400/80 hover:text-yellow-300 underline truncate max-w-xs"
                        >
                          {src.replace(/^https?:\/\/(www\.)?/, "")}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        <section className="space-y-4">
          <h2 className="text-xl font-bold text-yellow-400">Posledních 5 zpracovaných skladeb</h2>
          <div className="bg-neutral-900 border border-neutral-800 rounded-xl divide-y divide-neutral-800">
            {latestTracks.map((track) => (
              <div key={track.id} className="p-4 space-y-1">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-semibold text-white">
                    {track.mainArtist.name} – {track.title}
                  </span>
                  <span className="text-sm text-yellow-400">
                    {track.album
                      ? `${track.album}${track.releaseYear ? ` (${track.releaseYear})` : ""}`
                      : "Album nenalezeno"}
                  </span>
                </div>
                {track.triviaCs && <p className="text-xs text-neutral-300 pt-1">{track.triviaCs}</p>}
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-4">
          <h2 className="text-xl font-bold text-yellow-400">Kalendář událostí (poslední)</h2>
          <div className="bg-neutral-900 border border-neutral-800 rounded-xl divide-y divide-neutral-800">
            {recentEvents.length === 0 && (
              <div className="p-4 text-neutral-400 text-sm">Zatím žádné události.</div>
            )}
            {recentEvents.map((ev) => (
              <div key={ev.id} className="p-4 flex flex-wrap justify-between gap-2 text-sm">
                <span className="text-white">
                  {ev.artist?.name || "—"} — {ev.descriptionCs}
                </span>
                <span className="text-yellow-400">
                  {ev.year} ({ev.type})
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
