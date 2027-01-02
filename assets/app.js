// Lex Helvetica website: a static reader for the lex-helvetica repository.
// Indexes come from data/*.json (written by `swiss-law export-site`); law
// texts are loaded per commit from config.raw.

import { STR, fmt } from "./i18n.js";
import { fold, foldKeep, words, fullText, parseRef, findLaw, linkRefs } from "./search.js";

const $ = (sel, el = document) => el.querySelector(sel);
const main = $("#main");
const LANGS = ["de", "fr", "it", "rm", "en"];

// per-reader conveniences in the browser; the site works without them
const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
  },
};

function storedLang() {
  try { return localStorage.getItem("lang"); } catch { return null; }
}

// a first visit follows the browser's language
function firstLang() {
  const asked = (navigator.languages || [navigator.language || ""]).map((l) => l.slice(0, 2).toLowerCase());
  return asked.find((l) => LANGS.includes(l)) || "en";
}

const state = {
  lang: LANGS.includes(storedLang()) ? storedLang() : firstLang(),
  cache: new Map(),
};

// interface text in the current language, English when a key is missing
function t(key, ...args) {
  const v = STR[state.lang][key] ?? STR.en[key];
  const s = typeof v === "function" ? v(...args) : v;
  // French puts a space before ; : ? ! and inside « »: it must not break there
  return state.lang === "fr" && typeof s === "string" ? s.replace(/ ([;:?!»])/g, "\u00a0$1").replace(/« /g, "«\u00a0") : s;
}
const langName = (l) => t("langs")[l];
// AS ids come from the data in German; French and Italian call it RO and RU
const asId = (id) => String(id).replace(/^AS /, `${t("as")} `);

// data ---------------------------------------------------------------------

async function json(url) {
  if (!state.cache.has(url)) {
    state.cache.set(url, fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      return r.json();
    }));
  }
  return state.cache.get(url);
}

async function rawUrl(lang, commit, path) {
  const config = await json("data/config.json");
  return config.raw.replace("{lang}", lang).replace("{commit}", commit)
    .replace("{path}", path.split("/").map(encodeURIComponent).join("/"));
}

