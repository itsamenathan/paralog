import { guard, type GuardInput } from '@/lib/request';
import { immichConfigured, photoPreview } from '@/lib/immich';

export const GET = guard('file', async (request, { route }: GuardInput<{}, { params: { id: string } }>) => {
  if (!immichConfigured()) return new Response('Not found', { status: 404 });
  const { id } = route.params;
  const requestedSize = new URL(request.url).searchParams.get('size');
  const size = requestedSize === 'thumbnail' ? 'thumbnail' : 'preview';
  try {
    const preview = await photoPreview(id, size);
    if (!preview) return new Response('Not found', { status: 404 });
    return new Response(preview.bytes, {
      headers: {
        'Content-Type': preview.contentType,
        'Cache-Control': size === 'thumbnail' ? 'private, max-age=86400' : 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return new Response('Could not load photo', { status: 502 });
  }
});
