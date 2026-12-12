/**
 * Turns a Zod schema into the JSON Schema sent to a model for structured output.
 *
 * Providers accept different JSON Schema subsets, so each adapter passes its
 * own rules. Constraints a provider cannot enforce (lengths, ranges, patterns)
 * are dropped from what is sent and still enforced afterwards, because every
 * answer is validated with the original Zod schema.
 */
import { z } from "zod";

export interface JsonSchemaRules {
  /** Keywords removed everywhere. */
  dropKeywords: readonly string[];
  /** `format` values the provider understands; other formats are removed. */
  allowedFormats: readonly string[];
  /** Force `additionalProperties: false` and list every property as required. */
  closeObjects: boolean;
}

export type JsonSchema = Record<string, unknown>;

/** The full JSON Schema of a Zod schema (draft 2020-12), before any provider rules. */
export function zodToJsonSchema(schema: z.ZodType): JsonSchema {
  return z.toJSONSchema(schema, { target: "draft-2020-12", io: "output", unrepresentable: "throw" }) as JsonSchema;
}

export function sanitizeJsonSchema(schema: JsonSchema, rules: JsonSchemaRules): JsonSchema {
  const drop = new Set(["$schema", ...rules.dropKeywords]);
  const formats = new Set(rules.allowedFormats);

  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(visit);
    if (!node || typeof node !== "object") return node;

    const out: JsonSchema = {};
    for (const [key, value] of Object.entries(node as JsonSchema)) {
      if (drop.has(key)) continue;
      if (key === "format" && typeof value === "string" && !formats.has(value)) continue;
      if (key === "properties" && value && typeof value === "object") {
        out.properties = Object.fromEntries(
          Object.entries(value as JsonSchema).map(([name, child]) => [name, visit(child)]),
        );
        continue;
      }
      out[key] = visit(value);
    }

    if (rules.closeObjects && out.type === "object" && out.properties && typeof out.properties === "object") {
      out.additionalProperties = false;
      out.required = Object.keys(out.properties as JsonSchema);
    }
    return out;
  };

  return visit(schema) as JsonSchema;
}

/** Lists every keyword used anywhere in a schema (tests use it to prove a sanitizer worked). */
export function collectKeywords(schema: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(schema)) {
    schema.forEach((item) => collectKeywords(item, found));
  } else if (schema && typeof schema === "object") {
    for (const [key, value] of Object.entries(schema as JsonSchema)) {
      if (key === "properties" && value && typeof value === "object") {
        Object.values(value as JsonSchema).forEach((child) => collectKeywords(child, found));
        continue;
      }
      found.add(key);
      collectKeywords(value, found);
    }
  }
  return found;
}
