import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnsupportedMediaTypeException,
} from "@nestjs/common";
import { createHash, randomUUID } from "crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { extractText, SUPPORTED_UPLOAD_MIME_TYPES } from "./extract-text";

const BUCKET = "cv-files";
const MAX_EXTRACTED_CHARS = 40_000;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
// Short-lived: the app fetches the URL right before downloading, so 5 minutes
// is plenty and keeps leaked links useless.
const DOWNLOAD_URL_TTL_SECONDS = 300;

export type UploadRow = {
  id: string;
  kind: string;
  fileName: string;
  mimeType: string;
  parseStatus: string;
  createdAt: string;
};

@Injectable()
export class UploadsService {
  private readonly logger = new Logger(UploadsService.name);
  private readonly clientOverride?: SupabaseClient;
  private cachedClient?: SupabaseClient;

  // @Optional keeps Nest from trying to resolve SupabaseClient (a plain
  // library class, not a provider) at bootstrap; specs pass a mock directly.
  //
  // The client is built LAZILY, on first use. `createClient` throws
  // `supabaseUrl is required` when SUPABASE_URL is absent, and Nest constructs
  // every provider at bootstrap — so an eager call here took the whole
  // application down before it could serve a single request in any environment
  // without Supabase env vars. That is what fails `AppController (e2e) › / (GET)`
  // in CI: the e2e never reaches the route it is testing.
  constructor(
    @Optional()
    @Inject("SUPABASE_CLIENT")
    clientOverride?: SupabaseClient,
  ) {
    this.clientOverride = clientOverride;
  }

  private get supabase(): SupabaseClient {
    if (this.clientOverride) return this.clientOverride;
    if (!this.cachedClient) {
      this.cachedClient = createClient(
        process.env.SUPABASE_URL as string,
        process.env.SUPABASE_SERVICE_ROLE_KEY as string,
        { auth: { persistSession: false } },
      );
    }
    return this.cachedClient;
  }

  async uploadFile(
    userId: string,
    file: { originalname: string; mimetype: string; buffer: Buffer },
    kind = "other",
  ) {
    if (
      !file?.buffer ||
      file.buffer.length === 0 ||
      file.buffer.length > MAX_UPLOAD_BYTES
    )
      throw new BadRequestException("Select a document up to 10 MB.");
    const imageFormat = file.mimetype === "image/jpeg" ? "jpeg" : file.mimetype === "image/png" ? "png" : undefined;
    if (imageFormat) {
      const { default: sharp } = await import("sharp");
      const metadata = await sharp(file.buffer, { limitInputPixels: 64_000_000 }).metadata().catch(() => null);
      if (metadata?.format !== imageFormat) throw new BadRequestException("Choose a valid JPEG or PNG image.");
    } else if (!SUPPORTED_UPLOAD_MIME_TYPES.includes(file.mimetype as never))
      throw new UnsupportedMediaTypeException("Unsupported document type");
    if (!["cv", "essay", "transcript", "other"].includes(kind))
      throw new BadRequestException("Unsupported document kind");
    const safeName = file.originalname
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .slice(0, 120);
    if (!safeName) throw new BadRequestException("A file name is required");
    const storagePath = `${userId}/${randomUUID()}-${safeName}`;
    const storage = this.supabase.storage.from(BUCKET);
    const uploaded = await storage.upload(storagePath, file.buffer, {
      contentType: file.mimetype,
      upsert: false,
    });
    if (uploaded.error)
      throw new BadRequestException("Document transfer failed");
    const { data, error } = await this.supabase
      .from("user_uploads")
      .insert({
        user_id: userId,
        kind,
        file_name: safeName,
        storage_path: storagePath,
        mime_type: file.mimetype,
        parse_status: imageFormat ? "stored" : "pending",
        size: file.buffer.length,
      })
      .select("id")
      .single();
    if (error || !data) {
      await storage.remove([storagePath]);
      throw new BadRequestException("Could not record the document");
    }
    return { uploadId: String(data.id), parseStatus: imageFormat ? "stored" : "pending" };
  }

