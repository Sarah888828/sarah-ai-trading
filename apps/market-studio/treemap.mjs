// Squarified treemap (Bruls et al.): tile area is proportional to value. Shared by every heatmap.
export function squarify(items, x, y, w, h) {
  const total = items.reduce((s, i) => s + (i.value > 0 ? i.value : 0), 0);
  if (!total || w <= 0 || h <= 0) return [];
  const scale = w * h / total;
  const nodes = items.filter(i => i.value > 0).sort((a, b) => b.value - a.value).map(item => ({item, area: item.value * scale}));
  const out = [];
  let rect = {x, y, w, h}, row = [];
  const worst = (list, side) => {
    const sum = list.reduce((s, n) => s + n.area, 0), max = Math.max(...list.map(n => n.area)), min = Math.min(...list.map(n => n.area));
    return Math.max(side * side * max / (sum * sum), sum * sum / (side * side * min));
  };
  for (let i = 0; i < nodes.length;) {
    const side = Math.min(rect.w, rect.h);
    if (!row.length || worst([...row, nodes[i]], side) <= worst(row, side)) row.push(nodes[i++]);
    else { rect = placeRow(row, rect, out); row = []; }
  }
  if (row.length) placeRow(row, rect, out);
  return out;
}
function placeRow(row, r, out) {
  const sum = row.reduce((s, n) => s + n.area, 0);
  if (r.w >= r.h) {
    const width = sum / r.h;
    let top = r.y;
    for (const n of row) { const height = n.area / width; out.push({item: n.item, x: r.x, y: top, w: width, h: height}); top += height; }
    return {x: r.x + width, y: r.y, w: r.w - width, h: r.h};
  }
  const height = sum / r.w;
  let left = r.x;
  for (const n of row) { const width = n.area / height; out.push({item: n.item, x: left, y: r.y, w: width, h: height}); left += width; }
  return {x: r.x, y: r.y + height, w: r.w, h: r.h - height};
}

// Korean convention: rise = red, fall = blue, diverging from a neutral gray at 0% and saturating at ±3%.
// null (no data) also returns the gray; drawTiles stripes those tiles so they never read as 0%.
// Poles match the DESIGN.md rise (#C4262F) and fall (#1A5BC4) tokens.
const NEUTRAL = [176, 182, 192];
function changeRgb(change) {
  if (change === null || change === undefined || !Number.isFinite(change)) return NEUTRAL;
  const t = Math.min(1, Math.abs(change) / 3), pole = change >= 0 ? [196, 38, 47] : [26, 91, 196];
  return pole.map((c, i) => Math.round(NEUTRAL[i] + (c - NEUTRAL[i]) * t));
}
export function changeColor(change) { return `rgb(${changeRgb(change)})`; }
// Labels take whichever of white or black contrasts more with the tile, which is always at least 4.58:1 (WCAG AA).
const luminance = rgb => { const [r, g, b] = rgb.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const lightTile = change => luminance(changeRgb(change)) > 0.179;
export const pct = (n, digits = 2) => n === null || n === undefined || !Number.isFinite(n) ? 'N/A' : `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`;

// items: [{value, label, change, title, onClick}]; draws absolutely positioned buttons inside `el`.
export function renderTreemap(el, items) {
  el.replaceChildren();
  el.style.position = 'relative';
  drawTiles(el, squarify(items, 0, 0, el.clientWidth, el.clientHeight));
}

// groups: [{label, items}]; groups are sized by their total value, each with a name strip on top.
export function renderGroupedTreemap(el, groups) {
  el.replaceChildren();
  el.style.position = 'relative';
  const boxes = squarify(groups.map(g => ({...g, value: g.items.reduce((s, i) => s + (i.value > 0 ? i.value : 0), 0)})), 0, 0, el.clientWidth, el.clientHeight);
  for (const box of boxes) {
    const strip = box.h > 40 && box.w > 50 ? 15 : 0;
    if (strip) {
      const head = document.createElement('div');
      head.className = 'tm-group';
      head.style.cssText = `left:${box.x}px;top:${box.y}px;width:${box.w}px`;
      head.textContent = box.item.label;
      el.appendChild(head);
    }
    drawTiles(el, squarify(box.item.items, box.x, box.y + strip, box.w, box.h - strip));
  }
}

function drawTiles(el, tiles) {
  const fragment = document.createDocumentFragment();
  for (const t of tiles) {
    const tile = document.createElement('button');
    tile.className = 'tm-tile';
    tile.style.cssText = `left:${t.x}px;top:${t.y}px;width:${t.w}px;height:${t.h}px;background-color:${changeColor(t.item.change)}`;
    if (!Number.isFinite(t.item.change)) tile.classList.add('tm-none');
    if (lightTile(t.item.change)) tile.classList.add('tm-light');
    tile.title = t.item.title || t.item.label;
    tile.setAttribute('aria-label', `${t.item.label} ${pct(t.item.change)}`);
    // Small tiles stay unlabelled (the tooltip and aria-label carry the name); only roomy tiles get name + %.
    if (t.w >= 64 && t.h >= 36) {
      if (t.w >= 130 && t.h >= 80) tile.classList.add('tm-big');
      const name = document.createElement('span');
      name.textContent = t.item.label;
      const value = document.createElement('strong');
      value.textContent = pct(t.item.change);
      tile.append(name, value);
      // Optional second figure (e.g. today's profit in won) when the tile has room for a third line.
      if (t.item.sub && t.h > 52 && t.w > 70) { const sub = document.createElement('em'); sub.textContent = t.item.sub; tile.append(sub); }
    }
    if (t.item.onClick) tile.onclick = t.item.onClick;
    // Only labelled tiles take keyboard focus; thousands of tiny tiles would trap Tab (search reaches every stock).
    if (!t.item.onClick || !tile.childElementCount) tile.tabIndex = -1;
    fragment.appendChild(tile);
  }
  el.appendChild(fragment);
}
