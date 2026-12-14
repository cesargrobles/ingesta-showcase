/**
 * Server-side environment. Parsed once with Zod; a bad or missing variable
 * fails fast with a message that names the variable and never prints a value.
 *
 * This module is also used by scripts and the worker, so it must not import
 * anything that only works inside Next.js.
 */
import { z } from "zod";
import { DATA_RESIDENCIES } from "@/lib/domain/document";
import { API_KEY_ENV_PATTERN, LLM_PROVIDERS, REASONING_EFFORTS } from "@/lib/config/settings";

/** `FOO=` in an env file means "not set", not "empty string". */
const blankToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const required = <T extends z.ZodType>(schema: T) => z.preprocess(blankToUndefined, schema);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blankToUndefined, schema.optional());

const residencyList = z
  .string()
  .transform((value) => [...new Set(value.split(",").map((item) => item.trim()).filter(Boolean))])
  .pipe(z.array(z.enum(DATA_RESIDENCIES)).min(1));

export const serverEnvSchema = z
  .object({
    // Supabase. The publishable key is safe in the browser; the secret key is not.
    // Legacy anon / service_role keys work in the same two variables.
    NEXT_PUBLIC_SUPABASE_URL: required(z.url()),
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: required(z.string()),
    SUPABASE_SECRET_KEY: required(z.string()),

    /** Lifetime of signed URLs for documents and exports. Keep it short (GDPR). */
    SIGNED_URL_TTL_SECONDS: z.preprocess(
      blankToUndefined,
      z.coerce.number().int().min(30).max(3600).default(300),
    ),

    /**
     * Hard cap on where document content may be processed, e.g. "local" or
     * "local,eu". Settings can narrow this further but never widen it. Unset
     * means no cap at this level.
     */
    ALLOWED_DATA_RESIDENCY: optional(residencyList),

    /**
     * Bearer secret for the worker endpoint (/api/worker). Unset means the
     * endpoint is off, which is right when `pnpm worker` does the work.
     * CRON_SECRET is the name some schedulers send automatically.
     */
    WORKER_SECRET: optional(z.string().min(24)),
    CRON_SECRET: optional(z.string().min(24)),
    /**
     * Start processing inside the web server right after an upload. Set it to
     * "false" when jobs must run elsewhere (for example `pnpm worker` on a
     * machine that can reach local models).
     */
    WORKER_INLINE: z.preprocess(
      blankToUndefined,
      z
        .enum(["true", "false"])
        .default("true")
        .transform((value) => value === "true"),
    ),
    /** Jobs the worker endpoint runs in parallel. */
    WORKER_CONCURRENCY: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(10).default(2)),

    // Optional built-in extractor profile ("env-default"), so the app works
    // before anyone opens Ajustes. LLM_PROVIDER and LLM_MODEL go together.
    LLM_PROVIDER: optional(z.enum(LLM_PROVIDERS)),
    LLM_MODEL: optional(z.string()),
    LLM_BASE_URL: optional(z.url()),
    /** Name of the env var holding the key, e.g. ANTHROPIC_API_KEY. */
    LLM_API_KEY_ENV: optional(z.string().regex(API_KEY_ENV_PATTERN)),
    /** Where that endpoint processes data. Treated as non_eu when unset. */
    LLM_DATA_RESIDENCY: optional(z.enum(DATA_RESIDENCIES)),
    /** Only sent to providers that accept it. Leave empty for Claude. */
    LLM_TEMPERATURE: optional(z.coerce.number().min(0).max(2)),
    LLM_MAX_OUTPUT_TOKENS: optional(z.coerce.number().int().positive()),
    LLM_TIMEOUT_MS: optional(z.coerce.number().int().positive()),
    LLM_REASONING_EFFORT: optional(z.enum(REASONING_EFFORTS)),
    /** Prices per million tokens, as decimals with a dot. Used for cost estimates only. */
    LLM_PRICE_INPUT_PER_MTOK: optional(z.string().regex(/^\d+(\.\d+)?$/)),
    LLM_PRICE_OUTPUT_PER_MTOK: optional(z.string().regex(/^\d+(\.\d+)?$/)),
    LLM_PRICE_CURRENCY: optional(z.enum(["USD", "EUR"])),
  })
  .superRefine((env, ctx) => {
    if (Boolean(env.LLM_PROVIDER) !== Boolean(env.LLM_MODEL)) {
      ctx.addIssue({
        code: "custom",
        path: [env.LLM_PROVIDER ? "LLM_MODEL" : "LLM_PROVIDER"],
        message: "LLM_PROVIDER and LLM_MODEL must be set together",
      });
    }
  });

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export class EnvError extends Error {
  constructor(problems: string[]) {
    super(`Invalid environment configuration:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
    this.name = "EnvError";
  }
}

/** Parses an env source. Error messages name variables, never values. */
export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const result = serverEnvSchema.safeParse(source);
  if (!result.success) {
    throw new EnvError(
      result.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
    );
  }
  return result.data;
}

let cached: ServerEnv | undefined;

export function getServerEnv(): ServerEnv {
  cached ??= parseServerEnv(process.env);
  return cached;
}

/**
 * Reads an API key by the name of its env var. Only names that look like
 * FOO_API_KEY are accepted, so a profile can never read another secret.
 * Returns null when the variable is not set.
 */
export function getApiKey(envName: string): string | null {
  if (!API_KEY_ENV_PATTERN.test(envName)) {
    throw new Error(`"${envName}" is not a valid API key variable name`);
  }
  const value = process.env[envName]?.trim();
  return value ? value : null;
}
