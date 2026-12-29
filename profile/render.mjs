// Draws every card twice (light + dark) into profile/cards/ and writes README.md.
// Cards are self-contained SVGs: CSS keyframes only, no JavaScript, one subset font each.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import sharp from "sharp";
import * as SI from "simple-icons";
import subsetFont from "subset-font";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const cfg = JSON.parse(await readFile(join(here, "config.json"), "utf8"));
const FONT_FILE = join(root, "node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2");
const fontBuf = await readFile(FONT_FILE);

// ---------- data (real numbers when fetched, labelled sample otherwise) ----------
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function sampleData() {
  const r = rng(42);
  const end = new Date("2026-12-29T00:00:00Z");
  const days = [];
  for (let i = 364; i >= 0; i--) {
    const d = new Date(end);
    d.setUTCDate(end.getUTCDate() - i);
    days.push({ date: d.toISOString().slice(0, 10), contributionCount: r() < 0.3 ? 0 : Math.floor(r() * 12) });
  }
  return {
    sample: true,
    followers: 0,
    following: 0,
    commits: 120,
    prs: 8,
    issues: 3,
    stars: 4,
    repos: 9,
    languages: [
      { name: "TypeScript", color: "#3178C6", size: 55 },
      { name: "JavaScript", color: "#F1E05A", size: 25 },
      { name: "Swift", color: "#F05138", size: 12 },
      { name: "CSS", color: "#563D7C", size: 8 },
    ],
    contributions: { total: days.reduce((s, d) => s + d.contributionCount, 0), days },
  };
}
const data = await readFile(join(here, "data", "github.json"), "utf8")
  .then((t) => JSON.parse(t))
  .catch(() => sampleData());