  /**
   * Reserve an upload: validate the mime type, create the pending row, and hand
   * back a signed URL the client PUTs the file to (direct-to-storage, so large
   * files never transit the API).
   */
  async createSignedUpload(
    userId: string,
    input: {
      fileName: string;
      mimeType: string;
      kind?: string;
      opportunityId?: string;
      fileSize?: number;
    },
  ): Promise<{ uploadId: string; uploadUrl: string; storagePath: string }> {
    if (!SUPPORTED_UPLOAD_MIME_TYPES.includes(input.mimeType as never)) {
      throw new UnsupportedMediaTypeException(
        `Unsupported document type: ${input.mimeType}`,
      );
    }
    if (
      input.fileSize !== undefined &&
      (!Number.isFinite(input.fileSize) ||
        input.fileSize < 0 ||
        input.fileSize > MAX_UPLOAD_BYTES)
    ) {
      throw new BadRequestException("Document uploads are limited to 10 MB.");
    }
    const safeName = input.fileName
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .slice(0, 120);
    if (!safeName) {
      throw new BadRequestException("A valid file name is required.");
    }
    const storagePath = `${userId}/${randomUUID()}-${safeName}`;

    const { data: signed, error: signedError } = await this.supabase.storage
      .from(BUCKET)
      .createSignedUploadUrl(storagePath);
    if (signedError || !signed) {
      throw new BadRequestException(
        `Could not create upload URL: ${signedError?.message ?? "unknown"}`,
      );
    }

    const { data: row, error: rowError } = await this.supabase
      .from("user_uploads")
      .insert({
        user_id: userId,
        kind: input.kind ?? "other",
        file_name: safeName,
        storage_path: storagePath,
        mime_type: input.mimeType,
        parse_status: "pending",
        opportunity_id: input.opportunityId ?? null,
      })
      .select("id")
      .single();
    if (rowError || !row) {
      throw new BadRequestException(
        `Could not record upload: ${rowError?.message ?? "unknown"}`,
      );
    }

    return {
      uploadId: String((row as { id: string }).id),
      uploadUrl: signed.signedUrl,
      storagePath,
    };
  }

  /** Download the stored object, extract text, and persist it. */
  async ingest(
    userId: string,
    uploadId: string,
  ): Promise<{ uploadId: string; parseStatus: string; chars: number }> {
    const { data: upload, error } = await this.supabase
      .from("user_uploads")
      .select("id, storage_path, mime_type")
      .eq("id", uploadId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !upload) throw new NotFoundException("Upload not found");

    const record = upload as {
      storage_path: string;
      mime_type: string;
    };

    if (record.mime_type === "image/jpeg" || record.mime_type === "image/png") {
      return { uploadId, parseStatus: "stored", chars: 0 };
    }
    try {
      const { data: blob, error: downloadError } = await this.supabase.storage
        .from(BUCKET)
        .download(record.storage_path);
      if (downloadError || !blob) {
        throw new Error(downloadError?.message ?? "File not found in storage");
      }
      if (blob.size > MAX_UPLOAD_BYTES) {
        throw new Error("Upload exceeds the 10 MB parsing limit");
      }
      const buffer = Buffer.from(await blob.arrayBuffer());
      if (buffer.length > MAX_UPLOAD_BYTES) {
        // Defense in depth for storage adapters/mocks that do not report an
        // accurate Blob.size. Never hand an oversized buffer to PDF/DOCX parsers.
        throw new Error("Upload exceeds the 10 MB parsing limit");
      }
      const text = (await extractText(buffer, record.mime_type)).slice(
        0,
        MAX_EXTRACTED_CHARS,
      );

      if (!text.trim()) throw new Error("No readable text. Use a text-based PDF, DOCX or plain text file.");

      await this.supabase
        .from("user_uploads")
        .update({
          extracted_text: text,
          parse_status: "done",
          parse_error: null,
          size: buffer.length,
          updated_at: new Date().toISOString(),
        })
        .eq("id", uploadId);

      return { uploadId, parseStatus: "done", chars: text.length };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Parse failed";
      this.logger.warn(`upload ${uploadId} parse failed: ${message}`);
      await this.supabase
        .from("user_uploads")
        .update({
          parse_status: "failed",
          parse_error: message.slice(0, 400),
          updated_at: new Date().toISOString(),
        })
        .eq("id", uploadId);
      return { uploadId, parseStatus: "failed", chars: 0 };
    }
  }

