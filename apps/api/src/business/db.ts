import mysql, { type Pool, type PoolConnection, type RowDataPacket, type ResultSetHeader } from 'mysql2/promise';
import { readFile } from 'node:fs/promises';
export interface RuntimeConfig { aiEncryptionKey?: string; db: {host: string; port: number; user: string; password: string}; admin: {username: string; password: string} }
export type DB = Pool | PoolConnection;
export async function rows<T>(db: DB, sql: string, args: (string | number | boolean | null | Buffer)[] = []): Promise<T[]> {
  const [result] = await db.execute<RowDataPacket[]>(sql, args); return result as T[];
}
export async function write(db: DB, sql: string, args: (string | number | boolean | null | Buffer)[] = []) {
  const [result] = await db.execute<ResultSetHeader>(sql, args); return result;
}
export async function transaction<T>(pool: Pool, fn: (db: PoolConnection) => Promise<T>) {
  const db = await pool.getConnection();
  try { await db.beginTransaction(); const result = await fn(db); await db.commit(); return result; }
  catch (error) { await db.rollback(); throw error; } finally { db.release(); }
}
export async function loadDatabase(path: string) {
  const config = JSON.parse(await readFile(path, 'utf8')) as RuntimeConfig;
  const pool = mysql.createPool({ ...config.db, host: process.env.DB_HOST ?? config.db.host,
    database: 'smart_practice', connectionLimit: 6, timezone: 'Z', charset: 'utf8mb4',
    multipleStatements: false, connectTimeout: 5000 });
  pool.on('connection', connection => { connection.query("SET time_zone = '+00:00'"); });
  await rows(pool, 'SELECT 1'); return { pool, config };
}
const tables = [
  `CREATE TABLE IF NOT EXISTS users (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, username VARCHAR(64) NOT NULL UNIQUE, password_hash VARCHAR(256) NOT NULL, is_admin BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS sessions (token_hash CHAR(64) PRIMARY KEY, user_id INT UNSIGNED NOT NULL, expires_at DATETIME NOT NULL, FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE)`,
  `CREATE TABLE IF NOT EXISTS invites (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, code_hash CHAR(64) NOT NULL UNIQUE, expires_at DATETIME NOT NULL, used_by INT UNSIGNED NULL, created_by INT UNSIGNED NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS libraries (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, user_id INT UNSIGNED NOT NULL, name VARCHAR(120) NOT NULL, category VARCHAR(120) NOT NULL DEFAULT '', description TEXT NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(user_id) REFERENCES users(id))`,
  `CREATE TABLE IF NOT EXISTS imports (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, user_id INT UNSIGNED NOT NULL, library_id INT UNSIGNED NOT NULL, filename VARCHAR(240) NOT NULL, original LONGBLOB NOT NULL, extracted_text MEDIUMTEXT NOT NULL, committed BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(library_id) REFERENCES libraries(id), FOREIGN KEY(user_id) REFERENCES users(id))`,
  `CREATE TABLE IF NOT EXISTS questions (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, library_id INT UNSIGNED NOT NULL, user_id INT UNSIGNED NOT NULL, data JSON NOT NULL, version INT NOT NULL DEFAULT 1, source VARCHAR(240) NOT NULL DEFAULT '', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(library_id) REFERENCES libraries(id), FOREIGN KEY(user_id) REFERENCES users(id))`,
  `CREATE TABLE IF NOT EXISTS question_revisions (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, question_id INT UNSIGNED NOT NULL, user_id INT UNSIGNED NOT NULL, version INT NOT NULL, snapshot JSON NOT NULL, reason VARCHAR(1000) NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(question_id) REFERENCES questions(id))`,
  `CREATE TABLE IF NOT EXISTS attempts (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, user_id INT UNSIGNED NOT NULL, question_id INT UNSIGNED NOT NULL, question_version INT NOT NULL, snapshot JSON NOT NULL, answer JSON NOT NULL, result VARCHAR(16) NOT NULL, duration_seconds INT NOT NULL DEFAULT 0, mode VARCHAR(16) NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(user_id) REFERENCES users(id), FOREIGN KEY(question_id) REFERENCES questions(id))`,
  `CREATE TABLE IF NOT EXISTS mistakes (user_id INT UNSIGNED NOT NULL, question_id INT UNSIGNED NOT NULL, mastered BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user_id,question_id), FOREIGN KEY(user_id) REFERENCES users(id), FOREIGN KEY(question_id) REFERENCES questions(id))`,
  `CREATE TABLE IF NOT EXISTS exams (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, user_id INT UNSIGNED NOT NULL, snapshot JSON NOT NULL, submitted BOOLEAN NOT NULL DEFAULT FALSE, results JSON NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(user_id) REFERENCES users(id))`,
  `CREATE TABLE IF NOT EXISTS exam_drafts (exam_id INT UNSIGNED PRIMARY KEY, answers JSON NOT NULL, duration INT UNSIGNED NOT NULL DEFAULT 0, revision INT UNSIGNED NOT NULL DEFAULT 0, FOREIGN KEY(exam_id) REFERENCES exams(id) ON DELETE CASCADE)`,
  `CREATE TABLE IF NOT EXISTS exam_timers (exam_id INT UNSIGNED PRIMARY KEY, deadline DATETIME(3) NOT NULL, duration_seconds INT UNSIGNED NOT NULL, auto_submitted BOOLEAN NULL, INDEX active_deadline (auto_submitted,deadline), FOREIGN KEY(exam_id) REFERENCES exams(id) ON DELETE CASCADE)`,
  `CREATE TABLE IF NOT EXISTS import_drafts (import_id INT UNSIGNED PRIMARY KEY, questions JSON NOT NULL, revision INT UNSIGNED NOT NULL DEFAULT 0, FOREIGN KEY(import_id) REFERENCES imports(id) ON DELETE CASCADE)`,
  `CREATE TABLE IF NOT EXISTS ai_settings (owner_id INT UNSIGNED PRIMARY KEY, base_url VARCHAR(500) NOT NULL, model VARCHAR(120) NOT NULL, encrypted_key TEXT NOT NULL, enabled BOOLEAN NOT NULL DEFAULT TRUE, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS ai_permissions (user_id INT UNSIGNED PRIMARY KEY, platform_allowed BOOLEAN NOT NULL DEFAULT FALSE, personal_limit INT NOT NULL DEFAULT 50, platform_limit INT NOT NULL DEFAULT 20, FOREIGN KEY(user_id) REFERENCES users(id))`,
  `CREATE TABLE IF NOT EXISTS ai_daily (user_id INT UNSIGNED NOT NULL, day DATE NOT NULL, source VARCHAR(16) NOT NULL, used INT NOT NULL DEFAULT 0, PRIMARY KEY(user_id,day,source), FOREIGN KEY(user_id) REFERENCES users(id))`,
  `CREATE TABLE IF NOT EXISTS ai_runs (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, user_id INT UNSIGNED NOT NULL, request_key CHAR(36) NOT NULL, input_hash CHAR(64) NOT NULL, task VARCHAR(16) NOT NULL, source VARCHAR(16) NOT NULL, model VARCHAR(120) NOT NULL, status VARCHAR(16) NOT NULL, result JSON NULL, token_count INT NULL, committed BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY request_once(user_id,request_key), FOREIGN KEY(user_id) REFERENCES users(id))`,
  `CREATE TABLE IF NOT EXISTS public_categories (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, name VARCHAR(120) NOT NULL UNIQUE, created_by INT UNSIGNED NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(created_by) REFERENCES users(id))`,
  `CREATE TABLE IF NOT EXISTS public_libraries (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, category_id INT UNSIGNED NOT NULL, name VARCHAR(120) NOT NULL, description TEXT NOT NULL, created_by INT UNSIGNED NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(category_id) REFERENCES public_categories(id), FOREIGN KEY(created_by) REFERENCES users(id))`,
  `CREATE TABLE IF NOT EXISTS public_questions (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, origin_question_id INT UNSIGNED NOT NULL UNIQUE, contributor_id INT UNSIGNED NOT NULL, version INT NOT NULL, data JSON NOT NULL, source_label VARCHAR(500) NOT NULL, anonymous BOOLEAN NOT NULL DEFAULT TRUE, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, FOREIGN KEY(origin_question_id) REFERENCES questions(id), FOREIGN KEY(contributor_id) REFERENCES users(id))`,
  `CREATE TABLE IF NOT EXISTS public_submissions (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, user_id INT UNSIGNED NOT NULL, question_id INT UNSIGNED NOT NULL, private_version INT NOT NULL, base_version INT NOT NULL DEFAULT 0, snapshot JSON NOT NULL, library_snapshot JSON NOT NULL, private_source VARCHAR(240) NOT NULL, source_label VARCHAR(500) NOT NULL, anonymous BOOLEAN NOT NULL DEFAULT TRUE, reason VARCHAR(1000) NOT NULL, status VARCHAR(16) NOT NULL DEFAULT 'pending', reviewer_id INT UNSIGNED NULL, review_reason VARCHAR(1000) NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, reviewed_at DATETIME NULL, KEY question_status(question_id,status), FOREIGN KEY(user_id) REFERENCES users(id), FOREIGN KEY(question_id) REFERENCES questions(id), FOREIGN KEY(reviewer_id) REFERENCES users(id))`,
  `CREATE TABLE IF NOT EXISTS public_question_libraries (public_question_id INT UNSIGNED NOT NULL, library_id INT UNSIGNED NOT NULL, PRIMARY KEY(public_question_id,library_id), FOREIGN KEY(public_question_id) REFERENCES public_questions(id), FOREIGN KEY(library_id) REFERENCES public_libraries(id))`,
  `CREATE TABLE IF NOT EXISTS public_revisions (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, public_question_id INT UNSIGNED NOT NULL, version INT NOT NULL, submission_id INT UNSIGNED NOT NULL UNIQUE, snapshot JSON NOT NULL, reviewer_id INT UNSIGNED NOT NULL, reason VARCHAR(1000) NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY public_version(public_question_id,version), FOREIGN KEY(public_question_id) REFERENCES public_questions(id), FOREIGN KEY(submission_id) REFERENCES public_submissions(id), FOREIGN KEY(reviewer_id) REFERENCES users(id))`,
  `CREATE TABLE IF NOT EXISTS public_copies (user_id INT UNSIGNED NOT NULL, public_question_id INT UNSIGNED NOT NULL, personal_question_id INT UNSIGNED NOT NULL UNIQUE, accepted_version INT NOT NULL, seen_version INT NOT NULL, PRIMARY KEY(user_id,public_question_id), FOREIGN KEY(user_id) REFERENCES users(id), FOREIGN KEY(public_question_id) REFERENCES public_questions(id), FOREIGN KEY(personal_question_id) REFERENCES questions(id))`,
  `CREATE TABLE IF NOT EXISTS public_spaces (user_id INT UNSIGNED PRIMARY KEY, library_id INT UNSIGNED NOT NULL, FOREIGN KEY(user_id) REFERENCES users(id), FOREIGN KEY(library_id) REFERENCES libraries(id))`,
  `CREATE TABLE IF NOT EXISTS public_copy_decisions (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, user_id INT UNSIGNED NOT NULL, public_question_id INT UNSIGNED NOT NULL, personal_question_id INT UNSIGNED NOT NULL, action VARCHAR(16) NOT NULL, public_version INT NOT NULL, private_version INT NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(user_id) REFERENCES users(id), FOREIGN KEY(public_question_id) REFERENCES public_questions(id), FOREIGN KEY(personal_question_id) REFERENCES questions(id))`,
];
export async function migrate(pool: Pool) {
  const [database] = await rows<{name: string}>(pool, 'SELECT DATABASE() AS name');
  if (database?.name !== 'smart_practice') throw new Error('Refusing non-project database');
  for (const sql of tables) await pool.query(sql);
}
export function json<T>(value: T | string): T { return typeof value === 'string' ? JSON.parse(value) as T : value; }
