import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { closeStore, createStore } from '../store.js';

/**
 * 内容补丁（data/patches/*.json）的「只补不改」边界与自愈性。
 * 这些约束就是「别人 pull 下来的代码能平稳更新数据、且不动他现有数据」的全部理由。
 */

let dir: string | undefined;
let store: ReturnType<typeof createStore> | undefined;

afterEach(async () => {
  if (store) {
    closeStore(store);
    store = undefined;
  }
  if (dir) {
    await rm(dir, { recursive: true, force: true });
    dir = undefined;
  }
});

type Seeded = { id: string; materialId?: string };

/** 补丁文件写进 <dataDir>/patches，文件名前缀即应用顺序 */
async function writePatches(d: string, patches: unknown[]) {
  const patchesDir = join(d, 'patches');
  await mkdir(patchesDir, { recursive: true });
  for (const [i, p] of patches.entries()) {
    await writeFile(join(patchesDir, `${String(i + 1).padStart(3, '0')}-test.json`), JSON.stringify(p), 'utf8');
  }
}

/**
 * 造一份「别人的旧库」：题库导完了（题目已在、材料/绑定缺失），之后才 pull 到带补丁的新代码，
 * 所以补丁文件是在题库落库之后才出现的 —— 这正是真实时序。
 */
async function setup(patches: unknown[], seeded: Seeded[]) {
  const d = await mkdtemp(join(tmpdir(), 'cep-patch-'));
  dir = d;
  const seed = createStore(d);
  await seed.writeSeed('测试卷-2024', seeded.map((s) => ({
    id: s.id,
    paperId: '测试卷-2024',
    paperTitle: '测试卷-2024',
    province: '国考',
    year: 2024,
    subject: '行测',
    module: '资料分析',
    type: 'single' as const,
    materialId: s.materialId,
    stem: `题干-${s.id}`,
    options: ['甲', '乙', '丙', '丁'],
    answer: ['A'],
    explanation: '',
    points: 1,
  })), []);
  closeStore(seed);
  await writePatches(d, patches);
  return d;
}

const bindingsOf = (d: string): Record<string, string | null> => {
  const db = new DatabaseSync(join(d, 'civil-exam.db'), { readOnly: true });
  const rows = db.prepare('SELECT id, material_id FROM questions ORDER BY id').all() as
    { id: string; material_id: string | null }[];
  db.close();
  return Object.fromEntries(rows.map((r) => [r.id, r.material_id]));
};

const materialIds = (d: string): string[] => {
  const db = new DatabaseSync(join(d, 'civil-exam.db'), { readOnly: true });
  const rows = db.prepare('SELECT id FROM materials ORDER BY id').all() as { id: string }[];
  db.close();
  return rows.map((r) => r.id);
};

