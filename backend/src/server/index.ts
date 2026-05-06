import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import sessionRouter from './routes/session.js';

const app = express();

app.use(cors());
app.use(express.json({ limit: '1mb' }));

/*
 * A generic "is available" endpoint which can be used to see if the application is working
 * correctly. Useful in Docker deployments where health checks are important.
 */
app.get('/health', (_req, res) => res.json({ ok: true }));

/*
 * Certain application features are dependent on services being available. For example
 * if the Apache Tika URL is not set, then file uploads will be disabled in the frontend.
 */
app.get('/capabilities', (_req, res) => {
    res.json({
        fileUpload: !!process.env.TIKA_URL,
    });
});

app.use('/', sessionRouter);

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => {
    console.log(`[server] listening on http://localhost:${port}`);
});
