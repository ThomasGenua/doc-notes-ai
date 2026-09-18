import type { NextFunction, Request, Response } from 'express';
import { adminPool } from '../db.js';

/** Database-backed on every request so suspension or role removal is immediate. */
export function requireSuperadmin(req: Request, res: Response, next: NextFunction): void {
  void adminPool
    .query<{ platform_role: string }>(
      `SELECT platform_role
         FROM public.users
        WHERE id = $1 AND is_active = true`,
      [req.actor.userId],
    )
    .then(({ rows }) => {
      if (rows[0]?.platform_role !== 'superadmin') {
        res.status(403).json({ error: 'Superadmin access is required', code: 'admin_forbidden' });
        return;
      }
      next();
    })
    .catch(next);
}

