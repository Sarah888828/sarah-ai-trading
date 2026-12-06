// Market-tab aggregates over the master list and today's snapshot entries. Pure; shared by browser and tests.
// list: master.json rows {code, name, market, kind, cap}; entries: {code: metrics}; sectors: {code: name}.
export const sectorOf = (item, sectors) => sectors[item.code] || (item.kind === 'STOCK' ? '업종 미분류' : item.kind);

export function heatmapGroups(list, entries, sectors) {
  const groups = new Map();
  for (const item of list) {
    if (!(item.cap > 0)) continue;
    const label = sectorOf(item, sectors);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push({code: item.code, name: item.name, label: item.name, value: item.cap, change: entries[item.code]?.change ?? null});
  }
  return [...groups].map(([label, items]) => ({label, items}));
}

// Market-cap weighted change per sector, using only collected stocks. key picks the entry field (return5, return20 for 1주·1개월).
export function sectorRanking(list, entries, sectors, key = 'change') {
  const rows = new Map();
  for (const item of list) {
    const label = sectorOf(item, sectors);
    const row = rows.get(label) || {sector: label, total: 0, collected: 0, up: 0, down: 0, weighted: 0, cap: 0};
    rows.set(label, row);
    row.total++;
    const change = entries[item.code]?.[key];
    if (!Number.isFinite(change)) continue;
    row.collected++;
    if (change > 0) row.up++; else if (change < 0) row.down++;
    if (item.cap > 0) { row.weighted += change * item.cap; row.cap += item.cap; }
  }
  return [...rows.values()].filter(r => r.cap > 0).map(({weighted, cap, ...r}) => ({...r, change: weighted / cap})).sort((a, b) => b.change - a.change);
}

function collected(list, entries) {
  return list.filter(item => Number.isFinite(entries[item.code]?.change)).map(item => ({...item, ...entries[item.code]}));
}
export function topMovers(list, entries, n = 20) {
  const rows = collected(list, entries).sort((a, b) => b.change - a.change);
  return {gainers: rows.filter(r => r.change > 0).slice(0, n), losers: rows.filter(r => r.change < 0).reverse().slice(0, n)};
}
// Today's volume ÷ average of the previous 20 daily volumes (metrics.volumeRatio).
export function volumeSurge(list, entries, n = 20) {
  return collected(list, entries).filter(r => Number.isFinite(r.volumeRatio) && r.volume > 0).sort((a, b) => b.volumeRatio - a.volumeRatio).slice(0, n);
}

// Trade dates of the collected entries: the most common one, how many differ, how many predate the tradeDate field.
export function tradeDates(entries) {
  const count = new Map();
  let missing = 0;
  for (const e of Object.values(entries)) {
    if (!e.tradeDate) { missing++; continue; }
    count.set(e.tradeDate, (count.get(e.tradeDate) || 0) + 1);
  }
  const [main = null, mainCount = 0] = [...count].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0] || [];
  const total = [...count.values()].reduce((s, n) => s + n, 0);
  return {main, other: total - mainCount, missing};
}

// 거래대금 상위 for one market (KOSPI/KOSDAQ), stocks only. tradeValue (원) comes from the 나무 quote's acml_tr_pbmn;
// entries collected before that field was saved fall back to price × volume and are flagged `estimated`.
export function tradeValueTop(list, entries, market, n = 10) {
  return collected(list, entries).filter(r => r.market === market && r.kind === 'STOCK').map(r => {
    const exact = Number.isFinite(r.tradeValue) && r.tradeValue > 0;
    const value = exact ? r.tradeValue : r.price > 0 && r.volume > 0 ? r.price * r.volume : null;
    return {...r, value, estimated: !exact};
  }).filter(r => r.value !== null).sort((a, b) => b.value - a.value).slice(0, n);
}
