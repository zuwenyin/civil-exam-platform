import { DatabaseSync } from 'node:sqlite';

/**
 * SQLite 建表语句集中在此（方言差异总览见 queries.ts 头部注释）。
 * 迁移 MySQL/PostgreSQL 时：替换占位符风格、UPSERT 语法、AUTOINCREMENT、
 * LIKE 转义与 ORDER BY rowid（MySQL 需显式自增列）即可，表结构一一对应。
 */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS questions (
  id          TEXT PRIMARY KEY,
  paper_id    TEXT NOT NULL,
  paper_title TEXT,
  province    TEXT NOT NULL,
  year        INTEGER NOT NULL,
  subject     TEXT NOT NULL,
  module      TEXT NOT NULL,
  type        TEXT NOT NULL,
  material_id TEXT,
  stem        TEXT NOT NULL,
  options_json TEXT NOT NULL,
  answer_json TEXT NOT NULL,
  explanation TEXT NOT NULL,
  points      REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_questions_paper ON questions(paper_id);
CREATE INDEX IF NOT EXISTS idx_questions_filter ON questions(province, year, module, type);

CREATE TABLE IF NOT EXISTS materials (
  id    TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  text  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attempts (
  id            TEXT PRIMARY KEY,
  paper_id      TEXT NOT NULL,
  paper_title   TEXT NOT NULL,
  answers_json  TEXT NOT NULL,
  score         REAL NOT NULL,
  total_score   REAL NOT NULL,
  correct_count INTEGER NOT NULL,
  total_count   INTEGER NOT NULL,
  duration_sec  INTEGER NOT NULL,
  created_at    TEXT NOT NULL,
  details_json  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attempts_created ON attempts(created_at);

CREATE TABLE IF NOT EXISTS favorites (
  question_id TEXT PRIMARY KEY,
  added_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_favorites_added ON favorites(added_at);

CREATE TABLE IF NOT EXISTS progress (
  level_key   TEXT PRIMARY KEY,
  passed      INTEGER NOT NULL,
  best_correct INTEGER,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

/** 建表（幂等）。换库实现时同样需要保证启动即建表。 */
export function ensureSchema(db: DatabaseSync): void {
  db.exec(SCHEMA_SQL);
}
