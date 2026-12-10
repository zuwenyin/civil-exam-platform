/**
 * 考公考编真题平台 —— 前后端共享的领域类型。
 * 本包为纯类型包（无运行时代码），直接以 TS 源码被各工具消费。
 */

/** 题型：单选、多选、判断 */
export type QuestionType = 'single' | 'multiple' | 'judge';

/** 试卷标识，如 "国考-2025"、"北京市-2024" */
export type PaperId = string;

export interface Question {
  /** 全局唯一，形如 `${paperId}-q1` */
  id: string;
  /** 试卷全名（展示用），缺省时回退到 id */
  paperTitle?: string;
  paperId: PaperId;
  /** 考区/省市，如 "国考"、"北京市"、"广东省" */
  province: string;
  year: number;
  /** 科目，如 "行测"（行政职业能力测验） */
  subject: string;
  /** 行测模块：常识判断 / 言语理解与表达 / 数量关系 / 判断推理 / 资料分析 */
  module: string;
  type: QuestionType;
  /** 资料分析材料的分组 id，同材料的题共享一段材料 */
  materialId?: string;
  /** 题干 */
  stem: string;
  /** 选项；判断题为 ["正确","错误"] */
  options: string[];
  /** 正确答案，字母数组；判断题为 ["A"] 或 ["B"] */
  answer: string[];
  /** 解析 */
  explanation: string;
  /** 单题分值 */
  points: number;
}

/** 试卷元信息（不含题干，供列表展示） */
export interface PaperMeta {
  id: PaperId;
  /** 试卷全名（展示用），缺省时回退到 id */
  title?: string;
  province: string;
  year: number;
  subject: string;
  questionCount: number;
  /** 资料分析材料的展示（按 materialId 去重后的材料列表） */
  materials: MaterialRef[];
}

export interface MaterialRef {
  id: string;
  title: string;
  text: string;
}

export interface PaperDetail extends PaperMeta {
  questions: Question[];
}

/** 作答记录中的单题结果 */
export interface QuestionResult {
  questionId: string;
  /** 用户作答（字母数组，未作答为 []） */
  selected: string[];
  /** 是否完全正确（多选须完全一致） */
  correct: boolean;
  /** 正确答案 */
  answer: string[];
  /** 题干快照（供记录页直接回看） */
  stem: string;
  options: string[];
  explanation: string;
  module: string;
}

/** 错题条目（自动从作答记录归集） */
export interface WrongEntry {
  question: Question;
  wrongCount: number;
  lastWrongAt: string;
  paperId: string;
  paperTitle: string;
}

/** AI 智能分析：单个薄弱点诊断 */
export interface AiWeakness {
  /** 模块名（常识判断/言语理解…） */
  module: string;
  /** 问题描述（如：主旨概括题易选片面表述） */
  issue: string;
  /** 针对性建议列表 */
  suggestions: string[];
}

/** AI 智能分析：专项训练计划（一天一条） */
export interface AiPlanDay {
  /** 第几天 */
  day: number;
  /** 当日主题 */
  focus: string;
  /** 当日任务列表 */
  tasks: string[];
}

/** AI 智能分析结果（错题本页"AI 智能分析"） */
export interface WrongAnalysis {
  /** 总体诊断一句话 */
  summary: string;
  /** 薄弱点列表（按严重程度排序） */
  weaknesses: AiWeakness[];
  /** 多日专项错题训练计划 */
  plan: AiPlanDay[];
  /** 学习方向与整体建议 */
  overallAdvice: string;
}

/** 模块统计（弱项诊断） */
export interface ModuleStat {
  module: string;
  answered: number;
  correct: number;
  /** 正确率 0–100 */
  rate: number;
}

export interface Stats {
  answered: number;
  correct: number;
  /** 总正确率 0–100 */
  rate: number;
  /** 作答过的试卷数 */
  papers: number;
  /** 错题数（未掌握） */
  wrongs: number;
  modules: ModuleStat[];
}

export interface Attempt {
  id: string;
  paperId: PaperId;
  paperTitle: string;
  /** 每题作答：questionId -> 所选字母 */
  answers: Record<string, string[]>;
  score: number;
  totalScore: number;
  correctCount: number;
  totalCount: number;
  durationSec: number;
  createdAt: string;
  details: QuestionResult[];
}

/** 提交批改的请求体 */
export interface GradeSubmission {
  paperId: PaperId;
  answers: Record<string, string[]>;
  durationSec: number;
  /** 智能组卷 / 错题专项还原参数（random- / wrong- 试卷需要） */
  modules?: string[];
  count?: number;
}

/** 题库浏览的过滤条件 */
export interface QuestionFilter {
  province?: string;
  year?: number;
  module?: string;
  type?: QuestionType;
  keyword?: string;
  page?: number;
  pageSize?: number;
}

/** 题库管理：按年份的题量与启用情况 */
export interface YearStat {
  year: number;
  /** 该年份总题数 */
  total: number;
  /** 其中已启用的题数 */
  active: number;
}

