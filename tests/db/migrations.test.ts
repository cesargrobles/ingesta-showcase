/**
 * Applies the real migration files to an in-process Postgres (PGlite) and checks
 * the access model. This runs without Docker, so it stubs the few objects that
 * Supabase provides (roles, auth.users, auth.uid(), storage.buckets, the
 * Realtime publication). It verifies our SQL, not Supabase itself.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { beforeAll, describe, expect, it } from "vitest";
import {
  ALBARAN_SUBTYPES,
  DOCUMENT_STATUSES,
  DOC_TYPES,
  GOLD_SPLITS,
  PIPELINE_STAGES,
  SCAN_QUALITIES,
} from "@/lib/domain/document";

const MIGRATIONS_DIR = join(__dirname, "../../supabase/migrations");

const SUPABASE_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;

  create schema auth;
  create table auth.users (
    id uuid primary key default gen_random_uuid(),
    email text,
    raw_user_meta_data jsonb not null default '{}'::jsonb
  );
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;

  create schema storage;
  create table storage.buckets (
    id text primary key,
    name text not null,
    public boolean not null default false,
    file_size_limit bigint,
    allowed_mime_types text[]
  );

  create publication supabase_realtime;

  grant usage on schema public, auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
`;

let db: PGlite;
let adminId: string;
let operatorId: string;
let inactiveId: string;
let documentId: string;

/** Runs `fn` as a Postgres role, optionally with a signed-in user id. */
async function as<T>(role: "anon" | "authenticated" | "service_role", userId: string | null, fn: () => Promise<T>) {
  await db.exec(`select set_config('request.jwt.claim.sub', '${userId ?? ""}', false); set role ${role};`);
  try {
    return await fn();
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
  }
}

async function createUser(email: string): Promise<string> {
  const result = await db.query<{ id: string }>(
    "insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id",
    [email, { full_name: email.split("@")[0] }],
  );
  return result.rows[0].id;
}

beforeAll(async () => {
  db = new PGlite({ extensions: { pg_trgm } });
  await db.exec(SUPABASE_STUB);

  const files = readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    try {
      await db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
    } catch (error) {
      throw new Error(`Migration ${file} failed: ${(error as Error).message}`);
    }
  }

  adminId = await createUser("admin@example.test");
  operatorId = await createUser("operator@example.test");
  inactiveId = await createUser("inactive@example.test");
  await db.query("update public.profiles set active = false where id = $1", [inactiveId]);

  documentId = await as("service_role", null, async () => {
    const result = await db.query<{ id: string }>(
      `insert into public.documents (original_filename, storage_path, mime_type, size_bytes, file_hash)
       values ('albaran.pdf', 'originals/a.pdf', 'application/pdf', 1000, 'hash-a') returning id`,
    );
    await db.query(
      "insert into public.audit_log (actor_id, action, entity_type, entity_id) values ($1, 'document.uploaded', 'document', $2)",
      [adminId, result.rows[0].id],
    );
    return result.rows[0].id;
  });
});

describe("profiles", () => {
  it("makes the first user an admin and later users operators", async () => {
    const result = await db.query<{ id: string; role: string; full_name: string }>(
      "select id, role, full_name from public.profiles",
    );
    const byId = new Map(result.rows.map((row) => [row.id, row]));
    expect(byId.get(adminId)?.role).toBe("admin");
    expect(byId.get(operatorId)?.role).toBe("operator");
    expect(byId.get(inactiveId)?.role).toBe("operator");
    expect(byId.get(adminId)?.full_name).toBe("admin");
  });
});

