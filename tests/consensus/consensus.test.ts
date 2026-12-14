import { describe, expect, it } from "vitest";
import type { LlmEndpoint } from "@/lib/config/settings";
import {
  AGREED_CONFIDENCE,
  DISPUTED_CONFIDENCE,
  alignLines,
  consensusIssues,
  consensusReportSchema,
  extraLineKey,
  mergeConsensus,
  parseConsensusReport,
  pendingExtraLines,
  sameReading,
} from "@/lib/consensus/merge";
import { collectKeywords, zodToJsonSchema } from "@/lib/extraction/json-schema";
import { GeminiProvider } from "@/lib/extraction/llm/gemini";
import { imageByteBudget, ProviderError, type StructuredRequest } from "@/lib/extraction/llm/provider";
import { albaranExtractionSchema } from "@/lib/extraction/schema/albaran";
import { applyEdit, editedPaths, toReviewed } from "@/lib/review/reviewed";
import { reviewAlbaran } from "@/lib/review/validate";
import { albaran, field, FINALIZE_CTX, line } from "../extraction/fixtures";

const tape = line();
const ties = line({ lineNumber: 2, supplierArticleCode: "6601000002", description: "BRIDA NYLON 200MM NEGRA", quantity: "100", lineAmount: "4.20", evidence: "BRIDA" });
const freight = line({ lineNumber: 3, supplierArticleCode: null, description: "PORTES", quantity: "1", unitPrice: null, discountPercent: null, lineAmount: "12.00", evidence: "PORTES" });

describe("comparing two readings of a value", () => {
  it("ignores how a value is written, not what it says", () => {
    expect(sameReading("text", false, "500.123", "500123")).toBe(true);
    expect(sameReading("taxId", false, "B-12345674", "b12345674")).toBe(true);
    expect(sameReading("money", false, "5.8", "5.80")).toBe(true);
    expect(sameReading("decimal", false, "3", "3.000")).toBe(true);
    expect(sameReading("list", false, ["500.123", "9"], ["9", "500123"])).toBe(true);
    expect(sameReading("text", false, null, null)).toBe(true);

    expect(sameReading("text", false, "500123", "500128")).toBe(false);
    expect(sameReading("money", false, "5.81", "5.80")).toBe(false);
    expect(sameReading("date", false, "2026-05-27", "2026-05-21")).toBe(false);
    expect(sameReading("text", false, "500123", null)).toBe(false);
    expect(sameReading("list", false, ["1"], null)).toBe(false);
  });

  it("lets names and descriptions differ a little, and nothing else", () => {
    expect(sameReading("text", true, "SUMINISTROS EJEMPLO, S.L.", "SUMINISTROS EJEMPL0 SL")).toBe(true);
    expect(sameReading("text", true, "SUMINISTROS EJEMPLO, S.L.", "SUMINISTROS DEL NORTE, S.L.")).toBe(false);
    // The same slip in a number is a different number.
    expect(sameReading("text", false, "P26/000120", "P26/000126")).toBe(false);
  });
});

describe("pairing the lines of two extractions", () => {
  it("pairs rows by what they say, in order, and leaves the rest unpaired", () => {
    expect(alignLines([tape, ties, freight], [tape, ties, freight])).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
    ]);
    // The second extractor skipped the middle row: later rows stay in step.
    expect(alignLines([tape, ties, freight], [tape, freight])).toEqual([
      [0, 0],
      [2, 1],
    ]);
    // It read a row the first did not.
    expect(alignLines([tape, freight], [tape, ties, freight])).toEqual([
      [0, 0],
      [1, 2],
    ]);
    expect(alignLines([tape], [])).toEqual([]);
  });

  it("recognises a row read with a different code by its description, or by its numbers when there is no text", () => {
    const misread = { ...ties, supplierArticleCode: "6601000802", description: "BRIDA NYLON 200 MM NEGRA" };
    expect(alignLines([tape, ties], [tape, misread])).toEqual([
      [0, 0],
      [1, 1],
    ]);
    const bare = (amount: string) => line({ supplierArticleCode: null, description: null, quantity: "2", lineAmount: amount });
    expect(alignLines([bare("7.00")], [bare("7.00")])).toEqual([[0, 0]]);
    expect(alignLines([bare("7.00")], [bare("9.00")])).toEqual([]);
  });
});