async function text(lang, commit, path) {
  if (!commit || !path) return null;
  const url = await rawUrl(lang, commit, path);
  if (!state.cache.has(url)) {
    // the article anchors are for GitHub; the page makes its own ids
    state.cache.set(url, fetch(url).then((r) => (r.ok ? r.text() : null))
      .then((t) => t && t.replace(/(?: <a id="art-[^"]*"><\/a>)+$/gm, "")).catch(() => null));
  }
  return state.cache.get(url);
}

// every law, with its title in the reader's language (index-<lang>.json is in
// the same order); a law's own JSON has the other languages
function index(lang = state.lang) {
  const key = `index:${lang}`;
  if (!state.cache.has(key)) {
    // data from before the split has titles and paths in index.json itself;
    // data from before paths-<lang>.json has the paths in index-<lang>.json
    const local = json(`data/index-${lang}.json`).catch(() => null);
    state.cache.set(key, Promise.all([json("data/index.json"), local]).then(([core, local]) =>
      local ? core.map((e, k) => ({ ...e, t: { [lang]: local.t[k] }, p: local.p ? { [lang]: local.p[k] } : {} })) : core));
  }
  return state.cache.get(key);
}

// the paths of every law, which only the folder views need: two thirds of
// what the index weighed, loaded when one of them opens
async function withPaths(idx, lang = state.lang) {
  const key = `paths:${lang}`;
  if (!state.cache.has(key)) {
    state.cache.set(key, json(`data/paths-${lang}.json`).then((paths) => {
      idx.forEach((e, k) => { if (!e.p[lang] && paths[k]) e.p = { ...e.p, [lang]: paths[k] }; });
    }).catch(() => null));
  }
  await state.cache.get(key);
  return idx;
}
const tree = () => json("data/tree.json");
const upcoming = () => json("data/upcoming.json");
const law = (id) => json(`data/laws/${id}.json`);
const changesOf = (year) => json(`data/changes/${year}.json`).catch(() => []);

function pick(obj, lang = state.lang) {
  return (obj && (obj[lang] || obj.de || obj.fr || Object.values(obj)[0])) || "";
}

// commit subject in the reader's language, without the date in front
const subject = (x) => ((x.subjects ? pick(x.subjects) : x.subject) || "").replace(/^\d{4}-\d\d-\d\d /, "");

// the title without its date: "Convention du 4 novembre 1950 de sauvegarde"
// reads "Convention de sauvegarde"
const DATED = /\s*(?:\b(?:vom|du|del|dals|dal|of|des)\s+|\bdell[’']|\bd[’'])(?:1er|\d{1,2})\.?°?\s+(?:da\s+|d[’'])?[^\s,]+\s+\d{4}/;
function lawTitle(entry, lang = state.lang) {
  return pick(entry.t, lang).replace(DATED, "").replace(/\s+/g, " ").trim() || entry.id;
}
const abbr = (entry, lang = state.lang) => pick(entry.s, lang);

// titles carry <sup>: "Protocole n<sup>o</sup> 6"
const richText = (s) => esc(s).replace(/&lt;(\/?)(sup|sub)&gt;/g, "<$1$2>");
const plainText = (s) => String(s).replace(/<[^>]+>/g, "");

// small helpers --------------------------------------------------------------

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function fmtDate(d, long = false) {
  if (!d) return "";
  const [y, m, day] = d.split("-").map(Number);
  const months = t("months");
  if (months) return `${day}. ${months[m - 1][long ? 0 : 1]} ${y}`;
  const dt = new Date(Date.UTC(y, m - 1, day));
  const out = dt.toLocaleDateString(t("locale"), long ? { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }
    : { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  // French writes the first of the month as an ordinal: 1er janvier
  return day === 1 && t("locale").startsWith("fr") ? out.replace(/^1 /, "1er ") : out;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function addDays(d, n) {
  return new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
}

// every address carries the language: #/fr/law/...
function href(route, params = {}) {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== ""));
  return `#/${state.lang}/${route}${q.toString() ? "?" + q : ""}`;
}

const absolute = (h) => new URL(h, document.baseURI).href;
// pages like law/de/210/ name their view in data-route; every other view is at the root
const ownRoute = document.documentElement.dataset.route;
const visit = (h) => { location.href = absolute(h); };
function currentHash() {
  if (!ownRoute || location.hash.startsWith("#/")) return location.hash;
  const art = location.hash.match(/^#art-(\w+)$/);
  return `#/${ownRoute}${art ? "?art=" + art[1] : ""}`;
}
const lawHref = (e, art, date) => href("law/" + e.id, { art, date });

function setTitle(t) {
  document.title = t ? `${t} | Lex Helvetica` : "Lex Helvetica";
}

// a cantonal law has its canton (k: "BE") and number (nr: "101.1"); a federal
// one its SR number
const numOf = (e) => (e.k ? e.nr : e.sr) || "";
const refOf = (e) => (e.k ? `${e.k} ${e.nr}` : `${t("sr")} ${e.sr || ""}`);
// flags, not coats of arms: anyone may show them (SR 232.21)
const flag = (k, size = 16) => `<img class="flag" src="assets/flags/${esc(String(k || "ch").toLowerCase())}.svg" width="${size}" height="${size}" alt="" loading="lazy">`;
const refHtml = (e) => `${flag(e.k || "ch")}${esc(refOf(e))}`;
const cantons = () => json("data/cantons.json").catch(() => ({}));
const cantonName = (cs, code) => ((cs[code] || {}).names || {})[state.lang] || ((cs[code] || {}).names || {}).de || code;
// the 26 cantons in the order of the Federal Constitution (Art. 1)
const CANTONS = ["ZH", "BE", "LU", "UR", "SZ", "OW", "NW", "GL", "ZG", "FR", "SO", "BS", "BL", "SH", "AR", "AI", "SG",
  "GR", "AG", "TG", "TI", "VD", "VS", "NE", "GE", "JU"];

// top-level SR area of a law: "0" for treaties, else its first digit
const areaOf = (e) => (String(e.sr || "").startsWith("0") ? "0" : String(e.sr || "?").slice(0, 1));

async function copy(button, value) {
  try {
    await navigator.clipboard.writeText(value);
    const old = button.textContent;
    button.textContent = t("copied");
    setTimeout(() => { button.textContent = old; }, 1400);
  } catch {
    window.prompt("", value);
  }
}

// saved and recently opened laws
const saved = () => store.get("saved", []);
const recent = () => store.get("recent", []);
function remember(id) {
  store.set("recent", [id, ...recent().filter((x) => x !== id)].slice(0, 8));
}

// markdown -------------------------------------------------------------------

function splitFrontmatter(md) {
  const m = md.match(/^---\n([\s\S]*?)\n---\n\n?/);
  if (!m) return [{}, md];
  const meta = {};
  for (const line of m[1].split("\n")) {
    const i = line.indexOf(": ");
    if (i > 0) {
      try { meta[line.slice(0, i)] = JSON.parse(line.slice(i + 2)); } catch { meta[line.slice(0, i)] = line.slice(i + 2); }
    }
  }
  return [meta, md.slice(m[0].length)];
}

// links to other laws are only added outside existing links and tags
function outsideTags(html, fn) {
  return html.split(/(<a\b[^>]*>[\s\S]*?<\/a>|<[^>]+>)/).map((part, i) => (i % 2 ? part : fn(part))).join("");
}

function inline(s, ctx) {
  let out = esc(s);
  out = out.replace(/&lt;(\/?)(sup|sub)&gt;/g, "<$1$2>").replace(/&lt;br&gt;/g, "<br>");
  out = out.replace(/!\[\]\(([^)]+)\)/g, (_, p) => ctx && ctx.image ? `<img src="${esc(ctx.image(p))}" alt="">` : "");
  out = out.replace(/\[\^([^\]]+)\]/g, (_, label) => {
    if (!ctx) return "";
    if (!ctx.notes.has(label)) ctx.notes.set(label, ctx.notes.size + 1);
    return `<sup><a class="fn" href="#" data-fn="${esc(ctx.pfx + label)}" aria-label="${esc(t("footnote", ctx.notes.get(label)))}">${ctx.notes.get(label)}</a></sup>`;
  });
  // a link without a target in the source ("[Anhang 01: Ausser Kraft](#)") is its text
  out = out.replace(/\[([^\]^][^\]]*)\]\((?:#|)\)/g, "$1");
  out = out.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (all, label, url) => {
    // "SR 101" in footnotes points to the Fedlex taxonomy: open the law here instead
    const sr = ctx && ctx.index && label.replace(/\*/g, "").match(/^(?:SR|RS|CS) (\d[\d.]*\d|\d)$/);
    const target = sr && findLaw(ctx.index, sr[1], state.lang);
    return target ? `<a class="xref" href="${lawHref(target)}">${label}</a>` : `<a href="${url}" rel="noopener">${label}</a>`;
  });
  if (ctx && ctx.index) out = outsideTags(out, (part) => linkRefs(part, ctx.index, state.lang, (e, art) => lawHref(e, art)));
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/\*([^*]+)\*/g, "<em>$1</em>");
  return out.replace(/\\([.\-|#>+*=])/g, "$1");
}

function plain(s) {
  return s.replace(/\[\^[^\]]+\]/g, "").replace(/!\[\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\*\*?([^*]+)\*\*?/g, "$1")
    .replace(/<sup>([^<]*)<\/sup>/g, "$1").replace(/<\/?(sub|br)>/g, " ").replace(/\\([.\-|#>+*=])/g, "$1");
}

// the suffix is lower case and a word of its own ("Art. 4 Territoire" is 4);
// a note call glued to the number ("Art. 1<sup>2</sup>") is not part of it
const ART_HEAD = /^(?:[Aa][Rr][Tt]\.?|§)\s*([0-9]+(?:\s[a-z](?=\.))?[a-zA-Z]*(?:\s*(?:bis|ter|quater|quinquies|sexies|septies|octies|novies|decies))?)(?![a-zà-ÿ])/;
const ART_ROMAN = /^(?:[Aa]rt(?:\.|ikel|icle|icolo)?|§)\s*([IVXLC]+)(?![\w])/;
const ART_FIRST = /^(?:[Aa]rt(?:\.|icle|icolo)?)\s*(?:premier|1er|primo)\b/;
const artOf = (heading) => {
  const t = plain(heading.replace(/<sup>\s*\(?\d[^<]*<\/sup>/g, ""));
  const m = t.match(ART_HEAD) || t.match(ART_ROMAN);
  return m ? m[1].replace(/\s+/g, "").toLowerCase() : ART_FIRST.test(t) ? "1" : null;
};

// bold, italics and links, which table cells have as Markdown too
const marks = (s) => s.replace(/\[([^\]]+)\]\((https?:[^)\s"<>]+)\)/g, '<a href="$2" rel="noopener">$1</a>')
  .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/\*([^*]+)\*/g, "<em>$1</em>")
  .replace(/\\([.\-|#>+*=])/g, "$1");

function sanitizeTable(html) {
  return html.replace(/<(\/?)(\w+)([^>]*)>/g, (_, close, tag, attrs) => {
    tag = tag.toLowerCase();
    if (!["table", "tr", "td", "th", "sup", "sub", "br", "b", "i"].includes(tag)) return "";
    const keep = (attrs.match(/\s(colspan|rowspan)="\d+"/g) || []).join("");
    return `<${close}${tag}${close ? "" : keep}>`;
  }).replace(/(<t[dh][^>]*>)([\s\S]*?)(?=<\/t[dh]>)/g, (_, open, cell) => open + marks(cell));
}

function renderMarkdown(md, ctx) {
  const blocks = md.split(/\n{2,}/);
  const out = [];
  for (const block of blocks) {
    const lines = block.split("\n");
    const first = lines[0];
    let m;
    if ((m = first.match(/^(#{1,6}) (.*)$/))) {
      // one level down: the page title is the only h1
      const level = Math.min(6, m[1].length + 1);
      const art = artOf(m[2]);
      // a number that comes again (final title of the Civil Code, annexes): -2, -3, as in the files
      let aid = art;
      if (art) {
        ctx.seen = ctx.seen || new Map();
        const n = (ctx.seen.get(art) || 0) + 1;
        ctx.seen.set(art, n);
        if (n > 1) aid = `${art}-${n}`;
      }
      const id = art && ctx.ids !== false ? ` id="art-${esc(aid)}" data-art="${esc(art)}"` : art ? ` data-art="${esc(art)}"` : "";
      out.push(`<h${level}${id}>${inline(m[2], ctx)}</h${level}>`);
    } else if (lines.every((l) => l.startsWith("[^"))) {
      out.push(`<div class="notes">${lines.map((l) => {
        const n = l.match(/^\[\^([^\]]+)\]: ?(.*)$/);
        if (!n) return "";
        const num = ctx.notes.get(n[1]) || "";
        return `<p id="fn-${esc(ctx.pfx + n[1])}"><sup>${num}</sup> ${inline(n[2], ctx)}</p>`;
      }).join("")}</div>`);
    } else if (first.startsWith("- ")) {
      out.push(renderList(lines, ctx));
    } else if (first.startsWith("|")) {
      const rows = lines.filter((l) => !/^\|(-{3}\|)+$/.test(l))
        .map((l) => l.replace(/^\| ?| ?\|$/g, "").split(/ (?<!\\)\| /));
      out.push(`<table>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c, ctx)}</td>`).join("")}</tr>`).join("")}</table>`);
    } else if (first.startsWith("<table")) {
      out.push(sanitizeTable(block));
    } else {
      out.push(`<p>${inline(lines.join(" "), ctx)}</p>`);
    }
  }
  return out.join("\n");
}

function renderList(lines, ctx) {
  let html = "";
  const stack = [];
  for (const line of lines) {
    const m = line.match(/^(\s*)- (.*)$/);
    if (!m) {
      html += " " + inline(line.trim(), ctx);
      continue;
    }
    const depth = Math.floor(m[1].length / 2);
    while (stack.length > depth + 1) html += "</li></ul>", stack.pop();
    if (stack.length === depth + 1) html += "</li>";
    while (stack.length < depth + 1) html += "<ul>", stack.push(depth);
    // an item with its own letter or number ("a.", "1.", "aa.") shows no bullet as well
    const own = /^(?:\\?[a-z]{1,3}[.)]|\d+[a-z]?\\?[.)]|[ivx]+\.|[–•])\s/.test(m[2]);
    html += `<li${own ? ' class="own"' : ""}>${inline(m[2], ctx)}`;
  }
  while (stack.length) html += "</li></ul>", stack.pop();
  return html;
}

// In a long law the text off screen is only estimated (content-visibility), so a
// jump can land a little off: jump again once the layout around the target is
// real, unless the reader has scrolled in the meantime.
function jumpTo(el, block = "start") {
  el.scrollIntoView({ block });
  let moved = false;
  const stop = () => { moved = true; };
  const events = ["wheel", "touchstart", "keydown", "pointerdown"];
  events.forEach((e) => window.addEventListener(e, stop, { once: true, passive: true }));
  const again = () => { if (!moved) el.scrollIntoView({ block }); };
  requestAnimationFrame(() => requestAnimationFrame(again));
  setTimeout(again, 200);
  setTimeout(() => { again(); events.forEach((e) => window.removeEventListener(e, stop)); }, 600);
}

// keep the current entry visible inside its scrolling panel, without
// scrolling the page itself (scrollIntoView moves every scrolling ancestor)
function revealIn(el) {
  let box = el.parentElement;
  while (box && box !== document.body && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  if (!box || box === document.body) return;
  const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
  if (r.top < b.top) box.scrollTop -= b.top - r.top + 8;
  else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom + 8;
}

function bindFootnotes(root) {
  root.addEventListener("click", (e) => {
    const a = e.target.closest("a.fn");
    if (!a) return;
    e.preventDefault();
    const target = root.querySelector(`#fn-${CSS.escape(a.dataset.fn)}`);
    if (target) {
      jumpTo(target, "center");
      target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
      root.querySelectorAll(".notes p.hl").forEach((p) => p.classList.remove("hl"));
      target.classList.add("hl");
    }
  });
}

/** The text split at its headings: [{art, md}], section titles go with the
 * article after them, so two languages line up article by article. */
function articles(body) {
  const out = [];
  let cur = { art: null, md: [] }, pending = [];
  for (const block of body.split(/\n{2,}/)) {
    const h = block.match(/^#{1,6} (.*)$/);
    if (h) {
      const art = artOf(h[1]);
      if (art) {
        if (cur.md.length) out.push(cur);
        cur = { art, md: [...pending, block] };
        pending = [];
        continue;
      }
      pending.push(block);
      continue;
    }
    if (pending.length && !cur.art) { cur.md.push(...pending); pending = []; }
    if (pending.length) { out.push(cur); cur = { art: null, md: pending }; pending = []; }
    cur.md.push(block);
  }
  cur.md.push(...pending);
  if (cur.md.length) out.push(cur);
  return out.map((x) => ({ art: x.art, md: x.md.join("\n\n") }));
}

// the article alone, without the section titles after it
function articleText(md, art) {
  const [, body] = splitFrontmatter(md || "");
  const seg = articles(body).find((x) => x.art === art);
  if (!seg) return null;
  const blocks = seg.md.split(/\n{2,}/);
  const start = blocks.findIndex((b) => /^#{1,6} /.test(b) && artOf(b.replace(/^#+ /, "")) === art);
  return blocks.slice(start).join("\n\n");
}

// diff -----------------------------------------------------------------------
// Patience-style: anchor on lines unique to both sides, LCS for small gaps.

function lcs(a, b, alo, ahi, blo, bhi, ops) {
  const n = ahi - alo, m = bhi - blo;
  if (n === 0) { for (let j = blo; j < bhi; j++) ops.push(["add", -1, j]); return; }
  if (m === 0) { for (let i = alo; i < ahi; i++) ops.push(["del", i, -1]); return; }
  if (n * m > 4e6) {
    for (let i = alo; i < ahi; i++) ops.push(["del", i, -1]);
    for (let j = blo; j < bhi; j++) ops.push(["add", -1, j]);
    return;
  }
  const t = new Uint32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      t[i * (m + 1) + j] = a[alo + i] === b[blo + j] ? t[(i + 1) * (m + 1) + j + 1] + 1
        : Math.max(t[(i + 1) * (m + 1) + j], t[i * (m + 1) + j + 1]);
    }
  }
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[alo + i] === b[blo + j]) ops.push(["eq", alo + i++, blo + j++]);
    else if (t[(i + 1) * (m + 1) + j] >= t[i * (m + 1) + j + 1]) ops.push(["del", alo + i++, -1]);
    else ops.push(["add", -1, blo + j++]);
  }
  while (i < n) ops.push(["del", alo + i++, -1]);
  while (j < m) ops.push(["add", -1, blo + j++]);
}

function diff(a, b, alo = 0, ahi = a.length, blo = 0, bhi = b.length, ops = []) {
  while (alo < ahi && blo < bhi && a[alo] === b[blo]) ops.push(["eq", alo++, blo++]);
  const tail = [];
  while (alo < ahi && blo < bhi && a[ahi - 1] === b[bhi - 1]) tail.push(["eq", --ahi, --bhi]);
  const count = new Map();
  for (let i = alo; i < ahi; i++) { const c = count.get(a[i]) || [0, 0, -1]; c[0]++; c[2] = i; count.set(a[i], c); }
  for (let j = blo; j < bhi; j++) { const c = count.get(b[j]); if (c) { c[1]++; c[3] = j; } }
  const pairs = [];
  for (const c of count.values()) if (c[0] === 1 && c[1] === 1) pairs.push([c[2], c[3]]);
  pairs.sort((x, y) => x[0] - y[0]);
  // longest increasing subsequence on b positions
  const tails = [], prev = new Array(pairs.length);
  for (let k = 0; k < pairs.length; k++) {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (pairs[tails[mid]][1] < pairs[k][1]) lo = mid + 1; else hi = mid; }
    prev[k] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = k;
  }
  const anchors = [];
  for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = prev[k]) anchors.unshift(pairs[k]);
  if (!anchors.length) {
    lcs(a, b, alo, ahi, blo, bhi, ops);
  } else {
    let i = alo, j = blo;
    for (const [ai, bj] of anchors) {
      diff(a, b, i, ai, j, bj, ops);
      ops.push(["eq", ai, bj]);
      i = ai + 1; j = bj + 1;
    }
    diff(a, b, i, ahi, j, bhi, ops);
  }
  for (let k = tail.length - 1; k >= 0; k--) ops.push(tail[k]);
  return ops;
}

// share of words two lines have in common
function similar(x, y) {
  const a = new Set(x.toLowerCase().split(/\s+/)), b = y.toLowerCase().split(/\s+/);
  const common = b.filter((w) => a.has(w)).length;
  return common / Math.max(a.size, b.length, 1);
}

function wordDiff(x, y) {
  const a = x.split(/(\s+)/), b = y.split(/(\s+)/);
  const ops = diff(a, b);
  // a mostly rewritten sentence reads better as old struck, then new
  const kept = ops.filter((o) => o[0] === "eq" && a[o[1]].trim()).length;
  const words = Math.max(a.filter((t) => t.trim()).length, b.filter((t) => t.trim()).length);
  if (words > 4 && kept / words < 0.4) return `<del>${esc(x)}</del> <ins>${esc(y)}</ins>`;
  let html = "", run = null, buf = "";
  const flush = () => {
    if (!buf) return;
    html += run === "eq" ? esc(buf) : `<${run === "add" ? "ins" : "del"}>${esc(buf)}</${run === "add" ? "ins" : "del"}>`;
    buf = "";
  };
  for (const [t, i, j] of ops) {
    if (t !== run) { flush(); run = t; }
    buf += t === "add" ? b[j] : a[i];
  }
  flush();
  return html;
}

function diffLines(md, notes) {
  const [, body] = splitFrontmatter(md || "");
  const lines = [];
  let where = "";
  for (const raw of body.split("\n")) {
    if (!raw.trim()) continue;
    const h = raw.match(/^#{1,6} (.*)$/);
    const note = raw.match(/^\[\^[^\]]+\]: ?(.*)$/);
    if (note && !notes) continue;
    const txt = note ? t("footnote") + ": " + plain(note[1]).trim() : plain(h ? h[1] : raw).trim();
    if (h) where = txt;
    lines.push({ txt, where, heading: !!h });
  }
  return lines;
}

function renderDiff(oldMd, newMd, notes = false) {
  const a = diffLines(oldMd, notes), b = diffLines(newMd, notes);
  const ops = diff(a.map((l) => l.txt), b.map((l) => l.txt));
  const hunks = [];
  let cur = null;
  ops.forEach((op, k) => {
    if (op[0] === "eq") return;
    if (!cur || k - cur.end > 3) {
      cur = { start: k, end: k };
      hunks.push(cur);
    }
    cur.end = k;
  });
  let changed = 0;
  const html = hunks.map((h) => {
    const from = Math.max(0, h.start - 1), to = Math.min(ops.length - 1, h.end + 1);
    const part = ops.slice(from, to + 1);
    const where = (part.find((o) => o[0] !== "eq" && o[2] >= 0 && b[o[2]]) || part[0]);
    const label = where[2] >= 0 ? b[where[2]].where : a[where[1]].where;
    const rows = [];
    for (let k = 0; k < part.length;) {
      const [kind, , j] = part[k];
      if (kind === "eq") { rows.push(`<p class="ctx">${esc(b[j].txt)}</p>`); k++; continue; }
      // a run of removed lines and the added lines after it: pair those that
      // are the same sentence reworded, the rest stay whole
      const dels = [], adds = [];
      while (k < part.length && part[k][0] === "del") dels.push(part[k++][1]);
      while (k < part.length && part[k][0] === "add") adds.push(part[k++][2]);
      let next = 0;
      for (const i of dels) {
        const found = adds.slice(next, next + 4).findIndex((j2) => similar(a[i].txt, b[j2].txt) >= 0.3);
        if (found < 0) {
          rows.push(`<p class="del"><del>${esc(a[i].txt)}</del></p>`);
          changed++;
          continue;
        }
        for (const j2 of adds.slice(next, next + found)) rows.push(`<p class="add"><ins>${esc(b[j2].txt)}</ins></p>`), changed++;
        rows.push(`<p class="chg">${wordDiff(a[i].txt, b[adds[next + found]].txt)}</p>`);
        changed++;
        next += found + 1;
      }
      for (const j2 of adds.slice(next)) rows.push(`<p class="add"><ins>${esc(b[j2].txt)}</ins></p>`), changed++;
    }
    return `<section class="hunk"><div class="where">${esc(label || t("beginning"))}</div><div class="body">${rows.join("")}</div></section>`;
  }).join("");
  return { html, changed, hunks: hunks.length };
}

// versions -------------------------------------------------------------------

function versionFor(versions, date) {
  let v = null;
  for (const x of versions) if (x.date <= date && !x.repealed && !x.future) v = x;
  // a law not yet in force has only its future version
  return v || versions.find((x) => !x.repealed && !x.future) || versions.find((x) => !x.repealed) || versions[0];
}

// A language that did not change on a date still has the text of its last change.
function commitFor(all, v, lang) {
  for (let k = all.indexOf(v); k >= 0; k--) if (all[k].commits[lang]) return all[k].commits[lang];
  return null;
}

function previousOf(all, v) {
  for (let k = all.indexOf(v) - 1; k >= 0; k--) if (!all[k].repealed) return all[k];
  return null;
}

// the text of a version in the reader's language, else in the first one that has it
async function versionText(entry, all, v, lang = state.lang) {
  let md = await text(lang, commitFor(all, v, lang), entry.p[lang]);
  if (md != null) return { md, lang };
  const other = LANGS.find((l) => l !== lang && entry.p[l] && commitFor(all, v, l));
  if (!other) return { md: null, lang };
  md = await text(other, commitFor(all, v, other), entry.p[other]);
  return { md, lang: other };
}

// "6c,11a" -> [[6, "c"], [11, "a"]]
const artChanges = (s) => (s ? s.split(",").map((x) => [Number(x.slice(0, -1)), x.slice(-1)]) : []);

// views: home ------------------------------------------------------------------

// the article on the home page: one of ten, picked at random on every visit
const heroPick = Math.random();

async function viewHome(params = new URLSearchParams()) {
  setTitle("");
  const [articles, cs] = await Promise.all([json("assets/hero.json"), cantons()]);
  // ?a=3 shows one article in particular, to share or check it
  const pick = articles[params.has("a") ? Math.min(+params.get("a") || 0, articles.length - 1) : Math.floor(heroPick * articles.length)];
  const hero = pick.versions;
  const HERO = { law: pick.law, art: pick.art, from: +hero[0].date.slice(0, 4), to: +today().slice(0, 4) };
  const lang = state.lang;
  main.innerHTML = `
  <section class="hero">
    <div>
      <h1>${t("heroTitle")}</h1>
      <p class="lede">${t("heroLede")}</p>
      <div class="actions">
        <a class="button" href="${href("laws")}">${t("browse")}</a>
        <a class="button quiet" href="${href("guide")}">${t("readGuide")}</a>
      </div>
    </div>
    <figure class="article" aria-labelledby="art-title">
      <p class="cite">${esc(pick.name[lang] || pick.name.de)}, ${t("sr")} ${esc(pick.sr)}</p>
      <h2 id="art-title">${esc(pick.heading[lang] || pick.heading.de)}</h2>
      <div class="text" id="hero-text" aria-live="polite"></div>
      <div class="ruler">
        <label class="sr" for="hero-year">${t("year")}</label>
        <input type="range" id="hero-year" min="${HERO.from}" max="${HERO.to}" step="1" value="${HERO.to}">
        <div class="ticks" id="hero-ticks"></div>
      </div>
      <p class="source" id="hero-source"></p>
    </figure>
  </section>

  <h2>${t("whatTitle")}</h2>
  <ul class="tools">${t("tools").map(([title, text], k) => `<li><a href="${[
    href("laws"),
    href("law/24-233_245_233", { date: "2010-01-01" }),
    href("compare/24-233_245_233", { a: "2022-01-01", b: "2022-07-01" }),
    href("upcoming"),
  ][k]}">${title}</a><p>${text}</p></li>`).join("")}
  </ul>

  <h2>${t("cantonsTitle")}</h2>
  <p>${t("cantonsLede")}</p>
  <ul class="flag-row">${CANTONS.map((c) => `<li><a href="${href("canton/" + c)}" title="${esc(cantonName(cs, c))}">${flag(c, 30)}<span class="sr">${esc(cantonName(cs, c))}</span></a></li>`).join("")}</ul>

  <h2>${t("whyTitle")}</h2>
  <div class="facts">${t("facts").map(([title, text]) => `<p><strong>${title}</strong>${esc(text)}</p>`).join("")}</div>`;

  const text = $("#hero-text"), range = $("#hero-year"), ticks = $("#hero-ticks"), source = $("#hero-source");
  const min = HERO.from, max = HERO.to;
  ticks.innerHTML = hero.map((v, k) => {
    const y = +v.date.slice(0, 4);
    return `<button type="button" data-k="${k}" style="left:${((y - min) / (max - min)) * 100}%">${y}</button>`;
  }).join("");
  const show = (year) => {
    let k = 0;
    hero.forEach((v, i) => { if (+v.date.slice(0, 4) <= year) k = i; });
    const v = hero[k], before = hero[k - 1];
    // compare like with like: the previous version in the language shown now, or no diff
    const shown = v.text[lang] ? lang : "de";
    const now = v.text[shown], old = before ? before.text[shown] || null : null;
    // every version has the same slots; an empty one is a line that is not there yet, or any more
    text.innerHTML = now.map((p, i) => {
      const prev = old ? old[i] : null;
      let body;
      if (!p && !prev) return "";
      if (!p) body = `<del>${esc(prev)}</del>`;
      else if (prev == null) body = esc(p);
      else if (!prev) body = `<ins>${esc(p)}</ins>`;
      else body = wordDiff(prev, p);
      return `<p class="${/^\d+\. |^[a-z]+\. /.test(p || prev) ? "item" : ""}">${body.replace(/^(<(?:ins|del)>)?(\d+) /, "$1<sup>$2</sup> ")}</p>`;
    }).join("");
    const as = v.as[lang] || v.as.de;
    const link = as ? `<a href="${href("law/" + HERO.law, { date: v.date, art: HERO.art })}">${esc(as)}</a>` : "";
    source.innerHTML = t("heroSource", fmtDate(v.date, true), link, esc(v.title[lang] || (lang === "en" ? "" : v.title.de || "")))
      + (v.text[lang] ? "" : ` <em>${t("heroFallback", langName(lang))}</em>`);
    ticks.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.k === k)));
  };
  range.addEventListener("input", () => show(+range.value));
  ticks.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    range.value = hero[+b.dataset.k].date.slice(0, 4);
    show(+range.value);
  });
  show(max);
}

// views: cantons ----------------------------------------------------------------

// the band under the header: Swiss red on federal law, the canton's colours on its own
function juris(code) {
  const root = document.documentElement;
  if (code) root.dataset.juris = code;
  else delete root.dataset.juris;
}

const lawsOf = (n) => t("cLawsN", n);

async function viewCantons() {
  setTitle(t("cantonsTitle"));
  const cs = await cantons();
  main.innerHTML = `
  <h1>${t("cantonsTitle")}</h1>
  <p class="lede">${t("cantonsLede")}</p>
  <ul class="cantons">${CANTONS.map((c) => {
    const x = cs[c] || {};
    return `
    <li><a href="${href("canton/" + c)}" data-juris="${c}">
      ${flag(c, 44)}
      <span class="c-name">${esc(pick(x.names) || c)}</span>
      <span class="c-meta"><span class="c-code">${c}</span> ${x.laws ? lawsOf(x.laws) : t("cSoon")}</span>
    </a></li>`;
  }).join("")}</ul>
  <p class="note">${t("cNote")}</p>`;
}

async function viewCanton(code) {
  if (!CANTONS.includes(code)) return notFound();
  const [cs, idx] = await Promise.all([cantons(), index()]);
  const x = cs[code] || { names: {}, langs: [] };
  const name = pick(x.names) || code;
  juris(code);
  setTitle(name);
  const living = idx.filter((e) => e.k === code && !e.gone);
  const latest = [...living].sort((a, b) => b.last.localeCompare(a.last) || a.id.localeCompare(b.id)).slice(0, 12);
  // the name in the canton's own languages, where it differs from the reader's
  const own = (x.langs || []).filter((l) => x.names[l] && x.names[l] !== name)
    .map((l) => `<span lang="${l}">${esc(x.names[l])}</span>`).join(" · ");
  main.innerHTML = `
  <div class="canton-head">
    ${flag(code, 64)}
    <div>
      <p class="kicker">${t("cantonWord")} · ${code}</p>
      <h1>${esc(name)}</h1>
      ${own ? `<p class="also">${own}</p>` : ""}
    </div>
  </div>
  <dl class="c-figures">
    <div><dt>${t("cInForce")}</dt><dd>${fmtNum(x.laws || 0)}</dd></div>
    <div><dt>${t("cGone")}</dt><dd>${fmtNum(x.gone || 0)}</dd></div>
    <div><dt>${t("cVersions")}</dt><dd>${fmtNum(x.versions || 0)}</dd></div>
    <div><dt>${t("cLast")}</dt><dd>${x.last ? fmtDate(x.last) : "-"}</dd></div>
  </dl>
  <div class="actions">
    <a class="button" href="${href("laws", { k: code, view: "tree" })}">${t("cBrowse")}</a>
  </div>
  ${latest.length ? `<h2>${t("cRecent")}</h2><ul class="laws">${latest.map((e) => lawRow(e)).join("")}</ul>` : `<p class="empty">${t("cSoon")}</p>`}
  <p class="note">${t(x.source === "lexwork" ? "cSourceLexwork" : "cSourceLexfind")}</p>`;
}

// views: laws ------------------------------------------------------------------

function lawRow(e, date) {
  const s = abbr(e);
  return `<li class="${e.gone ? "gone" : ""}"><a href="${lawHref(e, null, date)}">
    <span class="sr-no">${e.k ? flag(e.k) : ""}${esc(numOf(e)).replace(/\./g, ".<wbr>")}</span>
    <span class="t">${richText(lawTitle(e))}${s ? ` <span class="abbr">${richText(s)}</span>` : ""}</span>
    <span class="meta">${e.gone ? t("repealed") : t("lastChange", fmtDate(e.last))}${e.up ? ` <span class="tag soon">${t("upcomingTag")}</span>` : ""}</span>
  </a></li>`;
}

const inForceOn = (e, d) => e.from <= d && (!e.gone || d < e.last);

const seg = (name, label, options, value) => `
  <div class="seg" role="group" aria-label="${esc(label)}">
    ${options.map(([v, text]) => `<button type="button" data-f="${name}" data-v="${v}" aria-pressed="${v === value}">${text}</button>`).join("")}
  </div>`;

async function viewLaws(params) {
  setTitle(t("lawsTitle"));
  const [idx, tr, cs] = await Promise.all([index().then((x) => withPaths(x)), tree(), cantons()]);
  const lang = state.lang;
  const f = {
    q: params.get("q") || "", status: params.get("status") || "force", scope: params.get("scope") || "all",
    recent: params.get("recent") || "", up: params.get("up") || "", date: params.get("date") || "",
    view: params.get("view") || "", has: params.get("has") || "", stale: params.get("stale") || "", fmt: params.get("fmt") || "",
    ending: params.get("ending") || "", k: (params.get("k") || "").toUpperCase(),
  };
  let openArea = params.get("open") || "";
  const byId = new Map(idx.map((e) => [e.id, e]));
  const mine = saved().map((id) => byId.get(id)).filter(Boolean);
  const lately = recent().map((id) => byId.get(id)).filter(Boolean);
  main.innerHTML = `
  <h1>${t("lawsTitle")}</h1>
  <p class="lede" id="laws-lede"></p>
  ${mine.length || lately.length ? `
  <section class="yours" aria-labelledby="yours">
    <h2 id="yours">${t("yourLaws")}</h2>
    <div class="cols">
      ${mine.length ? `<div><h3>${t("savedList")}</h3><ul class="laws compact">${mine.map((e) => lawRow(e)).join("")}</ul></div>` : ""}
      ${lately.length ? `<div><h3>${t("recentList")}</h3><ul class="laws compact">${lately.slice(0, 5).map((e) => lawRow(e)).join("")}</ul></div>` : ""}
    </div>
  </section>` : ""}
  <div class="filters">
    <div class="search-row">
      <label class="sr" for="q">${t("searchLabel")}</label>
      <input type="search" id="q" placeholder="${esc(t("searchPlaceholder"))}" value="${esc(f.q)}">
    </div>
    <div class="filter-row">
      ${seg("status", t("statusLabel"), [["force", t("stForce")], ["gone", t("stGone")], ["all", t("stAll")]], f.status)}
      ${seg("scope", t("scopeLabel"), [["all", t("scAll")], ["ch", t("scCh")], ["intl", t("scIntl")]], f.scope)}
      <label class="date">${t("jurisLabel")} <select class="field" id="juris"><option value="">${t("jurisAll")}</option><option value="CH" ${f.k === "CH" ? "selected" : ""}>${t("federal")}</option>${CANTONS.map((c) => `<option value="${c}" ${f.k === c ? "selected" : ""}>${c} ${esc(pick(cs[c]?.names) || c)}</option>`).join("")}</select></label>
      <label class="check"><input type="checkbox" id="recent" ${f.recent ? "checked" : ""}> ${t("recentFilter")}</label>
      <label class="check"><input type="checkbox" id="up" ${f.up ? "checked" : ""}> ${t("upFilter")}</label>
      <label class="date">${t("asOf")} <input type="date" id="asof" value="${esc(f.date)}"></label>
      <label class="date">${t("hasLabel")} <select class="field" id="has"><option value="">${t("anyLang")}</option>${LANGS.map((l) => `<option value="${l}" ${f.has === l ? "selected" : ""}>${langName(l)}</option>`).join("")}</select></label>
      <label class="date">${t("fmtLabel")} <select class="field" id="fmt"><option value="">${t("anyFormat")}</option>${[["xml", "XML"], ["word", "Word"], ["pdf-a", "PDF"], ["lexwork", "LexWork"]].map(([v, n]) => `<option value="${v}" ${f.fmt === v || (v === "word" && /^doc/.test(f.fmt)) ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      <label class="check"><input type="checkbox" id="stale" ${f.stale ? "checked" : ""}> ${t("staleFilter")}</label>
      <label class="check"><input type="checkbox" id="ending" ${f.ending ? "checked" : ""}> ${t("endingFilter")}</label>
    </div>
    <div class="filter-row end">
      <span class="count" id="count" aria-live="polite"></span>
      <span id="view-seg"></span>
      <button type="button" class="link" id="reset">${t("reset")}</button>
    </div>
  </div>
  <div id="results"></div>`;
  const q = $("#q"), results = $("#results"), count = $("#count");
  const yearAgo = addDays(today(), -365);
  const hay = (e) => (e._hay && e._hay[0] === lang ? e._hay[1]
    : (e._hay = [lang, fold(plainText(`${e.sr || ""} ${e.k ? `${e.k} ${e.nr}` : ""} ${pick(e.t, lang)} ${pick(e.s, lang)} ${Object.values(e.s || {}).join(" ")}`))])[1]);
  const pathOf = (e) => e.p[lang] || e.p.de || Object.values(e.p)[0] || "";
  // Kantone/Bern/1 Staat: keys K, BE and BE:1 in tree.json
  const label = (num) => (num === "K" ? t("cantonsTitle") : cs[num] ? pick(cs[num].names, lang) : pick(tr[num], lang));
  const keyOf = (e, k, s) => {
    const num = s.split(" ")[0];
    return !e.k ? num : k === 0 ? "K" : k === 1 ? e.k : `${e.k}:${num}`;
  };
  const shown = (key) => (key === "K" ? "" : CANTONS.includes(key) ? key : key.split(":").pop());

  const matches = () => {
    const ws = fold(f.q).trim().split(/\s+/).filter(Boolean);
    return idx.filter((e) => {
      if (f.date) {
        const on = inForceOn(e, f.date);
        if (f.status === "force" && !on) return false;
        if (f.status === "gone" && (on || e.from > f.date)) return false;
      } else if (f.status === "force" ? e.gone : f.status === "gone" ? !e.gone : false) return false;
      if (f.k && (f.k === "CH" ? e.k : e.k !== f.k)) return false;
      const intl = String(e.sr || "").startsWith("0");
      if (f.scope === "ch" && intl) return false;
      if (f.scope === "intl" && (!intl || e.k)) return false;
      if (f.recent && (e.gone || e.last < yearAgo)) return false;
      if (f.up && !e.up) return false;
      if (f.has && !(e.l || "").includes(f.has)) return false;
      if (f.ending && !e.end) return false;
      if (f.fmt && !(f.fmt === "word" || /^doc/.test(f.fmt) ? /^doc/.test(e.f || "")
        : f.fmt === "pdf-a" ? /^pdf/.test(e.f || "") : e.f === f.fmt)) return false;
      if (f.stale && !(e.st && e.st.split(",").some((l) => f.stale === "1" || l === f.stale))) return false;
      return ws.every((w) => hay(e).includes(w));
    });
  };

  // folders from the paths, opened one level at a time
  const treeOf = (hits) => {
    const root = { kids: new Map(), laws: [], n: 0 };
    // one canton picked: its areas at the top, without the Cantons and canton folders above them
    const skip = f.k && f.k !== "CH" && f.k !== "K" ? 2 : 0;
    for (const e of hits) {
      const segs = pathOf(e).split("/").slice(0, -1);
      let node = root;
      node.n++;
      segs.slice(e.k ? skip : 0).forEach((s, i) => {
        const k = i + (e.k ? skip : 0);
        const num = keyOf(e, k, s);
        if (!node.kids.has(num)) node.kids.set(num, { num, name: label(num) || s.slice(s.split(" ")[0].length + 1) || s, kids: new Map(), laws: [], n: 0 });
        node = node.kids.get(num);
        node.n++;
      });
      node.laws.push(e);
    }
    return root;
  };
  const folderHtml = (node, open) => {
    const kids = [...node.kids.values()];
    // a folder alone at its level (Cantons, then the one canton picked) opens by itself
    const lone = kids.length === 1 && !node.laws.length;
    return `${kids.map((k) => `
      <li><details ${open || lone ? "open" : ""} data-num="${esc(k.num)}">
        <summary>${CANTONS.includes(k.num) ? flag(k.num, 18) : ""}<span class="num">${esc(shown(k.num))}</span> <span class="name">${richText(k.name)}</span> <span class="n">${t("folder", k.n)}</span></summary>
        <div class="kids"></div>
      </details></li>`).join("")}${node.laws.length ? `<li class="leaf"><ul class="laws">${node.laws.map((e) => lawRow(e, f.date)).join("")}</ul></li>` : ""}`;
  };
  let nodes = new Map();
  const fill = (details, open) => {
    const node = nodes.get(details);
    const box = details.querySelector(":scope > .kids");
    if (!node || box.dataset.done) return;
    box.dataset.done = "1";
    box.innerHTML = `<ul class="folders">${folderHtml(node, open)}</ul>`;
    bindFolders(box, node, open);
  };
  const bindFolders = (box, parent, open) => {
    box.querySelectorAll(":scope > ul > li > details").forEach((d) => {
      nodes.set(d, parent.kids.get(d.dataset.num));
      if (open || d.open) fill(d, open);
      d.addEventListener("toggle", () => { if (d.open) fill(d, false); });
    });
  };

  let limit = 300;
  const render = () => {
    $("#laws-lede").innerHTML = cs[f.k] ? t("lawsLedeK", esc(pick(cs[f.k].names, lang))) : t("lawsLede");
    const hits = matches();
    count.textContent = t("countLaws", hits.length);
    const view = f.view || (f.q ? "list" : "tree");
    $("#view-seg").innerHTML = seg("view", t("viewLabel"), [["tree", t("viewTree")], ["list", t("viewList")]], view);
    if (!hits.length) {
      results.innerHTML = `<p class="empty">${t("noMatch", esc(f.q))}</p>`;
      return;
    }
    if (view === "tree") {
      const root = treeOf(hits);
      nodes = new Map();
      // a short result opens completely
      const open = hits.length <= 40;
      results.innerHTML = `<ul class="folders top">${folderHtml(root, open)}</ul>`;
      bindFolders(results, root, open);
      // ?open=2 comes from the areas chart: that area opens, once
      if (openArea) {
        const d = results.querySelector(`:scope > ul > li > details[data-num="${CSS.escape(openArea)}"]`);
        openArea = "";
        if (d) { d.open = true; requestAnimationFrame(() => d.scrollIntoView({ block: "start" })); }
      }
      return;
    }
    const groups = new Map();
    for (const e of hits.slice(0, limit)) {
      const top = e.k || pathOf(e).split("/")[0].split(" ")[0];
      if (!groups.has(top)) groups.set(top, []);
      groups.get(top).push(e);
    }
    results.innerHTML = [...groups].map(([top, list]) => `
      <section class="group">
        <h2>${CANTONS.includes(top) ? flag(top, 20) : ""}<span class="num">${esc(top)}</span> ${richText(label(top) || t("other"))}</h2>
        <ul class="laws">${list.map((e) => lawRow(e, f.date)).join("")}</ul>
      </section>`).join("") + (hits.length > limit ? `<button class="quiet more" id="more">${t("showMore", Math.min(300, hits.length - limit))}</button>` : "");
    const more = $("#more");
    if (more) more.addEventListener("click", () => { limit += 300; render(); });
  };
  const sync = () => {
    history.replaceState(null, "", href("laws", {
      q: f.q, status: f.status === "force" ? "" : f.status, scope: f.scope === "all" ? "" : f.scope,
      recent: f.recent, up: f.up, date: f.date, view: f.view, has: f.has, fmt: f.fmt, stale: f.stale, ending: f.ending,
      k: f.k,
    }));
    limit = 300;
    render();
  };
  q.addEventListener("input", () => { f.q = q.value; sync(); });
  $("#recent").addEventListener("change", (e) => { f.recent = e.target.checked ? "1" : ""; sync(); });
  $("#up").addEventListener("change", (e) => { f.up = e.target.checked ? "1" : ""; sync(); });
  $("#asof").addEventListener("change", (e) => { f.date = e.target.value; sync(); });
  $("#has").addEventListener("change", (e) => { f.has = e.target.value; sync(); });
  $("#fmt").addEventListener("change", (e) => { f.fmt = e.target.value; sync(); });
  $("#juris").addEventListener("change", (e) => { f.k = e.target.value; sync(); });
  $("#ending").addEventListener("change", (e) => { f.ending = e.target.checked ? "1" : ""; sync(); });
  $("#stale").addEventListener("change", (e) => { f.stale = e.target.checked ? (f.has || "1") : ""; sync(); });
  $("#reset").addEventListener("click", () => { visit(href("laws")); });
  main.querySelector(".filters").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-f]");
    if (!b) return;
    f[b.dataset.f] = b.dataset.v;
    b.parentElement.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    sync();
  });
  render();
  if (f.q) q.focus();
}

// views: one law ------------------------------------------------------------------

function tocHtml(doc) {
  const heads = [...doc.querySelectorAll("h1, h2, h3, h4, h5, h6")].filter((h) => !h.dataset.art && h.closest(".doc-body") && !h.closest(".pair > div + div"));
  let list = heads;
  // a law without sections lists its articles
  if (heads.length < 3) list = [...doc.querySelectorAll(".doc-body [data-art]")].slice(0, 400);
  if (!list.length) return "";
  const top = Math.min(...list.map((h) => +h.tagName[1]));
  list.forEach((h, k) => { if (!h.id) h.id = `sec-${k}`; });
  return `<ol>${list.map((h) => `<li class="l${Math.min(4, +h.tagName[1] - top)}"><a href="#" data-to="${h.id}">${esc(headText(h))}</a></li>`).join("")}</ol>`;
}

// a heading as the contents list shows it: without its footnote calls
// ("Section 2<sup>(10)</sup>", Geneva)
function headText(h) {
  const c = h.cloneNode(true);
  // only calls: "n<sup>o</sup> 6" keeps its o, and "6.2.4" its last digit
  c.querySelectorAll("sup").forEach((x) => { if (x.querySelector(".fn") || /^\(?\d+\)?$/.test(x.textContent.trim())) x.remove(); });
  return c.textContent.trim();
}

function highlight(root, query) {
  const ws = words(query || "");
  if (!ws.length) return null;
  const re = new RegExp(`(?<![\\p{L}\\d])(?:${ws.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gu");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) if (!walker.currentNode.parentElement.closest(".status, .notes, mark")) nodes.push(walker.currentNode);
  let first = null;
  for (const node of nodes) {
    const keep = foldKeep(node.data);
    const spans = [];
    for (const m of keep.matchAll(re)) {
      let end = m.index + m[0].length;
      while (end < keep.length && /[\p{L}\d]/u.test(keep[end])) end++;
      spans.push([m.index, end]);
    }
    if (!spans.length) continue;
    const frag = document.createDocumentFragment();
    let at = 0;
    for (const [s, e] of spans) {
      if (s < at) continue;
      frag.append(node.data.slice(at, s));
      const mark = document.createElement("mark");
      mark.textContent = node.data.slice(s, e);
      frag.append(mark);
      first = first || mark;
      at = e;
    }
    frag.append(node.data.slice(at));
    node.replaceWith(frag);
  }
  return first;
}

function citation(entry, art, v, latest) {
  const s = abbr(entry);
  const head = `${t("artWord")} ${art}`;
  const where = `${s ? richText(s) : esc(lawTitle(entry))}, ${refOf(entry)}`;
  return plainText(`${head} ${where}`) + (v && v !== latest ? ` (${t("citeVersion", fmtDate(v.date, true))})` : "");
}

// the file behind the page: copy, download, GitHub, AI assistants, error report
function pageMenu({ entry, all, v, lang, md, config, url, eli }) {
  const path = entry.p[lang];
  const commit = commitFor(all, v, lang);
  const gh = `https://github.com/${config.repos[lang]}`;
  const file = path.split("/").map(encodeURIComponent).join("/");
  const name = `${refOf(entry)} ${plainText(lawTitle(entry))}`;
  const ask = encodeURIComponent(t("askAi", url, name, fmtDate(v.date, true)));
  // the fields of the "Error in a law text" form in the main repository
  const report = new URLSearchParams({
    template: "1-text-error.yml", title: `${name} (${lang}, ${v.date})`, path: `${lang}/${path}`, lang, fedlex: eli,
    what: `\n\n${t("reportVersion")}: ${v.date}\n${absolute(href("law/" + entry.id, { date: v.date }))}`,
  });
  const out = (label, to) => `<li><a href="${esc(to)}" target="_blank" rel="noopener">${label}</a></li>`;
  const menu = $("#page-menu");
  menu.querySelector("ul").innerHTML = `
    <li><button type="button" class="link" id="copy-md">${t("copyMd")}</button></li>
    ${out(t("viewMd"), url)}
    <li><button type="button" class="link" id="save-md">${t("saveMd")}</button></li>
    ${out(t("onGithub"), `${gh}/blob/${commit}/${file}`)}
    ${out(t("fileHistory"), `${gh}/commits/${commit}/${file}`)}
    ${out(t("fileBlame"), `${gh}/blame/${commit}/${file}`)}
    ${out(t("openIn", "Claude"), `https://claude.ai/new?q=${ask}`)}
    ${out(t("openIn", "ChatGPT"), `https://chatgpt.com/?q=${ask}`)}
    ${out(t("reportError"), `https://github.com/${config.repo}/issues/new?${report}`)}`;
  $("#copy-md").addEventListener("click", (e) => copy(e.target, md));
  $("#save-md").addEventListener("click", () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([md], { type: "text/markdown;charset=utf-8" }));
    a.download = `${path.split("/").pop().replace(/\.md$/, "")} ${v.date}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  });
  menu.hidden = false;
}

async function viewLaw(id, params) {
  const idx = await index();
  const found = idx.find((e) => e.id === id);
  if (!found) return notFound();
  const [data, config] = await Promise.all([law(id), json("data/config.json")]);
  const entry = { ...found, p: data.p || found.p, t: data.t || found.t };
  remember(id);
  juris(entry.k || "CH");
  const lang = state.lang;
  const all = data.versions;
  const asked = params.get("date") || today();
  const v = all.find((x) => x.date === asked && !x.repealed) || versionFor(all, asked);
  const born = all.some((x) => !x.future);
  const latest = versionFor(all, today());
  const next = all.find((x) => x.future);
  const withLang = params.get("with");
  const s = abbr(entry);
  setTitle(`${numOf(entry)} ${plainText(lawTitle(entry))}`);
  const maxBar = Math.max(1, ...all.map((x) => { const c = (x.x || {})[lang] || (x.x || {}).de; return c ? c[0] + c[1] + c[2] : 0; }));
  const bar = (x) => {
    const c = (x.x || {})[lang] || (x.x || {}).de;
    if (!c) return "";
    const w = (n) => `${Math.max(n ? 4 : 0, (n / maxBar) * 100)}%`;
    return `<span class="chg-bar" role="img" aria-label="${esc(t("bars", ...c))}" title="${esc(t("bars", ...c))}"><i class="a" style="width:${w(c[0])}"></i><i class="c" style="width:${w(c[1])}"></i><i class="r" style="width:${w(c[2])}"></i></span>`;
  };
  const path = entry.p[lang] || entry.p.de || "";
  const repo = config.repos[entry.p[lang] ? lang : "de"];
  const feed = (name) => absolute(`data/feeds/${lang}/${name}`);
  const watchLinks = [
    [t("watchLaw"), `https://github.com/${repo}/commits/main/${path.split("/").map(encodeURIComponent).join("/")}.atom`],
    ...(entry.k ? [] : [[t("watchArea", areaOf(entry)), feed(`area-${areaOf(entry)}.xml`)]]),
    [t("watchUp"), feed("upcoming.xml")],
  ];
  // either side panel can be folded away to give the text more room
  const closed = store.get("lawPanels", {});
  const panelHead = (key, title, body) => `
      <div class="panel-head">
        <h2 id="${key}-title">${title}</h2>
        <button type="button" class="panel-toggle" data-panel="${key}" aria-controls="${body}" aria-expanded="${!closed[key]}"
          aria-label="${esc(closed[key] ? t("showPanel", title) : t("hidePanel", title))}"><span aria-hidden="true"></span></button>
      </div>`;
  const isSaved = saved().includes(id);
  // a law page comes with the beginning of the text: it stays until the rest is there
  const shown = ownRoute && $("article.doc .doc-body", main);
  const waiting = shown ? shown.outerHTML : `<p class="loading">${t("loading")}</p>`;
  main.innerHTML = `
  <div class="law-head">
    ${entry.k ? `<a class="sr-no" href="${href("canton/" + entry.k)}">${refHtml(entry)}</a>` : `<span class="sr-no">${refHtml(entry)}</span>`}
    <h1>${richText(lawTitle(entry))}${s ? ` <span class="abbr">${richText(s)}</span>` : ""}</h1>
    <p class="meta">${t("inRepo", entry.n, entry.gone)} <a href="${esc(data.eli)}">${t(entry.k ? "officialCanton" : "officialText")}</a></p>
    <div class="law-actions">
      <button type="button" class="quiet" id="save" aria-pressed="${isSaved}">${isSaved ? t("savedLaw") : t("saveLaw")}</button>
      <details class="pop"><summary class="button quiet">${t("watch")}</summary>
        <div class="pop-body"><ul class="feeds">${watchLinks.map(([label, url]) => `
          <li><a href="${esc(url)}">${label}</a> <button type="button" class="link" data-copy="${esc(url)}">${t("copyLink")}</button></li>`).join("")}
        </ul></div>
      </details>
      <details class="pop" id="page-menu" hidden><summary class="button quiet">${t("pageMenu")}</summary>
        <div class="pop-body"><ul class="page-links"></ul></div>
      </details>
      <button type="button" class="quiet" id="print">${t("print")}</button>
      <label class="inline">${t("sideBy")}
        <select class="field" id="with">
          <option value="">${t("noSide")}</option>
          ${LANGS.filter((l) => l !== lang && entry.p[l]).map((l) => `<option value="${l}" ${l === withLang ? "selected" : ""}>${langName(l)}</option>`).join("")}
        </select>
      </label>
    </div>
    ${entry.end && v === latest ? `<p class="soon-note end-note">${t("endsOn", fmtDate(entry.end, true), daysUntil(entry.end))}</p>` : ""}
    ${next && v === latest ? `<p class="soon-note">${t("countdown", fmtDate(next.date, true), daysUntil(next.date))}
      ${born ? `<a href="${href("compare/" + id, { a: latest.date, b: next.date })}">${t("seeChange")}</a>` : ""}</p>` : ""}
  </div>
  <div class="split ${withLang ? "wide" : ""} ${closed.toc ? "toc-closed" : ""} ${closed.versions ? "ver-closed" : ""}" id="split">
    <nav class="panel toc-panel" aria-labelledby="toc-title">
      ${panelHead("toc", t("tabToc"), "toc-body")}
      <div id="toc-body" class="toc"><p class="loading">${t("loading")}</p></div>
    </nav>
    <article class="doc" id="doc">${waiting}</article>
    <aside class="panel ver-panel" aria-labelledby="versions-title">
      ${panelHead("versions", t("tabVersions"), "ver-body")}
      <div id="ver-body" class="timeline">
        <label for="date">${t("stoodOn")}</label>
        <div class="when"><input type="date" id="date" value="${esc(params.get("date") || "")}"><button type="button" class="quiet" id="today">${t("todayBtn")}</button></div>
        <ol>${all.slice().reverse().map((x) => `
          <li class="${x === v ? "current" : ""} ${x.future ? "future" : ""}">
            <a href="${x.repealed ? "#" : href("law/" + id, { date: x.date, art: params.get("art"), with: withLang })}" ${x === v ? 'aria-current="true"' : ""}>
              <span class="d">${fmtDate(x.date)}</span>${x.future ? ` <span class="tag">${t("upcomingTag")}</span>` : ""}${x.repealed ? ` <span class="tag">${t("repealedTag")}</span>` : ""}
              <span class="s">${esc((x.as || []).map((a) => asId(a.id)).join(", ") || subject(x))}</span>
              ${bar(x)}
            </a></li>`).join("")}
        </ol>
      </div>
    </aside>
  </div>`;

  // controls
  main.querySelectorAll(".panel-toggle").forEach((b) => b.addEventListener("click", () => {
    const key = b.dataset.panel;
    const now = store.get("lawPanels", {});
    now[key] = !now[key];
    store.set("lawPanels", now);
    $("#split").classList.toggle(key === "toc" ? "toc-closed" : "ver-closed", now[key]);
    b.setAttribute("aria-expanded", String(!now[key]));
    const title = $("#" + key + "-title").textContent;
    b.setAttribute("aria-label", now[key] ? t("showPanel", title) : t("hidePanel", title));
  }));
  $("#date").addEventListener("change", (e) => {
    if (e.target.value) visit(href("law/" + id, { date: e.target.value, art: params.get("art"), with: withLang }));
  });
  $("#today").addEventListener("click", () => { visit(href("law/" + id, { with: withLang })); });
  $("#with").addEventListener("change", (e) => {
    visit(href("law/" + id, { date: params.get("date"), art: params.get("art"), with: e.target.value }));
  });
  $("#print").addEventListener("click", () => window.print());
  $("#save").addEventListener("click", (e) => {
    const list = saved();
    const on = !list.includes(id);
    store.set("saved", on ? [id, ...list] : list.filter((x) => x !== id));
    e.target.setAttribute("aria-pressed", String(on));
    e.target.textContent = on ? t("savedLaw") : t("saveLaw");
  });
  main.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", () => copy(b, b.dataset.copy)));

  const doc = $("#doc");
  if (!v) { doc.innerHTML = `<p class="empty">${t("noVersion", fmtDate(asked, true))}</p>`; $("#toc-body").innerHTML = ""; return; }
  const { md, lang: shownLang } = await versionText(entry, all, v, lang);
  if (md == null) {
    doc.innerHTML = `<p class="empty">${t("loadFailed")}</p>${shown ? waiting : ""}`;
    $("#toc-body").innerHTML = "";
    return;
  }
  const [meta, body] = splitFrontmatter(md);
  const fileUrl = absolute(await rawUrl(shownLang, commitFor(all, v, shownLang), entry.p[shownLang]));
  if (!$("#page-menu")) return;
  pageMenu({ entry, all, v, lang: shownLang, md, config, url: fileUrl, eli: data.eli });
  const prev = previousOf(all, v);
  const ctxFor = (l, pfx, ids) => {
    const dir = (entry.p[l] || "").split("/").slice(0, -1).join("/");
    const commit = commitFor(all, v, l);
    return {
      notes: new Map(), pfx, ids, index: idx,
      image: (p) => config.raw.replace("{lang}", l).replace("{commit}", commit).replace("{path}", normalizePath(dir + "/" + p)),
    };
  };
  const notes = [];
  if (shownLang !== lang) notes.push(`<span class="pill warn">${t("noText", langName(lang), langName(shownLang))}</span>`);
  if (meta.stale) notes.push(`<span class="pill warn">${t("stale", fmtDate(meta.version_date), fmtDate(meta.current_version_date))}</span>`);
  const link = absolute(href("law/" + id, { date: v === latest ? "" : v.date }));
  let bodyHtml;
  if (withLang && withLang !== shownLang && entry.p[withLang]) {
    const other = await text(withLang, commitFor(all, v, withLang), entry.p[withLang]);
    if (other != null) {
      const a = articles(body), b = articles(splitFrontmatter(other)[1]);
      const ca = ctxFor(shownLang, "a-", true), cb = ctxFor(withLang, "b-", false);
      const byArt = new Map(b.filter((x) => x.art).map((x) => [x.art, x]));
      const used = new Set();
      const rows = a.map((x, k) => {
        const y = x.art ? byArt.get(x.art) : (k === 0 ? b[0] : null);
        if (y) used.add(y);
        return `<div class="pair"><div lang="${shownLang}">${renderMarkdown(x.md, ca)}</div><div lang="${withLang}">${y ? renderMarkdown(y.md, cb) : ""}</div></div>`;
      });
      for (const y of b) if (!used.has(y) && y.art) rows.push(`<div class="pair"><div></div><div lang="${withLang}">${renderMarkdown(y.md, cb)}</div></div>`);
      bodyHtml = `<div class="pair head"><div>${langName(shownLang)}</div><div>${langName(withLang)}</div></div>${rows.join("")}`;
    }
  }
  doc.setAttribute("lang", shownLang);
  doc.innerHTML = `
    <p class="print-only">Lex Helvetica: ${refHtml(entry)} ${richText(lawTitle(entry))}. ${v.future ? t("entersForce") : t("inForceFrom")} ${fmtDate(v.date, true)}.</p>
    <div class="status">
      <span class="pill">${v.future ? t("entersForce") : t("inForceFrom")} ${fmtDate(v.date, true)}</span>
      ${(v.as || []).map((a) => `<a href="${href("changes/" + v.date, { as: a.id })}" title="${esc(t("actLaws"))}">${esc(asId(a.id))}</a>`).join(" ")}
      ${prev ? `<a href="${href("compare/" + id, { a: prev.date, b: v.date })}">${t("comparePrev")}</a>` : ""}
      ${meta.source_format ? `<span class="pill" title="${esc(t("sourceTitle"))}">${t("source")}: ${esc(FORMAT_NAMES[meta.source_format] || meta.source_format)}</span>` : ""}
      ${notes.join("")}
    </div>
    <div class="doc-body">${bodyHtml || renderMarkdown(body, ctxFor(shownLang, "a-", true))}</div>
    <p class="print-only">${t(entry.k ? "printedK" : "printed", esc(link), fmtDate(today(), true))} ${esc(data.eli)}</p>`;
  bindFootnotes(doc);

  // contents, with the section in view marked
  const toc = $("#toc-body");
  toc.innerHTML = tocHtml(doc);
  // a text without headings has no contents to show
  toc.closest(".toc-panel").hidden = !toc.innerHTML;
  toc.addEventListener("click", (e) => {
    const a = e.target.closest("a[data-to]");
    if (!a) return;
    e.preventDefault();
    const target = document.getElementById(a.dataset.to);
    jumpTo(target);
    target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  });
  const links = new Map([...toc.querySelectorAll("a[data-to]")].map((a) => [a.dataset.to, a]));
  if (links.size && "IntersectionObserver" in window) {
    const seen = new IntersectionObserver((items) => {
      for (const it of items) {
        if (!it.isIntersecting) continue;
        toc.querySelectorAll("a.here").forEach((a) => a.classList.remove("here"));
        const a = links.get(it.target.id);
        if (a) { a.classList.add("here"); revealIn(a); }
      }
    }, { rootMargin: "0px 0px -75% 0px" });
    links.forEach((_, hid) => { const h = document.getElementById(hid); if (h) seen.observe(h); });
    state.cleanup = () => seen.disconnect();
  }

  // article tools: link, citation, history
  const hist = data.arts || {};
  const histOf = (art) => artChanges((hist[shownLang] || hist.de || {})[art]);
  doc.querySelectorAll(".doc-body [data-art][id]").forEach((h) => {
    const art = h.dataset.art;
    h.dataset.label = ((plain(h.textContent).match(ART_HEAD) || [])[1] || art).replace(/\s+/g, " ");
    const tools = document.createElement("span");
    tools.className = "art-tools";
    tools.innerHTML = `<button type="button" class="link" data-act="link">${t("artLink")}</button>`
      + `<button type="button" class="link" data-act="cite">${t("artCite")}</button>`
      + `<button type="button" class="link" data-act="md">${t("artMd")}</button>`
      + `<button type="button" class="link" data-act="embed">${t("artEmbed")}</button>`
      + (histOf(art).length ? `<button type="button" class="link" data-act="history">${t("artHistory")}</button>` : "");
    tools.setAttribute("aria-label", plain(h.textContent));
    h.append(tools);
  });
  doc.addEventListener("click", (e) => {
    const b = e.target.closest(".art-tools button");
    if (!b) return;
    const art = b.closest("[data-art]").dataset.art;
    const label = b.closest("[data-art]").dataset.label;
    if (b.dataset.act === "link") copy(b, absolute(href("law/" + id, { art, date: v === latest ? "" : v.date })));
    else if (b.dataset.act === "cite") copy(b, citation(entry, label, v, latest));
    else if (b.dataset.act === "md") copy(b, articleText(md, art) || "");
    else if (b.dataset.act === "embed") copy(b, `<div class="lex-helvetica" data-law="${id}" data-art="${art}" data-lang="${state.lang}"></div>\n<script src="${absolute("embed.js")}" async></script>`);
    else articleHistory(entry, all, art, label, histOf(art), shownLang);
  });

  const mark = highlight(doc.querySelector(".doc-body"), params.get("hl"));
  const art = params.get("art");
  if (art) {
    const h = doc.querySelector(`#art-${CSS.escape(art.toLowerCase())}`);
    if (h) {
      jumpTo(h);
      h.classList.add("target");
    } else {
      doc.querySelector(".status").insertAdjacentHTML("beforeend", `<span class="pill warn">${t("artMissing", esc(art))}</span>`);
    }
  } else if (mark) jumpTo(mark, "center");
}

function articleHistory(entry, all, art, label, changes, lang) {
  let dlg = $("#history");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "history";
    dlg.setAttribute("aria-labelledby", "history-title");
    document.body.append(dlg);
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  }
  const first = all.find((x) => !x.future);
  const list = changes.slice().reverse();
  const added = changes.some(([, k]) => k === "a");
  dlg.innerHTML = `
    <div class="dlg-head"><h2 id="history-title">${t("histTitle", esc(label))}</h2><button type="button" class="quiet" id="history-close">${t("close")}</button></div>
    <ol class="hist">${list.map(([k, kind]) => {
      const x = all[k];
      if (!x) return "";
      return `<li>
        <div class="d">${fmtDate(x.date, true)} <span class="tag ${kind}">${t("kind")[kind] || ""}</span>${x.future ? ` <span class="tag">${t("upcomingTag")}</span>` : ""}</div>
        <div class="s">${esc((x.as || []).map((a) => asId(a.id)).join(", ") || subject(x))}</div>
        <details data-k="${k}"><summary>${t("showChange")}</summary><div class="dl"><p class="loading">${t("comparing")}</p></div></details>
        <a href="${href("law/" + entry.id, { date: x.date, art })}">${t("readThen")}</a>
      </li>`;
    }).join("")}</ol>
    ${!added && first ? `<p class="since">${t("histSince", fmtDate(first.date, true))}</p>` : ""}`;
  $("#history-close").addEventListener("click", () => dlg.close());
  dlg.querySelectorAll("details[data-k]").forEach((d) => d.addEventListener("toggle", async () => {
    const box = d.querySelector(".dl");
    if (!d.open || box.dataset.done) return;
    box.dataset.done = "1";
    const x = all[+d.dataset.k], before = previousOf(all, x);
    const [now, then] = await Promise.all([
      text(lang, commitFor(all, x, lang), entry.p[lang]),
      before ? text(lang, commitFor(all, before, lang), entry.p[lang]) : null,
    ]);
    const r = renderDiff(articleText(then, art) || "", articleText(now, art) || "");
    box.innerHTML = r.changed ? r.html : `<p class="empty">${t("identical")}</p>`;
  }));
  dlg.showModal();
  if (list.length === 1) dlg.querySelector("details").open = true;
}

function normalizePath(p) {
  const parts = [];
  for (const seg of p.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

async function viewCompare(id, params) {
  const idx = await index();
  const found = idx.find((e) => e.id === id);
  if (!found) return notFound();
  const data = await law(id);
  const entry = { ...found, p: data.p || found.p };
  const lang = state.lang;
  const all = data.versions.filter((x) => !x.repealed);
  const vb = all.find((x) => x.date === params.get("b")) || all[all.length - 1];
  const va = all.find((x) => x.date === params.get("a")) || all[all.indexOf(vb) - 1] || all[0];
  setTitle(`${t("compare")} ${numOf(entry)}`);
  const option = (x, sel) => `<option value="${x.date}" ${x === sel ? "selected" : ""}>${fmtDate(x.date)}${x.future ? ` (${t("upcomingTag")})` : ""}</option>`;
  main.innerHTML = `
  <div class="law-head">
    ${entry.k ? `<a class="sr-no" href="${href("canton/" + entry.k)}">${refHtml(entry)}</a>` : `<span class="sr-no">${refHtml(entry)}</span>`}
    <h1>${richText(lawTitle(entry))}</h1>
    <p class="meta"><a href="${href("law/" + id, { date: vb.date })}">${t("readVersion")}</a></p>
  </div>
  <div class="compare-bar">
    <label>${t("from")}<select class="field" id="a">${all.map((x) => option(x, va)).join("")}</select></label>
    <label>${t("to")}<select class="field" id="b">${all.map((x) => option(x, vb)).join("")}</select></label>
    <label class="check"><input type="checkbox" id="notes" ${params.get("notes") ? "checked" : ""}> ${t("includeNotes")}</label>
  </div>
  <div id="out"><p class="loading">${t("comparing")}</p></div>`;
  const go = () => { visit(href("compare/" + id, { a: $("#a").value, b: $("#b").value, notes: $("#notes").checked ? 1 : "" })); };
  ["#a", "#b", "#notes"].forEach((sel) => $(sel).addEventListener("change", go));
  const path = entry.p[lang];
  const vs = data.versions;
  const [oldMd, newMd] = await Promise.all([text(lang, commitFor(vs, va, lang), path), text(lang, commitFor(vs, vb, lang), path)]);
  const out = $("#out");
  if (oldMd == null || newMd == null) {
    out.innerHTML = `<p class="empty">${t("noTextCompare", langName(lang))}</p>`;
    return;
  }
  const r = renderDiff(oldMd, newMd, !!params.get("notes"));
  out.innerHTML = `
    <p class="summary">${r.changed ? t("summary", r.changed, r.hunks) : t("identical")}
    ${vb.as && vb.as.length ? t("changedBy", vb.as.map((x) => `<a href="${href("changes/" + vb.date, { as: x.id })}">${esc(asId(x.id))}</a>`).join(", ")) : ""}</p>
    ${r.html}`;
}

// views: search -------------------------------------------------------------------

async function viewSearch(params) {
  const q = params.get("q") || "";
  setTitle(q ? `${t("searchTitle")}: ${q}` : t("searchTitle"));
  const idx = await index();
  const lang = state.lang;
  const byId = new Map(idx.map((e) => [e.id, e]));
  const ref = parseRef(idx, q, lang);
  const ws = fold(q).trim().split(/\s+/).filter(Boolean);
  const titles = ws.length ? idx.filter((e) => {
    const hay = fold(plainText(`${e.sr || ""} ${e.k ? `${e.k} ${e.nr}` : ""} ${pick(e.t, lang)} ${pick(e.s, lang)}`));
    return ws.every((w) => hay.includes(w));
  }).sort((a, b) => a.gone - b.gone).slice(0, 8) : [];
  main.innerHTML = `
  <h1>${t("searchTitle")}</h1>
  <form class="big-search" id="search-form" role="search">
    <label class="sr" for="sq">${t("searchSite")}</label>
    <input type="search" id="sq" value="${esc(q)}" placeholder="${esc(t("searchSitePh"))}">
    <button type="submit">${t("searchGo")}</button>
  </form>
  <p class="hint">${t("searchHint")}</p>
  ${ref ? `<p class="jump"><a class="button" href="${lawHref(ref.law, ref.art)}">${t("jumpTo", esc(ref.art ? `${t("artWord")} ${ref.art} ${plainText(abbr(ref.law) || lawTitle(ref.law))}` : `${refOf(ref.law)} ${plainText(lawTitle(ref.law))}`))}</a></p>` : ""}
  ${titles.length ? `<h2>${t("byTitle")}</h2><ul class="laws">${titles.map((e) => lawRow(e)).join("")}</ul>` : ""}
  ${q ? `<h2>${t("inTexts")}</h2><div id="hits" aria-live="polite"><p class="loading">${t("searching")}</p></div>` : ""}`;
  $("#search-form").addEventListener("submit", (e) => {
    e.preventDefault();
    visit(href("search", { q: $("#sq").value.trim() }));
  });
  if (!q) { $("#sq").focus(); return; }
  const box = $("#hits");
  let found;
  try {
    found = await fullText("data/search", lang, q);
  } catch {
    const config = await json("data/config.json").catch(() => ({}));
    box.innerHTML = `<p class="empty">${config.built ? t("searchFailed") : t("dataPending")}</p>`;
    return;
  }
  if (!found.hits.length) {
    box.innerHTML = `<p class="empty">${found.stopOnly ? t("onlyStop") : t("noTextHits", esc(q))}</p>`;
    return;
  }
  let shown = 0;
  const more = () => {
    const part = found.hits.slice(shown, shown + 20).map((h) => byId.get(h.id)).filter(Boolean);
    shown += 20;
    const list = box.querySelector("ol.hits");
    list.insertAdjacentHTML("beforeend", part.map((e) => `
      <li data-id="${e.id}">
        <a class="hit-title" href="${href("law/" + e.id, { hl: q })}"><span class="sr-no">${esc(numOf(e))}</span> ${richText(lawTitle(e))}${abbr(e) ? ` <span class="abbr">${richText(abbr(e))}</span>` : ""}</a>
        <div class="snippet"></div>
      </li>`).join(""));
    list.querySelectorAll("li:not([data-seen])").forEach((li) => { li.dataset.seen = "1"; watch.observe(li); });
    const btn = $("#more-hits");
    if (shown >= found.hits.length) btn.remove();
    else btn.textContent = t("showMoreHits", Math.min(20, found.hits.length - shown));
  };
  const watch = new IntersectionObserver((items) => {
    for (const it of items) {
      if (!it.isIntersecting) continue;
      watch.unobserve(it.target);
      snippet(it.target, byId.get(it.target.dataset.id), found.words, q);
    }
  }, { rootMargin: "200px" });
  state.cleanup = () => watch.disconnect();
  box.innerHTML = `<p class="count">${t("hitsCount", found.hits.length)}</p><ol class="hits"></ol><button type="button" class="quiet more" id="more-hits"></button>`;
  $("#more-hits").addEventListener("click", more);
  more();
}

// the article with the most of the words, a few lines around the first one
async function snippet(li, entry, ws, q) {
  const data = await law(entry.id);
  const all = data.versions;
  const v = versionFor(all, today());
  if (!v) return;
  const { md, lang } = await versionText({ ...entry, p: data.p || entry.p }, all, v);
  if (!md) return;
  const [, body] = splitFrontmatter(md);
  const re = new RegExp(`(?<![\\p{L}\\d])(?:${ws.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gu");
  let best = null;
  for (const a of articles(body)) {
    const txt = a.md.split("\n").filter((l) => !l.startsWith("[^"))
      .map((l) => plain(l.replace(/^#+ /, "")).replace(/<[^>]+>/g, " ")).join(" ").replace(/\s+/g, " ");
    const keep = foldKeep(txt);
    const found = new Set([...keep.matchAll(re)].map((m) => m[0]));
    if (!best || found.size > best.n) best = { art: a.art, txt, keep, n: found.size };
  }
  if (!best || !best.n) return;
  const first = best.keep.search(re);
  const from = Math.max(0, best.keep.lastIndexOf(" ", Math.max(0, first - 90)));
  const part = best.txt.slice(from, from + 280);
  const partKeep = best.keep.slice(from, from + 280);
  let html = "", at = 0;
  for (const m of partKeep.matchAll(re)) {
    let end = m.index + m[0].length;
    while (end < partKeep.length && /[\p{L}\d]/u.test(partKeep[end])) end++;
    html += esc(part.slice(at, m.index)) + `<mark>${esc(part.slice(m.index, end))}</mark>`;
    at = end;
  }
  html += esc(part.slice(at));
  const head = best.art ? `<a href="${href("law/" + entry.id, { art: best.art, hl: q })}">${t("artWord")} ${esc(best.art)}</a> ` : "";
  li.querySelector(".snippet").innerHTML = `<p lang="${lang}">${head}${from ? "… " : ""}${html}…</p>`;
}

// views: changes on a day, what's new, upcoming ------------------------------------

async function viewChanges(date, params) {
  const [idx, list] = await Promise.all([index(), changesOf(date.slice(0, 4))]);
  const byId = new Map(idx.map((e) => [e.id, e]));
  const as = params.get("as");
  const items = list.filter((d) => d.date === date && (!as || d.as.some((a) => a.id === as)));
  setTitle(t("dayTitle", fmtDate(date, true)));
  const dates = [...new Set(list.map((d) => d.date))];
  const k = dates.indexOf(date);
  const later = k > 0 ? dates[k - 1] : null, earlier = k >= 0 && k < dates.length - 1 ? dates[k + 1] : null;
  const total = items.reduce((n, d) => n + d.laws.length, 0);
  main.innerHTML = `
  <h1>${t("dayTitle", fmtDate(date, true))}</h1>
  <p class="lede">${t("dayLede")}</p>
  <p class="pager">${earlier ? `<a href="${href("changes/" + earlier)}">${t("prevDay")}: ${fmtDate(earlier)}</a>` : ""}
    ${later ? `<a href="${href("changes/" + later)}">${t("nextDay")}: ${fmtDate(later)}</a>` : ""}
    ${as ? `<a href="${href("changes/" + date)}">${t("dayTitle", fmtDate(date))}</a>` : ""}</p>
  ${items.length ? items.map((d) => `
    <section class="act">
      <h2>${esc(subject(d))}</h2>
      <p class="links">${d.as.map((a) => `<a href="${esc(a.eli)}">${t("onFedlex", esc(asId(a.id)))}</a>`).join(" ")}</p>
      <ul class="act-laws">${d.laws.map(([id, kind]) => {
        const e = byId.get(id);
        if (!e) return "";
        return `<li><details data-id="${id}" data-kind="${kind}" ${total <= 3 && kind === "c" ? "open" : ""}>
          <summary><span class="sr-no">${esc(numOf(e))}</span> ${richText(lawTitle(e))} <span class="tag ${kind}">${kind === "n" ? t("newLaw") : t("kind")[kind]}</span></summary>
          <div class="dl">${kind === "c" ? `<p class="loading">${t("comparing")}</p>` : ""}</div>
          <p class="links"><a href="${lawHref(e, null, date)}">${t("readVersion")}</a>${kind === "c" ? ` <a href="${href("compare/" + id, { b: date })}">${t("compare")}</a>` : ""}</p>
        </details></li>`;
      }).join("")}</ul>
    </section>`).join("") : `<p class="empty">${t("noDay")}</p>`}`;
  const load = async (d) => {
    const box = d.querySelector(".dl");
    if (!d.open || box.dataset.done || d.dataset.kind !== "c") return;
    box.dataset.done = "1";
    const data = await law(d.dataset.id), all = data.versions;
    const e = { ...byId.get(d.dataset.id), p: data.p || byId.get(d.dataset.id).p };
    const vb = all.find((x) => x.date === date && !x.repealed), va = vb && previousOf(all, vb);
    // the reader's language, else the first one with both texts
    for (const lang of [state.lang, ...LANGS.filter((l) => l !== state.lang)]) {
      if (!va || !vb || !e.p[lang]) continue;
      const [a, b] = await Promise.all([text(lang, commitFor(all, va, lang), e.p[lang]), text(lang, commitFor(all, vb, lang), e.p[lang])]);
      if (a == null || b == null) continue;
      const r = renderDiff(a, b);
      const note = lang !== state.lang ? ` <span class="pill warn">${t("noText", langName(state.lang), langName(lang))}</span>` : "";
      box.setAttribute("lang", lang);
      box.innerHTML = `<p class="summary">${r.changed ? t("summary", r.changed, r.hunks) : t("identical")}${note}</p>${r.html}`;
      return;
    }
    box.innerHTML = `<p class="empty">${t("noTextCompare", langName(state.lang))}</p>`;
  };
  main.querySelectorAll("details[data-id]").forEach((d) => { d.addEventListener("toggle", () => load(d)); load(d); });
}

function feedLinks(config) {
  const lang = state.lang;
  const f = (name) => absolute(`data/feeds/${lang}/${name}`);
  return `<div class="follow"><h2>${t("follow")}</h2>
    <p><a href="${f("all.xml")}">${t("feedAll")}</a> <a href="${f("upcoming.xml")}">${t("feedUp")}</a></p>
    <p>${t("feedAreas")}: ${["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"].map((a) => `<a href="${f(`area-${a}.xml`)}">${t("sr")} ${a}</a>`).join(" ")}</p></div>`;
}

async function viewNew() {
  setTitle(t("newTitle"));
  const [idx, tr, config] = await Promise.all([index().then((x) => withPaths(x)), tree(), json("data/config.json")]);
  const now = today(), since = addDays(now, -30);
  const years = [...new Set([now.slice(0, 4), since.slice(0, 4)])];
  // data from before the change lists existed: say so rather than "nothing new"
  if (!config.years) {
    main.innerHTML = `<h1>${t("newTitle")}</h1><p class="lede">${t("newLede")}</p><p class="empty">${t("dataPending")}</p>`;
    return;
  }
  const lists = await Promise.all(years.map(changesOf));
  const items = lists.flat().filter((d) => d.date > since && d.date <= now);
  const byId = new Map(idx.map((e) => [e.id, e]));
  const areas = new Map();
  for (const d of items) {
    for (const [id, kind] of d.laws) {
      const e = byId.get(id);
      if (!e) continue;
      const top = (e.p[state.lang] || e.p.de || "").split("/")[0].split(" ")[0] || areaOf(e);
      if (!areas.has(top)) areas.set(top, new Map());
      const m = areas.get(top);
      if (!m.has(d)) m.set(d, []);
      m.get(d).push([e, kind]);
    }
  }
  const order = [...areas.keys()].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  main.innerHTML = `
  <h1>${t("newTitle")}</h1>
  <p class="lede">${t("newLede")}</p>
  ${order.length ? order.map((top) => `
    <section class="group">
      <h2><span class="num">${esc(top)}</span> ${richText(pick(tr[top]) || t("other"))}</h2>
      <ul class="changes">${[...areas.get(top)].sort((a, b) => b[0].date.localeCompare(a[0].date)).map(([d, laws]) => `
        <li>
          <div class="d">${fmtDate(d.date)}</div>
          <div>
            <h3><a href="${href("changes/" + d.date, { as: d.as[0] && d.as[0].id })}">${esc(subject(d))}</a></h3>
            <ul class="inline-laws">${laws.slice(0, 6).map(([e, kind]) => `<li><a href="${lawHref(e, null, d.date)}">${esc(numOf(e))} ${richText(abbr(e) || lawTitle(e))}</a>${kind === "n" ? ` <span class="tag n">${t("newLaw")}</span>` : kind === "r" ? ` <span class="tag r">${t("kind").r}</span>` : ""}</li>`).join("")}
              ${laws.length > 6 ? `<li>${t("lawsOther", laws.length - 6)}</li>` : ""}</ul>
          </div>
        </li>`).join("")}</ul>
    </section>`).join("") : `<p class="empty">${t("noNew")}</p>`}
  ${feedLinks(config)}`;
}

async function viewUpcoming() {
  setTitle(t("upTitle"));
  const [up, idx, config] = await Promise.all([upcoming(), index(), json("data/config.json")]);
  const byId = new Map(idx.map((e) => [e.id, e]));
  main.innerHTML = `
  <h1>${t("upTitle")}</h1>
  <p class="lede">${t("upLede")}</p>
  ${up.length ? `<ul class="changes">${up.map((u) => `
    <li>
      <div class="d">${fmtDate(u.date)}<small>${daysUntil(u.date)}</small></div>
      <div>
        <h2>${esc(subject(u))}</h2>
        <div class="links">
          ${u.laws.map((l) => byId.get(l)).filter(Boolean).map((e) => `<a href="${e.from > today() ? lawHref(e, null, u.date) : href("compare/" + e.id, { b: u.date })}">${t("whatChanges", `${esc(refOf(e))} ${richText(abbr(e) || lawTitle(e))}`)}</a>`).join("")}
          ${u.as.map((a) => `<a href="${esc(a.eli)}">${t("onFedlex", esc(asId(a.id)))}</a>`).join("")}
          <a href="https://github.com/${esc(config.repo)}/pulls?q=${encodeURIComponent("is:pr head:" + u.branch)}">${t("pr")}</a>
        </div>
      </div>
    </li>`).join("")}</ul>` : `<p class="empty">${t("noUpcoming")}</p>`}
  ${feedLinks(config)}`;
}

function daysUntil(d) {
  const n = Math.round((Date.parse(d) - Date.parse(today())) / 864e5);
  return n <= 0 ? t("today") : n === 1 ? t("tomorrow") : t("inDays", n);
}

function viewGuide() {
  setTitle(t("guideTitle"));
  const sections = t("guide", t("ex"));
  main.innerHTML = `
  <div class="guide">
    <nav aria-label="${t("guideAria")}"><ol>${sections.map(([id, title]) => `<li><a href="#" data-to="${id}">${title}</a></li>`).join("")}</ol></nav>
    <article>${sections.map(([id, title, body]) => `
      <h2 id="${id}">${title}</h2>${body}`).join("")}
    </article>
  </div>`;
  main.querySelectorAll("[data-to]").forEach((a) => a.addEventListener("click", (e) => {
    e.preventDefault();
    document.getElementById(a.dataset.to).scrollIntoView({ block: "start" });
  }));
}

// views: numbers, years, bodies, votes, parliament, status -------------------------

// Romansh has no number format in browsers (it falls back to 4,792); thousands
// are grouped from 1'000 on in every language
const numLocale = () => (t("locale") === "rm-CH" ? "de-CH" : t("locale"));
const fmtNum = (n) => Number(n).toLocaleString(numLocale(), { useGrouping: "always" });
const FORMAT_NAMES = { xml: "XML", doc: "Word", docx: "Word", "pdf-a": "PDF", pdf: "PDF", lexwork: "LexWork", "?": "–" };
const CURIA_LANGS = ["de", "fr", "it"];
// Curia Vista 21.482 is business 20210482 on parlament.ch
function curiaHref(nr) {
  const m = String(nr).match(/^(\d{2})\.(\d{1,4})$/);
  if (!m) return null;
  const year = (+m[1] > 40 ? 1900 : 2000) + +m[1];
  const lang = CURIA_LANGS.includes(state.lang) ? state.lang : "de";
  return `https://www.parlament.ch/${lang}/ratsbetrieb/suche-curia-vista/geschaeft?AffairId=${year}${m[2].padStart(4, "0")}`;
}

// one tooltip for every chart, on hover and on keyboard focus
function tooltip() {
  let tip = $("#chart-tip");
  if (!tip) {
    tip = document.createElement("div");
    tip.id = "chart-tip";
    tip.setAttribute("role", "status");
    document.body.append(tip);
  }
  return tip;
}
function bindTips(root) {
  const tip = tooltip();
  const show = (el, x, y) => {
    tip.textContent = el.dataset.tip;
    tip.style.left = `${Math.min(x + 12, window.innerWidth - tip.offsetWidth - 8)}px`;
    tip.style.top = `${y - tip.offsetHeight - 10}px`;
    tip.classList.add("on");
  };
  root.addEventListener("pointermove", (e) => {
    const el = e.target.closest("[data-tip]");
    if (el) show(el, e.clientX, e.clientY); else tip.classList.remove("on");
  });
  root.addEventListener("pointerleave", () => tip.classList.remove("on"));
  root.addEventListener("focusin", (e) => {
    const el = e.target.closest("[data-tip]") || (e.target.matches("svg a") ? e.target.querySelector("[data-tip]") : null);
    if (!el) return;
    const r = el.getBoundingClientRect();
    show(el, r.left + r.width / 2, r.top);
  });
  root.addEventListener("focusout", () => tip.classList.remove("on"));
  // one tab stop per chart, the arrow keys move between its bars and points
  const marks = (svg) => [...svg.querySelectorAll("a, [tabindex]")].filter((el) => !el.closest(".brush"));
  const rove = () => root.querySelectorAll("svg").forEach((svg) => {
    const all = marks(svg);
    if (all.length < 2 || svg.dataset.rove === String(all.length)) return;
    svg.dataset.rove = String(all.length);
    all.forEach((el, k) => el.setAttribute("tabindex", k === all.length - 1 ? "0" : "-1"));
  });
  rove();
  new MutationObserver(rove).observe(root, { childList: true, subtree: true });
  root.addEventListener("keydown", (e) => {
    const svg = e.target.closest && e.target.closest("svg");
    if (!svg || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const all = marks(svg);
    const k = all.indexOf(e.target.closest("a, [tabindex]"));
    if (k < 0) return;
    const to = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : Math.max(0, Math.min(all.length - 1, k + (e.key === "ArrowLeft" ? -1 : 1)));
    e.preventDefault();
    all[k].setAttribute("tabindex", "-1");
    all[to].setAttribute("tabindex", "0");
    all[to].focus();
  });
}

// charts grow and numbers count up once they scroll into view
function animateIn(root) {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const count = (el) => {
    const end = +el.dataset.count;
    if (still) { el.textContent = fmtNum(end); return; }
    const start = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - start) / 1100);
      el.textContent = fmtNum(Math.round(end * (1 - Math.pow(1 - k, 3))));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  const io = "IntersectionObserver" in window ? new IntersectionObserver((items) => {
    for (const it of items) {
      if (!it.isIntersecting) continue;
      io.unobserve(it.target);
      it.target.classList.add("in");
      it.target.querySelectorAll("[data-count]").forEach(count);
    }
  }, { threshold: 0.2 }) : null;
  root.querySelectorAll(".anim").forEach((el) => {
    if (io && !still) io.observe(el);
    else { el.classList.add("in"); el.querySelectorAll("[data-count]").forEach(count); }
  });
  state.cleanup = () => io && io.disconnect();
}

// axis labels at round values: every year ending in 0 or 5, or every nth point,
// as many as fit the width
function labelEvery(points, w = CHART.w) {
  const most = Math.max(3, Math.min(12, Math.floor((w - CHART.pad) / 64)));
  const every = [1, 2, 5, 10, 20, 25, 50, 100].find((e) => points.length / e <= most) || 200;
  const years = points.every((p) => /^\d+$/.test(p.label));
  return (p, k) => (years ? +p.label % every === 0 : k % every === 0);
}
// three or four round values up to the top of the scale
function ticks(max) {
  const raw = max / 3, p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p;
  const step = Math.max(max >= 3 ? 1 : 0, (m <= 1.5 ? 1 : m <= 3 ? 2 : m <= 7 ? 5 : 10) * p);
  const out = [];
  for (let v = step; v <= max + 1e-9; v += step) out.push(+v.toPrecision(6));
  return out;
}
const gridLines = (max, y, w, pad) => {
  return ticks(max)
    .map((v) => `<line class="grid" x1="${pad}" x2="${w}" y1="${y(v)}" y2="${y(v)}"></line><text class="axis" x="0" y="${y(v) + 4}">${fmtNum(v)}</text>`).join("");
};
// charts are drawn at the size they are shown (see bindZoom), so text is never
// stretched; these are the sizes before the first measure
const CHART = { w: 1000, pad: 44 };
const chartW = (opts) => (opts && opts.narrow ? 420 : CHART.w);
// each column has an equal slot across the whole width; few columns stay
// narrow in the middle of their slot
function colGeom(n, w = CHART.w) {
  const { pad } = CHART;
  const step = (w - pad) / n, bw = Math.max(1, Math.min(step - 2, 90));
  return { step, bw, off: (step - bw) / 2 };
}
const lineX = (k, n, w = CHART.w) => CHART.pad + (k / Math.max(1, n - 1)) * (w - CHART.pad - 4);

// columns over time; one series, so the title names it and no legend is needed.
// Each column is a link over the full height, so a short bar is as easy to hit as a tall one.
function columns(points, { tip, href: link, max: top, narrow, compact, w: width, h: height } = {}) {
  const { pad } = CHART, w = width || chartW({ narrow }), h = height || (compact ? 150 : 240);
  const max = top || Math.max(1, ...points.map((p) => p.value));
  const { step, bw, off } = colGeom(points.length, w);
  const y = (v) => h - 20 - (v / max) * (h - 40);
  const label = labelEvery(points, w);
  return `<svg class="cols" viewBox="0 0 ${w} ${h}" style="height:${h}px" role="img">
    ${gridLines(max, y, w, pad)}
    ${points.map((p, k) => {
      const x = pad + off + k * step, top = y(p.value);
      const col = `<g class="col" data-tip="${esc(tip ? tip(p) : `${p.label}: ${fmtNum(p.value)}`)}" ${link ? "" : `tabindex="0"`}>
        <rect class="bar" x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, h - 20 - top).toFixed(1)}" rx="${Math.min(2, bw / 2)}" style="--d:${(k / points.length).toFixed(3)}s"></rect>
        <rect class="hit" x="${(pad + k * step).toFixed(1)}" y="0" width="${step.toFixed(1)}" height="${h - 20}"></rect></g>`;
      return (link ? `<a href="${link(p)}" aria-label="${esc(tip ? tip(p) : `${p.label}: ${fmtNum(p.value)}`)}">${col}</a>` : col)
        + (label(p, k) ? `<text class="axis" x="${x + bw / 2}" y="${h - 4}" text-anchor="middle">${esc(p.label)}</text>` : "");
    }).join("")}
    <line class="base" x1="${pad}" x2="${w}" y1="${h - 20}" y2="${h - 20}"></line>
  </svg>`;
}

// a line that draws itself from left to right; every point is a link
function lineChart(points, { tip, href: link, w: width, h: height } = {}) {
  const { pad } = CHART, w = width || CHART.w, h = height || 220, n = points.length;
  const max = Math.max(1, ...points.map((p) => p.value));
  const x = (k) => lineX(k, n, w);
  const y = (v) => h - 20 - (v / max) * (h - 40);
  const d = points.map((p, k) => `${k ? "L" : "M"}${x(k).toFixed(1)} ${y(p.value).toFixed(1)}`).join("");
  // a stretch that touches an estimate (p.est) is drawn dashed, the rest solid
  const part = (est) => points.map((p, k) => (k && (!!(p.est || points[k - 1].est) === est)
    ? `M${x(k - 1).toFixed(1)} ${y(points[k - 1].value).toFixed(1)}L${x(k).toFixed(1)} ${y(p.value).toFixed(1)}` : "")).join("");
  const guessed = points.some((p) => p.est);
  const label = labelEvery(points, w);
  const slot = (w - pad) / Math.max(1, n);
  return `<svg class="line" viewBox="0 0 ${w} ${h}" style="height:${h}px" role="img">
    ${gridLines(max, y, w, pad)}
    <path class="area" d="${d}L${x(n - 1)} ${h - 20}L${pad} ${h - 20}Z"></path>
    <path class="stroke" d="${guessed ? part(false) : d}" pathLength="1"></path>
    ${guessed ? `<path class="est" d="${part(true)}"></path>` : ""}
    ${points.map((p, k) => {
      const text = tip ? tip(p) : `${p.label}: ${fmtNum(p.value)}`;
      const hit = `<rect class="hit" x="${(x(k) - slot / 2).toFixed(1)}" y="0" width="${slot.toFixed(1)}" height="${h - 20}" data-tip="${esc(text)}" ${link ? "" : `tabindex="0"`}></rect>`;
      return link ? `<a href="${link(p)}" aria-label="${esc(text)}">${hit}</a>` : hit;
    }).join("")}
    ${points.map((p, k) => (label(p, k) ? `<text class="axis" x="${x(k)}" y="${h - 4}" text-anchor="middle">${esc(p.label)}</text>` : "")).join("")}
    <line class="base" x1="${pad}" x2="${w}" y1="${h - 20}" y2="${h - 20}"></line>
  </svg>`;
}

// several series on one scale (the comparison): a line each, its colour fixed
// to the series, a legend above and the name at the end of each line, so
// colour is never the only cue; hovering a year shows every value
function multiLine(points, { series, tip, w: width, h: height } = {}) {
  const { pad } = CHART, w = width || CHART.w, h = height || 260, n = points.length, right = 96;
  const max = Math.max(1, ...points.flatMap((p) => p.values.filter((v) => v != null)));
  const x = (k) => pad + (k / Math.max(1, n - 1)) * (w - pad - right);
  const y = (v) => h - 20 - (v / max) * (h - 40);
  const label = labelEvery(points, w - right);
  const slot = (w - pad - right) / Math.max(1, n);
  // end labels: at each line's last value, pushed apart so they never overlap
  const ends = series.map((sr, i) => {
    const k = points.map((p) => p.values[i]).findLastIndex((v) => v != null);
    return { i, y: k < 0 ? h - 20 : y(points[k].values[i]), x: k < 0 ? pad : x(k) };
  }).sort((a, b) => a.y - b.y);
  for (let j = 1; j < ends.length; j++) ends[j].y = Math.max(ends[j].y, ends[j - 1].y + 14);
  return `<svg class="multi" viewBox="0 0 ${w} ${h}" style="height:${h}px" role="img">
    ${gridLines(max, y, w - right, pad)}
    ${series.map((sr, i) => {
      let d = "", on = false;
      points.forEach((p, k) => {
        const v = p.values[i];
        if (v == null) { on = false; return; }
        d += `${on ? "L" : "M"}${x(k).toFixed(1)} ${y(v).toFixed(1)}`;
        on = true;
      });
      return `<path class="series s${sr.slot}" d="${d}" pathLength="1"></path>`;
    }).join("")}
    ${ends.map((e) => `<circle class="dot s${series[e.i].slot}" cx="${e.x.toFixed(1)}" cy="${y(points[points.map((p) => p.values[e.i]).findLastIndex((v) => v != null)]?.values[e.i] ?? 0).toFixed(1)}" r="4"></circle>
      <text class="end" x="${(e.x + 8).toFixed(1)}" y="${(e.y + 4).toFixed(1)}">${esc(series[e.i].short || series[e.i].name)}</text>`).join("")}
    ${points.map((p, k) => `<rect class="hit" x="${(x(k) - slot / 2).toFixed(1)}" y="0" width="${slot.toFixed(1)}" height="${h - 20}" tabindex="0"
      data-tip="${esc(tip ? tip(p) : `${p.label}: ${series.map((sr, i) => `${sr.name} ${p.values[i] == null ? "–" : fmtNum(p.values[i])}`).join(", ")}`)}"></rect>`).join("")}
    ${points.map((p, k) => (label(p, k) ? `<text class="axis" x="${x(k)}" y="${h - 4}" text-anchor="middle">${esc(p.label)}</text>` : "")).join("")}
    <line class="base" x1="${pad}" x2="${w - right}" y1="${h - 20}" y2="${h - 20}"></line>
  </svg>`;
}

// two measures that pull in opposite directions (came / went, added / removed):
// one column up and one down from the same baseline, so they share one axis
function mirror(points, { tip, href: link, legend, w: width, h: height } = {}) {
  const { pad } = CHART, w = width || CHART.w, h = height || 280, mid = h / 2 - 8;
  const max = Math.max(1, ...points.map((p) => Math.max(p.value, p.down)));
  const { step, bw, off } = colGeom(points.length, w);
  const sy = (v) => (v / max) * (mid - 12);
  const label = labelEvery(points, w);
  return `${legend ? `<p class="legend"><span><i class="sw up"></i>${legend[0]}</span><span><i class="sw down"></i>${legend[1]}</span></p>` : ""}
  <svg class="cols mirror" viewBox="0 0 ${w} ${h}" style="height:${h}px" role="img">
    ${ticks(max).map((v) => `<line class="grid" x1="${pad}" x2="${w}" y1="${mid - sy(v)}" y2="${mid - sy(v)}"></line><text class="axis" x="0" y="${mid - sy(v) + 4}">${fmtNum(v)}</text>
      <line class="grid" x1="${pad}" x2="${w}" y1="${mid + sy(v)}" y2="${mid + sy(v)}"></line><text class="axis" x="0" y="${mid + sy(v) + 4}">${fmtNum(v)}</text>`).join("")}
    ${points.map((p, k) => {
      const x = pad + off + k * step, text = tip ? tip(p) : `${p.label}: ${fmtNum(p.value)} / ${fmtNum(p.down)}`;
      const col = `<g class="col" data-tip="${esc(text)}" ${link ? "" : `tabindex="0"`}>
        <rect class="bar" x="${x.toFixed(1)}" y="${(mid - sy(p.value)).toFixed(1)}" width="${bw.toFixed(1)}" height="${sy(p.value).toFixed(1)}" style="--d:${(k / points.length).toFixed(3)}s"></rect>
        <rect class="bar down" x="${x.toFixed(1)}" y="${mid.toFixed(1)}" width="${bw.toFixed(1)}" height="${sy(p.down).toFixed(1)}" style="--d:${(k / points.length).toFixed(3)}s"></rect>
        <rect class="hit" x="${(pad + k * step).toFixed(1)}" y="0" width="${step.toFixed(1)}" height="${h - 20}"></rect></g>`;
      return (link ? `<a href="${link(p)}" aria-label="${esc(text)}">${col}</a>` : col)
        + (label(p, k) ? `<text class="axis" x="${x + bw / 2}" y="${h - 4}" text-anchor="middle">${esc(p.label)}</text>` : "");
    }).join("")}
    <line class="base" x1="${pad}" x2="${w}" y1="${mid}" y2="${mid}"></line>
  </svg>`;
}

// a grid of cells, one hue from light to dark; every cell is a link
function heat({ rows, cols, cells, colEvery = 1 }) {
  const max = Math.max(1, ...cells.flat().filter(Boolean).map((c) => c.v));
  // a calendar has square cells; a grid with few columns gets flat rows instead
  return `<div class="heat ${cols.length < 20 ? "flat" : ""}" style="--cols:${cols.length}" role="table">
    <div class="heat-row heat-head" role="row"><span role="columnheader"></span>${cols.map((c, k) => `<span class="heat-col" role="columnheader">${k % colEvery === 0 ? esc(c) : ""}</span>`).join("")}</div>
    ${rows.map((r, i) => `<div class="heat-row" role="row"><span class="heat-lbl" role="rowheader">${r}</span>${cols.map((_, j) => {
      const c = cells[i][j];
      if (!c) return `<span class="cell none" role="cell"></span>`;
      // square root: one huge date (1 January) would leave every other cell pale
      const v = c.v ? Math.max(0.1, Math.sqrt(c.v / max)) : 0;
      return `<span class="cell-box" role="cell"><a class="cell" href="${c.href}" style="--v:${(v * 100).toFixed(0)}%" data-tip="${esc(c.tip)}" aria-label="${esc(c.tip)}"></a></span>`;
    }).join("")}</div>`).join("")}
  </div>`;
}

// horizontal bars with the value at the end; labels and values in ink, the bar carries the size
function hbars(rows) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return `<ol class="hbars">${rows.map((r, k) => `
    <li style="--w:${((r.value / max) * 100).toFixed(1)}%; --d:${(k * 0.04).toFixed(2)}s">
      ${r.href ? `<a class="lbl" href="${r.href}">${r.label}</a>` : `<span class="lbl">${r.label}</span>`}
      <span class="track"><span class="fill" data-tip="${esc(r.tip || `${plainText(r.label)}: ${fmtNum(r.value)}`)}"></span></span>
      <span class="val">${r.text || fmtNum(r.value)}</span>
    </li>`).join("")}</ol>`;
}

// Zoom: every chart sits in a figure with its own controls. Charts over time
// zoom to a range (drag across the plot, the From/to lists, or the buttons);
// bar lists show all their rows. Any chart can go full screen.
let charts = [];
// a series over years has every year, so the axis is even: a year without
// changes is a zero, not a gap
function everyYear(points) {
  if (points.length < 2 || !points.every((p) => /^\d{4}$/.test(p.label))) return points;
  const first = +points[0].label, last = +points[points.length - 1].label;
  if (first >= last) return points;
  const by = new Map(points.map((p) => [+p.label, p]));
  const zero = Object.fromEntries(Object.entries(points[0]).map(([k, v]) => [k, typeof v === "number" ? 0 : v]));
  const out = [];
  for (let y = first; y <= last; y++) out.push(by.get(y) || { ...zero, label: String(y) });
  return out;
}
function zoomable(kind, points, opts = {}) {
  if (kind === "cols" || kind === "mirror") points = everyYear(points);
  const c = { kind, points, opts, from: 0, to: points.length - 1, all: false };
  // opts.start: the first year shown at first, the range bar reaches the rest
  if (opts.start) c.from = Math.max(0, Math.min(points.length - 2, points.findIndex((p) => p.label >= opts.start)));
  const id = charts.push(c) - 1;
  return `<figure class="zoom" data-chart="${id}">${zoomBar(c)}<div class="zoom-plot">${drawChart(c)}</div>${brush(c)}</figure>`;
}
// a chart over many years gets a range bar under it: drag the window or its
// edges, or use the arrow keys on an edge; double click shows every year
const ranged = (c) => ["cols", "line", "mirror", "multi"].includes(c.kind) && c.points.length > 24;
function brush(c) {
  if (!ranged(c)) return "";
  const n = c.points.length, val = (p) => (c.kind === "multi" ? Math.max(0, ...p.values.filter((v) => v != null)) : p.value + (p.down || 0));
  const max = Math.max(1, ...c.points.map(val));
  const line = c.points.map((p, k) => `${((k / (n - 1)) * 100).toFixed(2)},${(28 - (val(p) / max) * 26).toFixed(1)}`).join(" ");
  const edge = (side) => `<span class="brush-h ${side}" role="slider" tabindex="0" data-side="${side}"
    aria-label="${side === "l" ? t("rangeFrom") : t("rangeTo")}" aria-valuemin="${esc(c.points[0].label)}" aria-valuemax="${esc(c.points[n - 1].label)}"></span>`;
  return `<div class="brush">
    <svg class="brush-spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><polyline points="${line}"></polyline></svg>
    <div class="brush-win" style="left:0;width:100%">${edge("l")}${edge("r")}</div>
    <p class="brush-lbl" aria-live="polite">${esc(c.points[0].label)} – ${esc(c.points[n - 1].label)}</p>
  </div>`;
}
// the same chart for several series side by side, on one scale
const multiples = (list, opts = {}) => {
  const max = opts.max || Math.max(1, ...list.flatMap((m) => m.points.map((p) => p.value)));
  return `<div class="multiples">${list.map((m) => `<div class="multiple"><h3>${m.name}</h3>
    ${zoomable("cols", m.points, { ...opts, ...m.opts, max, compact: true, narrow: true })}</div>`).join("")}</div>`;
};
function drawChart(c) {
  if (c.kind === "bars") return hbars(c.all ? c.points : c.points.slice(0, c.opts.limit || 15));
  if (c.kind === "heat") return heat(c.points);
  const pts = c.points.slice(c.from, c.to + 1), o = { ...c.opts, w: c.w, h: c.h };
  return c.kind === "line" ? lineChart(pts, o) : c.kind === "mirror" ? mirror(pts, o)
    : c.kind === "multi" ? multiLine(pts, o) : columns(pts, o);
}
function zoomBar(c) {
  const full = document.fullscreenEnabled ? `<button type="button" class="z-btn" data-z="full">${t("fullScreen")}</button>` : "";
  if (c.kind === "heat") return full ? `<div class="zoom-bar">${full}</div>` : "";
  if (c.kind === "bars") {
    const more = c.points.length > (c.opts.limit || 15)
      ? `<button type="button" class="z-btn" data-z="all" aria-pressed="false">${t("showAllN", c.points.length)}</button>` : "";
    return more || full ? `<div class="zoom-bar">${more}${full}</div>` : "";
  }
  return "";
}
function bindZoom(root) {
  root.querySelectorAll("figure.zoom").forEach((fig) => {
    const c = charts[+fig.dataset.chart];
    const plot = fig.querySelector(".zoom-plot");
    const last = c.points.length - 1;
    const win = fig.querySelector(".brush-win");
    const redraw = () => {
      plot.innerHTML = drawChart(c);
      if (!win) return;
      const span = Math.max(1, last);
      win.style.left = `${(c.from / span) * 100}%`;
      win.style.width = `${((c.to - c.from) / span) * 100}%`;
      for (const h of win.querySelectorAll(".brush-h")) {
        const p = c.points[h.dataset.side === "l" ? c.from : c.to];
        h.setAttribute("aria-valuenow", p.label);
        h.setAttribute("aria-valuetext", p.label);
      }
      fig.querySelector(".brush-lbl").textContent = `${c.points[c.from].label} – ${c.points[c.to].label}`;
    };
    const setRange = (a, b) => {
      [a, b] = [Math.max(0, Math.min(a, b)), Math.min(last, Math.max(a, b))];
      if (b - a < 1) b = Math.min(last, a + 1), a = Math.max(0, b - 1);
      c.from = a; c.to = b;
      redraw();
    };
    fig.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-z]");
      if (!b) return;
      const z = b.dataset.z;
      if (z === "all") {
        c.all = !c.all;
        b.setAttribute("aria-pressed", String(c.all));
        b.textContent = c.all ? t("showFewer") : t("showAllN", c.points.length);
        redraw();
      } else if (z === "full") {
        if (document.fullscreenElement === fig) document.exitFullscreen();
        else fig.requestFullscreen().catch(() => {});
      }
    });
    if (c.kind === "bars" || c.kind === "heat") return;
    // draw at the width the plot has (and the screen height in full screen)
    fig.fit = () => {
      const w = Math.round(plot.clientWidth);
      if (!w) return;
      c.w = w;
      c.h = document.fullscreenElement === fig ? Math.max(240, window.innerHeight - 128) : undefined;
      redraw();
    };
    fig.fit();
    if (win) {
      const bar = fig.querySelector(".brush");
      const idx = (clientX) => Math.round(((clientX - bar.getBoundingClientRect().left) / bar.clientWidth) * last);
      let grab = null;
      bar.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        const side = e.target.dataset.side;
        const k = idx(e.clientX);
        if (!side && !win.contains(e.target)) {
          // outside the window: it moves there, keeping its width
          const span = c.to - c.from, a = Math.max(0, Math.min(last - span, Math.round(k - span / 2)));
          setRange(a, a + span);
        }
        grab = { side, k, from: c.from, to: c.to };
        bar.setPointerCapture(e.pointerId);
        e.preventDefault();
      });
      bar.addEventListener("pointermove", (e) => {
        if (!grab) return;
        const k = idx(e.clientX);
        if (grab.side === "l") setRange(Math.min(k, c.to - 1), c.to);
        else if (grab.side === "r") setRange(c.from, Math.max(k, c.from + 1));
        else {
          const span = grab.to - grab.from, a = Math.max(0, Math.min(last - span, grab.from + k - grab.k));
          if (a !== c.from) setRange(a, a + span);
        }
      });
      const drop = () => { grab = null; };
      bar.addEventListener("pointerup", drop);
      bar.addEventListener("pointercancel", drop);
      bar.addEventListener("dblclick", () => setRange(0, last));
      win.addEventListener("keydown", (e) => {
        const side = e.target.dataset.side;
        if (!side) return;
        const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 }[e.key];
        const to = e.key === "Home" ? 0 : e.key === "End" ? last : null;
        if (step == null && to == null) return;
        e.preventDefault();
        if (side === "l") setRange(Math.min(to ?? c.from + step * (e.shiftKey ? 10 : 1), c.to - 1), c.to);
        else setRange(c.from, Math.max(to ?? c.to + step * (e.shiftKey ? 10 : 1), c.from + 1));
        win.querySelector(`[data-side=${side}]`).focus();
      });
    }
    // drag across the plot to zoom to that range; a plain click still follows the link
    const at = (clientX) => {
      const r = plot.querySelector("svg").getBoundingClientRect();
      const w = c.w || chartW(c.opts), sx = ((clientX - r.left) / r.width) * w, n = c.to - c.from + 1;
      let k;
      if (c.kind === "line" || c.kind === "multi") k = Math.round(((sx - CHART.pad) / (w - CHART.pad - 4)) * (n - 1));
      else k = Math.floor((sx - CHART.pad) / colGeom(n, w).step);
      return c.from + Math.max(0, Math.min(n - 1, k));
    };
    let drag = null;
    const sel = document.createElement("div");
    sel.className = "zoom-sel";
    plot.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.pointerType === "touch") return;
      drag = { x: e.clientX, k: at(e.clientX), moved: false };
    });
    plot.addEventListener("pointermove", (e) => {
      if (!drag) return;
      if (!drag.moved && Math.abs(e.clientX - drag.x) < 6) return;
      drag.moved = true;
      const r = plot.getBoundingClientRect();
      const a = Math.min(drag.x, e.clientX) - r.left, b = Math.max(drag.x, e.clientX) - r.left;
      sel.style.left = `${Math.max(0, a)}px`;
      sel.style.width = `${Math.min(r.width, b) - Math.max(0, a)}px`;
      if (!sel.isConnected) plot.append(sel);
      e.preventDefault();
    });
    const end = (e) => {
      if (!drag) return;
      const d = drag;
      drag = null;
      sel.remove();
      if (!d.moved || e.type === "pointercancel") return;
      // the drag ended on a link: it zooms instead of opening it
      fig.addEventListener("click", (ev) => { ev.preventDefault(); ev.stopPropagation(); }, { capture: true, once: true });
      setRange(d.k, at(e.clientX));
    };
    plot.addEventListener("pointerup", end);
    plot.addEventListener("pointercancel", end);
    plot.addEventListener("dragstart", (e) => e.preventDefault());
  });
}
// in full screen only the figure is shown: the tooltip moves into it, and the button says how to leave
const refit = () => document.querySelectorAll("figure.zoom").forEach((f) => f.fit && f.fit());
let refitSoon;
window.addEventListener("resize", () => { clearTimeout(refitSoon); refitSoon = setTimeout(refit, 150); });
document.addEventListener("fullscreenchange", () => {
  const fig = document.fullscreenElement;
  refit();
  (fig || document.body).append(tooltip());
  document.querySelectorAll("figure.zoom [data-z=full]").forEach((b) => {
    b.textContent = b.closest("figure") === fig ? t("exitFullScreen") : t("fullScreen");
  });
});

