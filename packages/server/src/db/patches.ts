/**
 * 内容数据补丁（题目库 / 材料）——**只补不改**，每次启动自愈式对齐（幂等）。
 *
 * 背景：`data/*.db` 不进 git（每人的作答、收藏、闯关进度都在同一个文件里）；但题目库的内容修正
 * （材料正文、题→材料绑定）必须随代码下发，否则「拉下来就有」做不到。
 * 折中：修正抽成 `data/patches/*.json` 随 git 走，服务启动时对齐，meta 表记一份应用记录。
 *
 * 安全边界（「不影响别人现有数据」的全部理由）：
 * - materials 只 upsert `tk-` 前缀（补丁自己带来的），不碰历史材料；
 * - bindings 只写 `material_id IS NULL` 的行 —— 别人已有的绑定绝不会被覆盖；
 * - 只有补丁显式列出的 rebindings 才会覆盖既有绑定（人工核对过的纠错）；值为 null 即解绑。
 * - 补丁里指向的题在本库不存在时**逐条跳过**（题库未导入、或题 id 与上游不同），不整份放弃：
 *   每条绑定/材料互为独立且幂等，部分命中不会造成半错配；没被任何命中绑定引用的材料不写入。
 * - 只在真的要写库时才 VACUUM INTO 一份完整备份（`.db.bak-patch-<ts>`，已被 gitignore）。
 *
 * 为什么不用「应用过就永久跳过」的标记：用户可能重新导入某份试卷（`pnpm import:data` 非 --merge 会
 * 删掉该卷题目重建），绑定会随之丢失。每次启动廉价比对一遍（毫秒级），发现漂移就补回来。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { M_SET } from './queries.js';

export interface DataPatchFile {
  id: string;
  description?: string;
  materials?: { id: string; title: string; text: string }[];
  /** [questionId, materialId]，仅在 material_id 为空时写入 */
  bindings?: [string, string][];
  /** [questionId, materialId 或 null]，显式覆盖既有绑定；null 表示解绑（题干自带材料/错配） */
  rebindings?: [string, string | null][];
}

export interface DataPatchResult {
  /** 本次真正有写入的补丁 id */
  applied: string[];
  materials: number;
  bindings: number;
  rebindings: number;
  /** 补丁指向的题目在本库不存在（通常是还没导入题库的新 clone） */
  unmatched: number;
  backup: string | null;
}

const emptyResult = (): DataPatchResult => ({
  applied: [], materials: 0, bindings: 0, rebindings: 0, unmatched: 0, backup: null,
});

/** 读出目录里所有补丁（按文件名排序，文件名前缀即应用顺序） */
export function loadDataPatches(patchesDir: string): DataPatchFile[] {
  if (!existsSync(patchesDir)) return [];
  return readdirSync(patchesDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(patchesDir, f), 'utf8')) as DataPatchFile)
    .filter((p) => typeof p.id === 'string' && p.id.length > 0);
}

interface PlannedPatch {
  patch: DataPatchFile;
  /** 可以写入的题→材料（仅在原值为空时写） */
  fill: [string, string][];
  /** 需要覆盖的题→材料（null 表示解绑） */
  force: [string, string | null][];
  /** 需要写/更新的材料（只含 tk- 前缀） */
  materials: { id: string; title: string; text: string }[];
  missing: number;
}