describe("merging two extractions", () => {
  const primary = albaran({ lines: [tape, ties, freight] });

  it("raises confidence where they agree and keeps the first extractor's values", () => {
    const { data, comparison } = mergeConsensus(primary, structuredClone(primary));
    expect(comparison).toMatchObject({ differences: {}, unmatchedLines: [], extraLines: [] });
    expect(comparison.agreed).toBe(comparison.compared);
    expect(data.albaranNumber).toEqual({ ...primary.albaranNumber, confidence: AGREED_CONFIDENCE });
    // Agreeing that something is not there counts too.
    expect(data.deliveryDate).toMatchObject({ value: null, confidence: AGREED_CONFIDENCE });
    expect(data.lines.every((entry) => entry.confidence >= AGREED_CONFIDENCE)).toBe(true);
    // Nothing is changed in what went in.
    expect(primary.albaranNumber.confidence).toBe(0.95);
  });

  it("marks what differs, lowers its confidence and never takes the second value by itself", () => {
    const secondary = albaran({
      albaranNumber: field("500128", "ALBARÁN 500.128", 0.99),
      orderNumber: field<string>(null),
      subtype: { value: "B", reason: null, confidence: 0.9 },
      lines: [tape, { ...ties, quantity: "10" }, freight],
    });
    const { data, comparison } = mergeConsensus(primary, secondary);

    expect(comparison.differences).toEqual({
      subtype: { primary: "A", secondary: "B" },
      albaranNumber: { primary: "500123", secondary: "500128" },
      orderNumber: { primary: "P26/000120", secondary: null },
      "lines[o1].quantity": { primary: "100", secondary: "10" },
    });
    expect(data.albaranNumber).toMatchObject({ value: "500123", confidence: DISPUTED_CONFIDENCE });
    expect(data.orderNumber).toMatchObject({ value: "P26/000120", confidence: DISPUTED_CONFIDENCE });
    expect(data.subtype).toMatchObject({ value: "A", confidence: DISPUTED_CONFIDENCE });
    expect(data.supplierName.confidence).toBe(AGREED_CONFIDENCE);
    expect(data.lines.map((entry) => entry.confidence)).toEqual([AGREED_CONFIDENCE, DISPUTED_CONFIDENCE, AGREED_CONFIDENCE]);
    expect(comparison.compared - comparison.agreed).toBe(4);
  });

  it("reports lines only one of them read, and a transport block only one of them filled", () => {
    const secondary = albaran({ lines: [tape, freight, line({ lineNumber: 3, supplierArticleCode: "9900000001", description: "GUANTES TALLA 9", evidence: "GUANTES" })] });
    const { data, comparison } = mergeConsensus(primary, secondary);
    expect(comparison.unmatchedLines).toEqual([1]);
    expect(comparison.extraLines.map((entry) => entry.description)).toEqual(["GUANTES TALLA 9"]);
    expect(data.lines).toHaveLength(3);
    expect(data.lines[1].confidence).toBe(DISPUTED_CONFIDENCE);

    const carrier = { value: null, evidence: null, page: null, confidence: 0.9 };
    const transport = Object.fromEntries(
      ["hiredBy", "hiredByTaxId", "sender", "consignee", "carrier", "carrierTaxId", "referencedAlbaranes", "loadingDate", "unloadingDate", "destination", "weightKg", "packages", "goodsDescription"].map(
        (name) => [name, { ...carrier }],
      ),
    );
    const withTransport = albaranExtractionSchema.parse({ ...primary, transport });
    expect(mergeConsensus(primary, withTransport).comparison.differences.transport).toEqual({ primary: false, secondary: true });
  });

  it("stores as a report that reads back, and ignores anything else", () => {
    const { comparison } = mergeConsensus(primary, albaran({ lines: [tape] }));
    const report = {
      version: 1 as const,
      primary: { extractionId: "952035e2-6fe9-477f-872c-6fbf9f61acb0", label: "model-a" },
      secondary: { extractionId: "d3f0988f-c7a2-4890-915b-27666089b443", label: "model-b" },
      ...comparison,
    };
    expect(parseConsensusReport(JSON.parse(JSON.stringify(report)))).toEqual(consensusReportSchema.parse(report));
    expect(parseConsensusReport(null)).toBeNull();
    expect(parseConsensusReport({ version: 2 })).toBeNull();
  });
});

