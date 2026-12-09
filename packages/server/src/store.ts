import { mkdirSync, readFileSync, renameSync, rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type {
  Attempt,
  LevelKey,
  LevelStatus,
  MaterialRef,
  PaperDetail,
  PaperMeta,
  Progress,
  Question,
  Stats,
  WrongEntry,
} from '@cep/shared';
import { LEVELS_PER_RANK, RANKS, levelConfig, levelTitle } from '@cep/shared';
import { ensureSchema, migrateToUserScoped } from './db/schema.js';
import * as q from './db/queries.js';
import { newToken, SESSION_DAYS } from './auth.js';

/**
 * SQLite 存储（node:sqlite 内置模块，Node >= 22.5）。
 * - 换 MySQL/PostgreSQL：实现 Store 接口的另一个类即可，路由层零改动；SQL 集中在 db/queries.ts。
 * - 首次打开时自动把旧版 questions.json / materials.json / attempts.json /
 *   favorites.json / progress.json 一次性导入 SQLite（归属默认用户 local），
 *   并把原文件移入 data/legacy/。
 * - 用户体系：作答/收藏/闯关进度按 user_id 隔离；题库全局共享。
 */

const here = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(here, '..', 'data');

/** 登录前的存量数据归属的默认用户（不可登录，仅内部归属） */
export const DEFAULT_USER_ID = 'local';

export interface QuestionFilter {
  province?: string;
  year?: number;
  module?: string;
  type?: string;
  keyword?: string;
  page: number;
  pageSize: number;
}

/** 试卷列表过滤条件（试卷中心） */
export interface PaperFilter {
  province?: string;
  year?: number;
  /** 关键词：匹配试卷全名 */
  keyword?: string;
  page?: number;
  pageSize?: number;
}

/** 注册新用户（路由层负责校验与哈希） */
export interface NewUser {
  id: string;
  username: string;
  createdAt: string;
}

/** 会话（token 有效） */
export interface SessionInfo {
  token: string;
  userId: string;
  expiresAt: string;
}

export interface Store {
  /** 底层 SQLite 连接（迁移/维护用；业务代码请走下面的方法） */
  readonly db: DatabaseSync;

  // ---- 题库（全局共享，免登录可读） ----
  listPapers(filter?: PaperFilter): Promise<{ items: PaperMeta[]; total: number }>;
  getPaper(paperId: string): Promise<PaperDetail | null>;
  listQuestions(filter: QuestionFilter): Promise<{ items: Question[]; total: number }>;
  /** 写入/覆盖某份试卷的题目与材料（种子与导入共用） */
  writeSeed(paperId: string, questions: Question[], materials: MaterialRef[]): Promise<void>;
  /** 追加模式：保留该试卷已有题目，仅写入新增题目 */
  writeSeedMerge(paperId: string, questions: Question[], materials: MaterialRef[]): Promise<void>;
  /** 智能组卷：按模块确定性抽题（seed 决定题目组合，交卷后按 seed 还原批改） */
  composeRandomPaper(seed: string, modules: string[], count: number): Promise<PaperDetail | null>;
  /** 错题专项组卷：以本人错题为底确定性抽题（错题不足时从全题库随机补齐） */
  composeWrongPaper(seed: string, userId: string, count: number): Promise<PaperDetail | null>;

  // ---- 用户鉴权 ----
  createUser(username: string, passwordHash: string, salt: string): Promise<NewUser | null>;
  getUserByUsername(username: string): Promise<{ id: string; passwordHash: string; salt: string } | null>;
  getUserById(id: string): Promise<NewUser | null>;
  createSession(userId: string): Promise<SessionInfo>;
  getSession(token: string): Promise<SessionInfo | null>;
  deleteSession(token: string): Promise<void>;

  // ---- 作答与个人数据（按 user_id 隔离） ----
  saveAttempt(attempt: Attempt, userId: string): Promise<void>;
  listAttempts(userId: string): Promise<Attempt[]>;
  /** 收藏夹：题目 id 列表（按收藏时间倒序） */
  listFavorites(userId: string): Promise<{ questionIds: string[] }>;
  addFavorite(questionId: string, userId: string): Promise<void>;
  removeFavorite(questionId: string, userId: string): Promise<void>;
  /** 错题本：从作答记录自动归集（每题只保留最近一次错误） */
  listWrongs(userId: string, page: number, pageSize: number): Promise<{ items: WrongEntry[]; total: number }>;
  /** 模块统计：弱项诊断 */
  getStats(userId: string): Promise<Stats>;
  /** 闯关进度：全部关卡状态 */
  getLevelProgress(userId: string): Promise<LevelStatus[]>;
  /** 记录某关成绩并解锁下一关 */
  completeLevel(userId: string, key: LevelKey, correct: number, total: number): Promise<{ passed: boolean; unlocked: number; newRankLabel: string | null }>;
}

type QuestionRow = {
  id: string;
  paper_id: string;
  paper_title: string | null;
  province: string;
  year: number;
  subject: string;
  module: string;
  type: string;
  material_id: string | null;
  stem: string;
  options_json: string;
  answer_json: string;
  explanation: string;
  points: number;
};

type AttemptRow = {
  id: string;
  paper_id: string;
  paper_title: string;
  answers_json: string;
  score: number;
  total_score: number;
  correct_count: number;
  total_count: number;
  duration_sec: number;
  created_at: string;
  details_json: string;
};

function rowToQuestion(r: QuestionRow): Question {
  return {
    id: r.id,
    paperId: r.paper_id,
    paperTitle: r.paper_title ?? undefined,
    province: r.province,
    year: r.year,
    subject: r.subject,
    module: r.module,
    type: r.type as Question['type'],
    materialId: r.material_id ?? undefined,
    stem: r.stem,
    options: JSON.parse(r.options_json),
    answer: JSON.parse(r.answer_json),
    explanation: r.explanation,
    points: r.points,
  };
}

function rowToAttempt(r: AttemptRow): Attempt {
  return {
    id: r.id,
    paperId: r.paper_id,
    paperTitle: r.paper_title,
    answers: JSON.parse(r.answers_json),
    score: r.score,
    totalScore: r.total_score,
    correctCount: r.correct_count,
    totalCount: r.total_count,
    durationSec: r.duration_sec,
    createdAt: r.created_at,
    details: JSON.parse(r.details_json),
  };
}

function toQuestionRow(ques: Question) {
  return {
    id: ques.id,
    paper_id: ques.paperId,
    paper_title: ques.paperTitle ?? null,
    province: ques.province,
    year: ques.year,
    subject: ques.subject,
    module: ques.module,
    type: ques.type,
    material_id: ques.materialId ?? null,
    stem: ques.stem,
    options_json: JSON.stringify(ques.options),
    answer_json: JSON.stringify(ques.answer),
    explanation: ques.explanation,
    points: ques.points,
  };
}

/** 旧版 JSON 数据一次性导入 SQLite（归属默认用户 local）；完成后原文件移入 <dataDir>/legacy/。 */
function migrateLegacyJsonIfNeeded(dataDir: string, db: DatabaseSync): void {
  const flag = db.prepare(q.M_GET).get('legacy_imported') as { value: string } | undefined;
  if (flag?.value === '1') return;

  const legacyDir = join(dataDir, 'legacy');
  const readJson = <T>(name: string, fallback: T): T => {
    const file = join(dataDir, name);
    if (!existsSync(file)) return fallback;
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  };

  const questions = readJson<Question[]>('questions.json', []);
  const materials = readJson<MaterialRef[]>('materials.json', []);
  const attempts = readJson<Attempt[]>('attempts.json', []);
  const favorites = readJson<{ questionId: string; addedAt: string }[]>('favorites.json', []);
  const progress = readJson<Progress>('progress.json', { unlocked: 0, levels: {} });

  if (questions.length > 0 || materials.length > 0 || attempts.length > 0 || favorites.length > 0 || progress.levels) {
    db.exec('BEGIN');
    try {
      const insQ = db.prepare(q.Q_INSERT_QUESTION);
      for (const ques of questions) {
        const row = toQuestionRow(ques);
        insQ.run(
          row.id, row.paper_id, row.paper_title, row.province, row.year, row.subject, row.module,
          row.type, row.material_id, row.stem, row.options_json, row.answer_json, row.explanation,
          row.points,
        );
      }
      const insM = db.prepare(q.Q_INSERT_MATERIAL);
      for (const m of materials) insM.run(m.id, m.title, m.text);

      const insA = db.prepare(q.A_INSERT);
      for (const a of attempts) {
        insA.run(
          a.id, DEFAULT_USER_ID, a.paperId, a.paperTitle, JSON.stringify(a.answers), a.score, a.totalScore,
          a.correctCount, a.totalCount, a.durationSec, a.createdAt, JSON.stringify(a.details),
        );
      }
      const insF = db.prepare(q.F_INSERT);
      for (const f of favorites) insF.run(DEFAULT_USER_ID, f.questionId, f.addedAt);

      const insP = db.prepare(q.P_UPSERT);
      for (const [key, rec] of Object.entries(progress.levels ?? {})) {
        insP.run(DEFAULT_USER_ID, key, rec.passed ? 1 : 0, rec.bestCorrect ?? null, new Date().toISOString());
      }
      db.prepare(q.M_SET).run('unlocked:local', String(progress.unlocked ?? 0));
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // 原 JSON 移入 legacy/（非破坏性；确认无误后可整目录删除）
  if (existsSync(legacyDir) === false) mkdirSync(legacyDir, { recursive: true });
  for (const name of ['questions.json', 'materials.json', 'attempts.json', 'favorites.json', 'progress.json']) {
    const src = join(dataDir, name);
    if (!existsSync(src)) continue;
    const dest = join(legacyDir, name);
    if (existsSync(dest)) rmSync(dest);
    renameSync(src, dest);
  }
  db.prepare(q.M_SET).run('legacy_imported', '1');
}

const dbByStore = new WeakMap<Store, DatabaseSync>();

/** 关闭某个 store 的数据库连接（测试清理 / 优雅停机用；进程退出时也会自动释放） */
export function closeStore(store: Store): void {
  const db = dbByStore.get(store);
  if (db) {
    db.close();
    dbByStore.delete(store);
  }
}

export function createStore(dataDir = DATA_DIR): Store {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'civil-exam.db'));
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  ensureSchema(db);
  migrateToUserScoped(db);
  migrateLegacyJsonIfNeeded(dataDir, db);
  /** mulberry32：确定性伪随机（同 seed 同序列，交卷后可按 seed 还原同一份卷） */
  function mulberry32(seedStr: string) {
    let a = 0;
    for (let i = 0; i < seedStr.length; i++) a = (a * 31 + seedStr.charCodeAt(i)) >>> 0;
    return () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const allQuestions = (): Question[] =>
    (db.prepare(q.Q_LIST_QUESTIONS_POOL).all() as QuestionRow[]).map(rowToQuestion);

  const materialsById = (): Map<string, MaterialRef> => {
    const map = new Map<string, MaterialRef>();
    for (const m of db.prepare(q.Q_GET_MATERIALS).all() as { id: string; title: string; text: string }[]) {
      map.set(m.id, { id: m.id, title: m.title, text: m.text });
    }
    return map;
  };

  /** 用户已解锁到第几关（meta 键 unlocked:<userId>） */
  const userUnlocked = (userId: string): number =>
    Number((db.prepare(q.M_GET).get(`unlocked:${userId}`) as { value: string } | undefined)?.value ?? 0);

  const store: Store = {
    db,
    // ---- 题库（全局） ----
    async listPapers(filter) {
      const rows = db.prepare(q.Q_LIST_PAPERS).all() as {
        paper_id: string; title: string | null; province: string; year: number;
        subject: string; question_count: number;
      }[];
      const links = db.prepare(q.Q_PAPER_MATERIAL_LINKS).all() as { paper_id: string; material_id: string }[];
      const mats = materialsById();
      const metas: PaperMeta[] = rows.map((r) => ({
        id: r.paper_id,
        title: r.title ?? r.paper_id,
        province: r.province,
        year: r.year,
        subject: r.subject,
        questionCount: r.question_count,
        materials: [...new Set(links.filter((l) => l.paper_id === r.paper_id).map((l) => l.material_id))]
          .map((id) => mats.get(id))
          .filter((m): m is MaterialRef => Boolean(m)),
      }));
      const sorted = metas.sort(
        (a, b) => b.year - a.year || a.province.localeCompare(b.province, 'zh'),
      );
      if (!filter) return { items: sorted, total: sorted.length };
      const kw = filter.keyword?.trim();
      const filtered = sorted.filter((p) => {
        if (filter.province && p.province !== filter.province) return false;
        if (filter.year !== undefined && p.year !== filter.year) return false;
        if (kw && !(p.title + p.id).includes(kw)) return false;
        return true;
      });
      const page = Math.max(1, filter.page ?? 1);
      const pageSize = Math.min(100, Math.max(1, filter.pageSize ?? 24));
      const start = (page - 1) * pageSize;
      return { items: filtered.slice(start, start + pageSize), total: filtered.length };
    },

    async getPaper(paperId) {
      const rows = db.prepare(q.Q_GET_PAPER_QUESTIONS).all(paperId) as QuestionRow[];
      if (rows.length === 0) return null;
      const first = rowToQuestion(rows[0]);
      const materialIds = [...new Set(rows.map((r) => r.material_id).filter((m): m is string => Boolean(m)))];
      const mats = materialsById();
      return {
        id: paperId,
        title: first.paperTitle ?? paperId,
        province: first.province,
        year: first.year,
        subject: first.subject,
        questionCount: rows.length,
        materials: materialIds.map((id) => mats.get(id)).filter((m): m is MaterialRef => Boolean(m)),
        questions: rows.map(rowToQuestion),
      };
    },

    async listQuestions(filter) {
      const where: string[] = [];
      const params: (string | number)[] = [];
      if (filter.province) {
        where.push('province = ?');
        params.push(filter.province);
      }
      if (filter.year !== undefined) {
        where.push('year = ?');
        params.push(filter.year);
      }
      if (filter.module) {
        where.push('module = ?');
        params.push(filter.module);
      }
      if (filter.type) {
        where.push('type = ?');
        params.push(filter.type);
      }
      if (filter.keyword) {
        // 转义 LIKE 通配符，避免用户输入 % _ 造成意外匹配
        const esc = filter.keyword.replace(/[\\%_]/g, (ch) => '\\' + ch);
        where.push("stem LIKE ? ESCAPE '\\'");
        params.push(`%${esc}%`);
      }
      const whereSql = where.length ? `AND ${where.join(' AND ')}` : '';
      const total = (
        db.prepare(`${q.Q_COUNT_QUESTIONS_FILTERED} ${whereSql}`).get(...params) as { n: number }
      ).n;
      const start = (filter.page - 1) * filter.pageSize;
      const rows = db
        .prepare(
          `${q.Q_LIST_QUESTIONS} WHERE 1 = 1 ${whereSql} ORDER BY rowid LIMIT ? OFFSET ?`,
        )
        .all(...params, filter.pageSize, start) as QuestionRow[];
      return { items: rows.map(rowToQuestion), total };
    },

    // ---- 用户鉴权 ----
    async createUser(username, passwordHash, salt) {
      const id = randomUUID();
      try {
        db.prepare(q.U_INSERT).run(id, username, passwordHash, salt, new Date().toISOString());
      } catch {
        return null; // 用户名重复（路由层已预检，这里兜底）
      }
      return { id, username, createdAt: new Date().toISOString() };
    },

    async getUserByUsername(username) {
      const row = db.prepare(q.U_GET_BY_USERNAME).get(username) as
        | { id: string; password_hash: string; salt: string }
        | undefined;
      if (!row) return null;
      return { id: row.id, passwordHash: row.password_hash, salt: row.salt };
    },

    async getUserById(id) {
      const row = db.prepare(q.U_GET_BY_ID).get(id) as { id: string; username: string; created_at: string } | undefined;
      if (!row) return null;
      return { id: row.id, username: row.username, createdAt: row.created_at };
    },

    async createSession(userId) {
      const token = newToken();
      const now = new Date();
      const expiresAt = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
      db.prepare(q.S_INSERT).run(token, userId, expiresAt, now.toISOString());
      return { token, userId, expiresAt };
    },

    async getSession(token) {
      const row = db.prepare(q.S_GET).get(token) as { user_id: string; expires_at: string } | undefined;
      if (!row) return null;
      if (row.expires_at <= new Date().toISOString()) {
        await store.deleteSession(token);
        return null;
      }
      return { token, userId: row.user_id, expiresAt: row.expires_at };
    },

    async deleteSession(token) {
      db.prepare(q.S_DELETE).run(token);
    },

    // ---- 作答与个人数据 ----
    async saveAttempt(attempt, userId) {
      db.prepare(q.A_INSERT).run(
        attempt.id,
        userId,
        attempt.paperId,
        attempt.paperTitle,
        JSON.stringify(attempt.answers),
        attempt.score,
        attempt.totalScore,
        attempt.correctCount,
        attempt.totalCount,
        attempt.durationSec,
        attempt.createdAt,
        JSON.stringify(attempt.details),
      );
    },

    async listAttempts(userId) {
      const rows = db.prepare(q.A_LIST).all(userId) as AttemptRow[];
      return rows.map(rowToAttempt);
    },

    async writeSeed(paperId, questions, materials) {
      db.exec('BEGIN');
      try {
        db.prepare(q.Q_DELETE_QUESTIONS_OF_PAPER).run(paperId);
        const insQ = db.prepare(q.Q_INSERT_QUESTION);
        for (const ques of questions) {
          const row = toQuestionRow(ques);
          insQ.run(
            row.id, row.paper_id, row.paper_title, row.province, row.year, row.subject, row.module,
            row.type, row.material_id, row.stem, row.options_json, row.answer_json, row.explanation,
            row.points,
          );
        }
        const insM = db.prepare(q.Q_INSERT_MATERIAL);
        for (const m of materials) insM.run(m.id, m.title, m.text);
        // 删除不再被任何题目引用的旧材料（跨试卷安全：全局重算引用）
        db.prepare(q.Q_DELETE_UNREFERENCED_MATERIALS).run();
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    async writeSeedMerge(paperId, questions, materials) {
      db.exec('BEGIN');
      try {
        const insQ = db.prepare(q.Q_INSERT_QUESTION);
        for (const ques of questions) {
          const row = toQuestionRow(ques);
          insQ.run(
            row.id, row.paper_id, row.paper_title, row.province, row.year, row.subject, row.module,
            row.type, row.material_id, row.stem, row.options_json, row.answer_json, row.explanation,
            row.points,
          );
        }
        const insM = db.prepare(q.Q_INSERT_MATERIAL);
        for (const m of materials) insM.run(m.id, m.title, m.text);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    async listFavorites(userId) {
      const rows = db.prepare(q.F_LIST).all(userId) as { question_id: string }[];
      return { questionIds: rows.map((r) => r.question_id) };
    },

    async addFavorite(questionId, userId) {
      db.prepare(q.F_INSERT).run(userId, questionId, new Date().toISOString());
    },

    async removeFavorite(questionId, userId) {
      db.prepare(q.F_DELETE).run(userId, questionId);
    },

    async listWrongs(userId, page, pageSize) {
      const attempts = await store.listAttempts(userId);
      const byQuestion = new Map<string, WrongEntry>();
      for (const attempt of attempts) {
        for (const d of attempt.details) {
          if (d.correct) continue;
          const existing = byQuestion.get(d.questionId);
          const entry: WrongEntry = {
            question: {
              id: d.questionId,
              paperId: attempt.paperId,
              paperTitle: attempt.paperTitle,
              province: '',
              year: 0,
              subject: attempt.paperTitle,
              module: d.module,
              type: 'single',
              stem: d.stem,
              options: d.options,
              answer: d.answer,
              explanation: d.explanation,
              points: 1,
            },
            wrongCount: existing ? existing.wrongCount + 1 : 1,
            lastWrongAt: attempt.createdAt,
            paperId: attempt.paperId,
            paperTitle: attempt.paperTitle,
          };
          byQuestion.set(d.questionId, entry);
        }
      }
      const items = [...byQuestion.values()].sort((a, b) => (a.lastWrongAt < b.lastWrongAt ? 1 : -1));
      const start = (page - 1) * pageSize;
      return { items: items.slice(start, start + pageSize), total: items.length };
    },

    async getStats(userId) {
      const attempts = await store.listAttempts(userId);
      const modules = new Map<string, { answered: number; correct: number }>();
      let answered = 0;
      let correct = 0;
      for (const attempt of attempts) {
        for (const d of attempt.details) {
          answered++;
          correct += d.correct ? 1 : 0;
          const m = modules.get(d.module) ?? { answered: 0, correct: 0 };
          m.answered++;
          m.correct += d.correct ? 1 : 0;
          modules.set(d.module, m);
        }
      }
      const wrongIds = new Set<string>();
      for (const attempt of attempts) {
        for (const d of attempt.details) {
          if (!d.correct) wrongIds.add(d.questionId);
        }
      }
      return {
        answered,
        correct,
        rate: answered ? Math.round((correct / answered) * 100) : 0,
        papers: new Set(attempts.map((a) => a.paperId)).size,
        wrongs: wrongIds.size,
        modules: [...modules.entries()]
          .map(([module, v]) => ({ module, ...v, rate: v.answered ? Math.round((v.correct / v.answered) * 100) : 0 }))
          .sort((a, b) => a.rate - b.rate),
      };
    },

    async composeRandomPaper(seed, modules, count) {
      const pool = modules.length
        ? allQuestions().filter((qu) => modules.includes(qu.module))
        : allQuestions();
      if (pool.length === 0) return null;
      const rng = mulberry32(seed);
      const idxs = pool.map((_, i) => i);
      for (let i = idxs.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [idxs[i], idxs[j]] = [idxs[j], idxs[i]];
      }
      const chosen = idxs.slice(0, Math.min(count, pool.length)).map((i) => pool[i]);
      if (chosen.length === 0) return null;
      const materialIds = new Set(chosen.map((qu) => qu.materialId).filter(Boolean) as string[]);
      const mats = materialsById();
      const title = `智能组卷（${modules.join(' / ') || '全模块'}）`;
      return {
        id: `random-${seed}`,
        title,
        province: '智能组卷',
        year: 2026,
        subject: '行测',
        questionCount: chosen.length,
        materials: [...materialIds].map((id) => mats.get(id)).filter((m): m is MaterialRef => Boolean(m)),
        questions: chosen,
      };
    },

    async composeWrongPaper(seed, userId, count) {
      // 1) 收集本人全部错题 id（跨试卷去重）
      const attempts = await store.listAttempts(userId);
      const wrongIds = new Set<string>();
      for (const attempt of attempts) {
        for (const d of attempt.details) {
          if (!d.correct) wrongIds.add(d.questionId);
        }
      }
      const wrongPool = allQuestions().filter((qu) => wrongIds.has(qu.id));
      if (wrongPool.length === 0) return null;
      // 2) 确定性洗牌：同 seed 同卷（便于交卷后按 seed 还原批改）
      const rng = mulberry32(seed);
      const shuffle = <T,>(arr: T[]): T[] => {
        const a = [...arr];
        for (let i = a.length - 1; i > 0; i--) {
          const j = Math.floor(rng() * (i + 1));
          [a[i], a[j]] = [a[j], a[i]];
        }
        return a;
      };
      const pickedWrong = shuffle(wrongPool).slice(0, Math.min(count, wrongPool.length));
      // 3) 错题不足时从全题库随机补齐（排除已抽错题，避免重复）
      const restPool = allQuestions().filter((qu) => !wrongIds.has(qu.id));
      const need = count - pickedWrong.length;
      const pickedRest = need > 0 ? shuffle(restPool).slice(0, need) : [];
      const chosen = [...pickedWrong, ...pickedRest];
      if (chosen.length === 0) return null;
      const materialIds = new Set(chosen.map((qu) => qu.materialId).filter(Boolean) as string[]);
      const mats = materialsById();
      const wrongModules = [...new Set(pickedWrong.map((qu) => qu.module))];
      return {
        id: `wrong-${seed}`,
        title: `错题专项训练（${wrongModules.join(' / ') || '错题'}）`,
        province: '错题专项',
        year: 2026,
        subject: '行测',
        questionCount: chosen.length,
        materials: [...materialIds].map((id) => mats.get(id)).filter((m): m is MaterialRef => Boolean(m)),
        questions: chosen,
      };
    },

    async getLevelProgress(userId) {
      const unlocked = userUnlocked(userId);
      const records = new Map(
        (db.prepare(q.P_LIST).all(userId) as { level_key: string; passed: number; best_correct: number | null }[]).map(
          (r) => [r.level_key, { passed: r.passed === 1, bestCorrect: r.best_correct }],
        ),
      );
      const statuses: LevelStatus[] = [];
      for (let r = 0; r < RANKS.length; r++) {
        for (let l = 0; l < LEVELS_PER_RANK; l++) {
          const cfg = levelConfig(r, l);
          const rec = records.get(cfg.globalIndex.toString());
          statuses.push({
            key: cfg.globalIndex.toString(),
            rankIndex: r,
            levelIndex: l,
            rankLabel: RANKS[r],
            title: levelTitle(r, l),
            passed: rec?.passed ?? false,
            bestCorrect: rec?.bestCorrect ?? null,
            unlocked: cfg.globalIndex <= unlocked,
          });
        }
      }
      return statuses;
    },

    async completeLevel(userId, key, correct, total) {
      const cfg = (() => {
        for (let r = 0; r < RANKS.length; r++) {
          for (let l = 0; l < LEVELS_PER_RANK; l++) {
            if (r * LEVELS_PER_RANK + l === Number(key)) return levelConfig(r, l);
          }
        }
        return null;
      })();
      const unlocked = userUnlocked(userId);
      if (!cfg) return { passed: false, unlocked, newRankLabel: null };
      const passed = total > 0 && correct / total >= cfg.passRate;
      const prev = db.prepare(q.P_GET).get(userId, key) as { passed: number; best_correct: number | null } | undefined;
      db.prepare(q.P_UPSERT).run(
        userId, key,
        passed || prev?.passed === 1 ? 1 : 0,
        Math.max(prev?.best_correct ?? -1, correct),
        new Date().toISOString(),
      );
      let newRankLabel: string | null = null;
      if (passed && Number(key) === unlocked) {
        const nextUnlocked = Number(key) + 1;
        db.prepare(q.M_SET).run(`unlocked:${userId}`, String(nextUnlocked));
        const nextCfg = levelConfig(
          Math.floor(nextUnlocked / LEVELS_PER_RANK),
          nextUnlocked % LEVELS_PER_RANK,
        );
        if (nextCfg && nextCfg.rankIndex > cfg.rankIndex) newRankLabel = RANKS[nextCfg.rankIndex];
        return { passed, unlocked: nextUnlocked, newRankLabel };
      }
      return { passed, unlocked, newRankLabel };
    },
  };
  dbByStore.set(store, db);
  return store;
}
