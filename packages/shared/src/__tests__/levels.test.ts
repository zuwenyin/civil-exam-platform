import { describe, expect, it } from 'vitest';
import { LEVELS_PER_RANK, PASS_RATE, RANKS, levelConfig, levelTitle } from '../index.js';

describe('职级体系配置', () => {
  it('9 个职级 × 每级 112 关 = 1008 关', () => {
    expect(RANKS).toHaveLength(9);
    expect(RANKS[0]).toBe('见习职员');
    expect(RANKS[RANKS.length - 1]).toBe('厅长');
    expect(LEVELS_PER_RANK).toBe(112);
    expect(RANKS.length * LEVELS_PER_RANK).toBe(1008);
  });

  it('globalIndex 连续编号：职级 r 关卡 l → r*112 + l', () => {
    expect(levelConfig(0, 0).globalIndex).toBe(0);
    expect(levelConfig(0, 111).globalIndex).toBe(111);
    expect(levelConfig(1, 0).globalIndex).toBe(112);
    expect(levelConfig(8, 111).globalIndex).toBe(1007);
  });

  it('职级内每 28 关升一档：模块逐步变全', () => {
    expect(levelConfig(0, 0).modules).toEqual(['常识判断']);
    expect(levelConfig(0, 27).modules).toEqual(['常识判断']); // 第 1 档最后一关
    expect(levelConfig(0, 28).modules).toEqual(['常识判断', '言语理解与表达']); // 第 2 档
    expect(levelConfig(0, 56).modules).toEqual(['常识判断', '言语理解与表达', '判断推理', '数量关系']); // 第 3 档
    expect(levelConfig(0, 84).modules).toHaveLength(6); // 第 4 档：全模块
    expect(levelConfig(5, 100).modules).toHaveLength(6);
  });

  it('题量随档位递增：前 56 关 10 题，之后 15 题', () => {
    expect(levelConfig(0, 0).count).toBe(10);
    expect(levelConfig(0, 55).count).toBe(10);
    expect(levelConfig(0, 56).count).toBe(15);
    expect(levelConfig(8, 111).count).toBe(15);
  });

  it('通过线由易到难且封顶 80%', () => {
    const base = levelConfig(0, 0).passRate;
    expect(base).toBe(PASS_RATE);
    expect(base).toBeGreaterThanOrEqual(0.65);
    expect(levelConfig(0, 28).passRate).toBeGreaterThan(base);
    expect(levelConfig(0, 84).passRate).toBeGreaterThan(levelConfig(0, 56).passRate);
    // 封顶
    for (let r = 0; r < RANKS.length; r++) {
      expect(levelConfig(r, 111).passRate).toBeLessThanOrEqual(0.8);
    }
    // 职级越高加成越高
    expect(levelConfig(8, 0).passRate).toBeGreaterThan(levelConfig(0, 0).passRate);
  });

  it('关卡标题形如「科长 · 第 2 关」', () => {
    expect(levelTitle(3, 1)).toBe('科长 · 第 2 关');
    expect(levelTitle(0, 111)).toBe('见习职员 · 第 112 关');
  });
});
