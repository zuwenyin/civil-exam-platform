/**
 * 资料分析材料回填：把 tiku 源库里的材料正文/绑定回填进 app 库。
 *
 * 背景：legacy 导入时只有 146/8161 道资料分析题带上了 material_id，其余都是「裸题」。
 * 组卷时会把裸题剔除（否则卷面材料时有时无），导致资料分析题库几乎不可用。
 *
 * 用法：
 *   node scripts/backfill-materials.mjs --dry-run     # 只统计，不写库
 *   node scripts/backfill-materials.mjs               # 写库（自动备份）
 *
 * 数据来源（本地一次性产物，不入库）：
 *   .tmp-tiku/tiku.db         papers(name) / questions(questionId, contentHtml, options)
 *   .tmp-tiku/tiku-index.db   q_materials(material_id, subject, content) / q_material_map(question_id, material_id)
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const DB_PATH = join(ROOT, 'packages/server/data/civil-exam.db');
const TIKU_DIR = join(ROOT, '.tmp-tiku');
const IMG_DIR = join(ROOT, 'packages/server/data/images/90-图片');

const dryRun = process.argv.includes('--dry-run');

// ---------- 归一化 ----------
/** 题干/选项归一化：去图片、去标签、解实体、去空白 —— 只用于比对，不用于落库 */
const norm = (s) =>
  String(s)
    .replace(/<img[^>]*>/gi, '').replace(/\{\{img:[^}]*\}\}/g, '')
    .replace(/<[^>]*>/g, '').replace(/&nbsp;/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/\s+/g, '').toLowerCase();

