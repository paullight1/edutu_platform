import { Test } from "@nestjs/testing";
import { createHash } from "node:crypto";
import { UploadsService } from "./uploads.service";
import { UploadsModule } from "./uploads.module";

jest.mock("@supabase/supabase-js", () => ({
  createClient: jest.fn(() => ({})),
}));

describe("UploadsModule", () => {
  it("compiles without an explicit supabase client provider", async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [UploadsModule],
    }).compile();

    expect(moduleRef.get(UploadsService)).toBeInstanceOf(UploadsService);
  });
});

/** Minimal Supabase-shaped mock: one uploads row + a storage blob. */
function makeClient(opts: {
  uploadRow: Record<string, unknown> | null;
  blobText?: string;
  blobSize?: number;
  onUpdate: (patch: Record<string, unknown>) => void;
}) {
  return {
    from: (table: string) => {
      if (table !== "user_uploads")
        throw new Error(`unexpected table ${table}`);
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: () =>
                Promise.resolve({ data: opts.uploadRow, error: null }),
            }),
          }),
        }),
        update: (patch: Record<string, unknown>) => {
          opts.onUpdate(patch);
          return { eq: () => Promise.resolve({ data: null, error: null }) };
        },
      };
    },
    storage: {
      from: () => ({
        download: () =>
          Promise.resolve({
            data:
              opts.blobText !== undefined
                ? {
                    size:
                      opts.blobSize ??
                      new TextEncoder().encode(opts.blobText).byteLength,
                    arrayBuffer: async () =>
                      new TextEncoder().encode(opts.blobText).buffer,
                  }
                : null,
            error: opts.blobText !== undefined ? null : { message: "missing" },
          }),
      }),
    },
  } as never;
}

/** Mock for the download-url path: select row + storage.createSignedUrl. */
function makeDownloadClient(opts: {
  uploadRow: Record<string, unknown> | null;
  signedUrl?: string;
}) {
  const createSignedUrl = jest.fn(() =>
    Promise.resolve(
      opts.signedUrl
        ? { data: { signedUrl: opts.signedUrl }, error: null }
        : { data: null, error: { message: "sign failed" } },
    ),
  );
  return {
    client: {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: () =>
                Promise.resolve({ data: opts.uploadRow, error: null }),
            }),
          }),
        }),
      }),
      storage: { from: () => ({ createSignedUrl }) },
    } as never,
    createSignedUrl,
  };
}

describe("UploadsService.getDownloadUrl", () => {
  it("returns a signed URL with the original file name", async () => {
    const { client, createSignedUrl } = makeDownloadClient({
      uploadRow: {
        file_name: "My_CV.pdf",
        storage_path: "user_1/abc-My_CV.pdf",
        mime_type: "application/pdf",
      },
      signedUrl: "https://signed.example/abc",
    });
    const service = new UploadsService(client);

    const result = await service.getDownloadUrl("user_1", "up_1");

    expect(result).toEqual({
      url: "https://signed.example/abc",
      fileName: "My_CV.pdf",
      mimeType: "application/pdf",
      expiresIn: 300,
    });
    expect(createSignedUrl).toHaveBeenCalledWith("user_1/abc-My_CV.pdf", 300, {
      download: "My_CV.pdf",
    });
  });

  it("404s when the upload does not belong to the caller", async () => {
    const { client } = makeDownloadClient({ uploadRow: null });
    const service = new UploadsService(client);

    await expect(service.getDownloadUrl("user_2", "up_1")).rejects.toThrow(
      "Upload not found",
    );
  });
});

describe("UploadsService.getApplicationPdf", () => {
  it("returns the exact bytes and checksum of an owned PDF", async () => {
    const original = "%PDF-1.4\nSynthetic institution letter\n%%EOF";
    const service = new UploadsService(
      makeClient({
        uploadRow: {
          file_name: "letter.pdf",
          storage_path: "user_1/letter.pdf",
          mime_type: "application/pdf",
        },
        blobText: original,
        onUpdate: jest.fn(),
      }),
    );
    const file = await service.getApplicationPdf("user_1", "upload");
    expect(file).toEqual({
      name: "letter.pdf",
      bytes: Buffer.from(original),
      sha256: createHash("sha256").update(original).digest("hex"),
    });
  });

  it("rejects a file whose content does not match its recorded PDF type", async () => {
    const service = new UploadsService(
      makeClient({
        uploadRow: {
          file_name: "letter.pdf",
          storage_path: "user_1/letter.pdf",
          mime_type: "application/pdf",
        },
        blobText: "plain text",
        onUpdate: jest.fn(),
      }),
    );
    await expect(service.getApplicationPdf("user_1", "upload")).rejects.toThrow(
      "Choose a valid PDF",
    );
  });
});

