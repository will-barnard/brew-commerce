import { Router } from 'express';
import { adminHostOnly } from '../../middleware/hosts.js';
import { loadUser, requireUser } from '../../middleware/session.js';
import authRoutes from './auth.js';
import systemRoutes from './system.js';
import storeRoutes from './stores.js';
import productRoutes from './products.js';
import orderRoutes from './orders.js';

const r = Router();
// 404 (not 401) on store domains, so the admin's existence isn't advertised there.
r.use(adminHostOnly, loadUser);
r.use('/auth', authRoutes);
r.use(requireUser);
r.use('/system', systemRoutes);
r.use('/stores', storeRoutes);
r.use('/orders', orderRoutes);
r.use('/', productRoutes);
export default r;
