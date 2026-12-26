import { authHeaders } from '@/api/client';
import { MediaItem, fileName, fileUrl } from '@/api/workout';

/** Saves the original as a browser download. */
export async function download(item: MediaItem) {
  const res = await fetch(fileUrl(item.originalUrl), { headers: await authHeaders() });
  if (!res.ok) throw new Error(String(res.status));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await res.blob());
  a.download = fileName(item);
  a.click();
  URL.revokeObjectURL(a.href);
}
