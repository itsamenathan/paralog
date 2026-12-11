import { NextResponse } from 'next/server';
import { guard } from '@/lib/request';
import { immichConfigured, immichWebUrl } from '@/lib/immich';
import { immichSearchUrl } from '@/lib/immich-search';

export const runtime = 'nodejs';

// Sends the browser to Immich's search page for a day or a photo location.
// It is opened as a page, so a signed-out visitor goes to the sign-in page.
export const GET = guard('navigation', (request) => {
  const webUrl = immichConfigured() ? immichWebUrl() : null;
  if (!webUrl) return NextResponse.json({ error: 'Immich is not configured.' }, { status: 404 });
  const target = immichSearchUrl(webUrl, request.nextUrl.searchParams);
  if (!target) return NextResponse.json({ error: 'A day or photo location to search for is required.' }, { status: 400 });
  return NextResponse.redirect(target, 302);
});