it("ignores legacy page markers in a saved image-only PDF", async () => {
  const service = new UploadsService(makeClient({
    uploadRow: { file_name: "scan.pdf", mime_type: "application/pdf", parse_status: "done",
      extracted_text: "\n-- 1 of 2 --\n\n-- 2 of 2 --\n" },
    onUpdate: () => {},
  }));
  await expect(service.getExtractedText("owner", "scan")).resolves.toMatchObject({ text: "" });
});

describe("UploadsService.ingest", () => {
  it("extracts text and marks the upload done", async () => {
    const patches: Array<Record<string, unknown>> = [];
    const client = makeClient({
      uploadRow: { storage_path: "u/1.txt", mime_type: "text/plain" },
      blobText: "my real CV text",
      onUpdate: (patch) => patches.push(patch),
    });
    const service = new UploadsService(client);

    const result = await service.ingest("user_1", "up_1");

    expect(result.parseStatus).toBe("done");
    expect(result.chars).toBe("my real CV text".length);
    expect(patches[0]).toMatchObject({
      parse_status: "done",
      extracted_text: "my real CV text",
    });
  });

  it("rejects oversized stored objects before reading them into API memory", async () => {
    const patches: Array<Record<string, unknown>> = [];
    const client = makeClient({
      uploadRow: { storage_path: "u/huge.pdf", mime_type: "application/pdf" },
      blobText: "small test body",
      blobSize: 10 * 1024 * 1024 + 1,
      onUpdate: (patch) => patches.push(patch),
    });
    const service = new UploadsService(client);

    const result = await service.ingest("user_1", "up_huge");

    expect(result).toEqual({
      uploadId: "up_huge",
      parseStatus: "failed",
      chars: 0,
    });
    expect(patches[0]).toMatchObject({
      parse_status: "failed",
      parse_error: expect.stringContaining("10 MB"),
    });
  });

  it("marks the upload failed when the object is missing from storage", async () => {
    const patches: Array<Record<string, unknown>> = [];
    const client = makeClient({
      uploadRow: { storage_path: "u/1.txt", mime_type: "text/plain" },
      // no blobText → download returns an error
      onUpdate: (patch) => patches.push(patch),
    });
    const service = new UploadsService(client);

    const result = await service.ingest("user_1", "up_1");

    expect(result.parseStatus).toBe("failed");
    expect(patches[0]).toMatchObject({ parse_status: "failed" });
  });
});

describe("backend mediated binary uploads", () => {
  it("rejects a PDF renamed to look like a JPEG before storing it", async () => {
    const service = new UploadsService({} as never);
    await expect(service.uploadFile("owner", { originalname: "portrait.jpg", mimetype: "image/jpeg",
      buffer: Buffer.from("%PDF-1.4") })).rejects.toThrow("valid JPEG or PNG");
  });
  it("checks actual byte size before writing storage", async () => {
    const service = new UploadsService({} as never);
    await expect(
      service.uploadFile(
        "owner",
        {
          originalname: "cv.pdf",
          mimetype: "application/pdf",
          buffer: Buffer.alloc(10 * 1024 * 1024 + 1),
        },
        "cv",
      ),
    ).rejects.toMatchObject({ status: 400 });
  });
  it.each([
    ["notes.txt", "text/plain", Buffer.from("learner document"), "pending"],
    ["photo.png", "image/png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aATsAAAAASUVORK5CYII=", "base64"), "stored"],
  ] as const)("archives %s under the authenticated owner", async (originalname, mimetype, buffer, parseStatus) => {
    let storedPath = "";
    let row: any;
    const service = new UploadsService({
      storage: {
        from: () => ({
          upload: async (path: string) => {
            storedPath = path;
            return { error: null };
          },
          remove: async () => ({ error: null }),
        }),
      },
      from: () => ({
        insert: (value: any) => {
          row = value;
          return {
            select: () => ({
              single: async () => ({ data: { id: "upload1" }, error: null }),
            }),
          };
        },
      }),
    } as never);
    const result = await service.uploadFile("owner", { originalname, mimetype, buffer }, "other");
    expect(row.parse_status).toBe(parseStatus);
    expect(result.parseStatus).toBe(parseStatus);
    expect(storedPath.startsWith("owner/")).toBe(true);
    expect(row.user_id).toBe("owner");
    expect(result.uploadId).toBe("upload1");
  });
});
