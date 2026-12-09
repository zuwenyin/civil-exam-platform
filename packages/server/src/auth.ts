import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/**
 * 登录与会话：
 * - 密码：scrypt（Node 内置，无需第三方依赖），每用户独立随机盐；
 * - 会话：随机 token 存 sessions 表，浏览器侧仅通过 HttpOnly Cookie 携带，
 *   跨域/跨设备登录态不落 localStorage，XSS 拿不到 token；
 * - 30 天有效，过期由 getSession 惰性清理。
 */

export const SESSION_DAYS = 30;
export const SESSION_MAX_AGE_SEC = SESSION_DAYS * 24 * 60 * 60;
export const COOKIE_NAME = 'cep_token';

/** 校验账号密码（scrypt 常量时间比较，防时序侧信道） */
export function verifyPassword(password: string, hashHex: string, salt: string): boolean {
  const candidate = scryptSync(password, salt, 32).toString('hex');
  const a = Buffer.from(candidate, 'hex');
  const b = Buffer.from(hashHex, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function hashPasswordOnce(password: string, salt: string): string {
  return scryptSync(password, salt, 32).toString('hex');
}

export function newSalt(): string {
  return randomBytes(16).toString('hex');
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function sessionCookie(token: string): string {
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SEC}`;
}

export function clearCookie(): string {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}
