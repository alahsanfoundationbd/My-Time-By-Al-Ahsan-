import type { Request, Response } from 'express';
import {
  runNotificationDispatcher,
  verifyCronAuthorization,
} from '../../src/server/dispatcher';

export default async function handler(req: Request, res: Response) {
  if (!process.env.CRON_SECRET) {
    res.status(503).json({
      error: 'CRON_SECRET is not configured in environment variables.',
    });
    return;
  }

  if (!verifyCronAuthorization(req.headers.authorization)) {
    res.status(401).json({ error: 'Unauthorized cron invocation.' });
    return;
  }

  try {
    const summary = await runNotificationDispatcher();
    res.status(200).json(summary);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Cron dispatcher failed.',
    });
  }
}