// every chart can also be read as a table
const asTable = (head, rows) => `<details class="as-table"><summary>${t("asTable")}</summary>
  <table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead>
  <tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></details>`;

const section = (id, title, lede, body) => `<section class="stat anim" id="${id}">
  <h2>${title}</h2>${lede ? `<p class="hint">${lede}</p>` : ""}${body}</section>`;

// federal popular votes come from Swissvotes (CC BY 4.0), which asks to be named
const VOTE_KINDS = ["mandatory", "optional", "initiative", "counter", "tiebreak"];
const swissvotesCredit = () => `<p class="credit">${t("swissvotesCredit")}</p>`;
function popularYears(obj) {
  const ys = Object.keys(obj).map(Number);
  const out = [];
  for (let y = Math.min(...ys); y <= Math.max(...ys); y++) out.push({ label: String(y), value: (obj[y] || [0, 0])[0], down: (obj[y] || [0, 0])[1] });
  return out;
}

async function viewVotes(params) {
  const all = await json("data/lists/swissvotes.json").catch(() => null);
  if (!all) return viewDayList("votes", params);
  setTitle(t("votesTitle"));
  const year = /^\d{4}$/.test(params.get("year") || "") ? params.get("year") : "";
  const decade = /^\d{4}$/.test(params.get("decade") || "") ? params.get("decade") : "";
  const kind = VOTE_KINDS.includes(params.get("kind")) ? params.get("kind") : "";
  const list = all.filter((v) => (!year || v.date.startsWith(year)) && (!decade || v.date.slice(0, 3) === decade.slice(0, 3)) && (!kind || v.k === kind));
  const title = (v) => esc(v.t[state.lang] || (state.lang === "it" ? v.t.fr : v.t.de) || v.t.de || v.t.fr || "");
  const filter = year ? t("yearOnly", year) : decade ? t("decadeOnly", decade) : kind ? t("kindOnly", t("kinds")[kind]) : "";
  const result = (v) => (v.a === null ? `<span class="pill">${t("voteComing")}</span>`
    : `<span class="pill ${v.a ? "ok" : "no"}">${v.a ? t("legAccepted") : t("legRejected")}</span>${v.y !== null ? ` <span class="yes">${t("yesShare", v.y.toLocaleString(t("locale"), { maximumFractionDigits: 1 }))}</span>` : ""}`);
  main.innerHTML = `
  <h1>${t("votesTitle")}</h1>
  <p class="lede">${t("votesAllLede")}</p>
  <p class="hint">${filter ? `${filter} ${t("votesCount", fmtNum(list.length))} <a href="${href("votes")}">${t("showAllN", all.length)}</a>` : t("votesCount", fmtNum(all.length))}</p>
  <ul class="changes votes">${list.map((v) => `
    <li>
      <div class="d">${fmtDate(v.date)}</div>
      <div>
        <h2>${title(v)}</h2>
        <p class="links">${result(v)} <span class="by">${t("kinds")[v.k] || ""}</span>
          ${(v.acts || []).map((d) => `<a href="${href("changes/" + d)}">${t("lawChangeOn", fmtDate(d, true))}</a>`).join("")}
          ${v.link ? `<a href="${esc(v.link)}">${t("onSwissvotes")}</a>` : ""}
          ${v.c ? (() => { const u = curiaHref(v.c); return u ? `<a href="${u}">${t("business")} ${esc(v.c)}</a>` : ""; })() : ""}</p>
      </div>
    </li>`).join("")}</ul>
  ${swissvotesCredit()}`;
}

