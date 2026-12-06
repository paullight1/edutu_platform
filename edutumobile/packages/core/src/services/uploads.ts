import { requestProductApi, type GetAuthToken } from './productApi';

// Lazy-required inside uploadDocument (not a top-level import): the legacy
// entry touches native EventEmitter at load, which breaks importing this module
// in screen tests. Deferring keeps the module import side-effect-free.
type LegacyFileSystem = {
  uploadAsync: (
    url: string,
    fileUri: string,
    options: Record<string, unknown>,
  ) => Promise<{ status: number }>;
  FileSystemUploadType: { BINARY_CONTENT: number };
};

export type UploadKind = 'cv' | 'transcript' | 'essay' | 'other';

export interface UploadRecord {
  id: string;
  kind: string;
  fileName: string;
  mimeType?: string;
  parseStatus: string;
  createdAt: string;
}

type SignedUpload = {
  uploadId: string;
  uploadUrl: string;
  storagePath: string;
};

type IngestResult = {
  uploadId: string;
  parseStatus: string;
  chars: number;
};

export interface PickedDocument {
  uri: string;
  name: string;
  mimeType: string;
}

/**
 * Document pickers do not consistently provide a MIME type for files picked
 * from iCloud/Files (especially .docx and .txt). Resolve it from the extension
 * before reserving the upload so the API can validate the same type used for
 * the storage PUT. Unknown types stay unknown and are rejected by the API.
 */
export function inferDocumentMimeType(name: string, mimeType?: string | null): string {
  const supplied = String(mimeType || '').toLowerCase();
  if (supplied && supplied !== 'application/octet-stream') return supplied;

  const extension = String(name || '').toLowerCase().split('.').pop();
  switch (extension) {
    case 'jpg':
    case 'jpeg': return 'image/jpeg';
    case 'png': return 'image/png';
    case 'pdf':
      return 'application/pdf';
    case 'doc':
      return 'application/msword';
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'txt':
      return 'text/plain';
    default:
      return supplied || 'application/octet-stream';
  }
}

/**
 * Full upload flow: reserve a slot (+ signed URL), PUT the file straight to
 * storage, then ask the backend to parse it. Returns the upload id and parse
 * status so the caller can attach it to a fit-check / review.
 */
export async function uploadDocument(
  file: PickedDocument,
  options: { kind?: UploadKind; opportunityId?: string },
  getAuthToken: GetAuthToken,
): Promise<{ uploadId: string; parseStatus: string }> {
  const mimeType = inferDocumentMimeType(file.name, file.mimeType);
  const signed = await requestProductApi<SignedUpload>(
    '/uploads',
    {
      method: 'POST',
      body: JSON.stringify({
        fileName: file.name,
        mimeType,
        kind: options.kind ?? 'other',
        opportunityId: options.opportunityId,
      }),
    },
    getAuthToken,
  );
  if (!signed?.uploadId) {
    throw new Error('Could not start the upload. Please try again.');
  }

  const { uploadAsync, FileSystemUploadType } = require('expo-file-system/legacy') as LegacyFileSystem;
  const put = await uploadAsync(signed.uploadUrl, file.uri, {
    httpMethod: 'PUT',
    uploadType: FileSystemUploadType.BINARY_CONTENT,
    headers: { 'Content-Type': mimeType, 'x-upsert': 'true' },
  });
  if (put.status < 200 || put.status >= 300) {
    throw new Error('Uploading the file failed. Please try again.');
  }

  const ingested = await requestProductApi<IngestResult>(
    `/uploads/${signed.uploadId}/ingest`,
    { method: 'POST' },
    getAuthToken,
  );
  return {
    uploadId: signed.uploadId,
    parseStatus: ingested?.parseStatus ?? 'pending',
  };
}

export async function listUploads(
  getAuthToken: GetAuthToken,
): Promise<UploadRecord[]> {
  const rows = await requestProductApi<UploadRecord[]>(
    '/uploads',
    { method: 'GET' },
    getAuthToken,
  );
  return rows ?? [];
}
