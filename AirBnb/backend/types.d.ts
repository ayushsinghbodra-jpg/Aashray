// Request/session fields added by this app's middleware.
import 'express-session';
declare module 'express-session' {
  interface SessionData {
    userId?: string; version?: number; csrf?: string; returnTo?: string; afterVerification?: string;
    language?: string; currency?: string; [key: string]: any;
  }
}
declare global {
  namespace Express {
    interface Request { user?: any; requestId?: string; home?: any; file?: any; }
  }
}
export {};
