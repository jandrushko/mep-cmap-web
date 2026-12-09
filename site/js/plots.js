/* Small canvas line plots, shared by the filter preview and other views. */

const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

/** series: [{x: number[], y: number[], col, w, label}]
 *  opts: {xlog, xmin, xmax, ymin, ymax, xlabel, ylabel, vlines: [x], hband: [x0, x1]} */
export function lineplot(cv, series, opts = {}) {
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  cv.width = W * dpr; cv.height = H * dpr;
  const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const fx = opts.xlog ? (v) => Math.log10(Math.max(v, 1e-9)) : (v) => v;
  let x0 = opts.xmin ?? Infinity, x1 = opts.xmax ?? -Infinity, y0 = opts.ymin ?? Infinity, y1 = opts.ymax ?? -Infinity;
  for (const s of series) for (let i = 0; i < s.x.length; i++) {
    if (opts.xlog && s.x[i] <= 0) continue;
    if (opts.xmin == null) x0 = Math.min(x0, s.x[i]); if (opts.xmax == null) x1 = Math.max(x1, s.x[i]);
    if (opts.xmin != null && s.x[i] < opts.xmin || opts.xmax != null && s.x[i] > opts.xmax) continue;
    if (opts.ymin == null) y0 = Math.min(y0, s.y[i]); if (opts.ymax == null) y1 = Math.max(y1, s.y[i]);
  }
  if (!isFinite(x0) || !isFinite(y0)) return;
  if (opts.ymin == null || opts.ymax == null) { const p = (y1 - y0) * 0.06 || 1; if (opts.ymin == null) y0 -= p; if (opts.ymax == null) y1 += p; }
  const L = 58, R = 10, T = 8, B = 30, X = (v) => L + (fx(v) - fx(x0)) / (fx(x1) - fx(x0)) * (W - L - R),
    Y = (v) => T + (y1 - v) / (y1 - y0) * (H - T - B);
  g.font = "11px system-ui"; g.strokeStyle = css("--line"); g.fillStyle = css("--muted"); g.lineWidth = 1;
  const xt = opts.xlog ? [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].filter((v) => v >= x0 && v <= x1)
    : Array.from({ length: 7 }, (_, k) => x0 + (x1 - x0) * k / 6);
  for (const v of xt) { g.beginPath(); g.moveTo(X(v), T); g.lineTo(X(v), H - B); g.stroke(); g.fillText(Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(1), X(v) - 8, H - B + 14); }
  for (let k = 0; k <= 4; k++) { const v = y0 + (y1 - y0) * k / 4; g.fillText(Math.abs(y1 - y0) < 1 ? v.toFixed(3) : v.toFixed(1), 2, Y(v) + 4); }
  if (opts.xlabel) g.fillText(opts.xlabel, W - R - g.measureText(opts.xlabel).width, H - 4);
  if (opts.ylabel) g.fillText(opts.ylabel, 2, T + 10);
  if (opts.hband) { g.fillStyle = "rgba(127,127,127,.12)"; g.fillRect(X(opts.hband[0]), T, X(opts.hband[1]) - X(opts.hband[0]), H - T - B); }
  for (const v of opts.vlines || []) { g.strokeStyle = css("--muted"); g.setLineDash([4, 4]); g.beginPath(); g.moveTo(X(v), T); g.lineTo(X(v), H - B); g.stroke(); g.setLineDash([]); }
  let ly = T + 12;
  for (const s of series) {
    g.strokeStyle = s.col; g.lineWidth = s.w || 1.2; g.beginPath(); let started = false;
    for (let i = 0; i < s.x.length; i++) {
      if (opts.xlog && s.x[i] <= 0) continue;
      if (s.x[i] < x0 || s.x[i] > x1) continue;
      const px = X(s.x[i]), py = Y(s.y[i]); started ? g.lineTo(px, py) : g.moveTo(px, py); started = true;
    }
    g.stroke();
    if (s.label) { g.fillStyle = s.col; g.fillText(s.label, W - R - 150, ly); ly += 13; }
  }
}
