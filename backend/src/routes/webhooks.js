import express, { Router } from 'express';
import { ah } from '../lib/http.js';
import { adminHostOnly } from '../middleware/hosts.js';
import * as webhooks from '../services/webhooks.js';

const r = Router();
// Raw body — signature verification fails on re-serialized JSON. This router
// is mounted before anything that parses JSON.
r.post('/stripe', adminHostOnly, express.raw({ type: '*/*', limit: '1mb' }), ah(async (req, res) => {
  res.json(await webhooks.handle(req.body, req.headers['stripe-signature']));
}));
export default r;
