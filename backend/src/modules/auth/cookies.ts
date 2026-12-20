import type { Response } from 'express';
import { ACCESS_TOKEN_TTL_SECONDS, REFRESH_TOKEN_TTL_SECONDS } from './tokens';

export const ACCESS_COOKIE_NAME = 'rc_access';
export const REFRESH_COOKIE_NAME = 'rc_refresh';

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) {
    return cookies;
  }

  for (const part of header.split(';')) {
    const separatorIndex = part.indexOf('=');
    if (separatorIndex <= 0) continue;
    const key = part.slice(0, separatorIndex).trim();
    const rawValue = part.slice(separatorIndex + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawValue);
    } catch {
      cookies[key] = rawValue;
    }
  }

  return cookies;
}

export function setAuthCookies(
  res: Response,
  tokens: { accessToken: string; refreshToken: string },
  options: { isProduction: boolean },
): void {
  const commonFlags = {
    httpOnly: true,
    secure: options.isProduction,
    sameSite: 'lax' as const,
  };

  res.cookie(ACCESS_COOKIE_NAME, tokens.accessToken, {
    ...commonFlags,
    path: '/',
    maxAge: ACCESS_TOKEN_TTL_SECONDS * 1000,
  });

  res.cookie(REFRESH_COOKIE_NAME, tokens.refreshToken, {
    ...commonFlags,
    path: '/api/v1/auth',
    maxAge: REFRESH_TOKEN_TTL_SECONDS * 1000,
  });
}

export function clearAuthCookies(res: Response, options: { isProduction: boolean }): void {
  const commonFlags = {
    httpOnly: true,
    secure: options.isProduction,
    sameSite: 'lax' as const,
  };

  res.clearCookie(ACCESS_COOKIE_NAME, { ...commonFlags, path: '/' });
  res.clearCookie(REFRESH_COOKIE_NAME, { ...commonFlags, path: '/api/v1/auth' });
}
