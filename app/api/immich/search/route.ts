import { guard } from '@/lib/request';
import { immichConfigured, immichWebUrl } from '@/lib/immich';
import { immichSearchUrl } from '@/lib/immich-search';

// Sends the browser to Immich's search page for a day or a photo location.
// It is opened as a page, so a signed-out visitor goes to the sign-in page.
export const GET = guard('navigation', (request) => {
  const webUrl = immichConfigured() ? immichWebUrl() : null;
  if (!webUrl) return Response.json({ error: 'Immich is not configured.' }, { status: 404 });
  const target = immichSearchUrl(webUrl, new URL(request.url).searchParams);
  if (!target) return Response.json({ error: 'A day or photo location to search for is required.' }, { status: 400 });
  return new Response(null, { status: 302, headers: { Location: String(target) } });
});
