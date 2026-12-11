import { NextResponse } from 'next/server';
import { guard } from '@/lib/request';
import { immichConfigured, photosOnThisDay } from '@/lib/immich';

export const runtime = 'nodejs';

export const GET = guard('api', { date: 'date' }, async (_request, { query: { date } }) => {
  if (!immichConfigured()) return NextResponse.json({ configured: false, years: [], total: 0 });
  try {
    return NextResponse.json({ configured: true, ...await photosOnThisDay(date) });
  } catch {
    return NextResponse.json({ error: 'Could not load Immich photos.' }, { status: 502 });
  }
});
