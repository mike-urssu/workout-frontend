import { File, Paths } from 'expo-file-system';
import { Asset, requestPermissionsAsync } from 'expo-media-library';

import { authHeaders } from '@/api/client';
import { MediaItem, fileName, fileUrl } from '@/api/workout';
import { notify } from '@/lib/dialog';

/** Saves the original to the photo library. The web has its own file: expo-media-library throws there on import. */
export async function download(item: MediaItem) {
  const headers = await authHeaders();
  if ((await requestPermissionsAsync(true)).status !== 'granted') return notify('사진 앱에 저장하려면 설정에서 사진 접근을 허용해 주세요.');
  const file = await File.downloadFileAsync(fileUrl(item.originalUrl), new File(Paths.cache, fileName(item)), { headers, idempotent: true });
  await Asset.create(file.uri);
  file.delete();
  notify('사진 앱에 저장했어요.');
}
