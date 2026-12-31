import { nameLetters, letterEdits, sameWord, sameName } from './scriptMatch.ts';
import type { Line, Product } from './delivery.ts';

// One stop and one item per utterance. Review and hands-free modes share the same quantity rules.
export interface Command {
  usual?: boolean;
  name: string;
  product: string;
  qty: number;
  unit: 'packet' | 'ml';
}
const numbers = new Map<string, number>();
for (const [n, words] of [
  [0.5, 'half aadha aadhi ardha ardhe adha अर्धा अर्धे अर्धं अर्धी आधा आधी'],
  [1, 'one ek एक वन'],
  [1.5, 'dedh deed didh डेढ़ डेढ दीड दिड'],
  [2, 'two do don doh दो दोन टू'],
  [2.5, 'dhai adich adeech ढाई अडीच अडिच'],
  [3, 'three teen tin तीन तिन थ्री'],
  [4, 'four char chaar चार फोर'],
  [5, 'five paanch pach पांच पाच फाइव'],
  [6, 'six chhe saha छह छः सहा'],
  [7, 'seven saat सात'],
  [8, 'eight aath आठ'],
  [9, 'nine nau नऊ नौ'],
  [10, 'ten das daha दस दहा'],
] as const)
  for (const w of words.split(' ')) numbers.set(w, n);

