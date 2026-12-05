'use client';

import { useState } from 'react';

export default function ImportPage() {
  const [text, setText] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [mbStatus, setMbStatus] = useState<string | null>(null);
  const [mbRunning, setMbRunning] = useState(false);

  const handleImport = async () => {
    if (!text.trim()) return;
    setLoading(true);
    setStatus('Nahrávám interprety a skladby do databáze...');
    try {
      const res = await fetch('/api/seed-playlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playlist: text }),
      });
      const data = await res.json();
      if (res.ok) {
        setStatus(
          `Hotovo! Připraveno ${data.importedArtists} hlavních interpretů a ${data.importedTracks} skladeb (včetně oddělení ft. hostů).`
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
    setMbStatus('Spouštím bezplatnou kontrolu přes MusicBrainz (po 20 interpretech)...');

    try {
      let done = false;
      while (!done) {
        const res = await fetch('/api/enrich-mb', { method: 'POST' });
        const data = await res.json();

        if (!res.ok) {
          setMbStatus(`Chyba: ${data.error || 'Selhalo volání MusicBrainz.'}`);
          break;
        }

        done = Boolean(data.done);
        if (done) {
          setMbStatus('Hotovo! Všichni interpreti v databázi jsou ověřeni přes MusicBrainz.');
        } else {
          setMbStatus(`Zpracováno dalších ${data.processed} interpretů. Zbývá ověřit: ${data.remaining}...`);
        }
      }
    } catch {
      setMbStatus('Přerušeno spojení — kliknutím na tlačítko můžeš navázat přesně tam, kde se skončilo.');
    } finally {
      setMbRunning(false);
    }
  };

  return (
    <main style={{ maxWidth: 820, margin: '0 auto', padding: '40px 20px' }}>
      <h1 style={{ fontSize: 28, marginBottom: 8 }}>Správa dat v muflon-duo-db</h1>

      <section style={{ marginBottom: 40 }}>
        <h2 style={{ fontSize: 18, marginBottom: 8 }}>1. Import playlistu (ENG_Global_cleaned.txt)</h2>
        <p style={{ color: '#a1a1aa', marginBottom: 16 }}>
          Vlož obsah souboru ve formátu <code>Interpret - Skladba</code>. Skript oddělí hosty (<code>ft.</code>) a uloží unikátní kapely i skladby.
        </p>

        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="12 Stones - Adrenaline&#10;All for Metal ft. L. Guldemont & T. Hansen - Valkyries In The Sky..."
          rows={10}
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

      <section style={{ borderTop: '1px solid #27272a', paddingTop: 32 }}>
        <h2 style={{ fontSize: 18, marginBottom: 8 }}>2. Bezplatné ověření přes MusicBrainz</h2>
        <p style={{ color: '#a1a1aa', marginBottom: 16 }}>
          Automaticky zjistí u všech nahraných interpretů typ (<code>BAND</code> / <code>MALE</code> / <code>FEMALE</code>), zemi původu a rok vzniku. Bez čerpání placeného AI kreditu.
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
          {mbRunning ? 'Ověřuji MusicBrainz...' : 'Spustit ověření MusicBrainz pro všechny kapely'}
        </button>

        {mbStatus && (
          <div style={{ marginTop: 16, padding: 14, backgroundColor: '#16161a', borderLeft: '4px solid #facc15', borderRadius: 6 }}>
            {mbStatus}
          </div>
        )}
      </section>
    </main>
  );
}
