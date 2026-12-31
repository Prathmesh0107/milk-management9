// Compare complete words, preserving vowel order and word boundaries.
// Exact transliteration is tried before bounded full-name spelling comparisons.
const consonant: Record<string, string> = {
  क: 'k',
  ख: 'kh',
  ग: 'g',
  घ: 'gh',
  ङ: 'ng',
  च: 'ch',
  छ: 'chh',
  ज: 'j',
  झ: 'jh',
  ञ: 'ny',
  ट: 't',
  ठ: 'th',
  ड: 'd',
  ढ: 'dh',
  ण: 'n',
  त: 't',
  थ: 'th',
  द: 'd',
  ध: 'dh',
  न: 'n',
  प: 'p',
  फ: 'ph',
  ब: 'b',
  भ: 'bh',
  म: 'm',
  य: 'y',
  र: 'r',
  ल: 'l',
  ळ: 'l',
  व: 'v',
  श: 'sh',
  ष: 'sh',
  स: 's',
  ह: 'h',
};
const vowel: Record<string, string> = {
  अ: 'a',
  आ: 'a',
  इ: 'i',
  ई: 'i',
  उ: 'u',
  ऊ: 'u',
  ऋ: 'ru',
  ए: 'e',
  ऐ: 'ai',
  ओ: 'o',
  औ: 'au',
  'ा': 'a',
  'ि': 'i',
  'ी': 'i',
  'ु': 'u',
  'ू': 'u',
  'ृ': 'ru',
  'े': 'e',
  'ै': 'ai',
  'ो': 'o',
  'ौ': 'au',
  'ॅ': 'a',
  'ॉ': 'o',
  '्': '',
};
const latin = (s: string) => s.replace(/aa/g, 'a').replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/w/g, 'v');

function romanMatches(dev: string, roman: string) {
  if (!/^[a-z]+$/.test(roman) || !/^[\u0900-\u097f]+$/.test(dev)) return false;
  const target = latin(roman);
  // Only retain paths that are still prefixes of the actual stored spelling.
  let prefixes = [''];
  for (let i = 0; i < dev.length; i++) {
    const ch = dev[i];
    let parts: string[];
    if (consonant[ch]) {
      // Common Marathi and Hindi spellings of the ज्ञ conjunct.
      let base = consonant[ch];
      if (ch === 'ज' && dev.slice(i, i + 3) === 'ज्ञ') {
        base = ['dny', 'gy', 'jny'].find((x) => prefixes.some((p) => target.startsWith(p + x))) ?? 'jny';
        i += 2;
      }
      if (dev.slice(i, i + 3) === 'व्ह') {
        base = prefixes.some((p) => target.startsWith(p + 'vh')) ? 'vh' : 'v';
        i += 2;
      }
      const following = dev[i + 1];
      if (following && following in vowel && /[\u093e-\u094d]/.test(following)) {
        parts = following === 'ौ' ? [base + 'au', base + 'ou'] : [base + vowel[following]];
        i++;
      } else if (!following) parts = [base];
      else if (ch === 'य' && dev[i - 1] === 'ा' && consonant[following]) parts = ['y', 'i', 'ya'];
      else if (i > 0 && consonant[following] && dev[i - 1] !== '्') parts = [base + 'a', base];
      else parts = [base + 'a'];
    } else if (ch in vowel) parts = [vowel[ch]];
    else if (ch === 'ं' || ch === 'ँ') parts = ['n', 'm'];
    else return false;
    prefixes = [
      ...new Set(
        prefixes.flatMap((prefix) => parts.map((part) => prefix + part)).filter((p) => target.startsWith(p)),
      ),
    ];
    if (!prefixes.length) return false;
  }
  return prefixes.includes(target);
}

export function sameWord(a: string, b: string) {
  return a === b || romanMatches(a, b) || romanMatches(b, a);
}
export function sameName(a: string, b: string) {
  const left = a.split(' '),
    right = b.split(' ');
  return left.length === right.length && left.every((w, i) => sameWord(w, right[i]));
}

// Retain vowels for typo comparisons. Exact script matching above still
// handles optional vowels that have more than one Latin representation.
export function nameLetters(word: string) {
  let result = '';
  for (let i = 0; i < word.length; i++) {
    const c = word[i],
      next = word[i + 1];
    if (consonant[c]) {
      result += consonant[c];
      if (next && next in vowel && /[\u093e-\u094d]/.test(next)) {
        result += vowel[next];
        i++;
      } else if (next) result += 'a';
    } else result += vowel[c] ?? (c === 'ं' || c === 'ँ' ? 'n' : c);
  }
  return latin(result);
}

// Bounded optimal string alignment distance. A swapped adjacent pair
// counts as one typing or transcription error.
export function letterEdits(a: string, b: string) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 3 || Math.max(a.length, b.length) > 48) return Infinity;
  let old: number[] = [],
    prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(row[j - 1] + 1, prev[j] + 1, prev[j - 1] + Number(a[i - 1] !== b[j - 1]));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        row[j] = Math.min(row[j], old[j - 2] + 1);
    }
    old = prev;
    prev = row;
  }
  return prev[b.length];
}