describe('数据补丁 applyDataPatches', () => {
  it('补材料正文 + 只填空绑定，别人已有的绑定不被覆盖', async () => {
    const d = await setup([{
      id: 'p1',
      materials: [{ id: 'tk-m1', title: '材料一', text: '这里是材料正文……' }],
      bindings: [['q1', 'tk-m1'], ['q2', 'tk-m1'], ['q3', 'tk-m1']],
    }], [{ id: 'q1' }, { id: 'q2', materialId: 'M-existing' }, { id: 'q3' }]);

    store = createStore(d);
    expect(store.dataPatch.applied).toEqual(['p1']);
    expect(store.dataPatch.materials).toBe(1);
    expect(store.dataPatch.bindings).toBe(2); // q2 已有绑定，不算
    expect(bindingsOf(d)).toEqual({ q1: 'tk-m1', q2: 'M-existing', q3: 'tk-m1' });
    expect(materialIds(d)).toEqual(['tk-m1']);
  });

  it('再次启动已对齐：零写入、零备份', async () => {
    const d = await setup([{
      id: 'p1',
      materials: [{ id: 'tk-m1', title: '材料一', text: '正文' }],
      bindings: [['q1', 'tk-m1']],
    }], [{ id: 'q1' }]);
    store = createStore(d);
    expect(store.dataPatch.applied).toEqual(['p1']);
    closeStore(store);

    store = createStore(d);
    expect(store.dataPatch.applied).toEqual([]);
    expect(store.dataPatch.backup).toBeNull();
    expect(bindingsOf(d)).toEqual({ q1: 'tk-m1' });
  });

  it('题库还没导入（空库）时跳过，等题目到位后下次启动自动补齐', async () => {
    const d = await mkdtemp(join(tmpdir(), 'cep-patch-empty-'));
    dir = d;
    const patchesDir = join(d, 'patches');
    await mkdir(patchesDir, { recursive: true });
    await writeFile(join(patchesDir, '001-empty.json'), JSON.stringify({
      id: 'p1',
      materials: [{ id: 'tk-m1', title: '材料一', text: '正文' }],
      bindings: [['q1', 'tk-m1']],
    }), 'utf8');

    store = createStore(d);
    expect(store.dataPatch.applied).toEqual([]);
    expect(store.dataPatch.unmatched).toBe(1);
    closeStore(store);

    const db = new DatabaseSync(join(d, 'civil-exam.db'));
    db.prepare(
      `INSERT INTO questions (id, paper_id, paper_title, province, year, subject, module, type,
        material_id, stem, options_json, answer_json, explanation, points)
       VALUES ('q1','p','P','国考',2024,'行测','资料分析','single',NULL,'题干','[]','["A"]','',1)`,
    ).run();
    db.close();

    store = createStore(d);
    expect(store.dataPatch.applied).toEqual(['p1']);
    expect(bindingsOf(d)).toEqual({ q1: 'tk-m1' });
  });

  it('重新导入某卷（绑定丢失）后能自愈补回', async () => {
    const d = await setup([{
      id: 'p1',
      materials: [{ id: 'tk-m1', title: '材料一', text: '正文' }],
      bindings: [['q1', 'tk-m1']],
    }], [{ id: 'q1' }]);
    store = createStore(d);
    expect(bindingsOf(d)).toEqual({ q1: 'tk-m1' });

    // 模拟 pnpm import:data 非 --merge：删卷重建（材料被兜底清理、绑定为空）
    store.db.prepare('DELETE FROM questions WHERE id = ?').run('q1');
    store.db.prepare(
      `INSERT INTO questions (id, paper_id, paper_title, province, year, subject, module, type,
        material_id, stem, options_json, answer_json, explanation, points)
       VALUES ('q1','测试卷-2024','测试卷-2024','国考',2024,'行测','资料分析','single',NULL,'题干','[]','["A"]','',1)`,
    ).run();
    closeStore(store);

    store = createStore(d);
    expect(store.dataPatch.applied).toEqual(['p1']);
    expect(bindingsOf(d)).toEqual({ q1: 'tk-m1' });
  });

  it('只碰 tk- 前缀材料，历史材料绝不写入', async () => {
    const d = await setup([{
      id: 'p1',
      materials: [
        { id: 'tk-a', title: 'A', text: '正文 A' },
        { id: 'M-legacy', title: '旧材料', text: '不该被写' },
      ],
    }], [{ id: 'q1' }]);
    store = createStore(d);
    expect(materialIds(d)).toEqual(['tk-a']);
  });

  it('rebindings 才会覆盖已有绑定', async () => {
    const d = await setup([{ id: 'p1', rebindings: [['q1', 'tk-new']] }],
      [{ id: 'q1', materialId: 'M-old' }]);
    store = createStore(d);
    expect(bindingsOf(d)).toEqual({ q1: 'tk-new' });
    expect(store.dataPatch.rebindings).toBe(1);
  });

  it('rebindings 值为 null 即解绑（错配纠正），不写材料', async () => {
    const d = await setup([{ id: 'p1', rebindings: [['q1', null], ['q2', null]] }],
      [{ id: 'q1', materialId: 'M-wrong' }, { id: 'q2', materialId: 'M-wrong' }]);
    store = createStore(d);
    expect(bindingsOf(d)).toEqual({ q1: null, q2: null });
    expect(store.dataPatch.rebindings).toBe(2);
    expect(materialIds(d)).toEqual([]);
    closeStore(store);

    // 已是 null 则不重复写入（幂等）
    store = createStore(d);
    expect(store.dataPatch.applied).toEqual([]);
    expect(store.dataPatch.backup).toBeNull();
  });

  it('部分命中：缺失的题跳过，命中的照补（耐题 id 漂移），孤儿材料不写入', async () => {
    const d = await setup([{
      id: 'p1',
      materials: [
        { id: 'tk-m1', title: '材料一', text: '正文' },
        { id: 'tk-m2', title: '材料二', text: '只被缺失题引用' },
      ],
      bindings: [['q1', 'tk-m1'], ['q-not-here', 'tk-m2']],
    }], [{ id: 'q1' }]);

    store = createStore(d);
    expect(store.dataPatch.unmatched).toBe(1);
    expect(store.dataPatch.bindings).toBe(1);
    expect(bindingsOf(d)).toEqual({ q1: 'tk-m1' });
    // tk-m2 只被「本库没有的题」引用 → 不写入，避免留下没人引用的孤儿材料
    expect(materialIds(d)).toEqual(['tk-m1']);
  });
});
