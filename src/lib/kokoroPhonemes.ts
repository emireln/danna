// Exact text normalization, sentence splitting, and espeak-ng IPA phonemization matching electron/kokoro.cjs.
// Lazily imports `phonemizer` so app startup stays instant while giving Rust's Kokoro ONNX engine identical US/UK phonemes.

const PIECE_CHARS = 160;
const PUNCTUATION = ";:,.!?¡¿—…\"«»“”(){}[]'";
const PUNCTUATION_RUN = new RegExp(`(\\s*[${PUNCTUATION.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}]+\\s*)+`, 'g');

function yearOrTime(match: string): string {
  if (match.includes('.')) return match;
  if (match.includes(':')) {
    const [hour, minute] = match.split(':').map(Number);
    return minute === 0 ? `${hour} o'clock` : minute < 10 ? `${hour} oh ${minute}` : `${hour} ${minute}`;
  }
  const year = parseInt(match.slice(0, 4), 10);
  if (year < 1100 || year % 1000 < 10) return match;
  const head = match.slice(0, 2);
  const tail = parseInt(match.slice(2, 4), 10);
  const plural = match.endsWith('s') ? 's' : '';
  if (year % 1000 >= 100 && year % 1000 <= 999) {
    if (tail === 0) return `${head} hundred${plural}`;
    if (tail < 10) return `${head} oh ${tail}${plural}`;
  }
  return `${head} ${tail}${plural}`;
}

function currency(match: string): string {
  const unit = match[0] === '$' ? 'dollar' : 'pound';
  if (Number.isNaN(Number(match.slice(1)))) return `${match.slice(1)} ${unit}s`;
  if (!match.includes('.')) {
    const plural = match.slice(1) === '1' ? '' : 's';
    return `${match.slice(1)} ${unit}${plural}`;
  }
  const [whole, fraction] = match.slice(1).split('.');
  const cents = parseInt(fraction.padEnd(2, '0'), 10);
  const centWord = match[0] === '$' ? (cents === 1 ? 'cent' : 'cents') : cents === 1 ? 'penny' : 'pence';
  return `${whole} ${unit}${whole === '1' ? '' : 's'} and ${cents} ${centWord}`;
}

function decimal(match: string): string {
  const [whole, fraction] = match.split('.');
  return `${whole} point ${fraction.split('').join(' ')}`;
}