export const norm = (s: string) =>
  s
    .normalize('NFC')
    .replace(/[\[\]“”]/g, ' ')
    .replace(/[\u200c\u200d“”"]/g, '')
    .toLowerCase()
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 2406))
    .replace(/[,!?।:]/g, ' ')
    .replace(/\.(?!\d)/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
const units = new Map<string, number>();
for (const [n, words] of [
  [
    0,
    'पाकिट पाकिटं पाकीटे पॅकिट पॅकिटं पॅकेटस पॅक्स पाउचेस pakits pakita pakitan pakitey pishavi pishavya pishwi pishwya packet packets pocket pockets packetes paket pakit pakite pakete packetts packetche pishvi pishvya pkt pkts pack packs pouch pouches पैकेट पैकेट्स पाकेट पॅक पाउच पॅकेट पॅकेट्स पॅकेट्स् पॅकेट्सची पॉकेट पॅकेट्सचे पॅकेट्सचा पाकीट पाकिटे पॅकेटं पाकीटं पिशवी पिशव्या',
  ],
  [1, 'ml mls milliliter milliliters millilitre millilitres मिली मिलि एमएल'],
  [
    1000,
    'l lt ltr ltrs litr liter liters litre litres litar leeter litters लिटर लीटर लिटरची लीटरचे लीटरची लिटरचे लीटरचा लिटरचा लिटरचं लिटऱ लिटर्स लीटर्स',
  ],
] as const)
  for (const w of words.split(' ')) units.set(w, n);

// Separate delivery language from customer lookup. Match whole words only.
// Context words such as "done" need an explicit milk or delivery cue.
export const deliveryActions = [
  'given',
  'deliver',
  'delivered',
  'delivery',
  'deliver done',
  'delivery done',
  'delivery complete',
  'delivery completed',
  'delivery successful',
  'delivery finished',
  'delivered successfully',
  'डिलिव्हर कर दिया',
  'डिलिव्हर कर दिया है',
  'delivery झाली',
  'delivery झाली आहे',
  'delivery हो गई',
  'delivery ho gayi',
  'delivery ho gai',
  'delivery zali',
  'delivery jhali',
  'delivery dili',
  'deliver कर दिया',
  'deliver kar diya',
  'deliver केले',
  'deliver केलं',
  'deliver kela',
  'डिलिव्हरी झाली आहे',
  'डिलिव्हरी केली',
  'डिलिव्हर केलं',
  'डिलिव्हर केला',
  'डिलिव्हर केलंय',
  'डिलिव्हर केलाय',
  'डिलिव्हर झालं',
  'डिलिव्हर झाली',
  'डिलिव्हर केले आहे',
  'डिलिव्हरी हो गई',
  'डिलिव्हरी हो गयी',
  'पोचवलं',
  'पोचवले',
  'पोहोचवलं आहे',
  'दिलं आहे',
  'दिलेय',
  'दिलाय',
  'दिली आहे',
  'दिला आहे',
  'दिलेलं आहे',
  'दे दी',
  'दे दिया गया',
  'दे दी है',
  'de di',
  'de di hai',
  'diya hai',
  'dili',
  'dila aahe',
  'dile ahe',
  'dile aahe',
  'dili ahe',
  'dili aahe',
  'delivery is done',
  'delivery is complete',
  'has been delivered',
  'was delivered',
  'is delivered',
  'डिलिव्हरी',
  'डिलिवरी',
  'डिलिव्हर',
  'डिलिवर',
  'डेलीवरी',
  'डिलिव्हर्ड',
  'डिलिवर्ड',
  'डिलिवर झाले',
  'डिलिव्हर झाले',
  'डिलिव्हरी झाली',
  'डिलिव्हरी दिली',
  'डिलिव्हर केले',
  'डिलिव्हरी पूर्ण',
  'डिलीवरी हो गई',
  'दिले आहे',
  'दिलंय',
  'दिलेले आहे',
  'दिया है',
  'दे दिया है',
  'दिलं',
  'दिले',
  'दिला',
  'दिली',
  'दिल्या',
  'दिया',
  'दे दिया',
  'दिया गया',
  'दिया गया है',
  'पोहोचवलं',
  'पोहोचवले',
  'dila',
  'dile',
  'dila ahe',
  'dilay',
  'de diya',
  'diya',
  'de diya hai',
];
const milkWords = new Set('milk दूध दुध मिल्क मिलक दूद दुध् doodh dudh dood dudhh duudh'.split(' '));
const actionEnd = new RegExp(' (?:' + deliveryActions.join('|') + ')$', 'u');
function actionWord(word: string) {
  return (
    /^(?:delivry|डिलीवरी|डेलीव्हरी|डिलीव्हरी|डिलीवर|डिलीव्हर|डिलिव्हरड)$/.test(word) ||
    (/^d[aei]l[a-z]{3,7}$/.test(word) &&
      ['delivery', 'delivered', 'deliver'].some((action) => letterEdits(word, action) <= 1))
  );
}
function customerPart(text: string) {
  let words = text.trim().split(' ');
  while (words.length && milkWords.has(words[words.length - 1])) words.pop();
  return words
    .join(' ')
    .replace(/ (?:as usual|usual|regular|नेहमीचे|नेहमीचं|रोजचे|रोजचं|नेहमीप्रमाणे|रोज का|roz ka|regular wala)$/, '')
    .replace(/ (?:today|आज|aaj)$/, '')
    .replace(/ (?:ko|la|को|ला|sathi|साठी|ke liye|के लिए|का|चे|चं|cha|che|ka)$/, '');
}
function deliveryIntent(text: string) {
  let body = text.replace(/^(?:please|प्लीज|कृपया) /, '').replace(/ (?:please|प्लीज|कृपया)$/, '');
  const prefix = /^(?:deliver|delivered|delivery)(?: milk)? to /;
  if (prefix.test(body)) return { body: body.replace(prefix, ''), action: true };
  // Support "delivered milk" as well as "milk delivered".
  const words = body.split(' ');
  if (milkWords.has(words[words.length - 1]) && words.length >= 3 && actionWord(words[words.length - 2]))
    body = words.slice(0, -1).join(' ');
  const exact = body.match(actionEnd);
  if (exact) return { body: body.slice(0, -exact[0].length), action: true };
  const split = body.lastIndexOf(' ');
  const last = body.slice(split + 1),
    before = body.slice(0, split);
  if (
    split > 0 &&
    (actionWord(last) ||
      (/^(?:done|given|supplied|dropped|sent)$/.test(last) &&
        milkWords.has(before.slice(before.lastIndexOf(' ') + 1))))
  )
    return { body: before, action: true };
  return { body, action: false };
}

export function retryOrder(name: string, command: Command) {
  if (command.usual) return name + ' delivered';
  const qty =
    command.unit === 'packet'
      ? command.qty + ' packets'
      : command.qty % 1000 === 0
        ? command.qty / 1000 + ' litres'
        : command.qty + ' ml';
  // The speech service sometimes appends unrelated words. Only remove this
  // phrase in the suggested repeat. Never silently submit a changed product.
  const product = command.product.replace(/(?:^| )in the world$/, '');
  return [name, qty, product].filter(Boolean).join(' ');
}
// Apply only to command words, never to the stored names or product catalogue.
// Keep 'to' as a preposition. 'Too' is a quantity only before a known unit.
function cleanOrder(text: string) {
  const words = text
    .replace(/^(?:today|आज|aaj) /, '')
    .replace(/ (?:today|आज|aaj)$/, '')
    .replace(/ (?:डिली|डिलि|डेली|डेलि) ?(?:व्हरी|वरी)(?= |$)/gu, ' डिलिव्हरी')
    .replace(/ (?:डिली|डिलि|डेली|डेलि) ?(?:व्हर|वर)(?= |$)/gu, ' डिलिव्हर')
    .replace(/ (?:deli vered|deliver ed|deliv ered|deli verd)$/, ' delivered')
    .replace(/ (?:deli very|deliv ery)$/, ' delivery')
    .replace(
      / (?:deliver|delivery|delivered|डिलिव्हर|डिलिव्हरी)(?= (?:delivered|delivery|deliver|डिलिव्हर|डिलिव्हरी|दिले|दिलं)$)/u,
      '',
    )
    .replace(/(?:^| )(?:एम एल|m l)(?= |$)/g, ' ml')
    .replace(/(\d)(?=[a-z\u0900-\u097f])/g, '$1 ')
    .split(' ');
  for (let i = 1; i < words.length; i++) {
    if (words[i] === 'too' && units.has(words[i + 1])) words[i] = 'two';
  }
  return words.join(' ');
}
export function cancelledSpeech(text: string) {
  return /(?:^| )(?:no|not|never|pending|undelivered|failed|tomorrow|yesterday|later|undo|remove|cancel|cancelled|canceled|skip|skipped|stop|dont|don't|didn't|didnt|wasn't|wasnt|isn't|isnt|won't|wont|nahi|nahin|naahi|nhi|nako|nay|mat|kal|udya|bak[iy]|नको|नका|नहीं|नही|नाही|नाहि|नाहिये|नाहीये|नाय|मत|रद्द|उद्या|काल|कल|बाकी|थांबा|छोड़ो|स्किप|कॅन्सल|कैंसल|पेंडिंग)(?: |$)/.test(
    norm(text)
      .replace(/’/g, "'")
      .replace(/[;…–—]/g, ' '),
  );
}

export function parseCommand(raw: string): Command | null {
  raw = raw.replace(/(\p{L})[-‐‑](?=\p{L})/gu, '$1 ');
  if (raw.length > 240 || /[-−+\/]|[0-9०-९],[0-9०-९]/.test(raw)) return null;
  if (cancelledSpeech(raw) || /[?？]/.test(raw)) return null;
  const intent = deliveryIntent(cleanOrder(norm(raw)));
  const action = intent.action;
  // A recognizer may emit several false starts before the final action.
  // Strip only delivery-like fragments AFTER milk, never names or quantities.
  const normalized = action
    ? intent.body.replace(
        / (milk|दूध|दुध|मिल्क|dudh|doodh)(?: (?:deal|dealer|deliv|deli|deliver|delivery|delivered|डिलिव्हर|डिलिव्हरी))+$/,
        ' $1',
      )
    : intent.body;
  if (action && !normalized.split(' ').some((w) => units.has(w))) {
    const name = customerPart(normalized);
    if (
      !name ||
      /\d/.test(name) ||
      name.split(' ').some((w) => numbers.has(w) || w === 'too' || milkWords.has(w) || actionWord(w))
    )
      return null;
    return { name, product: '', usual: true, qty: 0, unit: 'packet' };
  }
  const words = normalized
    .replace(/^(?:please |प्लीज |कृपया )/, '')
    .replace(
      /(?: (?:delivered|डिलिव्हर्ड|दिलं|दिले|दिया|please|प्लीज|द्या|द्या ना|दे दो|देना|दे दीजिए|दे द्या|द्या हो|द्या सर|द्या प्लीज|दे|dya|de do|de dena|dena|de dya|de|give|deliver|add karo|कर दो|नोंद करा))+$/,
      '',
    )
    .replace(/(\d+) (?:point|पॉइंट|पॉईंट) (\d+) /g, '$1.$2 ')
    .split(' ');
  const positions = words.flatMap((w, i) => (units.has(w) ? [i] : []));
  if (positions.length !== 1) return null;
  const i = positions[0],
    token = words[i - 1];
  if (i < 2) return null;
  const n = numbers.get(token) ?? (/^(?:\d+|\d*\.\d{1,3})$/.test(token) ? Number(token) : NaN);
  const factor = units.get(words[i])!;
  const qty = Math.round(n * (factor || 1));
  if (!Number.isSafeInteger(qty) || qty <= 0 || qty / (factor || 1) !== n) return null;
  const name = customerPart(
    words
      .slice(0, i - 1)
      .join(' ')
      .replace(/^(give |deliver to )/, '')
      .replace(/ (?:delivered|delivery|deliver|डिलिव्हरी|डिलिव्हर|दिले|दिलं|दिली|दिया)$/, ''),
  );
  const product = words
    .slice(i + 1)
    .join(' ')
    .replace(/ (dya|do|द्या|दो)$/, '')
    .replace(/^(?:देऊन|देउन|देवून)$/, action ? 'दूध' : '$&');
  if (
    !name ||
    /\d/.test(name + ' ' + product) ||
    /(?:^| )(?:minus|negative|no|cancel|skip|not|nahi|nako|mat|नको|नहीं|नाही|मत|माइनस)(?: |$)/.test(
      name + ' ' + product,
    )
  )
    return null;
  if (
    /(?:^| )(?:or|या|किंवा|और|आणि|plus|extra|जास्त|अजून|आणखी|minus|less|कम|कमी|या तो|additional|instead|more than|too)(?: |$)/.test(
      name + ' ' + product,
    )
  )
    return null;
  // Do not interpret "twenty two" as two or ignore a second customer's order.
  if (
    name
      .split(' ')
      .some(
        (w) =>
          numbers.has(w) ||
          /^(eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|hundred|point|and)$/.test(
            w,
          ),
      ) ||
    product.split(' ').some((w) => numbers.has(w))
  )
    return null;
  return { name, product, qty, unit: factor ? 'ml' : 'packet' };
}

// Latin and Devanagari spellings may differ. A phonetic suggestion always
// requires choosing the customer, even when it is the only suggestion.
const consonants: Record<string, string> = {
  क: 'k',
  ख: 'kh',
  ग: 'g',
  घ: 'gh',
  च: 'ch',
  छ: 'ch',
  ज: 'j',
  झ: 'jh',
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
  'ं': 'n',
};
const soundKey = (s: string) =>
  [...norm(s)]
    .map((c) => consonants[c] ?? c)
    .join('')
    .replace(/w/g, 'v')
    .replace(/[^b-df-hj-np-tv-z]/g, '')
    .replace(/(.)\1+/g, '$1');
// Allow one missing consonant in a longer full name, as a suggestion only.
function similarKey(a: string, b: string) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) !== 1) return false;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < short.length && short[i] === long[i]) ++i;
  return short.slice(i) === long.slice(i + 1);
}
export function nameMatch(name: string, spoken: string): 'exact' | 'suggestion' | 'none' {
  if (norm(name) === norm(spoken)) return 'exact';
  if (directName(name, spoken)) return 'suggestion';
  const key = soundKey(spoken);
  if (
    norm(name).startsWith(norm(spoken) + ' ') ||
    (key.length >= 2 && [name, ...name.split(' ')].some((n) => similarKey(soundKey(n), key)))
  )
    return 'suggestion';
  return 'none';
}

