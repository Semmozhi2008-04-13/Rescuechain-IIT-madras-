import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/response';
import type { AuthService } from './auth.service';
import type {
  ChangePasswordInput,
  DemoLoginInput,
  LoginInput,
  RequestMeta,
} from './auth.types';
import {
  REFRESH_COOKIE_NAME,
  clearAuthCookies,
  parseCookieHeader,
  setAuthCookies,
} from './cookies';

function extractMeta(req: Request): RequestMeta {
  return {
    requestId: req.requestId,
    ipAddress: req.ip,
    userAgent: req.get('user-agent'),
  };
}

function getRefreshCookie(req: Request): string | undefined {
  const cookies = parseCookieHeader(req.headers.cookie);
  return cookies[REFRESH_COOKIE_NAME];
}

export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly options: { isProduction: boolean },
  ) {}

  login = async (req: Request, res: Response): Promise<void> => {
    const input = req.body as LoginInput;
    const session = await this.authService.login(input, extractMeta(req));

    // Tokens are sent ONLY in HttpOnly cookies — never in JSON response body.
    setAuthCookies(
      res,
      { accessToken: session.accessToken, refreshToken: session.refreshToken },
      this.options,
    );

    sendSuccess(req, res, { user: session.user }, 200);
  };

  demoLogin = async (req: Request, res: Response): Promise<void> => {
    const input = req.body as DemoLoginInput;
    const session = await this.authService.demoLogin(input, extractMeta(req));

    // Tokens are sent ONLY in HttpOnly cookies — never in JSON response body.
    setAuthCookies(
      res,
      { accessToken: session.accessToken, refreshToken: session.refreshToken },
      this.options,
    );

    sendSuccess(req, res, { user: session.user }, 200);
  };

  refresh = async (req: Request, res: Response): Promise<void> => {
    const session = await this.authService.refresh(getRefreshCookie(req), extractMeta(req));

    setAuthCookies(
      res,
      { accessToken: session.accessToken, refreshToken: session.refreshToken },
      this.options,
    );

    sendSuccess(req, res, { user: session.user }, 200);
  };

  logout = async (req: Request, res: Response): Promise<void> => {
    await this.authService.logout(getRefreshCookie(req), req.user?.id ?? null, extractMeta(req));
    clearAuthCookies(res, this.options);
    sendSuccess(req, res, { loggedOut: true }, 200);
  };

  me = async (req: Request, res: Response): Promise<void> => {
    const user = await this.authService.getMe(req.user!.id);
    sendSuccess(req, res, { user }, 200);
  };

  changePassword = async (req: Request, res: Response): Promise<void> => {
    const input = req.body as ChangePasswordInput;
    await this.authService.changePassword(req.user!.id, input, extractMeta(req));
    clearAuthCookies(res, this.options);
    sendSuccess(req, res, { passwordChanged: true }, 200);
  };
}
