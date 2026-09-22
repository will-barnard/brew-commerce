import { Router } from 'express';
const r = Router();
// Process-only: a DB query here would turn a slow query into a failed deploy.
r.get('/healthz', (_req, res) => res.json({ ok: true }));
export default r;
