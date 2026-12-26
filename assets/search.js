// Full-text search over data/search/<lang>/ (written by builder/search.py) and
// the parsing of references like "Art. 8 BV" or "CC 641".

// lowercase without accents, the same folding the index uses
export const fold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// folding that keeps every character in place, to find matches in a text
export const foldKeep = (s) => Array.from(s, (c) => fold(c)[0] ?? c).join("");

export const words = (s) => fold(s).match(/\p{L}{2,30}|\d{3,6}(?:\.\d+)*/gu) || [];

const cache = new Map();
function get(url) {
  if (!cache.has(url)) {
    cache.set(url, fetch(url).then((r) => (r.ok ? r.json() : r.status === 404 ? {} : Promise.reject(new Error(`${url}: ${r.status}`)))));
  }
  return cache.get(url);
}

// shards to read for a word: the deepest prefix that exists, plus everything
// below it when the word is itself a crowded prefix (as long as that stays small)
function shardKeys(split, w) {
  let k = w.slice(0, 2);
  while (split[k] && w.length > k.length) k = w.slice(0, k.length + 1);
  const keys = [k];
  for (let i = 0; i < keys.length && keys.length < 40; i++) for (const sub of split[keys[i]] || []) keys.push(sub);
  return keys.length < 40 ? keys : [k];
}

function decode(s, into) {
  let n = 0;
  for (const part of s.split(",")) {
    const [d, tf] = part.split(".");
    n += Number(d);
    into.set(n, (into.get(n) || 0) + Number(tf || 1));
  }
}

/** Laws in force containing every word (or a word starting with it), best first. */
export async function fullText(base, lang, query) {
  const meta = await get(`${base}/${lang}/meta.json`);
  const stop = new Set(meta.stop);
  const all = [...new Set(words(query))];
  const ws = all.filter((w) => !stop.has(w));
  if (!ws.length) return { hits: [], stopOnly: all.length > 0 };
  const n = meta.docs.length;
  const avg = meta.len.reduce((a, b) => a + b, 0) / Math.max(1, n);
  let scores = null;
  for (const w of ws) {
    const shards = await Promise.all(shardKeys(meta.split, w).map((k) => get(`${base}/${lang}/${encodeURIComponent(k)}.json`)));
    const tf = new Map();
    for (const shard of shards) for (const [term, list] of Object.entries(shard)) if (term.startsWith(w)) decode(list, tf);
    const idf = Math.log(1 + (n - tf.size + 0.5) / (tf.size + 0.5));
    const next = new Map();
    for (const [d, f] of tf) {
      if (scores && !scores.has(d)) continue;
      const norm = f * 2.2 / (f + 1.2 * (0.25 + 0.75 * meta.len[d] / avg));
      next.set(d, (scores ? scores.get(d) : 0) + idf * norm);
    }
    scores = next;
    if (!scores.size) break;
  }
  const hits = [...scores].sort((a, b) => b[1] - a[1]).map(([d, score]) => ({ id: meta.docs[d], score }));
  return { hits, words: ws, stopOnly: false };
}

// references ------------------------------------------------------------------