export function normalizeText(input: string): string {
  return String(input)
    .replace(/[‘’]/g, "'")
    .replace(/«/g, '“')
    .replace(/»/g, '”')
    .replace(/[“”]/g, '"')
    .replace(/\(/g, '«')
    .replace(/\)/g, '»')
    .replace(/、/g, ', ')
    .replace(/。/g, '. ')
    .replace(/！/g, '! ')
    .replace(/，/g, ', ')
    .replace(/：/g, ': ')
    .replace(/；/g, '; ')
    .replace(/？/g, '? ')
    .replace(/[^\S \n]/g, ' ')
    .replace(/  +/, ' ')
    .replace(/(?<=\n) +(?=\n)/g, '')
    .replace(/\bD[Rr]\.(?= [A-Z])/g, 'Doctor')
    .replace(/\b(?:Mr\.|MR\.(?= [A-Z]))/g, 'Mister')
    .replace(/\b(?:Ms\.|MS\.(?= [A-Z]))/g, 'Miss')
    .replace(/\b(?:Mrs\.|MRS\.(?= [A-Z]))/g, 'Mrs')
    .replace(/\betc\.(?! [A-Z])/gi, 'etc')
    .replace(/\b(y)eah?\b/gi, "$1e'a")
    .replace(/\d*\.\d+|\b\d{4}s?\b|(?<!:)\b(?:[1-9]|1[0-2]):[0-5]\d\b(?!:)/g, yearOrTime)
    .replace(/(?<=\d),(?=\d)/g, '')
    .replace(/[$£]\d+(?:\.\d+)?(?: hundred| thousand| (?:[bm]|tr)illion)*\b|[$£]\d+\.\d\d?\b/gi, currency)
    .replace(/\d*\.\d+/g, decimal)
    .replace(/(?<=\d)-(?=\d)/g, ' to ')
    .replace(/(?<=\d)S/g, ' S')
    .replace(/(?<=[BCDFGHJ-NP-TV-Z])'?s\b/g, "'S")
    .replace(/(?<=X')S\b/g, 's')
    .replace(/(?:[A-Za-z]\.){2,} [a-z]/g, (m) => m.replace(/\./g, '-'))
    .replace(/(?<=[A-Z])\.(?=[A-Z])/gi, '-')
    .trim();
}

function segments(text: string): Array<{ spoken: boolean; text: string }> {
  const found: Array<{ spoken: boolean; text: string }> = [];
  let last = 0;
  for (const match of text.matchAll(PUNCTUATION_RUN)) {
    const idx = match.index ?? 0;
    if (idx > last) found.push({ spoken: true, text: text.slice(last, idx) });
    if (match[0].length > 0) found.push({ spoken: false, text: match[0] });
    last = idx + match[0].length;
  }
  if (last < text.length) found.push({ spoken: true, text: text.slice(last) });
  return found;
}

function cutLong(sentence: string, maxChars: number): string[] {
  const parts: string[] = [];
  let rest = sentence;
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf(' ', maxChars);
    if (cut <= 0) cut = maxChars;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

export function speechPieces(text: string, maxChars = PIECE_CHARS): string[] {
  const clean = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return [];
  const sentences = clean.split(/(?<=[.!?…]["”’)\]]*)\s+/).flatMap((sentence) => cutLong(sentence, maxChars));
  const pieces: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if (current && `${current} ${sentence}`.length > maxChars) {
      pieces.push(current);
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current) pieces.push(current);
  return pieces;
}

let phonemizeFn: ((text: string, language?: string) => Promise<string[]>) | null = null;

async function getPhonemize(): Promise<(text: string, language?: string) => Promise<string[]>> {
  if (!phonemizeFn) {
    const mod = await import('phonemizer');
    phonemizeFn = mod.phonemize;
  }
  return phonemizeFn;
}

async function phonemesForAccent(piece: string, accent: 'a' | 'b'): Promise<string> {
  const phonemize = await getPhonemize();
  const language = accent === 'a' ? 'en-us' : 'en';
  let phonemes = '';
  for (const seg of segments(normalizeText(piece))) {
    if (!seg.spoken) {
      phonemes += seg.text;
    } else {
      phonemes += (await phonemize(seg.text, language)).join(' ');
    }
  }
  phonemes = phonemes
    .replace(/kəkˈoːɹoʊ/g, 'kˈoʊkəɹoʊ')
    .replace(/kəkˈɔːɹəʊ/g, 'kˈəʊkəɹəʊ')
    .replace(/ʲ/g, 'j')
    .replace(/r/g, 'ɹ')
    .replace(/x/g, 'k')
    .replace(/ɬ/g, 'l')
    .replace(/(?<=[a-zɹː])(?=hˈʌndɹɪd)/g, ' ')
    .replace(/ z(?=[;:,.!?¡¿—…"«»“” ]|$)/g, 'z');
  if (accent === 'a') phonemes = phonemes.replace(/(?<=nˈaɪn)ti(?!ː)/g, 'di');
  return phonemes.trim();
}

/** Builds Kokoro IPA phoneme arrays for US and (when needed) UK voices so Rust's `ort` engine can synthesize immediately. */
export async function buildKokoroPhonemes(
  text: string,
  voiceChoice: string,
): Promise<{ phonemesUs: string[]; phonemesUk: string[] }> {
  const pieces = speechPieces(text.slice(0, 3500));
  if (pieces.length === 0) return { phonemesUs: [], phonemesUk: [] };
  const needsUk = voiceChoice.startsWith('builtin:b');
  try {
    const phonemesUs = await Promise.all(pieces.map((p) => phonemesForAccent(p, 'a')));
    const phonemesUk = needsUk ? await Promise.all(pieces.map((p) => phonemesForAccent(p, 'b'))) : [];
    return { phonemesUs, phonemesUk };
  } catch {
    return { phonemesUs: [], phonemesUk: [] };
  }
}
