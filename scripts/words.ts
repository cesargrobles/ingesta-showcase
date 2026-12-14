/**
 * Reads the word positions of pages that do not have them yet, so documents
 * processed before this feature existed (or while it was turned off) can also
 * show where each value was read. New documents get theirs during preprocess.
 *
 *   pnpm words          pages without words
 *   pnpm words --all    every page again
 *
 * Runs locally: page images are read from private storage and nothing is sent
 * anywhere. Prints counts only, never document content.
 */
import { parseArgs } from "node:util";
import { config } from "dotenv";
import type { Json } from "@/lib/supabase/database.types";

config({ path: [".env.local", ".env"], quiet: true });

async function main() {
  const { values } = parseArgs({ options: { all: { type: "boolean", default: false } } });

  // Imported after dotenv has loaded the env file.
  const { createServiceClient } = await import("@/lib/supabase/service");
  const { loadSettings } = await import("@/lib/config/settings-store");
  const { PAGES_BUCKET } = await import("@/lib/pipeline/supabase-store");
  const { createWordReader } = await import("@/lib/source/word-reader");

  const db = createServiceClient();
  const settings = await loadSettings(db);
  const reader = createWordReader(settings.preprocess.wordReader);
  if (!reader) {
    console.error("Reading word positions is turned off in Ajustes (Preproceso).");
    process.exit(1);
  }

  let query = db.from("document_pages").select("image_path, width_px, height_px, dpi").eq("blank", false);
  if (!values.all) query = query.is("words", null);
  const { data, error } = await query;
  if (error) throw new Error(`Could not list pages: ${error.message}`);

  // A file split into several documents shares its page images: read each image once.
  const images = new Map((data ?? []).map((page) => [page.image_path, page]));
  console.log(`${images.size} page${images.size === 1 ? "" : "s"} to read`);

  let done = 0;
  let failed = 0;
  for (const page of images.values()) {
    try {
      const file = await db.storage.from(PAGES_BUCKET).download(page.image_path);
      if (file.error) throw file.error;
      const [words] = await reader.readPages([
        {
          pageNumber: 1,
          mediaType: "image/png",
          data: Buffer.from(await file.data.arrayBuffer()),
          widthPx: page.width_px,
          heightPx: page.height_px,
          dpi: page.dpi,
        },
      ]);
      const update = await db.from("document_pages").update({ words: words as unknown as Json }).eq("image_path", page.image_path);
      if (update.error) throw update.error;
      done += 1;
      console.log(`  ${done}/${images.size}: ${words.length} words`);
    } catch {
      failed += 1;
      console.error(`  a page could not be read (${failed} so far)`);
    }
  }
  console.log(`Done: ${done} read, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Unexpected error");
  process.exit(1);
});