describe("differences as things to review", () => {
  const primary = albaran({ lines: [tape, ties, freight] });
  const secondary = albaran({
    albaranNumber: field("500128"),
    lines: [tape, { ...ties, quantity: "10" }, line({ lineNumber: 3, supplierArticleCode: "9900000001", description: "GUANTES TALLA 9", quantity: "2", evidence: "GUANTES" })],
  });
  const { data, comparison } = mergeConsensus(primary, secondary);
  const codes = (issues: { code: string; path: string }[]) => issues.filter((issue) => issue.code.startsWith("consensus")).map((issue) => `${issue.code}@${issue.path}`);

  it("raises one warning per difference, on the field or line it belongs to", () => {
    expect(codes(consensusIssues(comparison, toReviewed(data), new Set()))).toEqual([
      "consensus_mismatch@albaranNumber",
      "consensus_mismatch@lines.1.quantity",
      "consensus_line_unmatched@lines.2",
      "consensus_extra_lines@lines",
    ]);
  });

  it("closes a difference when a person decides, and follows lines as rows are removed or added", () => {
    let reviewed = toReviewed(data);
    const apply = (edit: Parameters<typeof applyEdit>[2]) => {
      reviewed = applyEdit(data, reviewed, edit).reviewed;
    };
    const open = () => codes(reviewAlbaran(data, [], reviewed, FINALIZE_CTX, comparison).issues);

    // Taking the second extractor's number settles that field.
    apply({ op: "set", path: "albaranNumber", value: "500128" });
    expect(open()).not.toContain("consensus_mismatch@albaranNumber");

    // Removing the first row moves the others up; the warnings move with them.
    apply({ op: "remove_line", key: "o0" });
    expect(open()).toEqual(["consensus_mismatch@lines.0.quantity", "consensus_line_unmatched@lines.1", "consensus_extra_lines@lines"]);

    // Adding the line only the second extractor read, under the key reserved for it, settles that too.
    const [extra] = pendingExtraLines(comparison, reviewed);
    expect(extra.key).toBe(extraLineKey(0));
    apply({ op: "add_line", key: extra.key, afterKey: null });
    apply({ op: "set", path: `lines[${extra.key}].description`, value: extra.line.description });
    expect(pendingExtraLines(comparison, reviewed)).toEqual([]);
    expect(open()).toEqual(["consensus_mismatch@lines.0.quantity", "consensus_line_unmatched@lines.1"]);

    // Correcting the quantity and touching the unmatched line close the rest.
    apply({ op: "set", path: "lines[o1].quantity", value: "10" });
    apply({ op: "set", path: "lines[o2].quantity", value: "1.5" });
    expect(open()).toEqual([]);
    expect(editedPaths(data, reviewed)).toContain("lines[o1].quantity");
  });

  it("keeps the note that only one extractor answered", () => {
    const single = albaran();
    const noted = reviewAlbaran(single, [{ code: "consensus_unavailable", severity: "info", path: "" }], toReviewed(single), FINALIZE_CTX);
    expect(noted.issues).toEqual([{ code: "consensus_unavailable", severity: "info", path: "" }]);
  });
});

