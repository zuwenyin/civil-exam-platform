import { describe, expect, it } from 'vitest';
import { withMaterials } from '../pages/PaperTakePage.js';
import type { MaterialRef, Question } from '@cep/shared';

const q = (id: string, materialId?: string): Question =>
  ({ id, materialId, module: '资料分析', type: 'single', stem: id }) as Question;

const mats = new Map<string, MaterialRef>([
  ['m1', { id: 'm1', title: '材料1', text: '甲' }] as [string, MaterialRef],
  ['m2', { id: 'm2', title: '材料2', text: '乙' }] as [string, MaterialRef],
]);

/** 每题渲染出的材料标题（null = 不插材料卡） */
const cards = (questions: Question[]) =>
  withMaterials(questions, mats).map((r) => r.material?.title ?? null);

/** 每题材料卡是否为「同上」省略版 */
const repeats = (questions: Question[]) => withMaterials(questions, mats).map((r) => r.repeat ?? null);

describe('PaperTakePage.withMaterials 材料卡片渲染', () => {
  it('同一材料的连续题只在首题前插一次材料卡', () => {
    expect(cards([q('a', 'm1'), q('b', 'm1'), q('c', 'm1')])).toEqual(['材料1', null, null]);
  });

  it('不同材料各自成卡', () => {
    expect(cards([q('a', 'm1'), q('b', 'm1'), q('c', 'm2'), q('d', 'm2')])).toEqual([
      '材料1',
      null,
      '材料2',
      null,
    ]);
  });

  it('同材料的题被别的题隔开时，后面那道题仍能看到材料（上海-B类真题的错位场景）', () => {
    expect(cards([q('a', 'm1'), q('b'), q('c', 'm1')])).toEqual(['材料1', null, '材料1']);
  });

  it('无材料的题不插卡，也不影响相邻同材料判定', () => {
    expect(cards([q('a'), q('b'), q('c', 'm2')])).toEqual([null, null, '材料2']);
  });

  it('materialId 指向不存在的材料时不崩、不插卡', () => {
    expect(cards([q('a', 'nope'), q('b', 'nope')])).toEqual([null, null]);
  });

  it('索引保持原顺序，题号不乱', () => {
    const rows = withMaterials([q('a', 'm1'), q('b'), q('c', 'm1')], mats);
    expect(rows.map((r) => r.idx)).toEqual([0, 1, 2]);
    expect(rows.map((r) => r.question.id)).toEqual(['a', 'b', 'c']);
  });

  it('同一材料第二次出现时标记 repeat（只给标题+同上，不重复正文）', () => {
    expect(repeats([q('a', 'm1'), q('b'), q('c', 'm1'), q('d', 'm1'), q('e', 'm2')])).toEqual([
      false,
      null,
      true,
      null,
      false,
    ]);
  });
});