// the second half of the numbers page; a section whose figures are not in
// stats.json yet (built by an older builder) is left out
function moreStats(st, bodies, tr, sized = false) {
  const out = [];
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const area = (a) => `<span class="num">${esc(a)}</span> ${a === "0" ? t("scIntl") : richText(pick(tr[a]) || a)}`;
  const inForceOn = (y) => href("laws", { date: `${y}-12-31` });
  // every year between the first and the last, so a quiet year shows as a gap, not as nothing
  const years = (obj, empty) => {
    const ys = Object.keys(obj || {}).map(Number);
    const out = [];
    for (let y = Math.min(...ys); ys.length && y <= Math.max(...ys); y++) out.push([String(y), obj[y] ?? empty(out)]);
    return out;
  };
  const shortMonth = (ym) => new Date(+ym.slice(0, 4), +ym.slice(5, 7) - 1, 1).toLocaleString(t("locale"), { month: "short", year: "numeric" });
  if (st.born) {
    const pts = years(st.born, () => [0, 0]).map(([y, [n, g]]) => ({ label: y, value: n, down: g }));
    out.push(section("born", t("secBorn"), t("secBornLede"),
      zoomable("mirror", pts, { tip: (p) => t("tipBorn", p.label, fmtNum(p.value), fmtNum(p.down)), href: (p) => inForceOn(p.label), legend: [t("legNew"), t("legGone")] })
      + asTable([t("year"), t("legNew"), t("legGone")], pts.map((p) => [p.label, fmtNum(p.value), fmtNum(p.down)]))));
  }
  if (st.intl_born) {
    const series = (k, scope) => ({ name: k ? t("scIntl") : t("scCh"), points: years(st.intl_born, () => [0, 0]).map(([y, v]) => ({ label: y, value: v[k] })),
      opts: { tip: (p) => t("tipNew", p.label, fmtNum(p.value)), href: () => href("laws", { scope }) } });
    out.push(section("intl", t("secIntl"), t("secIntlLede"), multiples([series(0, "ch"), series(1, "intl")])));
  }
  if (st.weekdays) {
    const pts = st.weekdays.map((v, k) => ({ label: new Date(2001, 0, 1 + k).toLocaleString(t("locale"), { weekday: "short" }), value: v, w: k }));
    out.push(section("weekdays", t("secWeekdays"), t("secWeekdaysLede"),
      zoomable("cols", pts, { tip: (p) => t("tipActs", weekdayName(p.w), fmtNum(p.value)), href: (p) => href("days/w" + p.w) })
      + asTable([t("weekday"), t("colActs")], pts.map((p) => [weekdayName(p.w), fmtNum(p.value)]))));
  }
  if (st.calendar) {
    const months = t("monthNames");
    const cells = st.calendar.map((row, m) => row.map((v, d) => {
      const day = new Date(2000, m, d + 1);
      if (day.getMonth() !== m) return null;
      const md = `${String(m + 1).padStart(2, "0")}${String(d + 1).padStart(2, "0")}`;
      return { v, tip: t("tipActs", day.toLocaleString(t("locale"), { day: "numeric", month: "long" }), fmtNum(v)), href: href("days/c" + md) };
    }));
    out.push(section("calendar", t("secCalendar"), t("secCalendarLede"),
      zoomable("heat", { rows: months.map(esc), cols: Array.from({ length: 31 }, (_, k) => (k === 0 || (k + 1) % 5 === 0 ? String(k + 1) : "")), cells })));
  }
  if (st.coming && Object.keys(st.coming).length) {
    const keys = Object.keys(st.coming).sort();
    const pts = [];
    for (let d = new Date(+keys[0].slice(0, 4), +keys[0].slice(5, 7) - 1, 1), end = keys[keys.length - 1]; ; d.setMonth(d.getMonth() + 1)) {
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      if (ym > end) break;
      pts.push({ label: shortMonth(ym), value: st.coming[ym] || 0 });
    }
    out.push(section("coming", t("secComing"), t("secComingLede"),
      zoomable("cols", pts, { tip: (p) => t("tipActs", p.label, fmtNum(p.value)), href: () => href("upcoming") })));
  }
  if (st.coverage) {
    const series = (k, lang) => ({ name: langName(lang), points: Object.entries(st.coverage).map(([d, v]) => ({ label: d + "s", value: pct(v[k], v[0]), n: v[0] })),
      opts: { tip: (p) => t("tipShare", p.label, p.value, fmtNum(p.n)), href: () => href("laws", { has: lang }) } });
    out.push(section("coverage", t("secCoverage"), t("secCoverageLede"), multiples([series(1, "rm"), series(2, "en")], { max: 100 })));
  }
  if (st.area_versions) {
    out.push(section("area-versions", t("secAreaVersions"), t("secAreaVersionsLede"),
      zoomable("bars", Object.entries(st.area_versions).sort((a, b) => b[1] - a[1]).map(([a, v]) => ({ label: area(a), value: v,
        text: v.toLocaleString(t("locale"), { minimumFractionDigits: 1 }), href: href("laws", { view: "tree", open: a }) })))));
  }
  if (st.lead) {
    const pts = st.lead.map((v, k) => ({ label: LEAD[k], value: v, k }));
    out.push(section("lead", t("secLead"), t("secLeadLede"),
      zoomable("cols", pts, { tip: (p) => t("tipLead", p.label, fmtNum(p.value)), href: (p) => href("days/l" + p.k) })
      + asTable([t("daysUnit"), t("colActs")], pts.map((p) => [p.label, fmtNum(p.value)]))));
  }
  if (st.lifespan) {
    const pts = st.lifespan.map((v, k) => ({ label: LIFE[k], value: v, k }));
    out.push(section("lifespan", t("secLife"), t("secLifeLede"),
      zoomable("cols", pts, { tip: (p) => t("tipLife", p.label, fmtNum(p.value)), href: (p) => href("days/life" + p.k) })
      + asTable([t("yearsUnit"), t("colLaws")], pts.map((p) => [p.label, fmtNum(p.value)]))));
  }
  if (st.curia_years) {
    const pts = years(st.curia_years, () => 0).map(([y, v]) => ({ label: y, value: v }));
    out.push(section("curia", t("secCuria"), t("secCuriaLede"),
      zoomable("cols", pts, { tip: (p) => t("tipActs", p.label, fmtNum(p.value)), href: (p) => href("parliament", { year: p.label }) })));
  }
  if (st.area_decades) {
    const decades = [...new Set(Object.values(st.area_decades).flatMap((c) => Object.keys(c)))].sort();
    const rows = Object.keys(st.area_decades);
    out.push(section("area-decades", t("secAreaDecades"), t("secAreaDecadesLede"),
      zoomable("heat", { rows: rows.map(area), cols: decades.map((d) => d + "s"),
        cells: rows.map((a) => decades.map((d) => ({ v: st.area_decades[a][d] || 0, tip: t("tipActs", `${a === "0" ? t("scIntl") : plainText(pick(tr[a]) || a)}, ${d}s`, fmtNum(st.area_decades[a][d] || 0)), href: href("laws", { view: "tree", open: a }) }))) })));
  }
  if (bodies && bodies.length) {
    const top = bodies.slice(0, 6);
    const decades = [...new Set(top.flatMap((b) => Object.keys(b.decades)))].sort();
    out.push(section("bodies-time", t("secBodiesTime"), t("secBodiesTimeLede"),
      multiples(top.map((b) => ({ name: esc(b.names[state.lang] || b.name), points: decades.map((d) => ({ label: d + "s", value: b.decades[d] || 0 })),
        opts: { tip: (p) => t("tipActs", p.label, fmtNum(p.value)), href: () => href("bodies") + "#b-" + slugify(b.name) } })))));
  }
  if (st.churn && Object.keys(st.churn).length) {
    const pts = years(st.churn, () => [0, 0]).map(([y, [a, r]]) => ({ label: y, value: a, down: r }));
    out.push(section("churn", t("secChurn"), t("secChurnLede"),
      zoomable("mirror", pts, { tip: (p) => t("tipChurn", p.label, fmtNum(p.value), fmtNum(p.down)), href: (p) => href("year/" + p.label, { k: "CH" }), legend: [t("legAdded"), t("legRemoved")] })
      + asTable([t("year"), t("legAdded"), t("legRemoved")], pts.map((p) => [p.label, fmtNum(p.value), fmtNum(p.down)]))));
  }
  if (!sized && st.size && Object.keys(st.size).length) {
    const pts = years(st.size, (out) => (out.length ? out[out.length - 1][1] : 0)).map(([y, v]) => ({ label: y, value: v }));
    out.push(section("size", t("secSize"), t("secSizeLede"),
      zoomable("line", pts, { tip: (p) => t("tipSize", p.label, fmtNum(p.value)), href: (p) => inForceOn(p.label) })
      + asTable([t("year"), t("linesUnit")], pts.filter((p, k) => k % 5 === 0 || k === pts.length - 1).map((p) => [p.label, fmtNum(p.value)]))));
  }
  return out.join("");
}

