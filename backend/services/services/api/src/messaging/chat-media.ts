import { timingSafeEqual } from "node:crypto";

export function equalSecret(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const CV_MIME_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
]);

export const MAX_MEDIA_BYTES = 10 * 1024 * 1024;

export async function readBoundedMedia(
  response: Response,
  limit = MAX_MEDIA_BYTES,
): Promise<Buffer> {
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get("content-length")) > limit
  ) {
    throw new Error("Media unavailable or too large");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > limit) {
        await reader.cancel();
        throw new Error("Media too large");
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  if (!size) throw new Error("Empty media");
  return Buffer.concat(chunks);
}

export function truncate(text: string, limit: number) {
  const characters = Array.from(text);
  return characters.length <= limit
    ? text
    : characters.slice(0, limit - 1).join("") + "…";
}
