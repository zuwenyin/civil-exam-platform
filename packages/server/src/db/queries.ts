/**
 * 全部 SQL 集中在本文件 —— 迁移 MySQL / PostgreSQL 的唯一改动面。
 *
 * 换库清单（把本文件换成方言版，实现 Store 的同名方法即可，路由层零改动）：
 * - 占位符：SQLite/MySQL 用 ?（按出现顺序），PostgreSQL 用 $1..$n（按出现顺序替换编号）
 * - UPSERT：SQLite `INSERT OR REPLACE`；MySQL `ON DUPLICATE KEY UPDATE`；PG `ON CONFLICT (pk) DO UPDATE`
 * - 自增/排序：SQLite 隐式 rowid 保插入序；MySQL 需显式 id INT AUTO_INCREMENT；PG 用 SERIAL
 * - LIKE：三者都支持 ESCAPE，转义字符统一用反斜杠
 * - 时间：created_at/added_at 均为 ISO 字符串 TEXT，排序与 MySQL/PG 的 TEXT 排序一致，无需方言时间函数
 * - JSON 列：options_json/answers_json/details_json 存 JSON 文本，读取端统一 JSON.parse
 *
 * 约束：所有语句只用标准 SELECT/INSERT/DELETE + 上述方言差异，不使用 SQLite 专有函数。
 * 用户隔离：attempts/favorites/progress 的所有语句均带 user_id 条件（占位符按顺序：user_id 在前）。
 */

// ---- questions（全局题库） ----
export const Q_ALL_COLUMNS = `
  id, paper_id, paper_title, province, year, subject, module, type,
  material_id, stem, options_json, answer_json, explanation, points`;

export const Q_INSERT_QUESTION = `
  INSERT INTO questions (id, paper_id, paper_title, province, year, subject, module, type,
    material_id, stem, options_json, answer_json, explanation, points)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

export const Q_DELETE_QUESTIONS_OF_PAPER = `DELETE FROM questions WHERE paper_id = ?`;

export const Q_LIST_PAPERS = `
  SELECT paper_id, MAX(paper_title) AS title, province, year, subject, COUNT(*) AS question_count
  FROM questions WHERE active = 1 GROUP BY paper_id ORDER BY year DESC, province`;

export const Q_PAPER_MATERIAL_LINKS = `
  SELECT paper_id, material_id FROM questions
  WHERE material_id IS NOT NULL AND active = 1 GROUP BY paper_id, material_id`;

export const Q_GET_MATERIALS = `SELECT id, title, text FROM materials`;

export const Q_GET_PAPER_QUESTIONS = `
  SELECT ${Q_ALL_COLUMNS} FROM questions WHERE paper_id = ? AND active = 1 ORDER BY rowid`;

export const Q_COUNT_QUESTIONS = `SELECT COUNT(*) AS n FROM questions`;

export const Q_LIST_QUESTIONS = `SELECT ${Q_ALL_COLUMNS} FROM questions`;

export const Q_COUNT_QUESTIONS_FILTERED = `SELECT COUNT(*) AS n FROM questions WHERE active = 1`;

export const Q_LIST_QUESTIONS_POOL = `
  SELECT ${Q_ALL_COLUMNS} FROM questions WHERE active = 1 ORDER BY rowid`;

// ---- 题库管理（按年份批量启停） ----
export const Q_YEAR_STATS = `
  SELECT year, COUNT(*) AS total, SUM(active) AS active
  FROM questions GROUP BY year ORDER BY year DESC`;

export const Q_SET_ACTIVE_BY_YEAR = `UPDATE questions SET active = ? WHERE year = ?`;

/** 重导入前记下这卷里被管理端停用的题：导入是「删了重建」，不带着走会把停用悄悄复活 */
export const Q_DISABLED_IDS_OF_PAPER = `SELECT id FROM questions WHERE paper_id = ? AND active = 0`;

export const Q_SET_INACTIVE_BY_ID = `UPDATE questions SET active = 0 WHERE id = ?`;

export const Q_DELETE_UNREFERENCED_MATERIALS = `DELETE FROM materials WHERE id NOT IN (SELECT material_id FROM questions WHERE material_id IS NOT NULL)`;

// ---- materials（全局） ----
export const Q_INSERT_MATERIAL = `INSERT OR REPLACE INTO materials (id, title, text) VALUES (?, ?, ?)`;

// ---- attempts（按 user_id 隔离） ----
export const A_INSERT = `
  INSERT OR REPLACE INTO attempts (id, user_id, paper_id, paper_title, answers_json, score, total_score,
    correct_count, total_count, duration_sec, created_at, details_json)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

export const A_LIST = `
  SELECT id, paper_id, paper_title, answers_json, score, total_score, correct_count,
    total_count, duration_sec, created_at, details_json
  FROM attempts WHERE user_id = ? ORDER BY created_at DESC, id DESC`;

// ---- favorites（按 user_id 隔离） ----
export const F_LIST = `SELECT question_id FROM favorites WHERE user_id = ? ORDER BY added_at DESC, question_id`;
export const F_INSERT = `INSERT OR IGNORE INTO favorites (user_id, question_id, added_at) VALUES (?, ?, ?)`;
export const F_DELETE = `DELETE FROM favorites WHERE user_id = ? AND question_id = ?`;

// ---- progress / meta（按 user_id 隔离；meta 为全局键值表，unlocked 键带用户前缀） ----
export const P_LIST = `SELECT level_key, passed, best_correct FROM progress WHERE user_id = ?`;
export const P_GET = `SELECT passed, best_correct FROM progress WHERE user_id = ? AND level_key = ?`;
export const P_UPSERT = `INSERT OR REPLACE INTO progress (user_id, level_key, passed, best_correct, updated_at) VALUES (?, ?, ?, ?, ?)`;
export const M_GET = `SELECT value FROM meta WHERE key = ?`;
export const M_SET = `INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`;

// ---- users / sessions ----
export const U_INSERT = `
  INSERT INTO users (id, username, password_hash, salt, created_at)
  VALUES (?, ?, ?, ?, ?)`;
export const U_GET_BY_USERNAME = `SELECT id, username, password_hash, salt, created_at FROM users WHERE username = ?`;
export const U_GET_BY_ID = `SELECT id, username, created_at FROM users WHERE id = ?`;
export const S_INSERT = `
  INSERT INTO sessions (token, user_id, expires_at, created_at)
  VALUES (?, ?, ?, ?)`;
export const S_GET = `SELECT user_id, expires_at FROM sessions WHERE token = ?`;
export const S_DELETE = `DELETE FROM sessions WHERE token = ?`;