// ---------- themes ----------
const THEMES = {
  light: {
    name: "light",
    card: "#F3F6FA", border: "#D5DEEA", text: "#0F1F36", sub: "#5A6B82",
    pal: ["#E9EEF5", "#C4CFDE", "#7F92AB", "#2F4156", "#122C4F"],
  },
  dark: {
    name: "dark",
    card: "#122C4F", border: "#21426E", text: "#F3F6FA", sub: "#A9B8CC",
    pal: ["#0B1D36", "#1E3A60", "#2F4156", "#4F6A88", "#9DB3CC"],
  },
};
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
function shade(t, x) {
  // x in [0,1] across the 5 palette stops (empty -> full)
  const p = t.pal, pos = Math.min(Math.max(x, 0), 1) * (p.length - 1);
  const i = Math.floor(pos), f = pos - i;
  if (i >= p.length - 1) return p[p.length - 1];
  const a = hex(p[i]), b = hex(p[i + 1]);
  return toHex(a.map((v, k) => v + (b[k] - v) * f));
}
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const short = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const dly = (s) => `${s.toFixed(3)}s`;
const lum = (h) => {
  const [r, g, b] = hex(h).map((v) => v / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

// ---------- 5x7 pixel font for the name ----------
const GLYPHS = {
  C: [".###.", "#...#", "#....", "#....", "#....", "#...#", ".###."],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  I: [".###.", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."],
  S: [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
};

// ---------- icons ----------
function icon(slug) {
  const key = "si" + slug[0].toUpperCase() + slug.slice(1);
  return SI[key] ?? null;
}
function iconSvg(slug, x, y, size, color, theme) {
  const ic = icon(slug);
  const k = size / 24;
  if (!ic) {
    // no logo available: simple line icon
    return `<g transform="translate(${x} ${y}) scale(${k})"><rect x="3" y="3" width="18" height="18" rx="4" fill="none" stroke="${color}" stroke-width="2"/><path d="M7 15 L11 9 L14 13 L17 8" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g>`;
  }
  let fill = "#" + ic.hex;
  if (theme === "dark" && lum(fill) < 0.12) fill = THEMES.dark.text;
  if (theme === "light" && lum(fill) > 0.85) fill = THEMES.light.sub;
  return `<path transform="translate(${x} ${y}) scale(${k})" d="${ic.path}" fill="${fill}"/>`;
}

// ---------- photo -> 40x40 grid of shade levels ----------
async function photoLevels() {
  const { data: px } = await sharp(join(here, "avatar.jpg"))
    .resize(40, 40, { fit: "cover", position: "centre" })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const vals = [...px].filter((v) => v <= 215);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  return [...px].map((v) => {
    if (v > 215) return -1; // plain background -> empty square
    const t = 1 - (v - lo) / Math.max(1, hi - lo); // darker = more red
    return Math.min(6, Math.floor(t * 7));
  });
}

// ---------- shared CSS (motion only applies when motion is allowed) ----------
const CSS = `
.frame{}
@media (prefers-reduced-motion: no-preference){
  .pop{animation:pop 12s ease-in-out infinite both;animation-delay:var(--d,0s)}
  .drop{animation:drop 12s ease-out infinite both;animation-delay:var(--d,0s)}
  .flip{animation:flip 12s ease-in-out infinite both;animation-delay:var(--d,0s);transform-box:fill-box;transform-origin:center}
  .glow{animation:glow 12s ease-in-out infinite both;animation-delay:var(--d,0s)}
  .draw{animation:draw 12s linear infinite both;animation-delay:var(--d,0s)}
  .fade{animation:fade 12s ease-in-out infinite both;animation-delay:var(--d,0s)}
  .sweep{animation:sweep 12s linear infinite}
}
@keyframes pop{0%,8%{opacity:0;transform:scale(.2)}16%,82%{opacity:1;transform:scale(1)}92%,100%{opacity:0;transform:scale(.2)}}
@keyframes drop{0%,8%{opacity:0;transform:translateY(-26px)}18%,82%{opacity:1;transform:translateY(0)}92%,100%{opacity:0;transform:translateY(10px)}}
@keyframes flip{0%,8%{opacity:0;transform:rotateX(90deg)}18%,82%{opacity:1;transform:rotateX(0)}92%,100%{opacity:0;transform:rotateX(-90deg)}}
@keyframes glow{0%,10%{fill:var(--base)}25%,80%{fill:var(--hi)}95%,100%{fill:var(--base)}}
@keyframes draw{0%,5%{stroke-dashoffset:1}30%,85%{stroke-dashoffset:0}95%,100%{stroke-dashoffset:1}}
@keyframes fade{0%,8%{opacity:0}16%,84%{opacity:1}94%,100%{opacity:0}}
@keyframes sweep{0%,55%{transform:translateX(-320px)}75%,100%{transform:translateX(900px)}}
`;

// ---------- card builders: each returns { w, h, body, text, alt } ----------
function frame(t, w, h, body, extra = "") {
  return `<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="14" fill="${t.card}" stroke="${t.border}" stroke-width="2"/>${body}${extra}`;
}
function title(t, x, y, txt) {
  return `<text x="${x}" y="${y}" font-size="16" fill="${t.sub}">${esc(txt)}</text>`;
}
function sampleLabel(t, x, y, on) {
  return on ? `<text x="${x}" y="${y}" text-anchor="end" font-size="12" fill="${t.sub}">Sample data</text>` : "";
}

async function headerCard(t, d) {
  const W = 1280, H = 420, n = 40, cell = 7, pitch = 8, px = 60, py = 50;
  let body = "";
  const levels = await photoLevels();
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const l = levels[y * n + x];
      const X = px + x * pitch, Y = py + y * pitch;
      if (l < 0) body += `<rect x="${X}" y="${Y}" width="${cell}" height="${cell}" rx="1.5" fill="${t.pal[0]}"/>`;
      else
        body += `<rect class="pop" style="--d:${dly(((x + y) * 0.015))}" x="${X}" y="${Y}" width="${cell}" height="${cell}" rx="1.5" fill="${shade(t, l / 6)}"/>`;
    }
  // name in a 5x7 pixel font on a grid, starting from a random contribution graph
  const nx = 470, ny = 110, nc = 13, np = 16, cols = 30, rows = 7;
  const r = rng(7);
  const text = cfg.name.toUpperCase().slice(0, 5);
  let name = "", clip = `<clipPath id="nameClip"><rect x="${nx - 4}" y="${ny - 4}" width="${cols * np}" height="${rows * np}"/></clipPath>`;
  for (let row = 0; row < rows; row++)
    for (let c = 0; c < cols; c++) {
      const L = Math.floor(c / 6), within = c % 6;
      const X = nx + c * np, Y = ny + row * np;
      const glyph = GLYPHS[text[L]];
      const lit = glyph && within < 5 && glyph[row][within] === "#";
      if (lit) {
        name += `<rect class="glow" style="--base:${shade(t, r() * 0.5)};--hi:${t.pal[4]};--d:${dly(c * 0.05)}" x="${X}" y="${Y}" width="${nc}" height="${nc}" rx="2.5" fill="${shade(t, r() * 0.5)}"/>`;
      } else {
        name += `<rect x="${X}" y="${Y}" width="${nc}" height="${nc}" rx="2.5" fill="${shade(t, r() * 0.45)}"/>`;
      }
    }
  name = `<g clip-path="url(#nameClip)">${name}<rect class="sweep" x="${nx}" y="${ny - 8}" width="180" height="${rows * np + 16}" fill="#ffffff" opacity="0.14"/></g>`;
  body += name;
  body += `<text x="${nx}" y="262" font-size="18" fill="${t.text}">${esc(cfg.role)}</text>`;
  body += `<text x="${nx}" y="294" font-size="16" fill="${t.sub}">${esc(cfg.location)}</text>`;
  return { w: W, h: H, body: frame(t, W, H, body, clip), text: cfg.name + cfg.role + cfg.location + "0123456789", alt: `Header: ${cfg.name}, ${cfg.role}, ${cfg.location}` };
}

function aboutCard(t) {
  const W = 1280, H = 330;
  let body = title(t, 40, 40, "$ git log --graph --oneline main");
  const x0 = 60, y0 = 90, gap = 52;
  const labels = ["today", "this week", "last month", "Aug 2024"];
  const last = y0 + (cfg.about.length - 1) * gap;
  body += `<path class="draw" pathLength="1" style="--d:0.2s" d="M${x0} ${y0} L${x0} ${last}" fill="none" stroke="${t.pal[3]}" stroke-width="3" stroke-dasharray="1"/>`;
  cfg.about.forEach((msg, i) => {
    const y = y0 + i * gap;
    const hash = createHash("sha1").update(msg + labels[i]).digest("hex").slice(0, 7);
    const head = i === 0 ? `<tspan fill="${t.pal[3]}">(HEAD -> main)</tspan> ` : "";
    body += `<g class="fade" style="--d:${dly(0.2 + i * 0.5)}">
      <circle cx="${x0}" cy="${y}" r="7" fill="${t.pal[3]}"/>
      <text x="${x0 + 26}" y="${y + 5}" font-size="14" fill="${t.text}"><tspan fill="${t.pal[3]}">${hash}</tspan>  ${head}${esc(msg)}</text>
      <text x="1220" y="${y + 5}" text-anchor="end" font-size="14" fill="${t.sub}">${labels[i]}</text></g>`;
  });
  return { w: W, h: H, body: frame(t, W, H, body), text: "$ git log --graph --oneline main (HEAD -> main)0123456789abcdef" + cfg.about.join("") + labels.join(""), alt: "About: " + cfg.about.join("; ") };
}

function stackCard(t) {
  const W = 1280, tw = 140, tg = 10, th = 100, rowsY = [80, 80 + th + 14];
  let body = title(t, 40, 40, "$ ls -l ~/stack");
  cfg.stack.forEach((s, i) => {
    const col = i % 8, row = Math.floor(i / 8);
    const x = 45 + col * (tw + tg), y = rowsY[row];
    const color = t.sub;
    body += `<g class="flip" style="--d:${dly(i * 0.12)}">
      <rect x="${x}" y="${y}" width="${tw}" height="${th}" rx="10" fill="${t.pal[0]}" stroke="${t.border}" stroke-width="1.5"/>
      ${iconSvg(s.icon, x + tw / 2 - 16, y + 12, 32, color, t.name)}
      <text x="${x + tw / 2}" y="${y + 80}" text-anchor="middle" font-size="13" fill="${t.text}">${esc(short(s.name, 16))}</text></g>`;
  });
  return { w: W, h: 310, body: frame(t, W, 310, body), text: "$ ls -l ~/stack " + cfg.stack.map((s) => s.name).join(""), alt: "Stack: " + cfg.stack.map((s) => s.name).join(", ") };
}

function statsCard(t, d) {
  const W = 630, H = 330, base = 262, bw = 40, bh = 12, bg = 3;
  let body = title(t, 40, 40, "$ gh stats");
  const items = [["commits", d.commits], ["PRs", d.prs], ["issues", d.issues], ["stars", d.stars], ["repos", d.repos]];
  items.forEach(([label, v], i) => {
    const cx = 40 + 55 + i * 110;
    const n = Math.max(1, Math.round(Math.log2(v + 1) * 1.6) + 1); // log scale: small numbers still show
    for (let k = 0; k < n; k++) {
      const y = base - (k + 1) * (bh + bg) + bg;
      body += `<rect class="drop" style="--d:${dly(i * 0.2 + k * 0.12)}" x="${cx - bw / 2}" y="${y}" width="${bw}" height="${bh}" rx="2.5" fill="${shade(t, 0.25 + (k / n) * 0.75)}"/>`;
    }
    body += `<text x="${cx}" y="${base - n * (bh + bg) - 8}" text-anchor="middle" font-size="20" fill="${t.text}">${v}</text>`;
    body += `<text x="${cx}" y="${base + 26}" text-anchor="middle" font-size="13" fill="${t.sub}">${label}</text>`;
  });
  body += sampleLabel(t, 610, 40, d.sample);
  return { w: W, h: H, body: frame(t, W, H, body), text: "$ gh stats commits PRs issues stars repos0123456789 Sample data", alt: `Stats: ${d.commits} commits, ${d.prs} pull requests, ${d.issues} issues, ${d.stars} stars, ${d.repos} repos` + (d.sample ? " (sample data)" : "") };
}

function languagesCard(t, d) {
  const W = 630, H = 330, total = d.languages.reduce((s, l) => s + l.size, 0) || 1;
  const top = d.languages.slice(0, 5).map((l, i) => ({
    name: l.name,
    pct: Math.round((l.size / total) * 100),
    color: l.color || shade(t, 0.25 + i * 0.18),
  }));
  let used = top.reduce((s, l) => s + l.pct, 0);
  if (used < 100) top.push({ name: "other", pct: 100 - used, color: shade(t, 0.15) });
  const seq = [];
  top.forEach((l) => { for (let k = 0; k < l.pct; k++) seq.push(l.color); });
  while (seq.length < 100) seq.push(t.pal[0]);
  let body = title(t, 40, 40, "$ languages --share");
  for (let i = 0; i < 100; i++) {
    const x = 40 + (i % 10) * 22, y = 70 + Math.floor(i / 10) * 22;
    body += `<rect class="pop" style="--d:${dly(i * 0.03)}" x="${x}" y="${y}" width="20" height="20" rx="3" fill="${seq[i]}"/>`;
  }
  top.forEach((l, i) => {
    const y = 90 + i * 34;
    body += `<rect x="300" y="${y - 12}" width="14" height="14" rx="3" fill="${l.color}"/>`;
    body += `<text x="324" y="${y}" font-size="16" fill="${t.text}">${esc(l.name)}</text>`;
    body += `<text x="590" y="${y}" text-anchor="end" font-size="16" fill="${t.sub}">${l.pct}%</text>`;
  });
  body += sampleLabel(t, 610, 310, d.sample);
  return { w: W, h: H, body: frame(t, W, H, body), text: "$ languages --share 0123456789% Sample data other " + top.map((l) => l.name).join(""), alt: "Languages: " + top.map((l) => `${l.name} ${l.pct}%`).join(", ") + (d.sample ? " (sample data)" : "") };
}

function streakCard(t, d) {
  const W = 1280, H = 330, days = d.contributions.days;
  const max = Math.max(1, ...days.map((x) => x.contributionCount));
  const cellOf = (c) => (c === 0 ? t.pal[0] : shade(t, Math.min(4, Math.ceil((c / max) * 4)) / 4));
  // longest run of active days
  let best = { len: 0, start: 0, end: -1 }, run = 0;
  days.forEach((x, i) => {
    run = x.contributionCount > 0 ? run + 1 : 0;
    if (run > best.len) best = { len: run, start: i - run + 1, end: i };
  });
  // current run (ending on the last day, or the day before if today is empty)
  let cur = 0;
  for (let i = days.length - 1; i >= 0 && days[i].contributionCount > 0; i--) cur++;
  if (cur === 0) for (let i = days.length - 2; i >= 0 && days[i].contributionCount > 0; i--) cur++;
  let body = title(t, 40, 40, "$ git log --streak --year");
  const x0 = 40, y0 = 70, p = 18;
  days.forEach((x, i) => {
    const w = Math.floor(i / 7), dow = i % 7;
    const X = x0 + w * p, Y = y0 + dow * p;
    const inBest = i >= best.start && i <= best.end && best.len > 0;
    if (inBest) {
      const k = i - best.start;
      body += `<rect class="glow" style="--base:${cellOf(x.contributionCount)};--hi:${t.pal[4]};--d:${dly(k * 0.08)}" x="${X}" y="${Y}" width="15" height="15" rx="3" fill="${cellOf(x.contributionCount)}"/>`;
    } else body += `<rect class="pop" style="--d:${dly(w * 0.02)}" x="${X}" y="${Y}" width="15" height="15" rx="3" fill="${cellOf(x.contributionCount)}"/>`;
  });
  const fmt = (i) => days[i]?.date ?? "";
  const lines = [
    `total      ${d.contributions.total} contributions`,
    `current    ${cur} days`,
    `longest    ${best.len} days  (${fmt(best.start)} to ${fmt(best.end)})`,
  ];
  lines.forEach((l, i) => {
    body += `<text x="40" y="${262 + i * 26}" font-size="17" fill="${i === 2 ? t.text : t.sub}">${esc(l)}</text>`;
  });
  body += sampleLabel(t, 1240, 40, d.sample);
  return { w: W, h: H, body: frame(t, W, H, body), text: "$ git log --streak --year total contributions current days longest to 0123456789-() Sample data", alt: `Streak: ${d.contributions.total} contributions in the last year, longest streak ${best.len} days` + (d.sample ? " (sample data)" : "") };
}

function projectsHeadingCard(t) {
  const W = 1280, H = 80;
  const body = `<text x="40" y="50" font-size="22" fill="${t.text}">$ ls projects/</text>`;
  return { w: W, h: H, body: frame(t, W, H, body), text: "$ ls projects/", alt: "Projects" };
}

function projectCard(t, p) {
  const W = 630, H = 170;
  let body = `<text x="30" y="46" font-size="20" fill="${t.text}">${esc(short(p.name, 40))}</text>`;
  body += `<text x="30" y="76" font-size="14" fill="${t.sub}">${esc(short(p.description, 66))}</text>`;
  body += `<circle cx="36" cy="106" r="6" fill="${shade(t, 0.75)}"/><text x="50" y="111" font-size="13" fill="${t.sub}">${esc(p.language)}</text>`;
  let x = 30;
  p.tags.forEach((tag) => {
    const w = tag.length * 8 + 22;
    body += `<rect x="${x}" y="126" width="${w}" height="26" rx="13" fill="${t.pal[0]}" stroke="${t.border}"/><text x="${x + w / 2}" y="144" text-anchor="middle" font-size="12" fill="${t.text}">${esc(tag)}</text>`;
    x += w + 8;
  });
  for (let i = 0; i < 10; i++) body += `<rect class="pop" style="--d:${dly(i * 0.08)}" x="${W - 40 - (9 - i) * 14}" y="20" width="10" height="10" rx="2" fill="${shade(t, i / 9)}"/>`;
  return { w: W, h: H, body: frame(t, W, H, body), text: p.name + p.description + p.language + p.tags.join("") + "0123456789", alt: `${p.name}: ${p.description}` };
}

function linkCard(t, l) {
  const W = 294, H = 72;
  let body = iconSvg(l.icon, 24, 22, 28, t.text, t.name);
  body += `<text x="70" y="44" font-size="17" fill="${t.text}">${esc(l.label)}</text>`;
  return { w: W, h: H, body: frame(t, W, H, body), text: l.label, alt: l.label };
}

function footerCard(t) {
  const W = 1280, H = 150, n = 40;
  let body = `<text x="40" y="50" font-size="20" fill="${t.text}">$ git push origin main</text>`;
  for (let i = 0; i < n; i++)
    body += `<rect class="pop" style="--d:${dly(0.3 + i * 0.1)}" x="${40 + i * 30}" y="75" width="22" height="22" rx="4" fill="${shade(t, 0.6 + (i / n) * 0.4)}"/>`;
  body += `<text x="40" y="128" font-size="18" class="fade" style="--d:4.6s" fill="${t.sub}">Everything up-to-date</text>`;
  return { w: W, h: H, body: frame(t, W, H, body), text: "$ git push origin main Everything up-to-date", alt: "Footer: git push origin main, Everything up-to-date" };
}

// ---------- wrap into an SVG with an embedded subset font ----------
async function toSvg(theme, card) {
  const chars = [...new Set(card.text + " abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,:;!?()-_/+%&'\"<>=$~@#*[] ")].join("");
  const sub = await subsetFont(fontBuf, chars, { targetFormat: "woff2" });
  const b64 = Buffer.from(sub).toString("base64");
  const t = THEMES[theme];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${card.w}" height="${card.h}" viewBox="0 0 ${card.w} ${card.h}" role="img" aria-label="${esc(card.alt)}">
<title>${esc(card.alt)}</title>
<style>
@font-face{font-family:'JBM';src:url(data:font/woff2;base64,${b64}) format('woff2')}
text{font-family:'JBM',monospace}
${CSS}
</style>
${card.body}
</svg>
`;
}

// ---------- build ----------
const cardsDir = join(here, "cards");
await mkdir(cardsDir, { recursive: true });

const specs = {
  header: (t) => headerCard(t, data),
  about: (t) => aboutCard(t),
  stack: (t) => stackCard(t),
  stats: (t) => statsCard(t, data),
  languages: (t) => languagesCard(t, data),
  streak: (t) => streakCard(t, data),
  "projects-heading": (t) => projectsHeadingCard(t),
  ...Object.fromEntries(cfg.projects.map((p, i) => [`project-${i + 1}`, (t) => projectCard(t, p)])),
  ...Object.fromEntries(cfg.links.map((l, i) => [`link-${i + 1}`, (t) => linkCard(t, l)])),
  footer: (t) => footerCard(t),
};

const sizes = {};
for (const [name, make] of Object.entries(specs)) {
  for (const theme of ["light", "dark"]) {
    const card = await make(THEMES[theme]);
    const svg = await toSvg(theme, card);
    await writeFile(join(cardsDir, `${name}-${theme}.svg`), svg);
    sizes[name] = card;
  }
}

// ---------- README ----------
const pic = (name, alt, width) =>
  `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><img src="profile/cards/${name}-light.svg" alt="${esc(alt)}" width="${width}"></picture>`;
const link = (name, href, alt, width) => `<a href="${href}">${pic(name, alt, width)}</a>`;

const projectCards = cfg.projects.map((p, i) => link(`project-${i + 1}`, p.url, `${p.name}: ${p.description}`, "49%")).join("\n  ");
const linkButtons = cfg.links.map((l, i) => link(`link-${i + 1}`, l.url, l.label, "23%")).join("\n  ");

const readme = `<p align="center">
  ${pic("header", sizes.header.alt, "100%")}
</p>

<p align="center">
  ${pic("about", sizes.about.alt, "100%")}
</p>

<p align="center">
  ${pic("stack", sizes.stack.alt, "100%")}
</p>

<p align="center">
  ${pic("stats", sizes.stats.alt, "49%")}
  ${pic("languages", sizes.languages.alt, "49%")}
</p>

<p align="center">
  ${pic("streak", sizes.streak.alt, "100%")}
</p>

<p align="center">
  ${pic("projects-heading", "Projects", "100%")}
</p>

<p align="center">
  ${projectCards}
</p>

<p align="center">
  ${linkButtons}
</p>

<p align="center">
  ${pic("footer", sizes.footer.alt, "100%")}
</p>
`;
await writeFile(join(root, "README.md"), readme);
console.log(`Rendered ${Object.keys(specs).length * 2} cards and README.md (${data.sample ? "sample data" : "real data"}).`);