describe("Gemini adapter", () => {
  const endpoint: LlmEndpoint = { provider: "gemini", model: "some-model", apiKeyEnv: "GEMINI_API_KEY", timeoutMs: 5000, reasoningEffort: "minimal" };
  const request: StructuredRequest = {
    system: "System text",
    content: [
      { type: "text", text: "Página 1" },
      { type: "image", mediaType: "image/png", data: Buffer.from([1, 2, 3]) },
    ],
    jsonSchema: zodToJsonSchema(albaranExtractionSchema),
    maxOutputTokens: 4000,
  };
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const completed = {
    status: "completed",
    model: "some-model-001",
    steps: [{ type: "thought" }, { type: "model_output", content: [{ type: "text", text: '{"ok":' }, { type: "text", text: "true}" }] }],
    usage: { total_input_tokens: 1300, total_output_tokens: 30, total_thought_tokens: 60 },
  };

  function provider(replies: (Response | Error)[]) {
    const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
    const waits: number[] = [];
    const fetcher = (async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) });
      const reply = replies.shift();
      if (!reply) throw new Error("No more canned replies");
      if (reply instanceof Error) throw reply;
      return reply;
    }) as typeof fetch;
    return {
      calls,
      waits,
      gemini: new GeminiProvider(endpoint, "secret-key", fetcher, async (ms) => {
        waits.push(ms);
      }),
    };
  }

  it("sends images inline, asks for JSON that follows the schema and does not have the request stored", async () => {
    const { gemini, calls } = provider([answer(completed)]);
    const response = await gemini.generateStructured(request);

    const [call] = calls;
    expect(call.url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect(call.headers["x-goog-api-key"]).toBe("secret-key");
    // The key travels in a header only.
    expect(call.url).not.toContain("secret-key");
    expect(JSON.stringify(call.body)).not.toContain("secret-key");
    expect(call.body).toMatchObject({
      model: "some-model",
      store: false,
      system_instruction: "System text",
      input: [
        { type: "text", text: "Página 1" },
        { type: "image", data: "AQID", mime_type: "image/png" },
      ],
      // The models have no "minimal" level; the lowest one is used.
      generation_config: { max_output_tokens: 4000, thinking_level: "low" },
    });
    const format = call.body.response_format as { type: string; mime_type: string; schema: unknown };
    expect(format).toMatchObject({ type: "text", mime_type: "application/json" });
    const keywords = collectKeywords(format.schema);
    for (const unsupported of ["pattern", "minLength", "$schema"]) expect(keywords.has(unsupported)).toBe(false);

    expect(response).toMatchObject({
      text: '{"ok":true}',
      servedModel: "some-model-001",
      stopReason: "end",
      // Thinking is billed as output.
      usage: { inputTokens: 1300, outputTokens: 90 },
    });
  });

  it("reports an answer cut short and a refusal as what they are", async () => {
    const cut = provider([answer({ status: "incomplete", usage: { total_input_tokens: 10, total_thought_tokens: 20 } })]);
    expect(await cut.gemini.generateStructured(request)).toMatchObject({ stopReason: "max_tokens", text: "", usage: { outputTokens: 20 } });

    const blocked = provider([answer({ status: "failed", error: { code: "safety", message: "blocked" } })]);
    expect((await blocked.gemini.generateStructured(request)).stopReason).toBe("refusal");
  });

  it("retries what can pass and gives up at once on what cannot", async () => {
    const flaky = provider([answer({ error: { code: "rate_limit_exceeded" } }, 429), answer({ error: { code: "service_unavailable" } }, 503), answer(completed)]);
    expect((await flaky.gemini.generateStructured(request)).stopReason).toBe("end");
    expect(flaky.calls).toHaveLength(3);
    expect(flaky.waits).toEqual([1000, 4000]);

    const down = provider([answer({}, 503), answer({}, 503), answer({}, 503)]);
    await expect(down.gemini.generateStructured(request)).rejects.toMatchObject({ kind: "server", retryable: true });
    expect(down.calls).toHaveLength(3);

    // A rejected key comes back as HTTP 400 with a list, which must still read as a key problem.
    const badKey = provider([answer([{ error: { code: 400, status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } }], 400)]);
    await expect(badKey.gemini.generateStructured(request)).rejects.toMatchObject({ kind: "auth", retryable: false });
    expect(badKey.calls).toHaveLength(1);

    const badModel = provider([answer({ error: { code: "not_found", message: "Model 'x' not found." } }, 404)]);
    const failure = await badModel.gemini.generateStructured(request).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ProviderError);
    expect(failure).toMatchObject({ kind: "bad_request", status: 404 });

    const offline = provider([new TypeError("fetch failed"), new TypeError("fetch failed"), new TypeError("fetch failed")]);
    await expect(offline.gemini.generateStructured(request)).rejects.toMatchObject({ kind: "network" });
    const slow = provider([Object.assign(new Error("timed out"), { name: "TimeoutError" }), answer(completed)]);
    expect((await slow.gemini.generateStructured(request)).stopReason).toBe("end");
  });

  it("shares the request size limit between the pages", () => {
    const { gemini } = provider([]);
    const whole = gemini.capabilities.maxRequestImageBytes!;
    expect(imageByteBudget(gemini.capabilities, 1)).toBe(gemini.capabilities.maxImageBytes);
    expect(imageByteBudget(gemini.capabilities, 10)).toBe(Math.floor(whole / 10));
    expect(imageByteBudget({ ...gemini.capabilities, maxRequestImageBytes: undefined }, 10)).toBe(gemini.capabilities.maxImageBytes);
  });
});
