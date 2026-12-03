import { Platform } from 'react-native';

import { hasWidgetsNativeModule } from './widgetsNative';

const MAX_ARTWORK_BYTES = 2_000_000;
const MAX_ARTWORK_FILES = 24;
const downloads = new Map<string, Promise<string | undefined>>();

function imageKey(url: string): string {
  let hash = 2166136261;
  for (let index = 0; index < url.length; index += 1) {
    hash = Math.imul(hash ^ url.charCodeAt(index), 16777619);
  }
  return (hash >>> 0).toString(36);
}

/** WidgetKit reads artwork locally from the shared app group. URL-keyed files
 * keep older timeline entries from displaying another opportunity's artwork. */
export function getWidgetImageUri(url: string | null | undefined): Promise<string | undefined> {
  if (Platform.OS !== 'ios' || !url?.startsWith('https://') || !hasWidgetsNativeModule()) {
    return Promise.resolve(undefined);
  }

  const current = downloads.get(url);
  if (current) return current;
  const request = loadArtwork(url).finally(() => downloads.delete(url));
  downloads.set(url, request);
  return request;
}

async function loadArtwork(url: string): Promise<string | undefined> {
  try {
    const { widgetsDirectory } = require('expo-widgets') as typeof import('expo-widgets');
    const { File, Directory } = require('expo-file-system') as typeof import('expo-file-system');
    if (!widgetsDirectory) return undefined;

    const directory = new Directory(widgetsDirectory, 'artwork');
    directory.create({ idempotent: true, intermediates: true });
    const key = imageKey(url);
    const cached = new File(directory, `${key}.img`);
    if (cached.size > 0) return cached.uri;

    const staging = new File(directory, `${key}.part`);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    try {
      await File.downloadFileAsync(url, staging, {
        idempotent: true,
        signal: controller.signal,
        onProgress: ({ bytesWritten, totalBytes }) => {
          if (Math.max(bytesWritten, totalBytes) > MAX_ARTWORK_BYTES) controller.abort();
        },
      });
      if (staging.size <= 0 || staging.size > MAX_ARTWORK_BYTES) return undefined;
      await staging.move(cached, { overwrite: true });
    } finally {
      clearTimeout(timeout);
      if (staging.uri !== cached.uri && staging.exists) staging.delete();
    }

    const oldArtwork = directory.list()
      .filter((entry): entry is InstanceType<typeof File> => entry instanceof File && entry.name.endsWith('.img') && entry.uri !== cached.uri)
      .sort((left, right) => (right.modificationTime ?? 0) - (left.modificationTime ?? 0));
    for (const entry of oldArtwork.slice(MAX_ARTWORK_FILES - 1)) entry.delete();
    return cached.uri;
  } catch {
    return undefined;
  }
}
