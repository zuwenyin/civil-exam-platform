import { describe, expect, it } from 'vitest';
import { grade } from '../grading.js';
import type { PaperDetail, Question } from '@cep/shared';

function makePaper(questions: Question[]): PaperDetail {
  return {
    id: '测试卷',
    province: '国考',
    year: 2025,
    subject: '行测',
    questionCount: questions.length,
    materials: [],
    questions,
  };
}

const paper = makePaper([
  {
    id: 'q1',
    paperId: '测试卷',
    province: '国考',
    year: 2025,
    subject: '行测',
    module: '常识判断',
    type: 'single',
    stem: '单选题',
    options: ['甲', '乙', '丙', '丁'],
    answer: ['B'],
    explanation: '',
    points: 1,
  },
  {
    id: 'q2',
    paperId: '测试卷',
    province: '国考',
    year: 2025,
    subject: '行测',
    module: '判断推理',
    type: 'multiple',
    stem: '多选题',
    options: ['甲', '乙', '丙', '丁'],
    answer: ['A', 'C'],
    explanation: '',
    points: 2,
  },
  {
    id: 'q3',
    paperId: '测试卷',
    province: '国考',
    year: 2025,
    subject: '行测',
    module: '判断推理',
    type: 'judge',
    stem: '判断题',
    options: ['正确', '错误'],
    answer: ['A'],
    explanation: '',
    points: 0.5,
  },
]);

describe('自动批改', () => {
  it('单选答对得满分，答错不得分', () => {
    const ok = grade({ paperId: '测试卷', answers: { q1: ['B'] }, durationSec: 60 }, paper);
    expect(ok.score).toBe(1);
    expect(ok.correctCount).toBe(1);

    const bad = grade({ paperId: '测试卷', answers: { q1: ['A'] }, durationSec: 60 }, paper);
    expect(bad.score).toBe(0);
    expect(bad.details[0].correct).toBe(false);
  });

  it('多选须完全一致：漏选/错选均不得分，顺序无关', () => {
    const exact = grade({ paperId: '测试卷', answers: { q2: ['C', 'A'] }, durationSec: 60 }, paper);
    expect(exact.score).toBe(2);
    expect(exact.correctCount).toBe(1);

    const partial = grade({ paperId: '测试卷', answers: { q2: ['A'] }, durationSec: 60 }, paper);
    expect(partial.score).toBe(0);
    expect(partial.details[0].correct).toBe(false);

    const wrong = grade({ paperId: '测试卷', answers: { q2: ['A', 'B'] }, durationSec: 60 }, paper);
    expect(wrong.score).toBe(0);
  });

  it('判断题按正确/错误两选项判定', () => {
    const ok = grade({ paperId: '测试卷', answers: { q3: ['A'] }, durationSec: 60 }, paper);
    expect(ok.score).toBe(0.5);
    const bad = grade({ paperId: '测试卷', answers: { q3: ['B'] }, durationSec: 60 }, paper);
    expect(bad.score).toBe(0);
  });

  it('未作答计 0 分且 details 保留解析快照', () => {
    const r = grade({ paperId: '测试卷', answers: {}, durationSec: 10 }, paper);
    expect(r.score).toBe(0);
    expect(r.totalScore).toBe(3.5);
    expect(r.totalCount).toBe(3);
    expect(r.details).toHaveLength(3);
    expect(r.details[0].selected).toEqual([]);
  });
});