// ---- 闯关模式（多邻国式晋升） ----
/** 职级阶梯：从基层到高层，逐关解锁 */
export const RANKS = [
  '见习职员',
  '科员',
  '副科长',
  '科长',
  '副处长',
  '处长',
  '副局长',
  '局长',
  '厅长',
] as const;

/** 每个职级包含的关卡数（9 职级 × 112 关 = 1008 关） */
export const LEVELS_PER_RANK = 112;
/** 每关基础题量 */
export const QUESTIONS_PER_LEVEL = 10;
/** 通过线（正确率）下限 */
export const PASS_RATE = 0.65;
/** 行测模块全名（与题库 module 字段一致） */
export const XINGCE_MODULES = ['政治理论', '常识判断', '言语理解与表达', '数量关系', '判断推理', '资料分析'];

/** 关卡 id（全局序号，从 0 开始） */
export type LevelKey = string;

/** 单关配置：出题模块与通过线 */
export interface LevelConfig {
  rankIndex: number;
  levelIndex: number;
  /** 全局关卡序号 */
  globalIndex: number;
  modules: string[];
  count: number;
  passRate: number;
}

/** 关卡状态 */
export interface LevelStatus {
  key: LevelKey;
  rankIndex: number;
  levelIndex: number;
  rankLabel: string;
  title: string;
  passed: boolean;
  bestCorrect: number | null;
  /** 是否已解锁可挑战 */
  unlocked: boolean;
}

/** 闯关进度 */
export interface Progress {
  /** 全局已解锁到第几关（0-based；0 = 第 1 关可挑战） */
  unlocked: number;
  levels: Record<LevelKey, { passed: boolean; bestCorrect: number | null }>;
}

/** 职级内难度档位：每 28 关升一档，模块逐步变全 */
function rankTier(levelIndex: number): number {
  return Math.min(3, Math.floor(levelIndex / 28));
}

/** 根据职级/关卡序号算配置：职级越高、职级内关数越靠后，模块越全、题量越大、通过线越高（由易到难） */
export function levelConfig(rankIndex: number, levelIndex: number): LevelConfig {
  const tier = rankTier(levelIndex);
  const modules =
    tier === 0
      ? ['常识判断']
      : tier === 1
        ? ['常识判断', '言语理解与表达']
        : tier === 2
          ? ['常识判断', '言语理解与表达', '判断推理', '数量关系']
          : XINGCE_MODULES;
  const count = tier <= 1 ? QUESTIONS_PER_LEVEL : QUESTIONS_PER_LEVEL + 5;
  const passRate = Math.min(0.8, PASS_RATE + tier * 0.05 + rankIndex * 0.015);
  return {
    rankIndex,
    levelIndex,
    globalIndex: rankIndex * LEVELS_PER_RANK + levelIndex,
    modules,
    count,
    passRate,
  };
}

/** 关卡展示标题，如「科长 · 第 2 关」 */
export function levelTitle(rankIndex: number, levelIndex: number): string {
  return `${RANKS[rankIndex]} · 第 ${levelIndex + 1} 关`;
}

/** 从模型输出中提取 JSON 对象（容忍代码块包裹与前后杂字） */
export function extractJson(text: string): unknown {
  const cleaned = text.replace(/```json|```/g, '').trim();
  const start = cleaned.indexOf('{');
  if (start < 0) throw new Error('模型输出无法解析为 JSON');
  let depth = 0;
  let inStr = false;
  let escape = false;
  let end = -1;
  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inStr) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inStr = false;
    } else {
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) { end = i; break; }
      }
    }
  }
  if (end <= start) throw new Error('模型输出无法解析为 JSON（对象未闭合，通常是被 max_tokens 截断）');
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch (err) {
    // 保留原始原因，但把「可能是被截断」这一最常见的成因直接写进提示
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`模型输出 JSON 语法错误：${reason}（若反复出现，多为输出被 max_tokens 截断）`, { cause: err });
  }
}

/** 校验模型输出的错题分析 JSON，缺失字段填默认值 */
export function parseWrongAnalysis(raw: unknown): WrongAnalysis {
  if (typeof raw !== 'object' || raw === null) throw new Error('模型输出不是 JSON 对象');
  const obj = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  return {
    summary: str(obj.summary),
    weaknesses: arr(obj.weaknesses).filter((w) => typeof w === 'object' && w !== null).map((w) => {
      const item = w as Record<string, unknown>;
      return {
        module: str(item.module),
        issue: str(item.issue),
        suggestions: arr(item.suggestions).map((s) => str(s)),
      };
    }),
    plan: arr(obj.plan).filter((p) => typeof p === 'object' && p !== null).map((p) => {
      const item = p as Record<string, unknown>;
      return {
        day: Number(item.day) || 0,
        focus: str(item.focus),
        tasks: arr(item.tasks).map((t) => str(t)),
      };
    }),
    overallAdvice: str(obj.overallAdvice),
  };
}

