'use client';

import { useState } from 'react';

export default function ImportPage() {
  const [text, setText] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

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

  return (
    <main style={{ maxWidth: 820, margin: '0 auto', padding: '40px 20px' }}>
      <h1 style={{ fontSize: 28, marginBottom: 8 }}>Import playlistu do muflon-duo-db</h1>
      <p style={{ color: '#a1a1aa', marginBottom: 20 }}>
        Vlož sem obsah souboru <strong>ENG_Global_cleaned.txt</strong> (formát{' '}
        <code>Interpret - Skladba</code>). Skript automaticky oddělí hosty (<code>ft.</code>) a uloží
        všechny unikátní kapely i skladby bez volání placeného API.
      </p>

      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="12 Stones - Adrenaline&#10;All for Metal ft. L. Guldemont & T. Hansen - Valkyries In The Sky..."
        rows={14}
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
        <div
          style={{
            marginTop: 20,
            padding: 14,
            backgroundColor: '#16161a',
            borderLeft: '4px solid #facc15',
            borderRadius: 6,
          }}
        >
          {status}
        </div>
      )}
    </main>
  );
}
