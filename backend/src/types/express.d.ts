import type { AuthenticatedUser } from '../modules/auth/auth.types';

export {};

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      user?: AuthenticatedUser;
    }
  }
}