function planPatch(db: DatabaseSync, patch: DataPatchFile): PlannedPatch {
  const materialOf = db.prepare('SELECT material_id FROM questions WHERE id = ?');
  const fill: [string, string][] = [];
  const force: [string, string | null][] = [];
  let missing = 0;

  for (const [qid, mid] of patch.bindings ?? []) {
    const row = materialOf.get(qid) as { material_id: string | null } | undefined;
    if (!row) missing += 1;
    else if (row.material_id == null) fill.push([qid, mid]);
  }
  for (const [qid, mid] of patch.rebindings ?? []) {
    const row = materialOf.get(qid) as { material_id: string | null } | undefined;
    if (!row) missing += 1;
    else if (row.material_id !== mid) force.push([qid, mid]);
  }

  const readMaterial = db.prepare('SELECT title, text FROM materials WHERE id = ?');
  const hasBindings = (patch.bindings?.length ?? 0) + (patch.rebindings?.length ?? 0) > 0;
  // 有绑定段时只写「真的被这些绑定用到」的材料：题守恒（题 id 漂移导致某些绑定命中不了）时
  // 不会留下没人引用的孤儿材料；纯材料补丁（没有绑定段）则全量写入。
  const referenced = new Set<string>(
    hasBindings ? [...fill, ...force].map(([, mid]) => mid).filter((m): m is string => m != null) : [],
  );
  const materials = (patch.materials ?? []).filter((m) => {
    if (!m.id.startsWith('tk-') || !m.text) return false;
    if (hasBindings && !referenced.has(m.id)) return false;
    const cur = readMaterial.get(m.id) as { title: string; text: string } | undefined;
    return !cur || cur.text !== m.text || cur.title !== (m.title ?? '');
  });

  return { patch, fill, force, materials, missing };
}

/** 对齐式应用：无漂移则不写库、不备份；有漂移则备份后写入 */
export function applyDataPatches(db: DatabaseSync, patchesDir: string): DataPatchResult {
  const patches = loadDataPatches(patchesDir);
  const result = emptyResult();
  if (patches.length === 0) return result;

  const plans = patches.map((p) => planPatch(db, p));
  result.unmatched = plans.reduce((n, p) => n + p.missing, 0);

  for (const p of plans) {
    if (p.missing > 0) {
      console.warn(`[data-patch] ${p.patch.id}: ${p.missing} 条不在本库（题库未导入或题 id 不同），已跳过这些条目`);
    }
  }
  // 逐条应用：匹配到的就补，匹配不到的跳过。每条绑定/材料彼此独立且幂等，
  // 因此「部分命中」不会产生半错配状态 —— 比整份跳过更耐题库 id 漂移。
  const work = plans.filter(
    (p) => p.fill.length > 0 || p.force.length > 0 || p.materials.length > 0,
  );
  if (work.length === 0) return result; // 已对齐：零写入、零备份

  if (process.env.CEP_NO_DB_BACKUP !== '1') {
    const backup = join(patchesDir, '..', `civil-exam.db.bak-patch-${Date.now()}`);
    db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
    result.backup = backup;
  }

  const upsertMaterial = db.prepare(
    'INSERT INTO materials (id, title, text) VALUES (?, ?, ?) '
    + 'ON CONFLICT(id) DO UPDATE SET title = excluded.title, text = excluded.text',
  );
  const fillBinding = db.prepare(
    'UPDATE questions SET material_id = ? WHERE id = ? AND material_id IS NULL',
  );
  const forceBinding = db.prepare('UPDATE questions SET material_id = ? WHERE id = ?');

  db.exec('BEGIN');
  try {
    for (const p of work) {
      for (const m of p.materials) {
        upsertMaterial.run(m.id, m.title ?? '', m.text);
        result.materials += 1;
      }
      for (const [qid, mid] of p.fill) {
        if (fillBinding.run(mid, qid).changes > 0) result.bindings += 1;
      }
      for (const [qid, mid] of p.force) {
        if (forceBinding.run(mid, qid).changes > 0) result.rebindings += 1;
      }
      db.prepare(M_SET).run(`data_patch:${p.patch.id}`, new Date().toISOString());
      result.applied.push(p.patch.id);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return result;
}

/** 已应用记录（仅供排查/展示，不用于跳过逻辑） */
export function appliedDataPatchIds(db: DatabaseSync): string[] {
  return (db.prepare("SELECT key FROM meta WHERE key LIKE 'data_patch:%'").all() as { key: string }[])
    .map((r) => r.key.slice('data_patch:'.length));
}
