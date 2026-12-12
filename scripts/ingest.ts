/**
 * Uploads local files as a batch, the way the upload page will: each file goes
 * to the private `originals` bucket, becomes a document in status `uploaded`
 * and gets a preprocess job. Run `pnpm worker` to process them.
 *
 *   pnpm ingest <file-or-folder>... [--label "Julio"] [--limit 20] [--type albaran] [--extractor <id>]
 *
 * The terminal shows file names and ids only, never document content.
 */
import { randomUUID } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { config } from "dotenv";

config({ path: [".env.local", ".env"], quiet: true });

const SUPPORTED_EXTENSIONS = new Set([".pdf", ".jpg", ".jpeg", ".png", ".tif", ".tiff", ".webp", ".heic"]);

async function collectFiles(inputs: string[]): Promise<string[]> {
  const files: string[] = [];
  for (const input of inputs) {
    const info = await stat(input);
    if (info.isDirectory()) {
      const entries = await readdir(input, { recursive: true, withFileTypes: true });
      for (const entry of entries) {
        if (entry.isFile() && SUPPORTED_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
          files.push(path.join(entry.parentPath, entry.name));
        }
      }
    } else {
      files.push(input);
    }
  }
  return [...new Set(files)].sort();
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      label: { type: "string" },
      limit: { type: "string" },
      type: { type: "string" },
      extractor: { type: "string" },
    },
  });
  if (positionals.length === 0) {
    console.error('Usage: pnpm ingest <file-or-folder>... [--label "..."] [--limit N] [--type albaran] [--extractor <id>]');
    process.exit(1);
  }

  // Imported after dotenv has loaded the env file.
  const { createServiceClient } = await import("@/lib/supabase/service");
  const { PgJobQueue } = await import("@/lib/jobs/pg-queue");
  const { MAX_FILE_BYTES, originalStoragePath, registerBatch } = await import("@/lib/documents/register");
  const { ORIGINALS_BUCKET } = await import("@/lib/pipeline/supabase-store");
  const { detectFileType, FILE_TYPE_MIME } = await import("@/lib/preprocess/file-type");
  const { sha256Hex } = await import("@/lib/preprocess/image-ops");
  const { DOC_TYPES } = await import("@/lib/domain/document");

  const requestedDocType = DOC_TYPES.find((type) => type === values.type) ?? null;
  if (values.type && !requestedDocType) {
    console.error(`Unknown --type "${values.type}". Use one of: ${DOC_TYPES.join(", ")}`);
    process.exit(1);
  }

  let files = await collectFiles(positionals);
  if (values.limit) files = files.slice(0, Number(values.limit));

  const db = createServiceClient();
  const uploaded = [];
  let skipped = 0;
  for (const file of files) {
    const name = path.basename(file);
    const bytes = await readFile(file);
    const fileType = detectFileType(bytes);
    if (!fileType) {
      skipped += 1;
      console.log(`skip  unrecognised file type  ${name}`);
      continue;
    }
    if (bytes.length > MAX_FILE_BYTES) {
      skipped += 1;
      console.log(`skip  larger than ${MAX_FILE_BYTES / 1024 / 1024} MB  ${name}`);
      continue;
    }
    const id = randomUUID();
    const storagePath = originalStoragePath(id, name);
    const mimeType = FILE_TYPE_MIME[fileType];
    const { error } = await db.storage.from(ORIGINALS_BUCKET).upload(storagePath, bytes, { contentType: mimeType });
    if (error) {
      skipped += 1;
      console.log(`skip  upload failed (${error.message})  ${name}`);
      continue;
    }
    uploaded.push({ id, originalFilename: name, storagePath, mimeType, sizeBytes: bytes.length, fileHash: sha256Hex(bytes) });
  }

  if (uploaded.length === 0) {
    console.log("Nothing to register.");
    process.exit(skipped > 0 ? 1 : 0);
  }

  const batch = await registerBatch(db, new PgJobQueue(db), {
    label: values.label ?? null,
    requestedDocType,
    primaryExtractor: values.extractor ?? null,
    actorId: null,
    files: uploaded,
  });

  for (const document of batch.documents) {
    const duplicate = document.duplicateOf.length > 0 ? `  (same content as ${document.duplicateOf.length} earlier document(s))` : "";
    console.log(`ok    ${document.id}  ${document.originalFilename}${duplicate}`);
  }
  console.log(`\nBatch ${batch.batchId}: ${batch.documents.length} document(s) queued, ${skipped} skipped. Run \`pnpm worker\` to process them.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