// the numbers page has a scope: federal law (stats.json, with everything Fedlex
// tells), all cantons or one canton (stats/<scope>.json, the figures every
// scope shares); the comparison sets several scopes, or kinds of act, side by side
// "canton de Genève", "canton du Valais", "Cantone dei Grigioni": French and
// Italian put the canton's name after a preposition that depends on it
const CANTON_PREP = {
  fr: { UR: "d’", OW: "d’", AR: "d’", AI: "d’", AG: "d’", GR: "des ", TI: "du ", VS: "du ", JU: "du " },
  it: { GR: "dei ", TI: "", VS: "del ", JU: "del " },
};
const cantonPhrase = (cs, k) => {
  const name = pick((cs[k] || {}).names) || k;
  if (state.lang === "fr") return `canton ${(CANTON_PREP.fr[k] ?? "de ")}${name}`;
  if (state.lang === "it") return `Cantone ${(CANTON_PREP.it[k] ?? "di ")}${name}`;
  return name;
};
const scopeName = (cs, k) => (k === "CH" ? t("scopeCH") : k === "K" ? t("scopeK") : pick((cs[k] || {}).names) || k);
const KIND_ORDER = ["constitution", "law", "ordinance", "decree", "treaty", "other"];

async function viewStats(params = new URLSearchParams()) {
  charts = [];
  const want = (params.get("k") || "").toUpperCase();
  const scope = want === "K" || CANTONS.includes(want) ? want : "CH";
  const [cs, idx, tr] = await Promise.all([cantons(), index(), tree()]).catch(() => [{}, [], {}]);
  const sx = await json(`data/stats/${scope}.json`).catch(() => null);
  const name = scopeName(cs, scope);
  const title = scope === "CH" ? t("statsTitle") : scope === "K" ? t("statsTitleK") : t("statsTitleCanton", name);
  setTitle(title);
  if (scope !== "CH") juris(scope === "K" ? "" : scope);
  const byId = new Map(idx.map((e) => [e.id, e]));
  const lawName = (id) => { const e = byId.get(id); return e ? `${esc(numOf(e))} ${richText(abbr(e) || lawTitle(e))}` : esc(id); };
  const picker = `<p class="scope-pick"><label for="st-scope">${t("scopeLabel")}</label>
    <select id="st-scope">${["CH", "K", ...CANTONS].map((k) => `<option value="${k}" ${k === scope ? "selected" : ""}>${k === "CH" || k === "K" ? "" : `${k} `}${esc(scopeName(cs, k))}</option>`).join("")}</select></p>`;
  const ch = scope === "CH" ? sx : await json("data/stats/CH.json").catch(() => null);
  const text = textFigures(sx) + textSections(sx, scope, cs, ch, tr, lawName);
  let body;
  if (scope === "CH") {
    const [st, bodies] = await Promise.all([json("data/stats.json"), json("data/bodies.json")]).catch(() => []);
    if (!st) { main.innerHTML = `<h1>${title}</h1><p class="empty">${t("dataPending")}</p>`; return; }
    body = federalStats(st, bodies, tr, sx, lawName, text);
  } else {
    if (!sx) { main.innerHTML = `<h1>${title}</h1>${picker}<p class="empty">${t("dataPending")}</p>`; bindScope(); return; }
    body = scopeStats(sx, scope, name, tr, lawName, text);
  }
  main.innerHTML = `<h1>${title}</h1>
  <p class="lede">${scope === "CH" ? t("statsLede") : scope === "K" ? t("statsLedeK") : t("statsLedeCanton", esc(cantonPhrase(cs, scope)))}</p>
  ${picker}${body}`;
  bindScope();
  bindUnits(main);
  bindTips(main);
  bindZoom(main);
  animateIn(main);
  bindCompare($("#compare"), scope, cs, sx);
  const target = currentHash().split("#")[2];
  if (target && document.getElementById(target)) document.getElementById(target).scrollIntoView({ block: "start" });
  function bindScope() {
    $("#st-scope").addEventListener("change", (e) => visit(href("stats", e.target.value === "CH" ? {} : { k: e.target.value })));
  }
}

