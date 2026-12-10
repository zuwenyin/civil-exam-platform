/**
 * 从本机库里抽出「内容数据补丁」，写进 packages/server/data/patches/*.json（**随 git 提交**）。
 *
 * 为什么需要它：`packages/server/data/*.db` 在 .gitignore 里（每个人的作答/收藏/进度都在同一个文件里，
 * 不可能提交），于是「题目库内容修正」无法随代码下发。补丁文件只装「材料正文 + 题→材料绑定」这类
 * 纯内容，既能进 git，又能让别人的现有数据只被补、不被改。
 *
 * 用法：
 *   node scripts/export-data-patch.mjs                          # 以本机当前库为「目标状态」导出
 *   node scripts/export-data-patch.mjs --base <旧库.bak>        # 额外对比旧库，把「覆盖已有绑定」的改动
 *                                                               # 单独列进 rebindings（应用时也不会碰别人的绑定）
 *   node scripts/export-data-patch.mjs --out <路径>             # 默认 data/patches/001-material-analysis-bindings.json
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP_DB = join(ROOT, 'packages/server/data/civil-exam.db');
const DEFAULT_OUT = join(ROOT, 'packages/server/data/patches/001-material-analysis-bindings.json');

const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const basePath = argOf('base');
const out = argOf('out') ?? DEFAULT_OUT;

if (!existsSync(APP_DB)) throw new Error(`找不到库：${APP_DB}（先跑一次 pnpm dev 或导入题库）`);
const db = new DatabaseSync(APP_DB, { readOnly: true });

// 只导出 tk- 前缀：这是回填脚本自己写进库的材料，其余（M<hex> / 模拟材料-）是历史导入的，别动
const materials = db
  .prepare("SELECT id, title, text FROM materials WHERE id LIKE 'tk-%' ORDER BY id")
  .all()
  .map((r) => ({ id: r.id, title: r.title, text: r.text }));

const bound = db
  .prepare("SELECT id, material_id FROM questions WHERE material_id LIKE 'tk-%' ORDER BY id")
  .all();

const bindings = [];
const rebindings = [];
if (basePath) {
  if (!existsSync(basePath)) throw new Error(`找不到对比库：${basePath}`);
  const base = new DatabaseSync(basePath, { readOnly: true });
  const prev = new Map(
    base.prepare("SELECT id, material_id FROM questions WHERE module = '资料分析'").all()
      .map((r) => [r.id, r.material_id]),
  );
  for (const r of bound) {
    const old = prev.get(r.id);
    if (old == null) bindings.push([r.id, r.material_id]);
    else if (old !== r.material_id) rebindings.push([r.id, r.material_id]);
  }
} else {
  for (const r of bound) bindings.push([r.id, r.material_id]);
}

const patch = {
  // id 跟着文件名走（001-xxx.json → id "001-xxx"）：写死会让 --out 004-xxx.json 也生成 id=001，两份补丁撞 id
  id: basename(out, '.json'),
  description:
    '资料分析：补齐材料正文（tk-）并回填题→材料绑定。历史导入只有 146/8161 道题带 material_id，'
    + '其余是「根据上述资料……」这类脱离材料无法作答的裸题，组卷时必须整组抽题，因此需要这层绑定。',
  materials,
  bindings,
  rebindings,
};

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(patch)}\n`, 'utf8');
const bytes = Buffer.byteLength(JSON.stringify(patch));
console.log(`已写出 ${out}`);
console.log(
  `材料 ${materials.length} 份 | 新增绑定 ${bindings.length} 条 | 覆盖绑定 ${rebindings.length} 条 | ${(bytes / 1024).toFixed(0)} KB`,
);
