import { Router } from 'express';
import { ah } from '../lib/http.js';
import * as media from '../services/media.js';
const r = Router();
r.get('/*', ah(media.serve));
export default r;