// figures and charts of federal law
function federalStats(st, bodies, tr, sx, lawName, text = "") {
  const years = Object.entries(st.years).map(([y, v]) => ({ label: y, value: v[1], acts: v[0] }));
  const inForce = Object.entries(st.in_force).map(([y, v]) => ({ label: y, value: v }));
  const versions = years.reduce((n, y) => n + y.value, 0);
  const months = t("monthNames");
  const firsts = Math.round((st.first_of_month / Math.max(1, st.acts)) * 100);
  const jan1 = Math.round((st.new_year / Math.max(1, st.acts)) * 100);
  const figures = [
    [st.laws_in_force, t("figLaws")], [versions, t("figVersions")], [st.acts, t("figActs")],
    [st.votes, t("figVotes")], [st.bodies, t("figBodies")], [String(st.first).slice(0, 4), t("figSince"), true],
  ];
  return `
  ${figuresHtml(figures)}
  ${section("per-year", t("secYears"), t("secYearsLede"),
    zoomable("cols", years, { tip: (p) => t("tipYear", p.label, p.value, p.acts), href: (p) => href("year/" + p.label, { k: "CH" }) })
    + asTable([t("year"), t("colLaws"), t("colActs")], years.map((p) => [`<a href="${href("year/" + p.label, { k: "CH" })}">${p.label}</a>`, fmtNum(p.value), fmtNum(p.acts)]))
    + `<p class="more-links"><a href="${href("versions")}">${t("versionsTitle")}</a></p>`)}
  ${section("in-force", t("secInForce"), t("secInForceLede"),
    zoomable("line", inForce, { tip: (p) => t("tipInForce", p.label, fmtNum(p.value)), href: (p) => href("laws", { date: `${p.label}-12-31` }) })
    + asTable([t("year"), t("figLaws")], inForce.filter((p, k) => k % 5 === 0 || k === inForce.length - 1).map((p) => [p.label, fmtNum(p.value)])))}
  ${compareSection()}
  ${section("months", t("secMonths"), t("secMonthsLede", firsts, jan1),
    zoomable("cols", st.months.map((v, k) => ({ label: months[k], value: v, m: String(k + 1).padStart(2, "0") })), { href: (p) => href("days/m" + p.m) })
    + asTable([t("month"), t("colActs")], st.months.map((v, k) => [months[k], fmtNum(v)])))}
  <div class="pair-stats">
  ${section("laws", t("secLaws"), "", zoomable("bars", st.laws.map(([id, n]) => ({ label: lawName(id), value: n, href: href("law/" + id), tip: t("versions", n) }))))}
  ${section("articles", t("secArticles"), "", zoomable("bars", st.articles.map(([id, art, n]) => ({ label: `${t("artWord")} ${esc(art)} ${lawName(id)}`, value: n, href: href("law/" + id, { art }), tip: t("timesChanged", n) }))))}
  </div>
  ${section("bodies", t("secBodies"), t("secBodiesLede"),
    zoomable("bars", bodies.map((b) => ({ label: esc(b.names[state.lang] || b.name), value: b.acts, href: href("bodies") + "#b-" + slugify(b.name), tip: t("actsN", b.acts) })), { limit: 12 })
    + `<p class="more-links"><a href="${href("bodies")}">${t("bodiesTitle")}</a></p>`)}
  ${st.popular_votes ? section("popular", t("secPopular"), t("secPopularLede"),
    zoomable("mirror", popularYears(st.popular_votes), { tip: (p) => t("tipPopular", p.label, fmtNum(p.value), fmtNum(p.down)), href: (p) => href("votes", { year: p.label }), legend: [t("legAccepted"), t("legRejected")] })
    + zoomable("bars", VOTE_KINDS.filter((k) => st.vote_kinds[k]).map((k) => { const [a, r] = st.vote_kinds[k]; const share = Math.round((a / (a + r)) * 100);
      return { label: t("kinds")[k], value: share, text: `${share} %`, tip: t("kindShare", fmtNum(a), fmtNum(a + r)), href: href("votes", { kind: k }) }; }))
    + `<p class="hint">${t("kindsLede")}</p>${swissvotesCredit()}`) : ""}
  ${section("votes", t("secVotes"), t("secVotesLede"),
    zoomable("cols", Object.entries(st.votes_by_decade).map(([d, v]) => ({ label: d + "s", value: v, d })), { href: (p) => href("votes", { decade: p.d }) })
    + `<p class="more-links"><a href="${href("votes")}">${t("votesTitle")}</a> <a href="${href("parliament")}">${t("parlTitle")}</a></p>`)}
  <div class="pair-stats">
  ${section("areas", t("secAreas"), "", zoomable("bars", Object.entries(st.areas).map(([a, n]) => ({ label: `<span class="num">${esc(a)}</span> ${richText(pick(tr[a]) || (a === "0" ? t("scIntl") : a))}`, value: n, href: href("laws", { view: "tree", open: a }) }))))}
  ${section("languages", t("secLanguages"), t("secLanguagesLede"), zoomable("bars", Object.entries(st.languages).map(([l, n]) => ({ label: langName(l), value: n, href: href("laws", { has: l }) }))))}
  </div>
  <div class="pair-stats">
  ${sx && sx.kinds ? kindsSection(sx, {}) : ""}
  ${section("busiest", t("secBusiest"), "", zoomable("bars", st.busiest_days.map(([d, n]) => ({ label: fmtDate(d, true), value: n, href: href("changes/" + d), tip: t("lawsChanged", n) }))))}
  </div>
  ${text}
  ${moreStats(st, bodies, tr, !!(sx && sx.size && Object.keys(sx.size).length > 1))}
  <p class="more-links big"><a href="${href("status")}">${t("statusTitle")}</a> <a href="${href("cursed")}">${t("cursedTitle")}</a> <a href="${href("upcoming")}">${t("upTitle")}</a></p>`;
}

const figuresHtml = (figures) => `<div class="figures anim">${figures.map(([n, label, year]) =>
  `<p><strong ${year ? "" : `data-count="${n}"`}>${year ? n : fmtNum(n)}</strong><span>${label}</span></p>`).join("")}</div>`;
const kindsSection = (sx, filter) => section("kinds", t("secKinds"), "",
  zoomable("bars", KIND_ORDER.filter((k) => sx.kinds[k]).map((k) => ({ label: t("kindNames")[k], value: sx.kinds[k], href: href("laws", filter) }))));

// figures and charts of all cantons or one canton: the same shape for each
function scopeStats(sx, scope, name, tr, lawName, text = "") {
  const k = scope === "K" ? {} : { k: scope };
  const years = Object.entries(sx.years).map(([y, v]) => ({ label: y, value: v[1], acts: v[0] }));
  const inForce = Object.entries(sx.in_force).map(([y, v]) => ({ label: y, value: v }));
  const born = Object.entries(sx.born).map(([y, [n, g]]) => ({ label: y, value: n, down: g }));
  const months = t("monthNames");
  const firsts = Math.round((sx.first_of_month / Math.max(1, sx.acts)) * 100);
  const jan1 = Math.round((sx.new_year / Math.max(1, sx.acts)) * 100);
  const start = (pts) => ({ start: String(Math.max(+(pts[0] || { label: 0 }).label, new Date().getFullYear() - 40)) });
  const areaLabel = (a) => { const [c, n] = a.split(":"); return `<span class="num">${esc(n)}</span> ${richText(pick(tr[a]) || n)}${scope === "K" ? ` (${c})` : ""}`; };
  return `
  ${figuresHtml([[sx.laws_in_force, t("figLaws")], [sx.versions, t("figVersions")], [sx.repealed, t("figRepealed")],
    [String(sx.first || "").slice(0, 4) || "–", t("figSince"), true]])}
  ${scope === "K" ? "" : `<p class="more-links"><a href="${href("canton/" + scope)}">${t("cantonPage")}</a> <a href="${href("laws", k)}">${t("lawsTitle")}</a></p>`}
  ${section("per-year", t("secYears"), t("secYearsLedeK"),
    zoomable("cols", everyYear(years), { ...start(years), tip: (p) => t("tipYear", p.label, p.value, p.acts), href: (p) => href("year/" + p.label, { k: scope }) })
    + asTable([t("year"), t("colLaws"), t("colActs")], years.map((p) => [`<a href="${href("year/" + p.label, { k: scope })}">${p.label}</a>`, fmtNum(p.value), fmtNum(p.acts)])))}
  ${section("in-force", t("secInForce"), t("secInForceLede"),
    zoomable("line", inForce, { ...start(inForce), tip: (p) => t("tipInForce", p.label, fmtNum(p.value)), href: (p) => href("laws", { ...k, date: `${p.label}-12-31` }) })
    + asTable([t("year"), t("figLaws")], inForce.filter((p, i) => i % 5 === 0 || i === inForce.length - 1).map((p) => [p.label, fmtNum(p.value)])))}
  ${compareSection()}
  ${born.length ? section("born", t("secBorn"), "",
    zoomable("mirror", born, { ...start(born), tip: (p) => t("tipBorn", p.label, fmtNum(p.value), fmtNum(p.down)), legend: [t("legNew"), t("legGone")] })
    + asTable([t("year"), t("legNew"), t("legGone")], born.map((p) => [p.label, fmtNum(p.value), fmtNum(p.down)]))) : ""}
  ${section("months", t("secMonths"), t("secMonthsLede", firsts, jan1),
    zoomable("cols", sx.months.map((v, i) => ({ label: months[i], value: v })))
    + asTable([t("month"), t("colActs")], sx.months.map((v, i) => [months[i], fmtNum(v)])))}
  <div class="pair-stats">
  ${section("laws", t("secLaws"), "", zoomable("bars", sx.laws.map(([id, n]) => ({ label: lawName(id), value: n, href: href("law/" + id), tip: t("versions", n) }))))}
  ${kindsSection(sx, k)}
  </div>
  <div class="pair-stats">
  ${Object.keys(sx.areas).length ? section("areas", t("secAreas"), "", zoomable("bars", Object.entries(sx.areas).sort((a, b) => (scope === "K" ? b[1] - a[1] : 0))
    .map(([a, n]) => ({ label: areaLabel(a), value: n, href: href("laws", { k: a.split(":")[0], view: "tree" }) })))) : ""}
  ${section("busiest", t("secBusiest"), "", zoomable("bars", sx.busiest_days.map(([d, n]) => ({ label: fmtDate(d, true), value: n, href: href("changes/" + d), tip: t("lawsChanged", n) }))))}
  </div>
  <div class="pair-stats">
  ${section("weekdays", t("secWeekdays"), "", zoomable("cols", sx.weekdays.map((v, i) => ({ label: new Date(2001, 0, 1 + i).toLocaleString(t("locale"), { weekday: "short" }), value: v, tip: t("tipActs", weekdayName(i), fmtNum(v)) })), { narrow: true, tip: (p) => p.tip }))}
  ${section("lifespan", t("secLife"), t("secLifeLede"), zoomable("cols", sx.lifespan.map((v, i) => ({ label: LIFE[i], value: v })), { narrow: true, tip: (p) => t("tipLife", p.label, fmtNum(p.value)) }))}
  </div>
  ${Object.keys(sx.languages).length > 1 ? section("languages", t("secLanguages"), "", zoomable("bars", Object.entries(sx.languages).map(([l, n]) => ({ label: langName(l), value: n, href: href("laws", { ...k, has: l }) })))) : ""}
  ${text}`;
}