function terms(s: string) {
  return norm(s)
    .replace(/(^| )(?:mashi|mhashi|mhaishi|maishi) ?ch(?:a|e|i)?(?= |$)/g, '$1buffalo')
    .replace(/(^| )(?:म्हशी|म्हैशी|मशी|माशी) ?(?:चं|चे|च|चा|ची)(?= |$)/g, '$1buffalo')
    .split(' ')
    .map((w) => {
      w = w.replace(/^(हुतात्मा|गोकुळ|गोकुल|वारणा|वारणे|वारण्या)(?:चं|चे|चा|ची|च्या)$/, '$1');
      if (/^(?:varna|warana|varana|वारणा|वरणा|वारणे|वारण्या)$/.test(w)) return 'varna';
      if (/^(?:gokul|gokool|गोकुळ|गोकुल)$/.test(w)) return 'gokul';
      if (/^(?:hutatma|hutatama|हुतात्मा)$/.test(w)) return 'hutatma';
      if (/^(cow|cows|काऊ|काउ|कौ|gai|gaay|gay|gayicha|gaayicha|गाय|गायीचे|गाईचे|गायीचं|गाईचं|गायचे|गायचं)$/.test(w))
        return 'cow';
      if (
        /^(buffalo|bufflow|buffaloow|bufflo|buffalow|bufalo|बफेलो|बफॅलो|बफेलोचा|भैंस|भैस|bhains|bhais|mhais|mhashi|म्हैस|म्हशी|म्हैशी)$/.test(
          w,
        )
      )
        return 'buffalo';
      if (milkWords.has(w) || /^(मिल्कचा|ka|ki|ke|cha|che|chi|का|की|के|of|चे|चं|चा|ची|demo)$/.test(w)) return '';
      return w;
    })
    .filter(Boolean);
}
export function productMatches(p: Product, spoken: string) {
  const want = terms(spoken.replace(/['’]s\b/g, ''));
  const have = terms([p.brand, p.name, p.category].filter(Boolean).join(' '));
  return want.length > 0 && want.every((x) => have.some((word) => sameWord(word, x)));
}
export function voiceLine(command: Command, product: Product): Line | null {
  if (!product.active || !Number.isSafeInteger(command.qty) || command.qty <= 0) return null;
  let qty = command.qty;
  if (command.unit === 'packet' && product.unit !== 'packet') return null;
  if (command.unit === 'ml' && product.unit === 'packet') {
    if (!product.packet_ml || qty % product.packet_ml !== 0) return null;
    qty /= product.packet_ml;
  }
  if (qty > 99999) return null;
  return { product_id: product.id, qty: String(product.unit === 'ml' ? qty / 1000 : qty) };
}

// General transliteration rules apply to all names, including new registrations.
// Both spellings of a vowel glide are used in Latin transcriptions.
function spelling(word: string) {
  return nameLetters(word).replace(/avat$/, 'aut');
}
function sameSpokenName(full: string, heard: string) {
  if (sameName(full, heard)) return true;
  const stored = full.split(' '),
    spoken = heard.split(' ');
  return (
    stored.length === spoken.length &&
    stored.every((word, i) => sameWord(word, spoken[i]) || spelling(word) === spelling(spoken[i]))
  );
}

// Only normalize punctuation inside names. Keep the order parser strict about
// signs, quantities, and cancelled actions.
export function nameText(value: string) {
  return norm(value.replace(/[’']/gu, '').replace(/[-‐‑]/gu, ' ').replace(/़/gu, ''));
}
export function directName(name: string, spoken: string) {
  const full = nameText(name);
  const heard = nameText(spoken);
  const forms = [heard];
  if (/[\u0900-\u097f](?:ला|साठी)$/.test(heard)) forms.push(heard.replace(/(?:ला|साठी)$/, ''));
  return forms.some((n) => {
    if (sameSpokenName(full, n)) return true;
    // Speech engines may join a surname or split a compound first name.
    // All the letters must still be present, in order.
    if (full.split(' ').length === n.split(' ').length) return false;
    const compact = (s: string) => s.split(' ').map(spelling).join('');
    const key = compact(full);
    return key.length >= 6 && /^[a-z]+$/.test(key) && key === compact(n);
  });
}

// Parse the normal order first. To support "Yogesh ko Hutatma milk do litre",
// move the product prefix only if it matches the actual catalogue.
export function parseOrder(raw: string, products: Product[]) {
  const parsed = parseCommand(raw);
  if (!parsed) return null;
  const words = parsed.name.split(' ');
  if (hasProduct(parsed) || words.length < 2) return parsed;
  if (parsed.usual) {
    // An explicit type on a regular delivery must agree with the plan.
    for (let i = 1; i < words.length; i++) {
      const suffix = words.slice(i).join(' ');
      const tokens = terms(suffix);
      if (
        tokens.length &&
        (tokens.every((t) => ['cow', 'buffalo', 'hutatma', 'varna', 'gokul'].includes(t)) ||
          products.some(
            (p) =>
              p.active && productMatches(p, suffix) && tokens.some((t) => terms(p.brand ?? '').includes(t)),
          ))
      ) {
        return { ...parsed, name: customerPart(words.slice(0, i).join(' ')), product: suffix };
      }
    }
    return parsed;
  }
  for (let i = 1; i < words.length; i++) {
    const before = words.slice(i).join(' ');
    if (!terms(before).length) continue;
    const product = [before, parsed.product].filter(Boolean).join(' ');
    if (products.some((p) => p.active && productMatches(p, product))) {
      const name = customerPart(words.slice(0, i).join(' '));
      return { ...parsed, name, product };
    }
  }
  return parsed;
}
export function hasProduct(command: Command) {
  return terms(command.product).length > 0;
}

// A quantity with no brand uses the single scheduled product.
export function genericMilk(c: Command) {
  return c.product === '' || milkWords.has(norm(c.product));
}
export function singlePlanned(items: { planned_qty: number; product_id: string }[]) {
  const ids = new Set(items.filter((i) => i.planned_qty > 0).map((i) => i.product_id));
  return ids.size === 1 ? [...ids][0] : undefined;
}

// Compare all words in order. More distant names can appear as suggestions
// but cannot trigger an automatic save. Do not filter by delivery status here.
const tokenCache = new WeakMap<object, { name: string; words: string[]; keys: string[]; latin: boolean }>();
function tokensFor(customer: { name: string }) {
  const existing = tokenCache.get(customer);
  if (existing?.name === customer.name) return existing;
  const words = nameText(customer.name).split(' ');
  const data = {
    name: customer.name,
    words,
    keys: words.map(spelling),
    latin: words.every((w) => /^[a-z]+$/.test(w)),
  };
  tokenCache.set(customer, data);
  return data;
}
type NamedStop = { customers: { name: string } };
export function closestNames<T extends NamedStop>(rows: T[], heard: string) {
  const spoken = nameText(heard).split(' ');
  const keys = spoken.map(spelling);
  const latin = spoken.every((w) => /^[a-z]+$/.test(w));
  const ranked: { row: T; distance: number; safe: boolean }[] = [];
  for (const row of rows) {
    const name = row.customers.name;
    const cached = tokensFor(row.customers);
    const stored = cached.words;
    const simple = latin && cached.latin && stored.length === spoken.length;
    if (simple ? cached.keys.every((word, i) => word === keys[i]) : directName(name, heard)) {
      ranked.push({ row, distance: 0, safe: true });
      continue;
    }

    if (spoken.length === 1 && stored.length > 1) {
      // A first name or surname suggests full names but never authorizes a save.
      const token = spelling(spoken[0]);
      const d = Math.min(
        ...[stored[0], stored[stored.length - 1]].map((w) =>
          sameWord(w, spoken[0]) ? 0 : letterEdits(spelling(w), token),
        ),
      );
      if (d === 0 || (d === 1 && token.length >= 5)) ranked.push({ row, distance: d + 1, safe: false });
      continue;
    }
    if (spoken.length !== stored.length) continue;
    let distance = 0,
      letters = 0,
      safe = true;
    for (let i = 0; i < stored.length; i++) {
      const a = cached.keys[i],
        b = keys[i];
      const n = Math.min(a.length, b.length);
      letters += n;
      if (sameWord(stored[i], spoken[i])) continue;
      if (!/^[a-z]+$/.test(a) || !/^[a-z]+$/.test(b)) {
        distance = Infinity;
        break;
      }
      const d = letterEdits(a, b);
      // A single missing letter in a short word is recoverable when
      // the rest of the name matches. Keep initials and very short words strict.
      if (d && (a[0] !== b[0] || n < 3 || (n === 3 && a.length === b.length) || d > (n >= 8 ? 2 : 1)))
        safe = false;
      distance += d;
      if (distance > 3) break;
    }
    if (distance <= 3 && distance <= letters * 0.32)
      ranked.push({
        row,
        distance,
        safe:
          safe &&
          (distance === 0 || letters >= 6) &&
          distance <= (letters >= 11 && spoken.length > 1 ? 2 : 1),
      });
  }
  ranked.sort((a, b) => a.distance - b.distance);
  const best = ranked[0],
    next = ranked[1];
  const tied =
    !!next && (next.distance === best.distance || (best.distance > 0 && next.distance - best.distance <= 1));
  const confidence = best
    ? Math.max(0, 1 - best.distance / Math.max(1, Array.from(heard.replace(/\s/g, '')).length))
    : 0;
  const gap = next ? next.distance - best.distance : Infinity;
  return {
    confidence,
    gap,
    distance: best?.distance,
    rows: ranked.map((r) => r.row),
    winner: best?.safe && !tied ? best.row : undefined,
    tied,
  };
}
export function useDailyQuantity(
  command: Command,
  items: { planned_qty: number; unit: 'ml' | 'packet'; product_id: string }[],
) {
  if (!command.usual) return command;
  const item = items.find((i) => i.planned_qty > 0);
  return item && singlePlanned(items) ? { ...command, qty: item.planned_qty, unit: item.unit } : command;
}