const ART = "(\\d+[a-z]?(?:\\s?(?:bis|ter|quater|quinquies|sexies|septies|octies))?)";
const ART_WORD = "(?:art(?:ikel|icle|icolo|itgel)?\\.?|§)";
const PART = "(?:\\s*,?\\s*(?:abs|al|cpv|para|lit|let|lett|ziff|ch|bst|n|cifra|cif)\\.?\\s*\\d*[a-z]?)*";
const OF = /^(?:des|der|dem|du|de la|de l'|de|della|dello|del|dal|da la|of the|of)\s+/i;

const abbrKey = (s) => fold(s).replace(/[\s.]/g, "");
let abbrIndex = null;

/** abbreviation (any language) -> [[law, language]] */
export function abbreviations(index) {
  if (abbrIndex && abbrIndex.index === index) return abbrIndex.map;
  const map = new Map();
  for (const e of index) {
    for (const [lang, short] of Object.entries(e.s || {})) {
      for (const part of String(short).split(/\s*[,;]\s*/)) {
        const k = abbrKey(part);
        if (!k || k.length > 16) continue;
        if (!map.has(k)) map.set(k, []);
        map.get(k).push([e, lang]);
      }
    }
  }
  abbrIndex = { index, map };
  return map;
}

const CANTON_CODES = new Set("ZH BE LU UR SZ OW NW GL ZG FR SO BS BL SH AR AI SG GR AG TG TI VD VS NE GE JU".split(" "));
const nrKey = (s) => String(s).toLowerCase().replace(/[\s_]+/g, " ").trim();

/** A cantonal act by its number, "E 1 05", in one canton or any. */
function byNumber(index, nr, k) {
  const key = nrKey(nr);
  const found = index.filter((e) => e.nr && nrKey(e.nr) === key && (!k || e.k === k));
  return found.find((e) => !e.gone) || found[0] || null;
}

/** "BE 154.21", "GE E 1 05", "LU 736a": a canton code and the act's number. */
function cantonRef(index, s) {
  const m = s.trim().match(/^([A-Za-z]{2})\s+(.+)$/);
  return m && CANTON_CODES.has(m[1].toUpperCase()) ? byNumber(index, m[2], m[1].toUpperCase()) : null;
}

/** The law an abbreviation or SR number stands for, preferring the reader's
 * language, laws in force and Swiss law over treaties. */
export function findLaw(index, s, lang) {
  s = s.trim().replace(OF, "").trim();
  const canton = cantonRef(index, s);
  if (canton) return canton;
  const sr = s.match(/^(?:sr|rs|cs)?\s*(\d[\d.]*\d|\d)$/i);
  if (sr) {
    const found = index.filter((e) => e.sr === sr[1]);
    return found.find((e) => !e.gone) || found[0] || byNumber(index, sr[1]);
  }
  const list = abbreviations(index).get(abbrKey(s));
  if (!list) return /\d/.test(s) ? byNumber(index, s) : null;
  const rank = ([e, l]) => (l === lang ? 0 : 1) + (e.gone ? 4 : 0) + (String(e.sr || "").startsWith("0") ? 2 : 0);
  return list.slice().sort((a, b) => rank(a) - rank(b))[0][0];
}

const artId = (a) => a.replace(/\s+/g, "").toLowerCase();

/** "Art. 8 Abs. 2 BV", "CC 641", "SR 210 art. 2", "BV" -> {law, art} or null */
export function parseRef(index, query, lang) {
  const q = query.trim().replace(/\s+/g, " ");
  if (!q) return null;
  // a canton and a number first: "LU 736a" is Lucerne's act, not art. 736a of a "LU"
  const canton = cantonRef(index, q);
  if (canton) return { law: canton, art: null };
  let m = q.match(new RegExp(`^${ART_WORD}?\\s*${ART}${PART}\\s+(.+)$`, "i"));
  if (m) {
    const law = findLaw(index, m[2], lang);
    if (law) return { law, art: artId(m[1]) };
  }
  m = q.match(new RegExp(`^(.+?)\\s+${ART_WORD}?\\s*${ART}${PART}$`, "i"));
  if (m) {
    const law = findLaw(index, m[1], lang);
    if (law) return { law, art: artId(m[2]) };
  }
  const law = findLaw(index, q, lang);
  return law ? { law, art: null } : null;
}

/** Links "Art. 5 OR" and "SR 220" in a piece of escaped text. */
export function linkRefs(html, index, lang, href) {
  return html.replace(new RegExp(`\\b${ART_WORD}\\s+${ART}(${PART})\\s+(?:(?:des|der|du|de la|de|della|del|dal|of the|of)\\s+)?([A-ZÄÖÜ][A-Za-zÄÖÜäöüéèàç/-]{1,14}\\.?)(?=[\\s,;:)]|$)`, "gi"),
    (all, art, _part, abbr) => {
      const law = findLaw(index, abbr.replace(/\.$/, ""), lang) || findLaw(index, abbr, lang);
      // an abbreviation, not a word: "OR", "ZGB", "Cst."
      const looks = /^[A-ZÄÖÜ]/.test(abbr) && (/[A-Z]/.test(abbr.slice(1)) || abbr.endsWith("."));
      return law && looks
        ? `<a class="xref" href="${href(law, artId(art))}">${all}</a>` : all;
    })
    .replace(/\b(SR|RS|CS) (?:\*\*)?(\d[\d.]*\d)(?:\*\*)?/g, (all, _w, sr) => {
      const law = findLaw(index, sr, lang);
      return law ? `<a class="xref" href="${href(law, null)}">${all}</a>` : all;
    });
}
