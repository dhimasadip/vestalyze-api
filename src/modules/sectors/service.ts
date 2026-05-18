import { asc } from 'drizzle-orm';
import { db } from '../../db/client';
import { sectors, type Sector } from '../../db/schema/sectors';
import { cache } from '../../services/cache';

const CACHE_KEY = 'sectors:all';
const TTL_SECONDS = 15 * 60;

export interface SectorView {
  code: string;
  name: string;
  parentCode: string | null;
}

function view(s: Sector): SectorView {
  return { code: s.code, name: s.name, parentCode: s.parentCode };
}

export async function listSectors(): Promise<SectorView[]> {
  return cache.cached(CACHE_KEY, TTL_SECONDS, async () => {
    const rows = await db.select().from(sectors).orderBy(asc(sectors.code));
    return rows.map(view);
  });
}

export async function invalidateSectorCache(): Promise<void> {
  await cache.del(CACHE_KEY);
}
