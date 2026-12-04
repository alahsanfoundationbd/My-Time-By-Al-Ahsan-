import express from 'express';
import { createApiRouter } from '../src/server/apiRouter.js';

const app = express();
app.set('trust proxy', 1);

// Normalize Vercel rewrite paths (/api/index?__path=...) back to /api/<path>
// so Express receives the exact original route regardless of how Vercel rewrites req.url.
app.use((req, _res, next) => {
  const parsed = new URL(req.url || '/', 'http://localhost');
  const forwardedParts = parsed.searchParams.getAll('__path');
  if (forwardedParts.length > 0) {
    parsed.searchParams.delete('__path');
    const qs = parsed.searchParams.toString();
    if (parsed.pathname === '/api/index' || parsed.pathname === '/api/index/') {
      const cleanPath = forwardedParts
        .flatMap((part) => part.split('/'))
        .filter(Boolean)
        .join('/');
      req.url = `/api/${cleanPath}${qs ? `?${qs}` : ''}`;
    } else {
      req.url = `${parsed.pathname}${qs ? `?${qs}` : ''}`;
    }
  }
  next();
});

app.use('/api', createApiRouter());

app.use((req: express.Request, res: express.Response) => {
  res.status(404).json({
    error: `API route not found: ${req.method} ${req.originalUrl}`,
  });
});

app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    const message =
      err instanceof Error ? err.message : 'Unexpected internal server error.';
    console.error('[MyTime Vercel API] Unhandled error:', message);
    if (res.headersSent) return;
    res.status(500).json({ error: message });
  }
);

export default app;

