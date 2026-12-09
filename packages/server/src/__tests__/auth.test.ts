import { describe, expect, it } from 'vitest';
import {
  clearCookie,
  hashPasswordOnce,
  newSalt,
  newToken,
  SESSION_DAYS,
  sessionCookie,
  verifyPassword,
  COOKIE_NAME,
} from '../auth.js';

describe('密码哈希（scrypt + timingSafeEqual）', () => {
  it('同密码同盐 → 同哈希；不同盐 → 不同哈希', () => {
    const salt = newSalt();
    const h1 = hashPasswordOnce('password123', salt);
    const h2 = hashPasswordOnce('password123', salt);
    expect(h1).toBe(h2);
    const salt2 = newSalt();
    expect(hashPasswordOnce('password123', salt2)).not.toBe(h1);
  });

  it('verifyPassword：正确通过；错误密码、错盐、篡改哈希均失败', () => {
    const salt = newSalt();
    const hash = hashPasswordOnce('secret-password', salt);
    expect(verifyPassword('secret-password', hash, salt)).toBe(true);
    expect(verifyPassword('wrong-password', hash, salt)).toBe(false);
    // 拿 A 盐校验 B 盐哈希：必须失败（防盐混用）
    const salt2 = newSalt();
    expect(verifyPassword('secret-password', hash, salt2)).toBe(false);
    // 哈希被篡改一位
    expect(verifyPassword('secret-password', `0${hash.slice(1)}`, salt)).toBe(false);
  });

  it('两个随机盐不相等（熵来源）', () => {
    expect(newSalt()).not.toBe(newSalt());
  });
});

describe('会话 token 与 Cookie', () => {
  it('newToken：两次生成不相等且非空', () => {
    const t1 = newToken();
    const t2 = newToken();
    expect(t1).toBeTruthy();
    expect(t1).not.toBe(t2);
  });

  it('sessionCookie：HttpOnly + SameSite=Lax + 30 天', () => {
    const header = sessionCookie('tok-123');
    expect(header).toContain(`${COOKIE_NAME}=tok-123`);
    expect(header).toContain('HttpOnly');
    expect(header).toContain('SameSite=Lax');
    expect(header).toContain(`Max-Age=${SESSION_DAYS * 24 * 60 * 60}`);
    expect(header).toContain('Path=/');
  });

  it('clearCookie：立即过期清除会话', () => {
    const header = clearCookie();
    expect(header).toContain(`${COOKIE_NAME}=`);
    expect(header).toContain('Max-Age=0');
    expect(header).toContain('HttpOnly');
  });
});
