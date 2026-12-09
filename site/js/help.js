/* Help: the desktop's Help menu (Documentation, Report an Issue, About), plus
   what is particular to the browser edition. */

const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v; else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v);
  }
  for (const k of kids) e.append(k);
  return e;
};
const REPO = "https://github.com/jandrushko/mep-cmap-analyser";      // app.py's Help menu

export function openHelp(engine) {
  const veil = el("div", { style: "position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:50;display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:2rem 1rem" });
  const win = el("div", { role: "dialog", "aria-label": "Help", style: "background:var(--paper);color:var(--ink);border:1px solid var(--line);border-radius:8px;max-width:44rem;width:100%;padding:1rem 1.25rem" });
  const link = (href, text) => el("a", { href, target: "_blank", rel: "noopener", text });
  const sec = (title, ...kids) => el("div", { style: "margin:.8rem 0" }, el("p", { style: "font-weight:600;margin:.2rem 0", text: title }), ...kids);
  const p = (t) => el("p", { class: "small", style: "margin:.25rem 0", text: t });
  const keys = (rows) => el("dl", { class: "kv small" }, ...rows.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: v })]));
  win.append(
    el("h2", { style: "margin:.2rem 0 .4rem;font-size:1.15rem", text: "MEP-CMAP Analyser, browser edition" }),
    p(engine?.version ? `Analysis engine ${engine.version}, the same code as the desktop app. Rust readers: ${engine.rust}.` : "The analysis engine is still starting."),
    sec("Your data", p("Files are read from your computer inside this browser tab and are never uploaded. Results are written back only when you press a Save button (in Chrome or Edge, into the folder you opened; elsewhere, as a download).")),
    sec("Documentation and support",
      el("p", { class: "small", style: "margin:.25rem 0" }, link(REPO, "Documentation"), " \u00b7 ", link(`${REPO}/issues`, "Report an issue"))),
    sec("Keyboard",
      keys([["\u2190  \u2192", "Data Inspector: previous / next trial. Filter preview: previous / next event."],
        ["\u2191  \u2193", "Filter preview: previous / next stimulus type."],
        ["R  /  E", "Data Inspector: rectified / envelope view on and off."]])),
    sec("How work moves through the tool",
      p("Setup, Dataset: open the study, choose recordings. Conditions and BIDS-ify are optional."),
      p("First Level: 1a channels, events, ranges and stimulus types, then Confirm; 1b filtering, then Confirm; 1c detection, Preview, then Run. The run ends in the Data Inspector; edit there and Apply edits and re-run. 1d and Add-ons are optional."),
      p("Second Level: scan the study's results, set the design, build the group file, then the group add-ons.")),
    el("div", { class: "row" }, el("button", { class: "act", type: "button", text: "Close", onclick: () => veil.remove() })));
  veil.append(win);
  veil.addEventListener("click", (e) => { if (e.target === veil) veil.remove(); });
  document.body.append(veil);
}
