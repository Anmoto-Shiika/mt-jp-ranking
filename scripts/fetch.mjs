// players.txt のアカウントの自己ベストを monkeytype 公開APIから取得し data.json に保存する
// 環境変数 ONLY にユーザー名を入れると、その1人だけ取得して残りは前回の記録を使う
import { readFile, writeFile } from "node:fs/promises";

const API = "https://api.monkeytype.com/users/";
const MODES = { time: ["15", "30", "60", "120"], words: ["10", "25", "50", "100"] };
const WAIT_MS = 2500; // APIのレート制限(毎分30回程度)を超えないよう間隔をあける
const ONLY = (process.env.ONLY || "").trim().toLowerCase();

// 1行に「ユーザー名」または「ユーザー名 表示名」（間は半角か全角スペース）
const entries = [];
const seen = new Set();
for (const line of (await readFile("players.txt", "utf8")).split(/\r?\n/)) {
  // コピー＆ペーストで紛れ込む見えない文字（ゼロ幅スペースなど）を取り除く
  const t = line.replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").trim();
  if (!t || t.startsWith("#")) continue;
  const [name, ...rest] = t.split(/\s+/);
  if (seen.has(name.toLowerCase())) continue;
  seen.add(name.toLowerCase());
  let alias = rest.join(" ").trim();
  // 全体が括弧で囲まれているときだけ外す（途中の括弧はそのまま）
  const wrap = alias.match(/^[(（](.*)[)）]$/);
  if (wrap && !/[()（）]/.test(wrap[1])) alias = wrap[1].trim();
  entries.push({ name, alias });
}

const prev = {};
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

// 対策2: 歴代ランキングなので記録を下げない。新しい記録が前回より低いか空なら前回の記録を残す
// 更新したときは、更新前の記録を prev に残す（「最近の更新」で 旧wpm → 新wpm と出すため）
const keepBetter = (now, before) => {
  if (!before) return now;
  if (!now || now.wpm <= before.wpm) return before;
  return { ...now, prev: { wpm: before.wpm, timestamp: before.timestamp } };
};
// 前回の記録（time だけだった旧形式のデータにも対応）
const oldPb = (old, mode, m) => {
  const pb = old?.pb;
  if (!pb) return null;
  if (pb[mode] && typeof pb[mode] === "object" && !("wpm" in pb[mode])) return pb[mode][m] || null;
  return mode === "time" ? pb[m] || null : null;
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const players = [];
// ランキングに追加された日時。前回のデータにいなかった人だけ今の時刻を入れる
// （この仕組みを入れる前から登録済みの人や、初回の集計では 0 = 不明）
const NOW = Date.now();
const firstRun = Object.keys(prev).length === 0;
const joined = old => old ? (old.joinedAt ?? 0) : (firstRun ? 0 : NOW);

for (const { name, alias } of entries) {
  const old = prev[name.toLowerCase()];
  if (ONLY && name.toLowerCase() !== ONLY && old) { players.push({ ...old, alias, joinedAt: joined(old) }); continue; }
  try {
    const res = await fetch(API + encodeURIComponent(name) + "/profile", {
      headers: { "User-Agent": "jp-monkeytype-ranking (GitHub Actions)" }
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const { data } = await res.json();
    // 対策1: データの形が想定と違うときは失敗扱いにして、前回の記録を残す
    if (!data || typeof data.personalBests !== "object" || data.personalBests === null)
      throw new Error("自己ベストの項目が見つからない（データの形が変わった可能性）");
    const pb = {};
    for (const [mode, list] of Object.entries(MODES)) {
      pb[mode] = {};
      for (const m of list) pb[mode][m] = keepBetter(best(data.personalBests[mode]?.[m]), oldPb(old, mode, m));
    }
    players.push({
      name: data?.name || name, alias, pb, ok: true, joinedAt: joined(old),
      discordId: data?.discordId || null, discordAvatar: data?.discordAvatar || null
    });
    console.log("ok   ", name);
  } catch (e) {
    // 取得に失敗したら前回の記録を残す
    players.push(old ? { ...old, alias, joinedAt: joined(old), ok: false } : { name, alias, pb: {}, joinedAt: joined(old), ok: false });
    console.log("fail ", name, e.message);
  }
  await sleep(WAIT_MS);
}

await writeFile("data.json", JSON.stringify({ updatedAt: new Date().toISOString(), players }, null, 1) + "\n");
console.log(`done: ${players.length} players`);