// the size of the text in force: words and lines count the same, each chart
// has its own switch; per inhabitant from the BFS population, the years it
// did not count estimated, and said to be
const pages300 = (w) => Math.round(w / 300);
const textFigures = (sx) => (sx && sx.text_main && sx.text_main.words ? section("text", t("secText"), t("secTextLede"), figuresHtml([
  [sx.text_main.words, t("figWords")], [sx.text_main.lines, t("figLines")], [sx.text_main.articles, t("figArticles")],
  [pages300(sx.text_main.words), t("figPages")], [Math.round(sx.text_main.words / 250 / 60), t("figHours")],
])) : "");
// one section, drawn once per unit; the switch shows one and hides the other
function unitSection(id, title, lede, render, units = ["words", "lines"], names = null) {
  const label = (u) => (names && names[u]) || t(u === "words" ? "unitWords" : u === "lines" ? "unitLines" : u);
  return section(id, title, lede, `<div class="seg units" role="group" aria-label="${esc(title)}">${units.map((u, i) =>
    `<button type="button" data-unit="${u}" aria-pressed="${i === 0}">${label(u)}</button>`).join("")}</div>
    ${units.map((u, i) => `<div class="unit" data-unit-of="${u}" ${i ? "hidden" : ""}>${render(u)}</div>`).join("")}`);
}
function bindUnits(root) {
  root.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-unit]");
    if (!b) return;
    const sec = b.closest("section");
    sec.querySelectorAll("button[data-unit]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    sec.querySelectorAll("[data-unit-of]").forEach((d) => { d.hidden = d.dataset.unitOf !== b.dataset.unit; });
    refit();
  });
}
const WORD_EDGES = [500, 2000, 10000, 50000, 100000], LINE_EDGES = [50, 200, 1000, 5000, 10000];
const shortNum = (n) => (n >= 1000 ? `${n / 1000}k` : String(n));
const bucketLabels = (edges) => [`< ${shortNum(edges[0])}`, ...edges.slice(1).map((e, k) => `${shortNum(edges[k])}–${shortNum(e)}`), `> ${shortNum(edges[edges.length - 1])}`];
const areaName = (a, tr, withCanton) => {
  if (!a.includes(":")) return `<span class="num">${esc(a)}</span> ${a === "0" ? t("scIntl") : richText(pick(tr[a]) || a)}`;
  const [c, n] = a.split(":");
  return `<span class="num">${esc(n)}</span> ${richText(pick(tr[a]) || n)}${withCanton ? ` (${c})` : ""}`;
};
// people per year for a scope, and which years are guesses
const peopleOf = (sx) => ({ n: (sx && sx.people) || {}, est: new Set((sx && sx.people_est) || []) });
const estNote = (sx, years) => {
  const est = years.filter((y) => peopleOf(sx).est.has(y)).map(Number);
  // 1848–1980, 2026: each run of guessed years once
  const runs = [];
  for (const y of est) { const r = runs[runs.length - 1]; if (r && y === r[1] + 1) r[1] = y; else runs.push([y, y]); }
  return runs.length ? `<p class="hint est-note">${t("estNote", runs.map(([a, b]) => (a === b ? a : `${a}–${b}`)).join(", "))}</p>` : "";
};

function textSections(sx, scope, cs, ch, tr, lawName) {
  if (!sx || !sx.text) return "";
  const out = [];
  const k = scope === "CH" ? {} : scope === "K" ? {} : { k: scope };
  const at = (u) => (u === "words" ? 0 : 1);
  // 1. every language the scope has
  const langs = Object.entries(sx.text);
  if (langs.length) {
    out.push(unitSection("text-langs", t("secTextLangs"), t("secTextLangsLede"), (u) =>
      zoomable("bars", langs.map(([l, v]) => ({ label: langName(l), value: v[u], href: href("laws", { ...k, has: l }),
        tip: t("tipText", langName(l), fmtNum(v[u]), t(u === "words" ? "figWords" : "figLines"), fmtNum(v.laws)) })))
      + asTable([t("langCol"), t("unitWords"), t("unitLines"), t("figArticles"), t("colLaws")],
        langs.map(([l, v]) => [langName(l), fmtNum(v.words), fmtNum(v.lines), fmtNum(v.articles), fmtNum(v.laws)]))));
  }
  // 2 and 9. the cantons side by side (and the Confederation), the scope shown marked
  const rows = Object.entries(cs || {}).filter(([, c]) => c.words).map(([code, c]) => ({ code, name: pick(c.names) || code, ...c }));
  if (rows.length) {
    if (ch && ch.text_main) rows.push({ code: "CH", name: t("scopeCH"), ...ch.text_main, people: ch.people && ch.people[Math.max(...Object.keys(ch.people).filter((y) => !ch.people_est.includes(y)).map(Number))] });
    const measure = { words: (r) => r.words, lines: (r) => r.lines, wordsPer: (r) => (r.people ? Math.round((r.words / r.people) * 1000) : 0),
      linesPer: (r) => (r.people ? Math.round((r.lines / r.people) * 1000) : 0), artLen: (r) => (r.articles ? Math.round(r.words / r.articles) : 0) };
    out.push(unitSection("text-cantons", t("secTextCantons"), t("secTextCantonsLede"), (u) =>
      zoomable("bars", rows.filter((r) => measure[u](r)).sort((a, b) => measure[u](b) - measure[u](a)).map((r) => ({
        label: `${r.code === "CH" ? "" : flag(r.code, 14)}${r.code === scope ? `<strong>${esc(r.name)}</strong>` : esc(r.name)}`,
        value: measure[u](r), href: href("stats", r.code === "CH" ? {} : { k: r.code }),
        tip: `${r.name}: ${fmtNum(measure[u](r))} ${t(`m_${u}`)}` })), { limit: 27 }), Object.keys(measure),
      { words: t("unitWords"), lines: t("unitLines"), wordsPer: t("m_wordsPer"), linesPer: t("m_linesPer"), artLen: t("m_artLen") })
      .replace("</section>", `<p class="credit">${t("popCredit")}</p></section>`));
  }
  // 3. size of the law in force over time, in lines; per inhabitant too
  if (sx.size && Object.keys(sx.size).length > 1) {
    const people = peopleOf(sx);
    const ys = Object.keys(sx.size).sort();
    const pts = [];
    for (let y = +ys[0], last = 0; y <= +ys[ys.length - 1]; y++) { last = sx.size[y] ?? last; pts.push({ label: String(y), value: last }); }
    const per = pts.filter((p) => people.n[p.label]).map((p) => ({ label: p.label, value: Math.round((p.value / people.n[p.label]) * 100000) / 100,
      est: people.est.has(p.label), people: people.n[p.label] }));
    const start = { start: String(Math.max(+pts[0].label, new Date().getFullYear() - 60)) };
    out.push(unitSection("growth", t("secGrowth"), t("secGrowthLede"), (u) => (u === "lines"
      ? zoomable("line", pts, { ...start, tip: (p) => t("tipSize", p.label, fmtNum(p.value)) })
        + asTable([t("year"), t("linesUnit")], pts.filter((p, i) => i % 5 === 0 || i === pts.length - 1).map((p) => [p.label, fmtNum(p.value)]))
      : zoomable("line", per, { ...start, tip: (p) => `${t("tipPer", p.label, p.value.toLocaleString(t("locale")), fmtNum(p.people))}${p.est ? ` (${t("estimate")})` : ""}` })
        + estNote(sx, per.map((p) => p.label))
        + asTable([t("year"), t("m_linesPer"), t("people")], per.filter((p, i) => i % 5 === 0 || i === per.length - 1)
          .map((p) => [p.label, p.value.toLocaleString(t("locale")), `${fmtNum(p.people)}${p.est ? ` (${t("estimate")})` : ""}`]))
        + `<p class="credit">${t("popCredit")}</p>`), ["lines", "linesPer"], { lines: t("unitLines"), linesPer: t("m_linesPer") }));
  }
  // 4 and 5. how long laws are, the longest ones
  if (sx.size_buckets && sx.longest) {
    out.push(`<div class="pair-stats">${unitSection("lengths", t("secLengths"), t("secLengthsLede"), (u) => {
      const labels = bucketLabels(u === "words" ? WORD_EDGES : LINE_EDGES);
      const pts = sx.size_buckets[u].map((v, i) => ({ label: labels[i], value: v }));
      return zoomable("cols", pts, { narrow: true, tip: (p) => t("tipLength", p.label, t(u === "words" ? "figWords" : "figLines"), fmtNum(p.value)) })
        + asTable([t(u === "words" ? "unitWords" : "unitLines"), t("colLaws")], pts.map((p) => [p.label, fmtNum(p.value)]));
    })}
    ${unitSection("longest", t("secLongest"), "", (u) => zoomable("bars", sx.longest[u].map(([id, w, l]) => ({
      label: lawName(id), value: u === "words" ? w : l, href: href("law/" + id), tip: `${fmtNum(w)} ${t("figWords")}, ${fmtNum(l)} ${t("figLines")}` }))))}</div>`);
  }
  // 6. by area and by kind of act
  if (sx.text_areas && sx.text_kinds) {
    const areas = Object.entries(sx.text_areas);
    out.push(`<div class="pair-stats">${areas.length ? unitSection("text-areas", t("secTextAreas"), "", (u) =>
      zoomable("bars", areas.slice().sort((a, b) => (scope === "K" ? b[1][at(u)] - a[1][at(u)] : 0)).map(([a, v]) => ({ label: areaName(a, tr, scope === "K"), value: v[at(u)],
        href: a.includes(":") ? href("laws", { k: a.split(":")[0], view: "tree" }) : href("laws", { view: "tree", open: a }) })))) : ""}
    ${unitSection("text-kinds", t("secTextKinds"), "", (u) => zoomable("bars", KIND_ORDER.filter((x) => sx.text_kinds[x]).map((x) => ({
      label: t("kindNames")[x], value: sx.text_kinds[x][at(u)] }))))}</div>`);
  }
  // 7. translations against German: words for every 100 German words, law by law where both exist
  const gap = sx.gap || {};
  if (Object.keys(gap).length) {
    const total = Object.entries(gap).map(([l, by]) => {
      const sum = Object.values(by).reduce((a, v) => [a[0] + v[0], a[1] + v[1], a[2] + v[2]], [0, 0, 0]);
      return { l, pct: sum[1] ? Math.round((sum[0] / sum[1]) * 100) : 0, n: sum[2] };
    });
    const areas = [...new Set(Object.values(gap).flatMap((by) => Object.keys(by)))].sort();
    out.push(section("gap", t("secGap"), t("secGapLede"),
      zoomable("bars", total.map((x) => ({ label: langName(x.l), value: x.pct, text: `${x.pct}`, tip: t("tipGap", langName(x.l), x.pct, fmtNum(x.n)), href: href("laws", { ...k, has: x.l }) })))
      + zoomable("heat", { rows: areas.map((a) => areaName(a, tr, scope === "K")), cols: total.map((x) => langName(x.l)),
        cells: areas.map((a) => total.map((x) => { const v = gap[x.l][a]; if (!v || !v[1]) return null;
          const pct = Math.round((v[0] / v[1]) * 100);
          return { v: pct, tip: t("tipGap", `${langName(x.l)}, ${plainText(areaName(a, tr, scope === "K"))}`, pct, fmtNum(v[2])), href: href("laws", { ...k, has: x.l }) }; })) })
      + asTable([t("langCol"), t("gapCol"), t("colLaws")], total.map((x) => [langName(x.l), x.pct, fmtNum(x.n)]))));
  }
  return out.join("");
}

// the comparison: chips pick up to six jurisdictions, each keeps its colour
// while it stays picked; or the kinds of act of the scope shown
const compareSection = () => section("compare", t("secCompare"), t("secCompareLede"), `<div class="cmp"></div>`);
function bindCompare(sec, scope, cs, sx) {
  if (!sec) return;
  const box = $(".cmp", sec);
  const picked = new Map();
  for (const k of scope === "CH" ? ["CH", "K"] : scope === "K" ? ["K", "CH"] : [scope, "K", "CH"]) picked.set(k, picked.size + 1);
  let dim = "juris", measure = "changes";
  // lines in force carry on from the last year that changed them
  const sizeAt = (st, y) => { let v = null; for (const [yy, n] of Object.entries(st.size || {})) if (yy <= y) v = n; return v; };
  const value = (st, y) => (measure === "changes" ? (st.years[y] || [0, 0])[1] : measure === "inforce" ? st.in_force[y]
    : measure === "size" ? sizeAt(st, y)
    : measure === "sizePer" ? (sizeAt(st, y) != null && (st.people || {})[y] ? Math.round((sizeAt(st, y) / st.people[y]) * 100000) / 100 : null)
    : (st.born[y] || [0, 0])[0]);
  const seg = (key, cur, opts) => `<span class="seg" role="group">${opts.map(([v, label]) =>
    `<button type="button" data-${key}="${v}" aria-pressed="${v === cur}">${label}</button>`).join("")}</span>`;
  const draw = async () => {
    let series, pts;
    if (dim === "juris") {
      const keys = [...picked.keys()];
      const data = await Promise.all(keys.map((k) => json(`data/stats/${k}.json`).catch(() => null)));
      series = keys.map((k, i) => ({ k, name: scopeName(cs, k), short: k === "K" ? t("cantonsTitle") : k, slot: picked.get(k), st: data[i] })).filter((x) => x.st);
      const all = series.flatMap((x) => Object.keys(measure === "inforce" ? x.st.in_force : measure === "new" ? x.st.born
        : measure.startsWith("size") ? x.st.size || {} : x.st.years));
      const lo = Math.max(1848, Math.min(...all.map(Number))), hi = Math.max(...all.map(Number));
      pts = [];
      for (let y = lo; y <= hi; y++) {
        // a series starts where its history starts: before that it has no value, not zero
        const from = (x) => +Object.keys(measure.startsWith("size") ? x.st.size || {} : x.st.years)[0];
        pts.push({ label: String(y), values: series.map((x) => (y < from(x) ? null : value(x.st, String(y)) ?? null)) });
      }
    } else {
      const ky = (sx && sx.kinds_years) || {};
      series = KIND_ORDER.filter((k) => ky[k]).map((k) => ({ k, name: t("kindNames")[k], slot: KIND_ORDER.indexOf(k) + 1 }));
      const ys = series.flatMap((x) => Object.keys(ky[x.k]).map(Number));
      pts = [];
      for (let y = Math.max(1848, Math.min(...ys)); ys.length && y <= Math.max(...ys); y++) pts.push({ label: String(y), values: series.map((x) => ky[x.k][y] || 0) });
    }
    const chips = dim === "juris" ? `<ul class="cmp-pick">${["CH", "K", ...CANTONS].map((k) => {
      const on = picked.has(k);
      return `<li><button type="button" data-pick="${k}" aria-pressed="${on}" ${!on && picked.size >= 6 ? "disabled" : ""}>${on ? `<i class="s${picked.get(k)}"></i>` : ""}${CANTONS.includes(k) ? flag(k, 14) : ""}${esc(k === "CH" ? t("scopeCH") : k === "K" ? t("scopeK") : k)}</button></li>`;
    }).join("")}</ul>` : "";
    const startAt = String(Math.max(+(pts[0] || { label: 0 }).label, new Date().getFullYear() - 40));
    box.innerHTML = `<div class="cmp-controls">${seg("dim", dim, [["juris", t("cmpJuris")], ["kinds", t("cmpKinds")]])}
      ${dim === "juris" ? seg("measure", measure, [["changes", t("mChanges")], ["inforce", t("mInForce")], ["new", t("mNew")], ["size", t("mSize")], ["sizePer", t("m_linesPer")]]) : ""}</div>
      ${chips}
      <p class="legend">${series.map((x) => `<span><i class="sw s${x.slot}"></i>${esc(x.name)}</span>`).join("")}</p>
      ${pts.length > 1 ? zoomable("multi", pts, { series, start: startAt }) : `<p class="empty">–</p>`}
      ${dim === "juris" && measure === "sizePer" ? `<p class="hint est-note">${t("estNoteCmp")}</p><p class="credit">${t("popCredit")}</p>` : ""}
      ${asTable([t("year"), ...series.map((x) => esc(x.name))], pts.slice().reverse().filter((p) => p.values.some((v) => v)).map((p) => [p.label, ...p.values.map((v) => (v == null ? "–" : fmtNum(v)))]))}`;
    bindZoom(box);
  };
  box.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.dim) dim = b.dataset.dim;
    else if (b.dataset.measure) measure = b.dataset.measure;
    else if (b.dataset.pick) {
      const k = b.dataset.pick;
      if (picked.has(k)) { if (picked.size > 1) picked.delete(k); }
      else if (picked.size < 6) picked.set(k, [1, 2, 3, 4, 5, 6].find((n) => ![...picked.values()].includes(n)));
    } else return;
    draw().then(() => { const again = box.querySelector(`button[data-pick="${b.dataset.pick}"], button[data-dim="${b.dataset.dim}"], button[data-measure="${b.dataset.measure}"]`); if (again) again.focus(); });
  });
  draw();
}

