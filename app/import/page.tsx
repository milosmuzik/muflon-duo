'use client';

import { useState } from 'react';

export default function ImportPage() {
  const [text, setText] = useState('');
  const [isCzPlaylist, setIsCzPlaylist] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [mbStatus, setMbStatus] = useState<string | null>(null);
  const [mbRunning, setMbRunning] = useState(false);

  const [concertText, setConcertText] = useState('');
  const [isCzConcert, setIsCzConcert] = useState(false);
  const [concertStatus, setConcertStatus] = useState<string | null>(null);
  const [concertLoading, setConcertLoading] = useState(false);

  const handleImport = async () => {
    if (!text.trim()) return;
    setLoading(true);
    setStatus('Nahrávám interprety a skladby do databáze...');
    try {
      const res = await fetch('/api/seed-playlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playlist: text, isCzOnly: isCzPlaylist }),
      });
      const data = await res.json();
      if (res.ok) {
        setStatus(
          `Hotovo! Připraveno ${data.importedArtists} hlavních interpretů a ${data.importedTracks} skladeb (${
            data.isCzOnly ? 'pouze CZ stream' : 'ENG / oba streamy'
          }).`
        );
      } else {
        setStatus(`Chyba: ${data.error || 'Nepodařilo se nahrát.'}`);
      }
    } catch {
      setStatus('Chyba spojení se serverem.');
    } finally {
      setLoading(false);
    }
  };

  const handleMusicBrainzSync = async () => {
    setMbRunning(true);
    setMbStatus('Spouštím kontrolu přes MusicBrainz (alba, členové, narození/úmrtí po 10 kapelách)...');
    let totalEventsCreated = 0;

    try {
      let done = false;
      while (!done) {
        const res = await fetch('/api/enrich-mb', { method: 'POST' });
        const data = await res.json();

        if (!res.ok) {
          setMbStatus(`Chyba: ${data.error || 'Selhalo volání MusicBrainz.'}`);
          break;
        }

        totalEventsCreated += data.createdEvents || 0;
        done = Boolean(data.done);

        if (done) {
          setMbStatus(
            `Hotovo! Všichni interpreti v databázi jsou ověřeni přes MusicBrainz. Celkem přidáno ${totalEventsCreated} nových výročí do kalendáře.`
          );
        } else {
          setMbStatus(
            `Zpracováno dalších ${data.processed} interpretů (zatím +${totalEventsCreated} výročí). Zbývá ověřit: ${data.remaining}...`
          );
        }
      }
    } catch {
      setMbStatus('Přerušeno spojení — kliknutím na tlačítko můžeš navázat přesně tam, kde se skončilo.');
    } finally {
      setMbRunning(false);
    }
  };

  const handleConcertImport = async () => {
    if (!concertText.trim()) return;
    setConcertLoading(true);
    setConcertStatus('Ověřuji formát, data a whitelist zdrojů...');

    try {
      const res = await fetch('/api/import-concerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ concerts: concertText, isCzOnly: isCzConcert }),
      });
      const data = await res.json();

      if (res.ok) {
        const errInfo =
          data.errors && data.errors.length > 0 ? ` Přeskočené řádky: ${data.errors.join(' | ')}` : '';
        setConcertStatus(
          `Hotovo! Uloženo ${data.inserted} nových koncertních milníků (duplicity: ${data.skippedOrDuplicate}).${errInfo}`
        );
        if (data.inserted > 0) setConcertText('');
      } else {
        setConcertStatus(`Chyba: ${data.error}`);
      }
    } catch {
      setConcertStatus('Chyba spojení se serverem.');
    } finally {
      setConcertLoading(false);
    }
  };

  return (
    <main style={{ maxWidth: 820, margin: '0 auto', padding: '40px 20px' }}>
      <h1 style={{ fontSize: 28, marginBottom: 8 }}>Správa dat v muflon-duo-db</h1>

      {/* SEKCE 1: PLAYLIST */}
      <section style={{ marginBottom: 40 }}>
        <h2 style={{ fontSize: 18, marginBottom: 8 }}>1. Import playlistu (ENG / CZ)</h2>
        <p style={{ color: '#a1a1aa', marginBottom: 12 }}>
          Vlož obsah souboru ve formátu <code>Interpret - Skladba</code>. Skript oddělí hosty (<code>ft.</code>) a uloží unikátní kapely i skladby.
        </p>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            marginBottom: 14,
            cursor: 'pointer',
            color: '#f4f4f5',
            fontSize: 14,
          }}
        >
          <input
            type="checkbox"
            checked={isCzPlaylist}
            onChange={(e) => setIsCzPlaylist(e.target.checked)}
            style={{ width: 16, height: 16, accentColor: '#facc15' }}
          />
          <span>
            Jde o <strong>český playlist (CZ složka)</strong> — zobrazovat pouze na <code>radiomuflon.cz</code> (nikdy na Globalu)
          </span>
        </label>

        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="12 Stones - Adrenaline&#10;All for Metal ft. L. Guldemont & T. Hansen - Valkyries In The Sky..."
          rows={8}
          style={{
            width: '100%',
            backgroundColor: '#16161a',
            color: '#f4f4f5',
            border: '1px solid #27272a',
            borderRadius: 8,
            padding: 14,
            fontFamily: 'monospace',
            fontSize: 13,
            marginBottom: 16,
          }}
        />

        <button
          onClick={handleImport}
          disabled={loading || !text.trim()}
          style={{
            backgroundColor: '#facc15',
            color: '#0b0b0c',
            fontWeight: 800,
            border: 'none',
            borderRadius: 6,
            padding: '12px 24px',
            cursor: loading ? 'wait' : 'pointer',
            fontSize: 15,
          }}
        >
          {loading ? 'Zpracovávám...' : 'Spustit import do databáze'}
        </button>

        {status && (
          <div style={{ marginTop: 16, padding: 14, backgroundColor: '#16161a', borderLeft: '4px solid #facc15', borderRadius: 6 }}>
            {status}
          </div>
        )}
      </section>

      {/* SEKCE 2: MUSICBRAINZ */}
      <section style={{ borderTop: '1px solid #27272a', paddingTop: 32, marginBottom: 40 }}>
        <h2 style={{ fontSize: 18, marginBottom: 8 }}>2. Bezplatné ověření přes MusicBrainz + plnění kalendáře</h2>
        <p style={{ color: '#a1a1aa', marginBottom: 16 }}>
          Postupně projde nové i dosud nesynchronizované kapely (po 10 kusech), doplní profil (<code>BAND</code> / <code>MALE</code> / <code>FEMALE</code>, původ, rok vzniku) a uloží ověřená data původních alb, narození a úmrtí členů do Mufloního kalendáře.
        </p>

        <button
          onClick={handleMusicBrainzSync}
          disabled={mbRunning}
          style={{
            backgroundColor: '#27272a',
            color: '#facc15',
            border: '1px solid #facc15',
            fontWeight: 700,
            borderRadius: 6,
            padding: '12px 24px',
            cursor: mbRunning ? 'wait' : 'pointer',
            fontSize: 15,
          }}
        >
          {mbRunning ? 'Ověřuji MusicBrainz...' : 'Spustit ověření MusicBrainz a kalendáře'}
        </button>

        {mbStatus && (
          <div style={{ marginTop: 16, padding: 14, backgroundColor: '#16161a', borderLeft: '4px solid #facc15', borderRadius: 6 }}>
            {mbStatus}
          </div>
        )}
      </section>

      {/* SEKCE 3: PRVNÍ / POSLEDNÍ KONCERTY A TURNÉ */}
      <section style={{ borderTop: '1px solid #27272a', paddingTop: 32 }}>
        <h2 style={{ fontSize: 18, marginBottom: 8 }}>3. První a poslední koncerty / turné do kalendáře</h2>
        <p style={{ color: '#a1a1aa', marginBottom: 12, fontSize: 14 }}>
          Formát jednoho řádku: <code>YYYY-MM-DD | Kapela | CZ jádro věty | EN jádro věty | URL z whitelistu</code>
        </p>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            marginBottom: 14,
            cursor: 'pointer',
            color: '#f4f4f5',
            fontSize: 14,
          }}
        >
          <input
            type="checkbox"
            checked={isCzConcert}
            onChange={(e) => setIsCzConcert(e.target.checked)}
            style={{ width: 16, height: 16, accentColor: '#facc15' }}
          />
          <span>
            Pouze pro <strong>CZ kalendář</strong> (pokud kapela není v databázi, zamkne se pro <code>radiomuflon.cz</code>)
          </span>
        </label>

        <textarea
          value={concertText}
          onChange={(e) => setConcertText(e.target.value)}
          placeholder="2002-12-05 | Judas Priest | posledního koncertu skupiny Judas Priest v Londýně | Judas Priest's final concert in London | https://www.setlist.fm/..."
          rows={5}
          style={{
            width: '100%',
            backgroundColor: '#16161a',
            color: '#f4f4f5',
            border: '1px solid #27272a',
            borderRadius: 8,
            padding: 14,
            fontFamily: 'monospace',
            fontSize: 13,
            marginBottom: 16,
          }}
        />

        <button
          onClick={handleConcertImport}
          disabled={concertLoading || !concertText.trim()}
          style={{
            backgroundColor: '#27272a',
            color: '#facc15',
            border: '1px solid #facc15',
            fontWeight: 700,
            borderRadius: 6,
            padding: '12px 24px',
            cursor: concertLoading ? 'wait' : 'pointer',
            fontSize: 15,
          }}
        >
          {concertLoading ? 'Ukládám...' : 'Uložit ověřené koncertní milníky'}
        </button>

        {concertStatus && (
          <div style={{ marginTop: 16, padding: 14, backgroundColor: '#16161a', borderLeft: '4px solid #facc15', borderRadius: 6 }}>
            {concertStatus}
          </div>
        )}
      </section>
    </main>
  );
}
