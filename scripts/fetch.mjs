// players.txt のアカウントの自己ベストを monkeytype 公開APIから取得し data.json に保存する
import { readFile, writeFile } from "node:fs/promises";

const API = "https://api.monkeytype.com/users/";
const MODES = ["15", "60"];
const WAIT_MS = 2500; // APIのレート制限(毎分30回程度)を超えないよう間隔をあける

const names = [...new Set(
  (await readFile("players.txt", "utf8"))
    .split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith("#"))
)];

let prev = {};
try {
  const old = JSON.parse(await readFile("data.json", "utf8"));
  for (const p of old.players || []) prev[p.name.toLowerCase()] = p;
} catch {}

// 公式リーダーボードと同じ条件(英語・句読点なし・数字なし・normal・lazyなし)の最高記録
function best(list) {
  const ok = (list || []).filter(r =>
    r.language === "english" && !r.punctuation && !r.numbers &&
    (r.difficulty ?? "normal") === "normal" && !r.lazyMode);
  ok.sort((a, b) => b.wpm - a.wpm);
  const r = ok[0];
  return r ? { wpm: r.wpm, acc: r.acc, raw: r.raw, consistency: r.consistency, timestamp: r.timestamp } : null;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const players = [];

for (const name of names) {
  try {
    const res = await fetch(API + encodeURIComponent(name) + "/profile", {
      headers: { "User-Agent": "jp-monkeytype-ranking (GitHub Actions)" }
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const { data } = await res.json();
    const pb = {};
    for (const m of MODES) pb[m] = best(data?.personalBests?.time?.[m]);
    players.push({ name: data?.name || name, pb, ok: true });
    console.log("ok   ", name);
  } catch (e) {
    // 取得に失敗したら前回の記録を残す
    const old = prev[name.toLowerCase()];
    players.push(old ? { ...old, ok: false } : { name, pb: {}, ok: false });
    console.log("fail ", name, e.message);
  }
  await sleep(WAIT_MS);
}

await writeFile("data.json", JSON.stringify({ updatedAt: new Date().toISOString(), players }, null, 1) + "\n");
console.log(`done: ${players.length} players`);