const slugify = (s) => fold(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

async function viewVersions() {
  setTitle(t("versionsTitle"));
  charts = [];
  const st = await json("data/stats.json").catch(() => null);
  if (!st) { main.innerHTML = `<h1>${t("versionsTitle")}</h1><p class="empty">${t("dataPending")}</p>`; return; }
  const years = Object.entries(st.years).map(([y, v]) => ({ label: y, value: v[1], acts: v[0] })).reverse();
  main.innerHTML = `
  <h1>${t("versionsTitle")}</h1>
  <p class="lede">${t("versionsLede")}</p>
  <div class="anim">${zoomable("cols", years.slice().reverse(), { tip: (p) => t("tipYear", p.label, p.value, p.acts), href: (p) => href("year/" + p.label, { k: "CH" }) })}</div>
  <ol class="years">${years.map((p) => `<li><a href="${href("year/" + p.label, { k: "CH" })}"><span class="y">${p.label}</span>
    <span class="n">${t("lawsChanged", p.value)}</span><span class="n">${t("actsN", p.acts)}</span></a></li>`).join("")}</ol>`;
  bindTips(main);
  bindZoom(main);
  animateIn(main);
}

// what is behind a bar or cell of the numbers page: the days that changed the
// most laws in a month or on a weekday, every year's change on one calendar
// date, the days in one lead-time bucket, the laws in one lifespan bucket
const monthName = (k) => new Date(2000, k, 1).toLocaleString(t("locale"), { month: "long" });
const weekdayName = (w) => new Date(2001, 0, 1 + w).toLocaleString(t("locale"), { weekday: "long" });
const LEAD = ["< 0", "0–7", "8–30", "31–90", "91–180", "181–365", "> 365"];
const LIFE = ["< 1", "1–2", "2–5", "5–10", "10–20", "20–50", "50+"];
async function viewDays(key) {
  charts = [];
  const m = key.match(/^(m|w|c|l|life)(\d+)$/);
  if (!m) return notFound();
  const [, kind, n] = m;
  const title = kind === "m" ? t("daysMonth", monthName(+n - 1)) : kind === "w" ? t("daysWeekday", weekdayName(+n))
    : kind === "c" ? t("daysDate", fmtDate(`2000-${n.slice(0, 2)}-${n.slice(2)}`, true).replace(/\s*2000$/, ""))
    : kind === "l" ? t("daysLead", LEAD[+n]) : t("daysLife", LIFE[+n]);
  setTitle(title);
  // neighbours, so one can walk through the months, weekdays or buckets
  const size = { m: 12, w: 7, l: 7, life: 7 }[kind];
  const name = (k) => (kind === "m" ? monthName(k - 1) : kind === "w" ? weekdayName(k) : kind === "l" ? LEAD[k] : LIFE[k]);
  const key2 = (k) => kind + (kind === "m" ? String(k).padStart(2, "0") : k);
  const lo = kind === "m" ? 1 : 0, cur = +n;
  const pager = `<p class="pager">${size && cur > lo ? `<a href="${href("days/" + key2(cur - 1))}">${name(cur - 1)}</a>` : ""}
    ${size && cur < size - 1 + lo ? `<a href="${href("days/" + key2(cur + 1))}">${name(cur + 1)}</a>` : ""}
    <a href="${href("stats")}">${t("statsTitle")}</a></p>`;
  const [behind, idx] = await Promise.all([json("data/days.json").catch(() => null), index()]);
  const list = behind && behind[key];
  if (!list) { main.innerHTML = `<h1>${title}</h1>${pager}<p class="empty">${behind ? t("noDay") : t("dataPending")}</p>`; return; }
  let body;
  if (kind === "life") {
    const byId = new Map(idx.map((e) => [e.id, e]));
    body = zoomable("bars", list.map(([id, years]) => {
      const e = byId.get(id);
      return { label: e ? `${esc(numOf(e))} ${richText(abbr(e) || lawTitle(e))}` : esc(id), value: years, text: t("yearsN", fmtNum(years)), href: href("law/" + id) };
    }), { limit: 30 });
  } else {
    body = zoomable("bars", list.map(([d, laws]) => ({ label: kind === "c" ? d.slice(0, 4) : fmtDate(d, true), value: laws, href: href("changes/" + d), tip: t("lawsChanged", laws) })), { limit: 30 });
  }
  main.innerHTML = `
  <h1>${title}</h1>
  <p class="lede">${kind === "c" ? t("daysDateLede", list.length) : kind === "life" ? t("daysLifeLede") : t("daysLede")}</p>
  ${pager}
  <div class="anim">${body}</div>`;
  bindTips(main);
  bindZoom(main);
  animateIn(main);
}

// a year's changes, of everyone or of one scope (?k=CH federal, K all
// cantons, or a canton), as the numbers page counts them
async function viewYear(year, params = new URLSearchParams()) {
  const known = (await json("data/config.json").catch(() => ({}))).years || [];
  // a year still to come: its changes are on the upcoming page
  if (/^\d{4}$/.test(year) && year > today().slice(0, 4)) return location.replace(href("upcoming"));
  if (!known.includes(year)) return notFound();
  setTitle(t("yearTitle", year));
  const want = (params.get("k") || "").toUpperCase();
  const scope = ["CH", "K", ...CANTONS].includes(want) ? want : "";
  const [all, config, cs] = await Promise.all([changesOf(year), json("data/config.json").catch(() => ({})), cantons()]);
  const list = all.filter((d) => !scope || (scope === "CH" ? !d.k : scope === "K" ? d.k : d.k === scope));
  const years = config.years || [];
  const k = years.indexOf(year);
  const later = k > 0 ? years[k - 1] : null, earlier = k >= 0 && k < years.length - 1 ? years[k + 1] : null;
  const total = list.reduce((n, d) => n + d.laws.length, 0);
  const keep = scope ? { k: scope } : {};
  main.innerHTML = `
  <h1>${t("yearTitle", year)}</h1>
  <p class="scope-pick"><label for="y-scope">${t("scopeLabel")}</label>
    <select id="y-scope"><option value="">${t("scopeAll")}</option>${["CH", "K", ...CANTONS].map((c) =>
      `<option value="${c}" ${c === scope ? "selected" : ""}>${c === "CH" || c === "K" ? "" : `${c} `}${esc(scopeName(cs, c))}</option>`).join("")}</select></p>
  <p class="lede">${list.length ? t("yearLede", list.length, total) : t("noDay")}</p>
  <p class="pager">${earlier ? `<a href="${href("year/" + earlier, keep)}">${t("prevYear")}: ${earlier}</a>` : ""}
    ${later ? `<a href="${href("year/" + later, keep)}">${t("nextYear")}: ${later}</a>` : ""}
    <a href="${href("stats", scope && scope !== "CH" ? { k: scope } : {})}">${t("navStats")}</a></p>
  <ul class="changes">${list.map((d) => `
    <li>
      <div class="d">${fmtDate(d.date)}</div>
      <div>
        <h2><a href="${href("changes/" + d.date, { as: d.as[0] && d.as[0].id })}">${esc(subject(d))}</a></h2>
        <p class="links">${t("lawsChanged", d.laws.length)}${d.by ? ` <span class="by">${esc(d.by[state.lang] || d.by.de || "")}</span>` : ""}${d.vote ? ` <span class="tag n">${t("figVotes")}</span>` : ""}</p>
      </div>
    </li>`).join("")}</ul>`;
  $("#y-scope").addEventListener("change", (e) => visit(href("year/" + year, e.target.value ? { k: e.target.value } : {})));
}

async function viewBodies() {
  setTitle(t("bodiesTitle"));
  charts = [];
  const [bodies, idx] = await Promise.all([json("data/bodies.json"), index()]).catch(() => []);
  if (!bodies) { main.innerHTML = `<h1>${t("bodiesTitle")}</h1><p class="empty">${t("dataPending")}</p>`; return; }
  const byId = new Map(idx.map((e) => [e.id, e]));
  const byName = new Map(bodies.map((b) => [b.name, b]));
  const name = (b) => esc(b.names[state.lang] || b.name);
  const decades = [...new Set(bodies.flatMap((b) => Object.keys(b.decades)))].sort();
  const spark = (b) => {
    const max = Math.max(1, ...Object.values(b.decades));
    return `<span class="spark" aria-hidden="true">${decades.map((d) => `<i style="--h:${(((b.decades[d] || 0) / max) * 100).toFixed(0)}%" title="${d}s: ${b.decades[d] || 0}"></i>`).join("")}</span>`;
  };
  const link = (n) => (byName.has(n) ? `<a href="#b-${slugify(n)}" data-jump="b-${slugify(n)}">${name(byName.get(n))}</a>` : esc(n));
  main.innerHTML = `
  <h1>${t("bodiesTitle")}</h1>
  <p class="lede">${t("bodiesLede")}</p>
  <p class="hint">${t("bodiesCount", bodies.length, decades[0], decades[decades.length - 1])}</p>
  <div class="anim">${zoomable("bars", bodies.map((b) => ({ label: name(b), value: b.acts, href: href("bodies") + "#b-" + slugify(b.name), tip: t("actsN", b.acts) })), { limit: 10 })}</div>
  <ol class="bodies">${bodies.map((b) => `
    <li id="b-${slugify(b.name)}">
      <details>
        <summary>
          <span class="bn">${name(b)}</span>
          <span class="ba">${t("actsN", b.acts)}</span>
          <span class="by">${b.first.slice(0, 4)}–${b.last.slice(0, 4)}</span>
          ${spark(b)}
        </summary>
        <div class="body-detail">
          ${b.votes ? `<p>${t("bodyVotes", b.votes)}</p>` : ""}
          ${b.predecessors ? `<p>${t("predecessor")}: ${b.predecessors.map(link).join(", ")}</p>` : ""}
          ${b.successor ? `<p>${t("successor")}: ${link(b.successor)}</p>` : ""}
          <h3>${t("topLaws")}</h3>
          <ul class="laws compact">${b.laws.map(([id, n]) => byId.get(id) ? `<li><a href="${href("law/" + id)}"><span class="sr-no">${esc(numOf(byId.get(id)))}</span><span class="t">${richText(lawTitle(byId.get(id)))} <span class="abbr">${t("actsN", n)}</span></span></a></li>` : "").join("")}</ul>
        </div>
      </details>
    </li>`).join("")}</ol>`;
  main.querySelectorAll("[data-jump]").forEach((a) => a.addEventListener("click", (e) => {
    e.preventDefault();
    const li = document.getElementById(a.dataset.jump);
    li.querySelector("details").open = true;
    li.scrollIntoView({ block: "start" });
  }));
  const target = currentHash().split("#")[2];
  if (target && document.getElementById(target)) {
    document.getElementById(target).querySelector("details").open = true;
    document.getElementById(target).scrollIntoView({ block: "start" });
  }
  bindTips(main);
  bindZoom(main);
  animateIn(main);
}

async function viewDayList(kind, params) {
  const title = kind === "votes" ? t("votesTitle") : t("parlTitle");
  setTitle(title);
  const all = await json(`data/lists/${kind === "votes" ? "votes" : "parliament"}.json`).catch(() => null);
  if (!all) { main.innerHTML = `<h1>${title}</h1><p class="empty">${t("dataPending")}</p>`; return; }
  // ?decade=1990 comes from the chart of votes per decade
  const decade = /^\d{4}$/.test(params.get("decade") || "") ? params.get("decade") : "";
  // ?year=2004 comes from the chart of parliamentary business per year
  const year = /^\d{4}$/.test(params.get("year") || "") ? params.get("year") : "";
  const list = all.filter((d) => (!decade || d.date.slice(0, 3) === decade.slice(0, 3)) && (!year || d.date.startsWith(year)));
  main.innerHTML = `
  <h1>${title}</h1>
  <p class="lede">${kind === "votes" ? t("votesLede") : t("parlLede")}</p>
  <p class="hint">${decade || year ? `${decade ? t("decadeOnly", decade) : t("yearOnly", year)} <a href="${href(kind)}">${t("showAllN", all.length)}</a>` : t("actsN", list.length)}</p>
  <ul class="changes">${list.map((d) => `
    <li>
      <div class="d">${fmtDate(d.date)}</div>
      <div>
        <h2><a href="${href("changes/" + d.date, { as: d.as[0] && d.as[0].id })}">${esc(subject(d))}</a></h2>
        <p class="links">${t("lawsChanged", d.n)}${(d.curia || []).map((c) => { const u = curiaHref(c); return u ? ` <a href="${u}">${t("business")} ${esc(c)}</a>` : ` ${esc(c)}`; }).join("")}</p>
      </div>
    </li>`).join("")}</ul>`;
}

async function viewStatus() {
  setTitle(t("statusTitle"));
  const [report, idx, st] = await Promise.all([json("data/report.json"), index(), json("data/stats.json")]).catch(() => []);
  if (!report) { main.innerHTML = `<h1>${t("statusTitle")}</h1><p class="empty">${t("dataPending")}</p>`; return; }
  const byId = new Map(idx.map((e) => [e.id, e]));
  const built = new Date(report.built);
  const ago = Math.round((Date.now() - built) / 36e5);
  main.innerHTML = `
  <h1>${t("statusTitle")}</h1>
  <p class="lede">${t("statusLede")}</p>
  <div class="figures">
    <p><strong>${built.toLocaleString(t("locale"), { dateStyle: "medium", timeStyle: "short" })}</strong><span>${t("lastBuild")} (${t("hoursAgo", ago)})</span></p>
    <p><strong>${fmtNum(st.laws_in_force)}</strong><span>${t("figLaws")}</span></p>
    <p><strong>${fmtNum(report.errors.length)}</strong><span>${t("errorsTitle")}</span></p>
  </div>
  <h2>${t("recentDays")}</h2>
  <ul class="changes">${report.latest.map((d) => `
    <li><div class="d">${fmtDate(d.date)}</div>
      <div><h3><a href="${href("changes/" + d.date, { as: d.as[0] && d.as[0].id })}">${esc(subject(d))}</a></h3><p class="links">${t("lawsChanged", d.n)}</p></div></li>`).join("")}</ul>
  <h2>${t("errorsTitle")}</h2>
  ${report.errors.length ? `<p class="hint">${t("errorsLede")}</p>
  <table class="fields errors"><thead><tr><th>${t("colLaw")}</th><th>${t("colVersion")}</th><th>${t("langLabel")}</th><th>${t("source")}</th><th>${t("colError")}</th></tr></thead>
  <tbody>${report.errors.map((e) => {
    const law = byId.get(e.law);
    const d = e.version.includes("-") ? e.version.slice(0, 10) : `${e.version.slice(0, 4)}-${e.version.slice(4, 6)}-${e.version.slice(6, 8)}`;
    return `<tr><td>${law ? `<a href="${href("law/" + e.law, { date: d })}">${esc(numOf(law))} ${richText(abbr(law) || lawTitle(law))}</a>` : esc(e.law)}</td>
      <td>${fmtDate(d)}</td><td>${esc(e.lang)}</td>
      <td>${e.url ? `<a href="${esc(e.url)}">${esc(FORMAT_NAMES[e.format] || e.format || "")}</a>` : esc(FORMAT_NAMES[e.format] || e.format || "")}</td>
      <td title="${esc(e.error)}">${t("errKinds")[e.kind] || esc(e.error)}</td></tr>`;
  }).join("")}</tbody></table>` : `<p class="empty">${t("noErrors")}</p>`}`;
}

// cursed: every text the check of the build found faults in, the fault, a
// sample of it and where it comes from (data/cursed.json, from texts.json)
async function viewCursed(params) {
  setTitle(t("cursedTitle"));
  const [data, idx, cs] = await Promise.all([json("data/cursed.json").catch(() => null), index(), cantons()]);
  if (!data) { main.innerHTML = `<h1>${t("cursedTitle")}</h1><p class="empty">${t("dataPending")}</p>`; return; }
  const byId = new Map(idx.map((e) => [e.id, e]));
  const f = { scope: params.get("scope") || "", rule: params.get("rule") || "", cause: params.get("cause") || "", lang: params.get("lang") || "" };
  const fits = (x) => (!f.rule || x.rule === f.rule) && (!f.cause || x.cause === f.cause);
  const list = data.laws.filter((l) => (!f.scope || l.scope === f.scope) && (!f.lang || l.lang === f.lang) && l.faults.some(fits));
  const scopes = [...new Set(data.laws.map((l) => l.scope))].sort((a, b) => (a === "CH" ? -1 : b === "CH" ? 1 : a.localeCompare(b)));
  const rules = [...new Set(data.laws.flatMap((l) => l.faults.map((x) => x.rule)))].sort();
  const langs = [...new Set(data.laws.map((l) => l.lang))].sort();
  const why = t("cursedWhy"), causes = t("cursedCause");
  const scopeName = (s) => (s === "CH" ? t("cursedFederal") : cantonName(cs, s));
  const select = (id, label, all, opts, value) => `<label>${label} <select id="${id}"><option value="">${all}</option>${opts.map(([v, l]) =>
    `<option value="${esc(v)}"${v === value ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>`;
  const shown = list.slice(0, 1000);
  main.innerHTML = `
  <h1>${t("cursedTitle")}</h1>
  <p class="lede">${t("cursedLede")}</p>
  <p class="hint">${t("cursedFalse")}</p>
  <div class="filters">
    ${select("c-scope", t("cursedScope"), t("cursedAll"), scopes.map((x) => [x, scopeName(x)]), f.scope)}
    ${select("c-lang", t("langLabel"), t("anyLang"), langs.map((x) => [x, langName(x) || x]), f.lang)}
    ${select("c-rule", t("cursedRule"), t("cursedAll"), rules.map((x) => [x, why[x] ? why[x].name : x]), f.rule)}
    ${select("c-cause", t("cursedFrom"), t("cursedAll"), ["source", "reading", "unclear"].map((x) => [x, causes[x]]), f.cause)}
  </div>
  <p class="hint">${t("cursedCount", list.length, data.laws.length)}${list.length > shown.length ? " " + t("cursedFirst", shown.length) : ""}</p>
  <ul class="cursed">${shown.map((l) => {
    const law = byId.get(l.law);
    const name = law ? `${esc(numOf(law))} ${richText(abbr(law) || lawTitle(law))}` : esc(l.law);
    const fmt = FORMAT_NAMES[l.format] || l.format || "";
    return `<li><h2>${law ? `<a href="${href("law/" + l.law, { date: l.version })}">${name}</a>` : name}</h2>
      <p class="links">${esc(scopeName(l.scope))} · ${esc(langName(l.lang) || l.lang)} · ${fmtDate(l.version)}${l.versions > 1 ? ` (${t("cursedVersions", l.versions)})` : ""}
        · ${t("source")}: ${l.url ? `<a href="${esc(l.url)}" rel="noopener">${esc(fmt || l.url)}</a>` : esc(fmt || "–")}</p>
      <ul class="faults">${l.faults.filter(fits).map((x) => `<li><strong>${esc(why[x.rule] ? why[x.rule].name : x.rule)}</strong>${x.n > 1 ? ` (${fmtNum(x.n)})` : ""}:
        ${esc(why[x.rule] ? why[x.rule].text : "")} <span class="pill ${x.cause}">${esc(causes[x.cause] || x.cause)}</span>
        ${x.sample ? `<br><code>${esc(x.rule === "language" ? langName(x.sample) || x.sample : x.sample)}</code>` : ""}</li>`).join("")}</ul></li>`;
  }).join("")}</ul>`;
  const sync = () => visit(href("cursed", Object.fromEntries(Object.entries(f).filter(([, v]) => v))));
  for (const k of ["scope", "lang", "rule", "cause"]) $(`#c-${k}`).addEventListener("change", (e) => { f[k] = e.target.value; sync(); });
}

// embed/<law>?art=…: the article alone, for a frame on another site (see embed.js)
async function viewEmbed(id, params) {
  document.documentElement.classList.add("embedded");
  // light unless the host page asks for dark, or auto to follow the reader's system
  const theme = params.get("theme") || "light";
  if (theme === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  const idx = await index();
  const found = idx.find((e) => e.id === id);
  if (!found) return notFound();
  const data = await law(id);
  const entry = { ...found, p: data.p || found.p, t: data.t || found.t };
  const all = data.versions;
  const v = versionFor(all, params.get("date") || today());
  const art = params.get("art");
  const { md, lang } = v ? await versionText(entry, all, v) : { md: null, lang: state.lang };
  const piece = md && art ? articleText(md, art) : md && splitFrontmatter(md)[1];
  const link = absolute(href("law/" + id, { art, date: params.get("date") }));
  setTitle(`${art ? `${t("artWord")} ${art} ` : ""}${plainText(abbr(entry) || lawTitle(entry))}`);
  main.innerHTML = `
  <article class="embed" lang="${lang}">
    <p class="embed-head"><a href="${esc(link)}" target="_blank" rel="noopener">${esc(numOf(entry))} ${richText(lawTitle(entry))}${abbr(entry) ? ` <span class="abbr">${richText(abbr(entry))}</span>` : ""}</a></p>
    <div class="doc-body">${piece ? renderMarkdown(piece, { notes: new Map(), pfx: "e-", ids: false, index: idx }) : `<p class="empty">${art ? t("artMissing", esc(art)) : t("loadFailed")}</p>`}</div>
    <p class="embed-foot">${v ? `${t("inForceFrom")} ${fmtDate(v.date, true)}. ` : ""}<a href="${esc(link)}" target="_blank" rel="noopener">Lex Helvetica</a>. ${t(entry.k ? "embedNoteK" : "embedNote")}</p>
  </article>`;
  // links inside the text open the full site, not the frame
  main.querySelectorAll("a[href^='#']").forEach((a) => { a.href = absolute(a.getAttribute("href")); a.target = "_blank"; });
  const send = () => window.parent !== window && window.parent.postMessage(
    { lexHelvetica: { key: params.get("key"), height: document.documentElement.scrollHeight } }, "*");
  send();
  new ResizeObserver(send).observe(main);
}

// go/oldest and the like: the badges in the READMEs link here, the build says where they lead
async function viewGo(key) {
  const targets = await json("data/badges/targets.json").catch(() => ({}));
  if (targets[key]) location.replace(`#/${state.lang}/${targets[key]}`);
  else notFound();
}

function notFound() {
  setTitle(t("notFound"));
  main.innerHTML = `<h1>${t("nfTitle")}</h1><p class="lede">${t("nfText")}</p>`;
}

// router ---------------------------------------------------------------------

async function route() {
  if (state.cleanup) { state.cleanup(); state.cleanup = null; }
  juris(null);
  // a second # is a place inside the page (#/fr/bodies#b-bundesrat)
  const [path, query] = currentHash().replace(/^#\/?/, "").split("#")[0].split("?");
  const params = new URLSearchParams(query || "");
  const parts = path.split("/");
  // the language comes first; an address without one (old links) gets the current one
  if (LANGS.includes(parts[0])) {
    const lang = parts.shift();
    if (lang !== state.lang) setLang(lang);
  } else {
    history.replaceState(null, "", `#/${state.lang}/${path}${query ? "?" + query : ""}`);
  }
  const [name, id] = parts;
  const section = { canton: "cantons", law: "laws", compare: "laws", changes: "new", versions: "stats", year: "stats", bodies: "stats",
    votes: "stats", parliament: "stats", status: "stats", cursed: "stats", days: "stats" }[name] || name;
  document.querySelectorAll("[data-nav]").forEach((a) => {
    if (a.dataset.nav === section) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  try {
    if (!name) await viewHome(params);
    else if (name === "laws") await viewLaws(params);
    else if (name === "cantons") await viewCantons();
    else if (name === "canton" && id) await viewCanton(id.toUpperCase());
    else if (name === "law" && id) await viewLaw(id, params);
    else if (name === "compare" && id) await viewCompare(id, params);
    else if (name === "search") await viewSearch(params);
    else if (name === "changes" && id) await viewChanges(id, params);
    else if (name === "new") await viewNew();
    else if (name === "upcoming") await viewUpcoming();
    else if (name === "guide") viewGuide();
    else if (name === "go" && id) await viewGo(id);
    else if (name === "embed" && id) await viewEmbed(id, params);
    else if (name === "stats") await viewStats(params);
    else if (name === "versions") await viewVersions();
    else if (name === "year" && id) await viewYear(id, params);
    else if (name === "bodies") await viewBodies();
    else if (name === "votes") await viewVotes(params);
    else if (name === "parliament") await viewDayList(name, params);
    else if (name === "days" && id) await viewDays(id);
    else if (name === "status") await viewStatus();
    else if (name === "cursed") await viewCursed(params);
    else notFound();
  } catch (err) {
    console.error(err);
    // the text a law page came with is better than an error
    if (!ownRoute || !$("h1", main)) main.innerHTML = `<h1>${t("errTitle")}</h1><p class="lede">${t("errText", esc(err.message))}</p>`;
  }
  if (name !== "embed") document.documentElement.classList.remove("embedded");
  // a second # (#/de/stats#months) is a place on the page the view scrolled to
  // back on a page read before: where the reader left it; a new page: the top
  const back = history.state && history.state.y;
  if (back) window.scrollTo(0, back);
  else if (!params.get("art") && !params.get("hl") && !currentHash().split("#")[2]) window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
  // screen readers hear the new page, as after a normal page load
  $("#announce").textContent = document.title;
}

// display settings: text size, font of the law text, theme
const SETTINGS = { size: ["s", "m", "l", "xl"], font: ["serif", "sans"], theme: ["auto", "light", "dark", "contrast"] };
function applySettings() {
  const s = store.get("display", {});
  const root = document.documentElement;
  for (const k of Object.keys(SETTINGS)) {
    const v = SETTINGS[k].includes(s[k]) ? s[k] : SETTINGS[k][k === "size" ? 1 : 0];
    if ((k === "theme" && v === "auto") || (k === "size" && v === "m") || (k === "font" && v === "serif")) delete root.dataset[k];
    else root.dataset[k] = v;
  }
}

function settingsPanel() {
  const s = store.get("display", {});
  const group = (key, label, names) => `
    <fieldset><legend>${label}</legend>${SETTINGS[key].map((v, k) => `
      <label><input type="radio" name="set-${key}" value="${v}" ${(s[key] || SETTINGS[key][key === "size" ? 1 : 0]) === v ? "checked" : ""}> ${names[k]}</label>`).join("")}
    </fieldset>`;
  $("#settings-body").innerHTML = group("size", t("textSize"), t("sizes"))
    + group("font", t("lawFont"), [t("fontSerif"), t("fontSans")])
    + group("theme", t("theme"), SETTINGS.theme.map((v) => t("themes")[v]));
}

// the static parts of index.html carry data-t keys
function chrome() {
  fmt.locale = numLocale();
  const root = document.documentElement;
  root.lang = state.lang;
  root.style.setProperty("--ins-label", JSON.stringify(t("insLabel")));
  root.style.setProperty("--del-label", JSON.stringify(t("delLabel")));
  document.querySelectorAll("[data-t]").forEach((el) => { el.innerHTML = t(el.dataset.t); });
  document.querySelectorAll("[data-t-aria]").forEach((el) => el.setAttribute("aria-label", t(el.dataset.tAria)));
  document.querySelectorAll("[data-t-ph]").forEach((el) => el.setAttribute("placeholder", t(el.dataset.tPh)));
  document.querySelectorAll("[data-nav]").forEach((a) => { a.href = href(a.dataset.nav); });
  $(".brand").href = href("");
  settingsPanel();
}

applySettings();
const langSelect = $("#lang");
langSelect.value = state.lang;
function setLang(lang) {
  state.lang = lang;
  langSelect.value = lang;
  try { localStorage.setItem("lang", lang); } catch {}
  chrome();
}
// switching language keeps the page: #/de/law/... becomes #/fr/law/...
langSelect.addEventListener("change", () => {
  const rest = currentHash().replace(/^#\/?/, "").replace(new RegExp(`^(${LANGS.join("|")})(/|$)`), "");
  setLang(langSelect.value);
  visit(`#/${state.lang}/${rest}`);
});
$("#settings-body").addEventListener("change", (e) => {
  const m = e.target.name && e.target.name.match(/^set-(\w+)$/);
  if (!m) return;
  store.set("display", { ...store.get("display", {}), [m[1]]: e.target.value });
  applySettings();
});
// the search at the top goes straight to an article it recognises
$("#find").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("#find-q");
  const q = input.value.trim();
  if (!q) return;
  const ref = parseRef(await index(), q, state.lang);
  input.value = "";
  input.blur();
  visit(ref ? lawHref(ref.law, ref.art) : href("search", { q }));
});
// popovers close on a click elsewhere or Escape
document.addEventListener("click", (e) => {
  document.querySelectorAll("details.pop[open]").forEach((d) => { if (!d.contains(e.target)) d.open = false; });
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  document.querySelectorAll("details.pop[open]").forEach((d) => { d.open = false; d.querySelector("summary").focus(); });
});
const online = () => { $("#offline").hidden = navigator.onLine; };
window.addEventListener("online", online);
window.addEventListener("offline", online);
online();
chrome();
json("data/config.json").then((c) => { $("#repo-link").href = `https://github.com/${c.repo}`; }).catch(() => {});
// a scroll position still waiting to be saved belongs to the page left behind
window.addEventListener("hashchange", () => { clearTimeout(scrollSave); if (location.hash !== "#main") route(); });
// each history entry remembers how far down the reader was, for Back
history.scrollRestoration = "manual";
let scrollSave = 0;
window.addEventListener("scroll", () => {
  clearTimeout(scrollSave);
  scrollSave = setTimeout(() => {
    try { history.replaceState({ ...(history.state || {}), y: Math.round(window.scrollY) }, ""); } catch { /* sandboxed frame */ }
  }, 150);
}, { passive: true });
route();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