// ---------- 图片映射 ----------
const localImgs = new Map(); // 文件名 → 相对 images/ 的路径
for (const d of ['题目图', '公式图']) {
  for (const f of readdirSync(join(IMG_DIR, d))) localImgs.set(f, `90-图片/${d}/${f}`);
}
function imgToLocal(url) {
  const t = url.match(/tarzan\/images\/([0-9a-zA-Z]+)\.(png|jpe?g|gif)/i);
  if (t) {
    for (const e of ['webp', 'png', 'jpg', 'gif']) {
      const p = localImgs.get(`${t[1]}.${e}`);
      if (p) return p;
    }
    return null;
  }
  const f = url.match(/formulas\?latex=([^&"' ]+)/);
  if (f) {
    const h = createHash('sha1').update(decodeURIComponent(f[1])).digest('hex').slice(0, 16);
    return localImgs.get(`formula-${h}.webp`) ?? null;
  }
  return null;
}

/** tiku HTML → app 纯文本 + {{img:路径}} */
function htmlToApp(html) {
  let s = String(html);
  const imgs = [];
  s = s.replace(/<img[^>]*src=["']([^"']+)["'][^>]*>/gi, (_, src) => {
    const p = imgToLocal(src);
    imgs.push(p); // null 也占位，保持序号对齐
    return `\uE000${imgs.length - 1}\uE001`; // 私有区字符做占位，避开控制字符
  });
  s = s.replace(/<\/p>|<br\s*\/?>|<\/div>|<\/tr>|<p[^>]*>/gi, '\n');
  s = s.replace(/<\/td>|<\/th>/gi, ' ');
  s = s.replace(/<[^>]+>/g, '');
  s = s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&ldquo;/g, '“').replace(/&rdquo;/g, '”');
  s = s.replace(/[ \t]+/g, ' ');
  s = s.replace(/\n{3,}/g, '\n\n');
  s = s.split('\n').map((l) => l.trim()).join('\n').trim();
  s = s.replace(/\uE000(\d+)\uE001/g, (_, i) => (imgs[Number(i)] ? `{{img:${imgs[Number(i)]}}}` : ''));
  return s.replace(/\n{3,}/g, '\n\n').trim();
}

// ---------- 打开源库 ----------
if (!existsSync(DB_PATH)) throw new Error(`找不到 app 库: ${DB_PATH}`);
if (!existsSync(join(TIKU_DIR, 'tiku.db'))) throw new Error(`找不到源库: ${TIKU_DIR}/tiku.db`);
if (!existsSync(join(TIKU_DIR, 'tiku-index.db'))) throw new Error(`找不到源库: ${TIKU_DIR}/tiku-index.db`);

const tk = new DatabaseSync(join(TIKU_DIR, 'tiku.db'), { readOnly: true });
const ix = new DatabaseSync(join(TIKU_DIR, 'tiku-index.db'), { readOnly: true });
const app = new DatabaseSync(DB_PATH, { readOnly: dryRun });

// ---------- 建索引 ----------
console.log('读取源库…');
const paperName = new Map();
for (const p of tk.prepare('SELECT id, name FROM papers').all()) paperName.set(p.id, String(p.name).trim());

/** (卷名, 归一化题干) → [{ qid, options }] */
const tikuByKey = new Map();
for (const q of tk.prepare('SELECT paperId, questionId, contentHtml, options FROM questions ORDER BY rowid').all()) {
  const pn = paperName.get(q.paperId);
  if (!pn) continue;
  const k = `${pn}\u0000${norm(q.contentHtml)}`;
  const arr = tikuByKey.get(k);
  const item = { qid: q.questionId, options: q.options };
  if (arr) { if (!arr.some((c) => c.qid === q.questionId)) arr.push(item); }
  else tikuByKey.set(k, [item]);
}

/** material_id → 正文 HTML */
const matHtml = new Map();
for (const m of ix.prepare('SELECT material_id, subject, content FROM q_materials').all()) {
  if (!matHtml.has(m.material_id)) matHtml.set(m.material_id, m.content);
}
/** tiku question_id → material_id（只保留材料正文存在的映射） */
const qidToMat = new Map();
for (const r of ix.prepare('SELECT question_id, material_id FROM q_material_map').all()) {
  if (r.material_id == null || !matHtml.has(r.material_id)) continue;
  if (!qidToMat.has(r.question_id)) qidToMat.set(r.question_id, r.material_id);
}

const parseOpts = (raw, isApp) => {
  try {
    const v = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v.map((o) => norm(isApp ? o : (typeof o === 'string' ? o : (o?.content ?? o?.text ?? ''))));
  } catch { return []; }
};

/** 绑定单个 app 题 → tiku material_id（失败返回 null） */
function bindMaterial(q) {
  const cands = tikuByKey.get(`${String(q.paper_title ?? '').trim()}\u0000${norm(q.stem)}`);
  if (!cands || !cands.length) return null;
  if (cands.length === 1) return qidToMat.get(cands[0].qid) ?? null;
  // 同卷同题干多道 → 用选项内容消歧，必须唯一胜出
  const ao = parseOpts(q.options_json, true);
  const scored = cands
    .map((c) => {
      const to = parseOpts(c.options, false);
      let hit = 0;
      for (const a of ao) if (a && to.some((t) => t === a || (t && (t.includes(a) || t.includes(a))))) hit++;
      return { c, score: hit };
    })
    .sort((x, y) => y.score - x.score);
  if (!scored.length || scored[0].score === 0) return null;
  if (scored[1] && scored[0].score === scored[1].score) return null;
  return qidToMat.get(scored[0].c.qid) ?? null;
}

// ---------- 占位材料剔除 ----------
const PLACEHOLDER = /全力以赴征集/;
/**
 * 可用材料判定：占位文案一律剔除；
 * 正文够长就算可用；正文极短但有能落到本地的图片也算可用
 * （资料分析的材料常是一整张表格/柱状图，文字只有「根据以下资料」几个字）。
 */
const usableMat = (mid) => {
  const html = matHtml.get(mid);
  if (!html) return false;
  if (PLACEHOLDER.test(String(html))) return false;
  if (norm(html).length >= 40) return true;
  return [...String(html).matchAll(/<img[^>]*src=["']([^"']+)["']/gi)].some((m) => imgToLocal(m[1]));
};

// ---------- 主流程 ----------
const daQs = app
  .prepare("SELECT id, paper_id, paper_title, stem, options_json, material_id FROM questions WHERE module = '资料分析'")
  .all();
console.log(`资料分析题 ${daQs.length} 道（已有材料 ${daQs.filter((q) => q.material_id).length}）`);

const updates = [];      // { qid, mid }
const stats = { recovered: 0, keepExisting: 0, noMatch: 0, noMaterial: 0, placeholder: 0, unusable: 0 };
for (const q of daQs) {
  const mid = bindMaterial(q);
  if (mid == null) {
    // 绑不上：原有材料保留（正文在 materials 表里是好的），否则留空
    if (q.material_id) stats.keepExisting++; else stats.noMatch++;
    continue;
  }
  const html = matHtml.get(mid);
  if (!html) { stats.noMaterial++; if (q.material_id) stats.keepExisting++; continue; }
  if (!usableMat(mid)) {
    if (PLACEHOLDER.test(String(html))) stats.placeholder++;
    else stats.unusable++;
    if (q.material_id) stats.keepExisting++;
    continue;
  }
  updates.push({ qid: q.id, mid });
  stats.recovered++;
}
console.log('绑定结果:', JSON.stringify(stats));

// ---------- 材料落库 + 题绑定 ----------
const newMid = (mid) => `tk-${mid}`;
const matRows = new Map();  // app material id → { title, text }
const matPaper = new Map(); // tiku mid → 首见卷 { paper_id, paper_title }
const qById = new Map(daQs.map((q) => [q.id, q]));
for (const u of updates) {
  if (matPaper.has(u.mid)) continue;
  const q = qById.get(u.qid);
  matPaper.set(u.mid, { paper_id: q.paper_id, paper_title: String(q.paper_title ?? '').trim() });
}
/** 标题 = "<卷名> 材料N"，N 按材料在该卷内的首次出现顺序递增 */
const seqByPaper = new Map();
for (const [mid, { paper_id, paper_title }] of matPaper) {
  const n = (seqByPaper.get(paper_id) ?? 0) + 1;
  seqByPaper.set(paper_id, n);
  matRows.set(newMid(mid), {
    title: `${paper_title || '资料分析'} 材料${n}`,
    text: htmlToApp(matHtml.get(mid)),
  });
}

console.log(`待写入材料 ${matRows.size} 份，待更新题目 ${updates.length} 道`);

// 空正文自检
const empties = [...matRows.entries()].filter(([, m]) => m.text.length < 20);
if (empties.length) {
  console.log(`⚠️ 空正文材料 ${empties.length} 份，已剔除`);
  for (const [id] of empties) matRows.delete(id);
}
const keptMids = new Set([...matRows.keys()].map((id) => id.replace(/^tk-/, '')));
const finalUpdates = updates.filter((u) => keptMids.has(String(u.mid)));

// 去掉图片却造成图表缺失的材料统计
let withImgMarker = 0;
for (const [, m] of matRows) if (m.text.includes('{{img:')) withImgMarker++;
console.log(`含图片标记的材料 ${withImgMarker} / ${matRows.size}`);

if (dryRun) {
  console.log('\n[dry-run] 未写入。样例：');
  for (const [id, m] of [...matRows].slice(0, 2)) {
    console.log(`\n--- ${id} | ${m.title} | ${m.text.length} 字 ---`);
    console.log(m.text.slice(0, 220));
  }
  process.exit(0);
}

// ---------- 备份 + 写入 ----------
const backup = `${DB_PATH}.bak-backfill-${Date.now()}`;
copyFileSync(DB_PATH, backup);
console.log(`已备份 → ${backup}`);

const insMat = app.prepare('INSERT OR REPLACE INTO materials (id, title, text) VALUES (?, ?, ?)');
const updQ = app.prepare('UPDATE questions SET material_id = ? WHERE id = ?');

app.exec('BEGIN');
try {
  for (const [id, m] of matRows) insMat.run(id, m.title, m.text);
  for (const u of finalUpdates) updQ.run(newMid(u.mid), u.qid);
  app.exec('COMMIT');
} catch (e) {
  app.exec('ROLLBACK');
  throw e;
}

const after = app
  .prepare("SELECT COUNT(*) n, COUNT(material_id) m FROM questions WHERE module = '资料分析'")
  .get();
const mats = app.prepare('SELECT COUNT(*) n FROM materials').get();
console.log(`\n完成：资料分析 ${after.n} 题，有材料 ${after.m} 题；materials 共 ${mats.n} 份`);
console.log(`题目更新 ${finalUpdates.length} 条，材料写入 ${matRows.size} 条`);
