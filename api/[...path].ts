import express from 'express';
import { createApiRouter } from '../src/server/apiRouter.js';

const app = express();
app.set('trust proxy', 1);
app.use('/api', createApiRouter());

export default app;
