import { guard } from '@/lib/request';
import { immichConfigured, photosOnThisDay } from '@/lib/immich';

export const GET = guard('api', { date: 'date' }, async (_request, { query: { date } }) => {
  if (!immichConfigured()) return Response.json({ configured: false, years: [], total: 0 });
  try {
    return Response.json({ configured: true, ...await photosOnThisDay(date) });
  } catch {
    return Response.json({ error: 'Could not load Immich photos.' }, { status: 502 });
  }
});