describe("row level security", () => {
  it("gives anonymous visitors nothing", async () => {
    await as("anon", null, async () => {
      await expect(db.query("select * from public.documents")).rejects.toThrow(/permission denied/);
      await expect(db.query("select * from public.profiles")).rejects.toThrow(/permission denied/);
      await expect(db.query("select * from public.app_settings")).rejects.toThrow(/permission denied/);
    });
  });

  it("lets an active user read documents", async () => {
    await as("authenticated", operatorId, async () => {
      const result = await db.query<{ id: string }>("select id from public.documents");
      expect(result.rows.map((row) => row.id)).toEqual([documentId]);
    });
  });

  it("does not let a signed-in user write, even when active", async () => {
    await as("authenticated", adminId, async () => {
      await expect(
        db.query(
          `insert into public.documents (original_filename, storage_path, mime_type, size_bytes, file_hash)
           values ('x.pdf', 'originals/x.pdf', 'application/pdf', 1, 'hash-x')`,
        ),
      ).rejects.toThrow(/permission denied/);
      await expect(db.query("update public.documents set status = 'validated'")).rejects.toThrow(/permission denied/);
      await expect(db.query("delete from public.documents")).rejects.toThrow(/permission denied/);
      await expect(db.query("update public.profiles set role = 'admin'")).rejects.toThrow(/permission denied/);
      await expect(db.query("update public.app_settings set data = '{}'")).rejects.toThrow(/permission denied/);
    });
  });

  it("shows an inactive user only their own profile", async () => {
    await as("authenticated", inactiveId, async () => {
      const documents = await db.query("select id from public.documents");
      expect(documents.rows).toHaveLength(0);
      const settings = await db.query("select id from public.app_settings");
      expect(settings.rows).toHaveLength(0);
      const profiles = await db.query<{ id: string }>("select id from public.profiles");
      expect(profiles.rows.map((row) => row.id)).toEqual([inactiveId]);
    });
  });

  it("treats a signed-in user without a profile as inactive", async () => {
    await as("authenticated", "00000000-0000-0000-0000-000000000000", async () => {
      const documents = await db.query("select id from public.documents");
      expect(documents.rows).toHaveLength(0);
    });
  });

  it("shows the audit log to admins only", async () => {
    await as("authenticated", operatorId, async () => {
      const result = await db.query("select id from public.audit_log");
      expect(result.rows).toHaveLength(0);
    });
    await as("authenticated", adminId, async () => {
      const result = await db.query("select id from public.audit_log");
      expect(result.rows).toHaveLength(1);
    });
  });

  it("keeps the queue functions away from signed-in users", async () => {
    await as("authenticated", adminId, async () => {
      await expect(db.query("select * from public.claim_jobs('w')")).rejects.toThrow(/permission denied/);
      await expect(db.query("select * from public.reap_dead_jobs()")).rejects.toThrow(/permission denied/);
    });
  });

  it("has RLS enabled on every public table", async () => {
    const result = await db.query<{ relname: string }>(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`,
    );
    expect(result.rows).toEqual([]);
  });
});

describe("constraints", () => {
  it("allows a subtype only on albaranes", async () => {
    await expect(
      db.query("update public.documents set doc_type = 'factura', doc_subtype = 'A' where id = $1", [documentId]),
    ).rejects.toThrow(/documents_subtype_only_for_albaran/);
    await db.query("update public.documents set doc_type = 'albaran', doc_subtype = 'S' where id = $1", [documentId]);
  });

  it("allows a gold split only inside the gold set", async () => {
    await expect(
      db.query("update public.documents set gold_split = 'test' where id = $1", [documentId]),
    ).rejects.toThrow(/documents_split_only_in_gold_set/);
    await db.query("update public.documents set gold_set = true, gold_split = 'test' where id = $1", [documentId]);
  });

  it("rejects unknown statuses and accepts the new ones", async () => {
    await expect(
      db.query("update public.documents set status = 'nonsense' where id = $1", [documentId]),
    ).rejects.toThrow(/check constraint/);
    for (const status of ["preprocessing", "illegible", "split", "queued"]) {
      await db.query("update public.documents set status = $1 where id = $2", [status, documentId]);
    }
  });

  it("lists exactly the values the TypeScript domain defines", async () => {
    const allowedValues = async (constraintColumn: string) => {
      const result = await db.query<{ definition: string }>(
        `select pg_get_constraintdef(c.oid) as definition
         from pg_constraint c
         where c.conrelid = 'public.documents'::regclass and c.contype = 'c'
           and pg_get_constraintdef(c.oid) like $1`,
        [`%(${constraintColumn} = ANY%`],
      );
      expect(result.rows).toHaveLength(1);
      return [...result.rows[0].definition.matchAll(/'([^']+)'/g)].map((match) => match[1]).sort();
    };

    expect(await allowedValues("status")).toEqual([...DOCUMENT_STATUSES].sort());
    expect(await allowedValues("doc_type")).toEqual([...DOC_TYPES].sort());
    expect(await allowedValues("doc_subtype")).toEqual([...ALBARAN_SUBTYPES].sort());
    expect(await allowedValues("current_phase")).toEqual([...PIPELINE_STAGES].sort());
    expect(await allowedValues("scan_quality")).toEqual([...SCAN_QUALITIES].sort());
    expect(await allowedValues("gold_split")).toEqual([...GOLD_SPLITS].sort());
  });

  it("keeps app_settings to a single row", async () => {
    await expect(db.query("insert into public.app_settings (id) values (true)")).rejects.toThrow(/duplicate key/);
    await expect(db.query("insert into public.app_settings (id) values (false)")).rejects.toThrow(/check constraint/);
  });

  it("seeds Acme's own CIF and the storage buckets", async () => {
    const entities = await db.query<{ nif: string }>("select nif from public.company_entities");
    expect(entities.rows.map((row) => row.nif)).toEqual(["A11111119"]);
    const buckets = await db.query<{ id: string; public: boolean }>("select id, public from storage.buckets order by id");
    expect(buckets.rows).toEqual([
      { id: "exports", public: false },
      { id: "originals", public: false },
      { id: "pages", public: false },
    ]);
  });
});

describe("job queue", () => {
  it("claims a job once, retries after a lost lease and reaps exhausted jobs", async () => {
    await db.query(
      "insert into public.jobs (type, document_id, max_attempts) values ('extract_document', $1, 2)",
      [documentId],
    );
    // No second live job for the same document and type.
    await expect(
      db.query("insert into public.jobs (type, document_id) values ('extract_document', $1)", [documentId]),
    ).rejects.toThrow(/jobs_one_live_per_document_idx/);

    await as("service_role", null, async () => {
      const first = await db.query<{ id: string; status: string; attempts: number; locked_by: string }>(
        "select * from public.claim_jobs('worker-1', 5)",
      );
      expect(first.rows).toHaveLength(1);
      expect(first.rows[0]).toMatchObject({ status: "running", attempts: 1, locked_by: "worker-1" });

      // Already claimed and the lease is still valid.
      const second = await db.query("select * from public.claim_jobs('worker-2', 5)");
      expect(second.rows).toHaveLength(0);
      expect((await db.query("select * from public.reap_dead_jobs()")).rows).toHaveLength(0);

      // The worker dies: once the lease expires another worker picks the job up.
      await db.exec("update public.jobs set lease_expires_at = now() - interval '1 minute'");
      const retry = await db.query<{ attempts: number; locked_by: string }>(
        "select * from public.claim_jobs('worker-2', 5)",
      );
      expect(retry.rows[0]).toMatchObject({ attempts: 2, locked_by: "worker-2" });

      // It dies again with no attempts left: not claimable, reaped as dead.
      await db.exec("update public.jobs set lease_expires_at = now() - interval '1 minute'");
      expect((await db.query("select * from public.claim_jobs('worker-3', 5)")).rows).toHaveLength(0);
      const reaped = await db.query<{ status: string; last_error: string }>("select * from public.reap_dead_jobs()");
      expect(reaped.rows[0]).toMatchObject({ status: "dead", last_error: "worker lease expired" });
    });
  });

  it("does not claim jobs scheduled for later or of another type", async () => {
    await db.query(
      "insert into public.jobs (type, run_after) values ('preprocess_document', now() + interval '1 hour'), ('other', now())",
    );
    await as("service_role", null, async () => {
      const claimed = await db.query<{ type: string }>(
        "select * from public.claim_jobs('worker-1', 5, 600, array['preprocess_document'])",
      );
      expect(claimed.rows).toHaveLength(0);
    });
  });

  it("retries a failed job after a delay, then kills it when attempts run out", async () => {
    await db.query("insert into public.jobs (type, document_id, max_attempts) values ('extract', $1, 2)", [documentId]);
    await as("service_role", null, async () => {
      const claim = async (worker: string) =>
        (await db.query<{ id: string }>(`select * from public.claim_jobs('${worker}', 1, 600, array['extract'])`)).rows[0];
      const job = await claim("worker-1");

      // Another worker cannot touch a job it does not hold.
      expect((await db.query("select * from public.fail_job($1, 'intruder', 'x', true, 0)", [job.id])).rows).toHaveLength(0);
      expect((await db.query<{ ok: boolean }>("select public.complete_job($1, 'intruder') as ok", [job.id])).rows[0].ok).toBe(false);
      expect(
        (await db.query<{ ok: boolean }>("select public.extend_job_lease($1, 'worker-1', 900) as ok", [job.id])).rows[0].ok,
      ).toBe(true);

      // First failure with a retry: back to pending, not claimable until the delay passes.
      const retried = await db.query<{ status: string; last_error: string; locked_by: string | null }>(
        "select * from public.fail_job($1, 'worker-1', 'rate_limited', true, 3600)",
        [job.id],
      );
      expect(retried.rows[0]).toMatchObject({ status: "pending", last_error: "rate_limited", locked_by: null });
      expect(await claim("worker-1")).toBeUndefined();
      await db.query("update public.jobs set run_after = now() - interval '1 second' where id = $1", [job.id]);
      expect((await claim("worker-2")).id).toBe(job.id);

      // Second failure: no attempts left, so it is dead even though a retry was asked for.
      const dead = await db.query<{ status: string; finished_at: string | null }>(
        "select * from public.fail_job($1, 'worker-2', 'rate_limited', true, 0)",
        [job.id],
      );
      expect(dead.rows[0].status).toBe("dead");
      expect(dead.rows[0].finished_at).not.toBeNull();
    });
  });

  it("completes a job only for the worker that holds it, and never retries when told not to", async () => {
    await db.query("insert into public.jobs (type, document_id) values ('preprocess', $1), ('extract', $1)", [documentId]);
    await as("service_role", null, async () => {
      const claimed = await db.query<{ id: string; type: string }>(
        "select * from public.claim_jobs('worker-1', 5, 600, array['preprocess', 'extract'])",
      );
      const preprocess = claimed.rows.find((job) => job.type === "preprocess")!;
      const extract = claimed.rows.find((job) => job.type === "extract")!;

      expect((await db.query<{ ok: boolean }>("select public.complete_job($1, 'worker-1') as ok", [preprocess.id])).rows[0].ok).toBe(true);
      // Done is done: a second completion or a late heartbeat does nothing.
      expect((await db.query<{ ok: boolean }>("select public.complete_job($1, 'worker-1') as ok", [preprocess.id])).rows[0].ok).toBe(false);
      expect((await db.query<{ ok: boolean }>("select public.extend_job_lease($1, 'worker-1') as ok", [preprocess.id])).rows[0].ok).toBe(false);

      const failed = await db.query<{ status: string }>("select * from public.fail_job($1, 'worker-1', 'unsupported', false)", [extract.id]);
      expect(failed.rows[0].status).toBe("dead");
    });

    await as("authenticated", adminId, async () => {
      await expect(db.query("select public.complete_job(gen_random_uuid(), 'w')")).rejects.toThrow(/permission denied/);
      await expect(db.query("select * from public.fail_job(gen_random_uuid(), 'w', 'x', true)")).rejects.toThrow(/permission denied/);
      await expect(db.query("select public.extend_job_lease(gen_random_uuid(), 'w')")).rejects.toThrow(/permission denied/);
    });
  });

  it("computes the dashboard figures for a signed-in user and nothing for anyone else", async () => {
    const extracted = await as("service_role", null, async () => {
      const doc = await db.query<{ id: string }>(
        `insert into public.documents
           (original_filename, storage_path, mime_type, size_bytes, file_hash, status, overall_confidence, preprocess_meta)
         values ('b.pdf', 'originals/b.pdf', 'application/pdf', 10, 'hash-b', 'extracted', 0.9,
                 '{"estimatedCost": "0.030000", "costCurrency": "USD"}')
         returning id`,
      );
      const runs = await db.query<{ id: string }>(
        `insert into public.extractions
           (document_id, version, extractor_profile, extractor_kind, schema_version, doc_type, data, reviewed_data, estimated_cost, cost_currency)
         values ($1, 1, 'p', 'llm', 'albaran-v1', 'albaran', '{}', '{}', 0.1, 'USD'),
                ($1, 2, 'p', 'llm', 'albaran-v1', 'albaran', '{}', '{}', 0.2, 'USD')
         returning id`,
        [doc.rows[0].id],
      );
      // The consensus of the two carries their summed cost, which must not be counted again.
      await db.query(
        `insert into public.extractions
           (document_id, version, kind, source_extraction_ids, extractor_profile, extractor_kind, schema_version, doc_type, data, reviewed_data, estimated_cost, cost_currency)
         values ($1, 3, 'consensus', $2, 'p+q', 'consensus', 'albaran-v1', 'albaran', '{}', '{}', 0.3, 'USD')`,
        [doc.rows[0].id, runs.rows.map((row) => row.id)],
      );
      return doc.rows[0].id;
    });
    expect(extracted).toBeTruthy();

    const stats = (role: "anon" | "authenticated", userId: string | null) =>
      as(role, userId, async () => {
        const result = await db.query<{ stats: Record<string, unknown> }>(
          "select public.dashboard_stats(now() - interval '1 day', now() - interval '7 days', now() - interval '31 days') as stats",
        );
        return result.rows[0].stats;
      });

    const seen = await stats("authenticated", operatorId);
    expect((seen.by_status as Record<string, number>).extracted).toBe(1);
    // Several extraction versions of one document count as one processed document.
    expect(seen.processed_today).toBe(1);
    expect(seen.processed_week).toBe(1);
    expect(Number(seen.average_confidence)).toBe(0.9);
    expect(seen.costs_month).toEqual([{ currency: "USD", amount: "0.330000" }]);

    // RLS applies inside the function: an inactive user gets empty figures.
    const hidden = await stats("authenticated", inactiveId);
    expect(hidden).toMatchObject({ by_status: {}, processed_today: 0, average_confidence: null, costs_month: [] });
    await expect(stats("anon", null)).rejects.toThrow(/permission denied/);
  });

  it("saves a review in one go and refuses a save that started from a stale copy", async () => {
    const { rows } = await db.query<{ id: string }>(
      `insert into public.extractions
         (document_id, version, extractor_profile, extractor_kind, schema_version, doc_type, data, reviewed_data)
       values ($1, 90, 'test', 'llm', 'albaran-v1', 'albaran', '{"n":0}', '{"n":0}') returning id`,
      [documentId],
    );
    const extractionId = rows[0].id;
    await db.query("update public.documents set doc_type = 'albaran', current_extraction_id = $2 where id = $1", [documentId, extractionId]);

    const save = (revision: number, n: number) =>
      as("service_role", null, async () => {
        const result = await db.query<{ revision: number | null }>(
          "select public.save_review($1, $2, $3, $4, $5, $6, $7) as revision",
          [
            extractionId,
            revision,
            { n },
            [{ code: "tax_id_invalid", severity: "warning", path: "supplierTaxId" }],
            {
              supplier_name: "SUMINISTROS EJEMPLO, S.L.",
              supplier_nif: "B12345674",
              document_number: "500124",
              document_date: "2026-05-27",
              order_number: null,
              obra: "23/002-00",
              total_amount: "7.03",
              currency: "EUR",
              overall_confidence: 0.975,
              doc_subtype: "B",
            },
            [
              { field_path: "albaranNumber", operation: "update", original_value: "500123", corrected_value: "500124" },
              { field_path: "lines[o0]", operation: "remove_row", original_value: { description: "CINTA" }, corrected_value: null },
            ],
            adminId,
          ],
        );
        return result.rows[0].revision;
      });

    expect(await save(0, 1)).toBe(1);
    // A second reviewer who loaded revision 0 is turned away and nothing of theirs is written.
    expect(await save(0, 2)).toBeNull();
    expect(await save(1, 3)).toBe(2);

    const extraction = await db.query<{ reviewed_data: { n: number }; data: { n: number }; review_revision: number }>(
      "select reviewed_data, data, review_revision from public.extractions where id = $1",
      [extractionId],
    );
    expect(extraction.rows[0]).toEqual({ reviewed_data: { n: 3 }, data: { n: 0 }, review_revision: 2 });

    const corrections = await db.query<{ field_path: string; operation: string; corrected_by: string; original_value: unknown }>(
      "select field_path, operation, corrected_by, original_value from public.field_corrections where extraction_id = $1 order by corrected_at",
      [extractionId],
    );
    expect(corrections.rows.map((row) => row.field_path)).toEqual(["albaranNumber", "lines[o0]", "albaranNumber", "lines[o0]"]);
    expect(corrections.rows[1]).toMatchObject({ operation: "remove_row", corrected_by: adminId, original_value: { description: "CINTA" } });

    const summary = await db.query<Record<string, unknown>>(
      "select supplier_nif, document_number, document_date::text, order_number, total_amount::text, overall_confidence::text, doc_subtype from public.documents where id = $1",
      [documentId],
    );
    expect(summary.rows[0]).toEqual({
      supplier_nif: "B12345674",
      document_number: "500124",
      document_date: "2026-05-27",
      order_number: null,
      total_amount: "7.03",
      overall_confidence: "0.975",
      doc_subtype: "B",
    });

    // Only the server may save; a signed-in user cannot call it directly.
    await expect(
      as("authenticated", adminId, () => db.query("select public.save_review($1, 2, '{}', '[]', '{}', '[]', $2)", [extractionId, adminId])),
    ).rejects.toThrow(/permission denied/);
  });

  it("allows only one child document per page range of a parent", async () => {
    const child = `insert into public.documents
      (parent_document_id, source_page_start, source_page_end, original_filename, storage_path, mime_type, size_bytes, file_hash)
      values ($1, $2, $3, 'albaran.pdf', 'originals/a.pdf', 'application/pdf', 1000, 'hash-a')`;
    await db.query(child, [documentId, 1, 2]);
    await db.query(child, [documentId, 3, 3]);
    await expect(db.query(child, [documentId, 1, 1])).rejects.toThrow(/documents_child_range_idx/);
  });
});
