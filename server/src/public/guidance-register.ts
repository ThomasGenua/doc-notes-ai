import type { Express } from 'express';
import { pool } from '../db.js';

/** This query has no request-derived inputs. No token, topic or chart is needed. */
export async function publicGuidanceManifest() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query('SET LOCAL ROLE authenticated');
    const {rows} = await client.query('SELECT private.guidance_manifest() AS manifest');
    await client.query('COMMIT');
    return rows[0].manifest;
  } catch (err) {
    await client.query('ROLLBACK').catch(()=>{});
    throw err;
  } finally { client.release(); }
}
export function guidanceRegisterRoutes(app: Express) {
  app.get('/public/guidance-register',async (req,res)=>{
    res.set('Cache-Control','no-store, max-age=0');
    if (Object.keys(req.query).length) return res.status(400).end();
    try { return res.json(await publicGuidanceManifest()); }
    catch { return res.status(503).json({error:'Guidance register unavailable.'}); }
  });
}
