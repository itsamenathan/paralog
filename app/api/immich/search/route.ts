import { NextRequest, NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { immichConfigured } from '@/lib/immich';
import { immichSearchUrl, immichWebUrl } from '@/lib/immich-search';

export const runtime = 'nodejs';

// Sends the browser to Immich's search page for a day or a photo location.
export async function GET(request: NextRequest) {
  if (!await isAuthenticated()) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const webUrl = immichConfigured() ? immichWebUrl() : null;
  if (!webUrl) return NextResponse.json({ error: 'Immich is not configured.' }, { status: 404 });
  const target = immichSearchUrl(webUrl, request.nextUrl.searchParams);
  if (!target) return NextResponse.json({ error: 'A day or place to search for is required.' }, { status: 400 });
  return NextResponse.redirect(target, 302);
}