  async list(userId: string): Promise<UploadRow[]> {
    const { data } = await this.supabase
      .from("user_uploads")
      .select("id, kind, file_name, mime_type, parse_status, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(50);
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      kind: String(row.kind),
      fileName: String(row.file_name),
      mimeType: String(row.mime_type),
      parseStatus: String(row.parse_status),
      createdAt: String(row.created_at),
    }));
  }

  async getApplicationPdf(userId: string, uploadId: string) {
    const { data: row, error } = await this.supabase
      .from("user_uploads")
      .select("file_name,storage_path,mime_type")
      .eq("id", uploadId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !row) throw new NotFoundException("Upload not found");
    if (row.mime_type !== "application/pdf")
      throw new UnsupportedMediaTypeException("Choose a PDF document");
    const name = String(row.file_name);
    if (!/^[a-zA-Z0-9._-]{1,120}$/.test(name))
      throw new BadRequestException(
        "Upload this PDF again with a valid file name",
      );
    const { data: blob, error: downloadError } = await this.supabase.storage
      .from(BUCKET)
      .download(row.storage_path);
    if (downloadError || !blob) throw new NotFoundException("Upload not found");
    if (blob.size > MAX_UPLOAD_BYTES)
      throw new BadRequestException("Choose a PDF up to 10 MB");
    const bytes = Buffer.from(await blob.arrayBuffer());
    if (
      bytes.length > MAX_UPLOAD_BYTES ||
      bytes.subarray(0, 5).toString() !== "%PDF-"
    )
      throw new BadRequestException("Choose a valid PDF up to 10 MB");
    return {
      name,
      bytes,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  }

  /**
   * Signed, short-lived download URL for one of the caller's own uploads
   * (powers the "My Documents" screen). The `download` option makes the
   * browser/OS save the file under its original name.
   */
  async getDownloadUrl(
    userId: string,
    uploadId: string,
  ): Promise<{
    url: string;
    fileName: string;
    mimeType: string;
    expiresIn: number;
  }> {
    const { data, error } = await this.supabase
      .from("user_uploads")
      .select("file_name, storage_path, mime_type")
      .eq("id", uploadId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !data) throw new NotFoundException("Upload not found");
    const row = data as {
      file_name: string;
      storage_path: string;
      mime_type: string;
    };

    const { data: signed, error: signedError } = await this.supabase.storage
      .from(BUCKET)
      .createSignedUrl(row.storage_path, DOWNLOAD_URL_TTL_SECONDS, {
        download: row.file_name,
      });
    if (signedError || !signed?.signedUrl) {
      throw new BadRequestException(
        `Could not create download URL: ${signedError?.message ?? "unknown"}`,
      );
    }
    return {
      url: signed.signedUrl,
      fileName: row.file_name,
      mimeType: row.mime_type,
      expiresIn: DOWNLOAD_URL_TTL_SECONDS,
    };
  }

  /** Used by the read_document coach tool to feed the agent the parsed text. */
  async getExtractedText(
    userId: string,
    uploadId: string,
  ): Promise<{ fileName: string; text: string; parseStatus: string } | null> {
    const { data } = await this.supabase
      .from("user_uploads")
      .select("file_name, mime_type, extracted_text, parse_status")
      .eq("id", uploadId)
      .eq("user_id", userId)
      .maybeSingle();
    if (!data) return null;
    const row = data as Record<string, unknown>;
    const text = String(row.extracted_text ?? "");
    // Older PDF imports added a page counter even to empty scanned pages.
    const readable = row.mime_type === "application/pdf" ? text.replace(/^-- \d+ of \d+ --$/gm, "").trim() : text;
    return {
      fileName: String(row.file_name),
      text: readable,
      parseStatus: String(row.parse_status),
    };
  }
}
