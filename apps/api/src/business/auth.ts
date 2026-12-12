import { randomBytes, scrypt as rawScrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'mysql2/promise';
import type { User } from '@smart-practice/core';
import { z } from 'zod';
import { rows, write, transaction, type RuntimeConfig } from './db.js';
const scrypt = promisify(rawScrypt);
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${(await scrypt(password, salt, 64) as Buffer).toString('hex')}`;
}
export async function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(':'); if (!salt || !hash) return false;
  const key = await scrypt(password, salt, 64) as Buffer; const expected = Buffer.from(hash, 'hex');
  return key.length === expected.length && timingSafeEqual(key, expected);
}
export class HttpError extends Error { constructor(public statusCode: number, message: string) { super(message); } }
export const usernameSchema = z.string().regex(/^[a-zA-Z0-9_\-]{3,40}$/, '用户名需为3–40位字母、数字、下划线或短横线');
export const passwordSchema = z.string().min(10, '密码至少10位').max(128);
const credentials = z.object({ username: usernameSchema, password: passwordSchema });
export interface Auth { user: (request: FastifyRequest, admin?: boolean) => Promise<User> }
export async function authRoutes(app: FastifyInstance, pool: Pool, config?: RuntimeConfig): Promise<Auth> {
  if (config) {
    const [count] = await rows<{n: number}>(pool, 'SELECT COUNT(*) n FROM users WHERE is_admin=TRUE');
    if (count?.n === 0) await write(pool, 'INSERT INTO users(username,password_hash,is_admin) VALUES(?,?,TRUE)', [config.admin.username, await hashPassword(config.admin.password)]);
  }
  const user = async (request: FastifyRequest, admin = false): Promise<User> => {
    const token = request.cookies.sp_session; if (!token) throw new HttpError(401, '请先登录');
    const [row] = await rows<{id: number; username: string; is_admin: number}>(pool,
      'SELECT u.id,u.username,u.is_admin FROM sessions s JOIN users u ON s.user_id=u.id WHERE s.token_hash=? AND s.expires_at>UTC_TIMESTAMP()', [digest(token)]);
    if (!row) throw new HttpError(401, '登录已失效，请重新登录');
    if (admin && !row.is_admin) throw new HttpError(403, '需要管理员权限');
    return { id: row.id, username: row.username, isAdmin: !!row.is_admin };
  };
  app.post('/api/auth/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const body = credentials.extend({password: z.string().min(1).max(128)}).parse(request.body);
    const [row] = await rows<{id: number; password_hash: string}>(pool, 'SELECT id,password_hash FROM users WHERE username=?', [body.username]);
    const valid = await verifyPassword(body.password, row?.password_hash ?? `${'0'.repeat(32)}:${'0'.repeat(128)}`);
    if (!row || !valid) throw new HttpError(401, '用户名或密码不正确');
    const token = randomBytes(32).toString('hex');
    await write(pool, 'DELETE FROM sessions WHERE expires_at<=UTC_TIMESTAMP()');
    await write(pool, 'INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 DAY))', [digest(token), row.id]);
    reply.setCookie('sp_session', token, { path: '/', httpOnly: true, sameSite: 'strict', secure: process.env.COOKIE_SECURE === 'true', maxAge: 604800 });
    return { ok: true };
  });
  app.get('/api/auth/me', async request => user(request));
  app.post('/api/auth/logout', async (request, reply) => {
    if (request.cookies.sp_session) await write(pool, 'DELETE FROM sessions WHERE token_hash=?', [digest(request.cookies.sp_session)]);
    reply.clearCookie('sp_session', { path: '/' }); return { ok: true };
  });
  app.post('/api/auth/password', async request => {
    const me = await user(request); const body = z.object({current: z.string().max(128), password: passwordSchema}).parse(request.body);
    const [row] = await rows<{password_hash: string}>(pool, 'SELECT password_hash FROM users WHERE id=?', [me.id]);
    if (!row || !await verifyPassword(body.current, row.password_hash)) throw new HttpError(400, '当前密码错误');
    await transaction(pool, async db => {
      await write(db, 'UPDATE users SET password_hash=? WHERE id=?', [await hashPassword(body.password), me.id]);
      await write(db, 'DELETE FROM sessions WHERE user_id=?', [me.id]);
    }); return { ok: true };
  });
  app.post('/api/auth/register', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async request => {
    const body = credentials.extend({invite: z.string().min(16).max(128)}).parse(request.body);
    const password = await hashPassword(body.password);
    await transaction(pool, async db => {
      const [invite] = await rows<{id: number}>(db, 'SELECT id FROM invites WHERE code_hash=? AND used_by IS NULL AND expires_at>UTC_TIMESTAMP() FOR UPDATE', [digest(body.invite)]);
      if (!invite) throw new HttpError(400, '邀请码无效、已使用或已过期');
      const inserted = await write(db, 'INSERT INTO users(username,password_hash) VALUES(?,?)', [body.username, password]);
      await write(db, 'UPDATE invites SET used_by=? WHERE id=?', [inserted.insertId, invite.id]);
    }); return { ok: true };
  });
  app.get('/api/admin/users', async request => { await user(request, true); return rows(pool, 'SELECT id,username,is_admin AS isAdmin,created_at AS createdAt FROM users ORDER BY id DESC'); });
  app.post('/api/admin/users', async request => {
    await user(request, true); const body = credentials.parse(request.body);
    await write(pool, 'INSERT INTO users(username,password_hash) VALUES(?,?)', [body.username, await hashPassword(body.password)]); return { ok: true };
  });
  app.post('/api/admin/invites', async request => {
    const me = await user(request, true); const code = randomBytes(18).toString('hex');
    await write(pool, 'INSERT INTO invites(code_hash,expires_at,created_by) VALUES(?,DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 DAY),?)', [digest(code), me.id]);
    return { code, expiresInDays: 7 };
  });
  return { user };
}
