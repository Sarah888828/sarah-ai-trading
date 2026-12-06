// Where the 매매일지 lives: the market-studio-store D1 (journal table) when it answers, otherwise a file on this
// server (data/journal.json), which the phone (through Tailscale) and the PC both read through this server.
// When the store starts answering, entries kept in the file are uploaded once and the file is renamed.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pick } from './journal.mjs';

export function createJournalStore({store, file, now = () => new Date()}) {
  let writing = Promise.resolve();
  const readFileRows = async () => { try { return JSON.parse(await readFile(file, 'utf8')).rows || []; } catch { return []; } };
  const writeFileRows = rows => (writing = writing.then(async () => {
    await mkdir(dirname(file), {recursive: true});
    const temp = `${file}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify({savedAt: now().toISOString(), rows}), 'utf8');
    await rename(temp, file);
  }));
  // The store is used only when GET /v1/journal works (a store without the journal migration answers 404).
  async function storeRows() {
    if (!store) return {ok: false, why: '기록 저장소(STORE_URL·STORE_TOKEN)가 설정되지 않았습니다.'};
    try { return {ok: true, rows: (await store.send('GET', '/v1/journal')).rows || []}; }
    catch (error) { return {ok: false, why: /404/.test(error.message) ? '기록 저장소에 일지 기능이 아직 배포되지 않았습니다.' : `기록 저장소에 연결하지 못했습니다(${error.name === 'TimeoutError' ? '응답 없음' : error.message}).`}; }
  }
  async function uploadFile() {
    const pending = await readFileRows();
    if (!pending.length) return 0;
    for (let i = 0; i < pending.length; i += 500) await store.send('POST', '/v1/journal', {rows: pending.slice(i, i + 500).map(pick)});
    await writing; await rename(file, file.replace(/\.json$/, `-uploaded-${now().toISOString().slice(0, 10)}.json`));
    return pending.length;
  }
  return {
    async list() {
      const s = await storeRows();
      if (s.ok) {
        const uploaded = await uploadFile().catch(() => 0);
        return {where: 'store', rows: uploaded ? (await storeRows()).rows || s.rows : s.rows, note: uploaded ? `이 PC 파일에 있던 ${uploaded}건을 기록 저장소로 옮겼습니다.` : null};
      }
      return {where: 'file', rows: await readFileRows(), note: `${s.why} 이 PC의 서버 파일(data/journal.json)에 저장합니다. 휴대폰도 이 서버로 열면 같은 일지가 보입니다.`};
    },
    async save(row) {
      if ((await storeRows()).ok) { await store.send('POST', '/v1/journal', {rows: [pick(row)]}); return 'store'; }
      const rows = (await readFileRows()).filter(r => r.id !== row.id);
      await writeFileRows([...rows, pick(row)]);
      return 'file';
    },
    async remove(id) {
      if ((await storeRows()).ok) { await store.send('DELETE', `/v1/journal?id=${encodeURIComponent(id)}`); return 'store'; }
      await writeFileRows((await readFileRows()).filter(r => r.id !== id));
      return 'file';
    },
  };
}
