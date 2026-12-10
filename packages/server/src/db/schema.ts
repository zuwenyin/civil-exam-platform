import { DatabaseSync } from 'node:sqlite';

/**
 * SQLite 建表语句集中在此（方言差异总览见 queries.ts 头部注释）。
 * 迁移 MySQL/PostgreSQL 时：替换占位符风格、UPSERT 语法、AUTOINCREMENT、
 * LIKE 转义与 ORDER BY rowid（MySQL 需显式自增列）即可，表结构一一对应。
 *
 * 用户体系：attempts / favorites / progress 均按 user_id 隔离；
 * questions / materials 为全局题库（所有用户共享）。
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
  points      REAL NOT NULL,
  -- 题库管理：1=启用（参与组卷/浏览），0=停用（仅后台可见）
  active      INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_questions_paper ON questions(paper_id);
CREATE INDEX IF NOT EXISTS idx_questions_filter ON questions(province, year, module, type);

CREATE TABLE IF NOT EXISTS materials (
  id    TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  text  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  salt          TEXT NOT NULL,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS attempts (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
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

CREATE TABLE IF NOT EXISTS favorites (
  user_id     TEXT NOT NULL,
  question_id TEXT NOT NULL,
  added_at    TEXT NOT NULL,
  PRIMARY KEY (user_id, question_id)
);

CREATE TABLE IF NOT EXISTS progress (
  user_id    TEXT NOT NULL,
  level_key  TEXT NOT NULL,
  passed     INTEGER NOT NULL,
  best_correct INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, level_key)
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

/** 用户隔离索引（旧库 ALTER 补列后由迁移统一创建；新库建表后同样需要） */
function ensureUserIndexes(db: DatabaseSync): void {
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_attempts_user ON attempts(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_favorites_added ON favorites(user_id, added_at);
  `);
}

/** 题库管理：旧库补 active 列（旧题一律视为启用，行为不变） */
export function migrateQuestionActive(db: DatabaseSync): void {
  const has = (db.prepare('PRAGMA table_info(questions)').all() as { name: string }[]).some(
    (c) => c.name === 'active',
  );
  if (!has) db.exec('ALTER TABLE questions ADD COLUMN active INTEGER NOT NULL DEFAULT 1');
}

/**
 * 旧库升级（登录功能上线前的 attempts/favorites/progress 表无 user_id）：
 * - 逐表补 user_id 列（DEFAULT 'local'），存量数据归属默认用户 local；
 * - favorites/progress 的主键改为 (user_id, …)，旧表按重建方式迁移；
 * - 确保默认用户 local 存在（其密码留空，仅用于承接旧数据）。
 * 新库由 SCHEMA_SQL 直接建好，迁移各步全部跳过。
 */
export function migrateToUserScoped(db: DatabaseSync): void {
  const hasColumn = (table: string, column: string): boolean =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === column);

  if (!hasColumn('attempts', 'user_id')) {
    db.exec(`ALTER TABLE attempts ADD COLUMN user_id TEXT NOT NULL DEFAULT 'local'`);
  }
  if (!hasColumn('favorites', 'user_id')) {
    db.exec(`ALTER TABLE favorites ADD COLUMN user_id TEXT NOT NULL DEFAULT 'local'`);
    db.exec(`
      CREATE TABLE favorites_new (
        user_id TEXT NOT NULL, question_id TEXT NOT NULL, added_at TEXT NOT NULL,
        PRIMARY KEY (user_id, question_id));
      INSERT INTO favorites_new SELECT 'local', question_id, added_at FROM favorites;
      DROP TABLE favorites;
      ALTER TABLE favorites_new RENAME TO favorites;
    `);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_favorites_added ON favorites(user_id, added_at)`);
  }
  if (!hasColumn('progress', 'user_id')) {
    db.exec(`ALTER TABLE progress ADD COLUMN user_id TEXT NOT NULL DEFAULT 'local'`);
    db.exec(`
      CREATE TABLE progress_new (
        user_id TEXT NOT NULL, level_key TEXT NOT NULL, passed INTEGER NOT NULL,
        best_correct INTEGER, updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, level_key));
      INSERT INTO progress_new SELECT 'local', level_key, passed, best_correct, updated_at FROM progress;
      DROP TABLE progress;
      ALTER TABLE progress_new RENAME TO progress;
    `);
  }
  ensureUserIndexes(db);
  // 默认用户：承接旧数据（未设密码，不可登录，仅内部归属）。
  // 旧库可能连 users 表都没有（登录功能上线前的库），先兜底建表。
  db.exec(`CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL, salt TEXT NOT NULL, created_at TEXT NOT NULL)`);
  db.prepare(
    `INSERT OR IGNORE INTO users (id, username, password_hash, salt, created_at) VALUES ('local', 'local', '', '', ?)`,
  ).run(new Date().toISOString());
}
