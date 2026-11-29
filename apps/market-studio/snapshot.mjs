// Today's all-stock collection in data/snapshot-YYYYMMDD.json so a reload or restart resumes instead of starting over.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export const kstDate = (date = new Date()) => new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'}).format(date).replaceAll('-', '');

export function createSnapshotStore(dir, now = () => new Date(), delay = 2000) {
  let day = null, entries = {}, timer = null, writing = Promise.resolve();
  const file = d => join(dir, `snapshot-${d}.json`);
  async function current() {
    const today = kstDate(now());
    if (today !== day) {
      if (timer) await flush(); // finish yesterday's file before switching
      day = today;
      try { entries = JSON.parse(await readFile(file(day), 'utf8')).entries || {}; } catch { entries = {}; }
    }
    return entries;
  }
  async function flush() {
    clearTimeout(timer); timer = null;
    const data = JSON.stringify({date: day, savedAt: now().toISOString(), entries}), target = file(day), temp = `${target}.${process.pid}.tmp`;
    writing = writing.then(async () => {
      await mkdir(dir, {recursive: true});
      await writeFile(temp, data, 'utf8');
      await rename(temp, target);
    });
    return writing;
  }
  return {
    async get() { return {date: kstDate(now()), entries: await current()}; },
    async put(code, entry) {
      (await current())[code] = entry;
      timer ??= setTimeout(() => flush().catch(() => {}), delay);
    },
    flush,
  };
}
