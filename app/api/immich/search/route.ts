import { NextRequest, NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { immichConfigured, immichWebUrl } from '@/lib/immich';
import { immichSearchUrl } from '@/lib/immich-search';

export const runtime = 'nodejs';

// Sends the browser to Immich's search page for a day or a photo location.
// It is opened as a page, so a signed-out visitor goes to the sign-in page
// (relative, to stay on the origin the browser used).
export async function GET(request: NextRequest) {
  if (!await isAuthenticated()) return new NextResponse(null, { status: 303, headers: { Location: '/' } });
  const webUrl = immichConfigured() ? immichWebUrl() : null;
  if (!webUrl) return NextResponse.json({ error: 'Immich is not configured.' }, { status: 404 });
  const target = immichSearchUrl(webUrl, request.nextUrl.searchParams);
  if (!target) return NextResponse.json({ error: 'A day or photo location to search for is required.' }, { status: 400 });
  return NextResponse.redirect(target, 302);
}
