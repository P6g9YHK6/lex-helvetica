// Lex Helvetica embed: put
//   <div class="lex-helvetica" data-law="24-233_245_233" data-art="641" data-lang="fr"></div>
//   <script src="https://p6g9yhk6.github.io/lex-helvetica/embed.js" async></script>
// on a page and the article appears there, always in its current version
// (or the one of data-date), sized to its text. data-theme="dark" or "auto"
// (follow the reader's system) changes the default light look.
(() => {
  const script = document.currentScript || document.querySelector('script[src*="embed.js"]');
  const base = new URL(".", script ? script.src : location.href).href;
  const frames = new Map();
  window.addEventListener("message", (e) => {
    const data = e.data && e.data.lexHelvetica;
    const frame = data && frames.get(data.key);
    if (frame && e.source === frame.contentWindow) frame.style.height = `${Math.ceil(data.height)}px`;
  });
  document.querySelectorAll(".lex-helvetica[data-law]:not([data-ready])").forEach((el, k) => {
    el.dataset.ready = "1";
    const key = `lex-${Date.now()}-${k}`;
    const q = new URLSearchParams({ key });
    if (el.dataset.art) q.set("art", el.dataset.art);
    if (el.dataset.date) q.set("date", el.dataset.date);
    if (el.dataset.theme) q.set("theme", el.dataset.theme);
    const frame = document.createElement("iframe");
    frame.src = `${base}#/${el.dataset.lang || "de"}/embed/${encodeURIComponent(el.dataset.law)}?${q}`;
    frame.title = el.dataset.title || "Lex Helvetica";
    frame.loading = "lazy";
    frame.style.cssText = "width:100%;height:12rem;border:0;display:block;color-scheme:normal";
    frames.set(key, frame);
    el.replaceChildren(frame);
  });
})();
