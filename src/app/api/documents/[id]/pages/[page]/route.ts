/**
 * A page image of a document, for the review screen. Page images live in a
 * private bucket: this checks the session, checks that the user may read the
 * document (row level security), and redirects to a signed URL that expires
 * in a few minutes. The image itself never passes through the app server.
 */
import { z } from "zod";
import { readSession } from "@/lib/auth/session";
import { PAGES_BUCKET } from "@/lib/pipeline/supabase-store";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

/** How long a signed image URL works. */
const SIGNED_URL_SECONDS = 300;
/** The browser may reuse the redirect for a little less than that. */
const REDIRECT_CACHE_SECONDS = 240;

const paramsSchema = z.object({ id: z.uuid(), page: z.coerce.number().int().min(1).max(10_000) });

const notFound = () => new Response(null, { status: 404 });

export async function GET(_request: Request, { params }: { params: Promise<{ id: string; page: string }> }) {
  const session = await readSession();
  if (session.status !== "active") return new Response(null, { status: 401 });

  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) return notFound();

  // Read as the user: no row means no access.
  const db = await createClient();
  const { data: page, error } = await db
    .from("document_pages")
    .select("image_path")
    .eq("document_id", parsed.data.id)
    .eq("page_number", parsed.data.page)
    .maybeSingle();
  if (error || !page) return notFound();

  const { data: signed, error: signError } = await createServiceClient()
    .storage.from(PAGES_BUCKET)
    .createSignedUrl(page.image_path, SIGNED_URL_SECONDS);
  if (signError || !signed) return notFound();

  return new Response(null, {
    status: 302,
    headers: { Location: signed.signedUrl, "Cache-Control": `private, max-age=${REDIRECT_CACHE_SECONDS}` },
  });
}
