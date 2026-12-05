import { GoogleGenerativeAI } from '@google/generative-ai';
import { prisma } from '@/lib/prisma';

const MUFLON_DUO_WHITELIST = [
  'musicbrainz.org',
  'discogs.com',
  'theaudiodb.com',
  'songfacts.com',
  'metal-archives.com',
  'allmusic.com',
  'blabbermouth.net',
  'loudwire.com',
  'loudersound.com',
  'ultimateclassicrock.com',
  'kerrang.com',
  'revolvermag.com',
  'bravewords.com',
  'rockhard.de',
];

export async function enrichSingleArtistEnToCs(artistId: string) {
  const artist = await prisma.artist.findUnique({ where: { id: artistId } });
  if (!artist || artist.isVerified) return artist;

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Chybí GEMINI_API_KEY v nastavení Vercelu.');
  }

  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: 'gemini-2.5-flash',
    tools: [{ googleSearch: {} } as any],
  });

  const czechGrammarRule =
    artist.artistType === 'FEMALE'
      ? 'This artist is a FEMALE solo musician. In Czech translations (perexCs, bioCs, triviaCs), strictly use feminine grammatical gender (zpívala, vydala, založila).'
      : artist.artistType === 'MALE'
      ? 'This artist is a MALE solo musician. In Czech translations (perexCs, bioCs, triviaCs), strictly use masculine grammatical gender (zpíval, vydal, založil).'
      : 'This artist is a BAND / MUSICAL PROJECT. In Czech translations (perexCs, bioCs, triviaCs), strictly use feminine/group gender for "kapela/skupina" (vznikla, vydala, hraje).';

  const prompt = `You are a rock and metal music editor for Radio Muflon.
Research verified English facts for the artist "${artist.name}" (known origin: ${artist.origin || 'unknown'}, formed: ${artist.formedYear || 'unknown'}), and then translate those verified English texts into natural Czech.

STRICT RULES:
1. ENGLISH AS SINGLE SOURCE OF TRUTH: Gather all facts strictly in English ONLY from these whitelisted domains (muflon-duo-whitelist): ${MUFLON_DUO_WHITELIST.join(', ')}.
2. ZERO HALLUCINATIONS: Never guess years, albums, or lineup members. If a fact is not 100% verified on the whitelist, omit it.
3. CZECH TRANSLATION RULE: ${czechGrammarRule}
4. Return ONLY valid raw JSON (no markdown fences) with this exact structure:
{
  "origin": "${artist.origin || 'Country in English'}",
  "formedYear": ${artist.formedYear ?? 'null'},
  "perexEn": "1-2 punchy sentences in English summarizing style and significance",
  "bioEn": "2 short paragraphs of verified history in English (max 120 words)",
  "triviaEn": "1 verified trivia fact in English (or empty string if none verified)",
  "members": ["Verified Member 1", "Verified Member 2"],
  "perexCs": "Accurate Czech translation of perexEn",
  "bioCs": "Accurate Czech translation of bioEn",
  "triviaCs": "Accurate Czech translation of triviaEn (or empty string)",
  "sources": ["https://..."]
}`;

  const result = await model.generateContent(prompt);
  const rawText = result.response.text().trim();
  const cleanedJson = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const parsed = JSON.parse(cleanedJson);

  const validNewSources = Array.isArray(parsed.sources)
    ? parsed.sources.filter(
        (url: unknown) =>
          typeof url === 'string' &&
          MUFLON_DUO_WHITELIST.some((domain) => url.toLowerCase().includes(domain))
      )
    : [];

  const mergedSources = Array.from(new Set([...artist.sources, ...validNewSources]));

  return prisma.artist.update({
    where: { id: artist.id },
    data: {
      origin: artist.origin || parsed.origin || null,
      formedYear: artist.formedYear || (typeof parsed.formedYear === 'number' ? parsed.formedYear : null),
      perexEn: parsed.perexEn || null,
      bioEn: parsed.bioEn || null,
      triviaEn: parsed.triviaEn || null,
      perexCs: parsed.perexCs || null,
      bioCs: parsed.bioCs || null,
      triviaCs: parsed.triviaCs || null,
      members: Array.isArray(parsed.members) ? parsed.members.slice(0, 8) : [],
      sources: mergedSources,
      isVerified: true,
    },
  });
}
