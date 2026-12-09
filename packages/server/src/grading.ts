import type { Attempt, GradeSubmission, Question, QuestionResult } from '@cep/shared';

/** 答案排序归一（多选顺序不影响判定） */
function normalize(answer: string[]): string[] {
  return [...answer].sort();
}

function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * 自动批改：
 * - 单选/判断：所选与正确答案完全一致
 * - 多选：所选集合与正确答案集合完全一致才得分（漏选/错选均不得分，与考试规则一致）
 * - 客观题全部机器可判；错题详情回带解析供复盘。
 */
export function grade(submission: GradeSubmission, paper: {
  id: string;
  title?: string;
  questions: Question[];
}): Attempt {
  const details: QuestionResult[] = [];
  let score = 0;
  let correctCount = 0;

  for (const q of paper.questions) {
    const selected = submission.answers[q.id] ?? [];
    const correct = arraysEqual(normalize(selected), normalize(q.answer));
    if (correct) {
      score += q.points;
      correctCount++;
    }
    details.push({
      questionId: q.id,
      selected: normalize(selected),
      correct,
      answer: q.answer,
      stem: q.stem,
      options: q.options,
      explanation: q.explanation,
      module: q.module,
    });
  }

  const totalScore = paper.questions.reduce((sum, q) => sum + q.points, 0);
  return {
    id: crypto.randomUUID(),
    paperId: paper.id,
    paperTitle: paper.title ?? paper.id,
    answers: submission.answers,
    score,
    totalScore,
    correctCount,
    totalCount: paper.questions.length,
    durationSec: submission.durationSec,
    createdAt: new Date().toISOString(),
    details,
  };
}
