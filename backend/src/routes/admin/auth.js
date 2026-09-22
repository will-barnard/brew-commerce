import { Router } from 'express';
import { ah, json } from '../../lib/http.js';
import * as auth from '../../services/auth.js';
import { setSessionCookie, clearSessionCookie, readCookie, COOKIE, requireUser } from '../../middleware/session.js';

const r = Router();

r.get('/state', ah(async (req, res) => {
  res.json({ needsSetup: await auth.needsSetup(), user: req.user || null });
}));

r.post('/setup', json, ah(async (req, res) => {
  const { user, session } = await auth.setup(req.body.email, req.body.password);
  setSessionCookie(res, session);
  res.status(201).json({ user });
}));

r.post('/login', json, ah(async (req, res) => {
  const { user, session } = await auth.login(req.body.email, req.body.password);
  setSessionCookie(res, session);
  res.json({ user });
}));

r.post('/logout', ah(async (req, res) => {
  await auth.logout(readCookie(req, COOKIE));
  clearSessionCookie(res);
  res.json({ ok: true });
}));

r.post('/accept-invite', json, ah(async (req, res) => {
  const { user, session } = await auth.acceptInvite(req.body.token, req.body.password);
  setSessionCookie(res, session);
  res.status(201).json({ user });
}));

r.get('/users', requireUser, ah(async (_req, res) => res.json({ users: await auth.listUsers(), invites: await auth.listInvites() })));

r.post('/invites', requireUser, json, ah(async (req, res) => {
  const { token, email } = await auth.createInvite(req.body.email, req.user.id);
  // No email provider is tied to the admin itself; Will sends the link.
  res.status(201).json({ email, link: `https://${req.headers.host}/invite/${token}` });
}));

export default r;
