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
 */

// ---- questions ----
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
  FROM questions GROUP BY paper_id ORDER BY year DESC, province`;

export const Q_PAPER_MATERIAL_LINKS = `
  SELECT paper_id, material_id FROM questions
  WHERE material_id IS NOT NULL GROUP BY paper_id, material_id`;

export const Q_GET_MATERIALS = `SELECT id, title, text FROM materials`;

export const Q_GET_PAPER_QUESTIONS = `
  SELECT ${Q_ALL_COLUMNS} FROM questions WHERE paper_id = ? ORDER BY rowid`;

export const Q_COUNT_QUESTIONS = `SELECT COUNT(*) AS n FROM questions`;

export const Q_LIST_QUESTIONS = `SELECT ${Q_ALL_COLUMNS} FROM questions`;

export const Q_COUNT_QUESTIONS_FILTERED = `SELECT COUNT(*) AS n FROM questions WHERE 1 = 1`;

export const Q_LIST_QUESTIONS_POOL = `
  SELECT ${Q_ALL_COLUMNS} FROM questions ORDER BY rowid`;

export const Q_DELETE_UNREFERENCED_MATERIALS = `DELETE FROM materials WHERE id NOT IN (SELECT material_id FROM questions WHERE material_id IS NOT NULL)`;

// ---- materials ----
export const Q_INSERT_MATERIAL = `INSERT OR REPLACE INTO materials (id, title, text) VALUES (?, ?, ?)`;

// ---- attempts ----
export const A_INSERT = `
  INSERT OR REPLACE INTO attempts (id, paper_id, paper_title, answers_json, score, total_score,
    correct_count, total_count, duration_sec, created_at, details_json)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

export const A_LIST = `
  SELECT id, paper_id, paper_title, answers_json, score, total_score, correct_count,
    total_count, duration_sec, created_at, details_json
  FROM attempts ORDER BY created_at DESC, id DESC`;

// ---- favorites ----
export const F_LIST = `SELECT question_id FROM favorites ORDER BY added_at DESC, question_id`;
export const F_INSERT = `INSERT OR IGNORE INTO favorites (question_id, added_at) VALUES (?, ?)`;
export const F_DELETE = `DELETE FROM favorites WHERE question_id = ?`;

// ---- progress / meta ----
export const P_LIST = `SELECT level_key, passed, best_correct FROM progress`;
export const P_GET = `SELECT passed, best_correct FROM progress WHERE level_key = ?`;
export const P_UPSERT = `INSERT OR REPLACE INTO progress (level_key, passed, best_correct, updated_at) VALUES (?, ?, ?, ?)`;
export const M_GET = `SELECT value FROM meta WHERE key = ?`;
export const M_SET = `INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`;
