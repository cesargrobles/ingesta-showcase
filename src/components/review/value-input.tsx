"use client";

import { createContext, useContext, useState } from "react";
import { es } from "@/i18n/es";
import type { AlbaranExtraction } from "@/lib/extraction/schema/albaran";
import { parseDateInput, parseDecimalInput } from "@/lib/format";
import type { ReviewConsensus } from "@/lib/review/queries";
import type { ReviewEdit } from "@/lib/review/reviewed";
import type { ReviewState } from "@/lib/review/state";
import type { ConfidenceThresholds } from "@/components/documents/status-lamp";
import { cn } from "@/lib/utils";
import { displayValue, type ValueKind } from "./fields";

/** What every control of the review form needs to know. */
export interface ReviewFormContextValue {
  state: ReviewState;
  original: AlbaranExtraction;
  /** Paths edited by a person, for quick lookup. */
  edited: ReadonlySet<string>;
  /** What a second extractor read, when two read the document. */
  consensus: ReviewConsensus | null;
  editable: boolean;
  thresholds: ConfidenceThresholds;
  onlyToCheck: boolean;
  /** The path whose source is shown next to the document. */
  activePath: string | null;
  setActivePath: (path: string) => void;
  /** Applies an edit; false when the value was refused. */
  commit: (edit: ReviewEdit) => boolean;
}

export const ReviewFormContext = createContext<ReviewFormContextValue | null>(null);

export function useReviewForm(): ReviewFormContextValue {
  const value = useContext(ReviewFormContext);
  if (!value) throw new Error("useReviewForm must be used inside the review form");
  return value;
}

type Parsed = { ok: true; value: string | string[] | null } | { ok: false; error: string };

/** Reads what a person typed into the stored form of the value. */
function parseTyped(kind: ValueKind, text: string): Parsed {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: true, value: null };
  switch (kind) {
    case "date": {
      const date = parseDateInput(trimmed);
      return date ? { ok: true, value: date } : { ok: false, error: es.review.form.invalidDate };
    }
    case "decimal":
    case "money": {
      const number = parseDecimalInput(trimmed);
      return number ? { ok: true, value: number } : { ok: false, error: es.review.form.invalidNumber };
    }
    case "currency": {
      const code = trimmed.toUpperCase();
      return /^[A-Z]{3}$/.test(code) ? { ok: true, value: code } : { ok: false, error: es.review.form.invalidCurrency };
    }
    case "list":
      return {
        ok: true,
        value: trimmed
          .split(/[,;\n]/)
          .map((item) => item.trim())
          .filter(Boolean),
      };
    default:
      return { ok: true, value: trimmed };
  }
}

const NUMERIC: ReadonlySet<ValueKind> = new Set(["decimal", "money"]);

/**
 * A text control for one extracted value. It shows the stored value in
 * Spanish format, keeps what the person is typing to itself, and saves on
 * leaving the field (or Enter). Escape puts the stored value back.
 */
export function ValueInput({
  id,
  path,
  kind,
  value,
  label,
  compact = false,
  className,
  describedBy,
}: {
  id: string;
  path: string;
  kind: ValueKind;
  value: unknown;
  /** Accessible name when no visible label points at the control (table cells). */
  label?: string;
  /** Table-cell look: no border of its own, and errors as a tooltip instead of a line of text. */
  compact?: boolean;
  className?: string;
  describedBy?: string;
}) {
  const { editable, commit, setActivePath } = useReviewForm();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    if (draft === null) return;
    const parsed = parseTyped(kind, draft);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    if (commit({ op: "set", path, value: parsed.value })) {
      setDraft(null);
      setError(null);
    }
  };

  return (
    <>
      <input
        id={id}
        type="text"
        inputMode={NUMERIC.has(kind) ? "decimal" : undefined}
        autoComplete="off"
        spellCheck={false}
        value={draft ?? displayValue(kind, value)}
        readOnly={!editable}
        aria-label={label}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        title={compact && error ? error : undefined}
        // In a table an empty cell already reads as "not there".
        placeholder={compact ? undefined : es.review.form.absent}
        onFocus={() => setActivePath(path)}
        onChange={(event) => {
          setDraft(event.target.value);
          setError(null);
        }}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            save();
          } else if (event.key === "Escape" && draft !== null) {
            event.preventDefault();
            setDraft(null);
            setError(null);
          }
        }}
        className={cn(
          "h-7 w-full min-w-0 bg-transparent px-1.5 text-sm outline-none placeholder:font-sans placeholder:text-muted-foreground/70",
          compact
            ? "text-[0.8125rem] focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            : "rounded-sm border border-transparent hover:border-input focus-visible:border-ring focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring/30",
          !editable && "cursor-default hover:border-transparent",
          (kind === "taxId" || kind === "date" || NUMERIC.has(kind)) && "font-mono",
          NUMERIC.has(kind) && compact && "text-right",
          error && "bg-stop-soft",
          className,
        )}
      />
      {error && !compact && (
        <p role="alert" className="px-1.5 pt-0.5 text-xs text-stop-ink">
          {error}
        </p>
      )}
    </>
  );
}

/** A choice among fixed values. Saves on change. */
export function ValueSelect({
  id,
  path,
  value,
  options,
  emptyLabel,
  label,
  compact = false,
  className,
}: {
  id: string;
  path: string;
  value: string | null;
  options: readonly { value: string; label: string }[];
  /** Label of the "no value" choice; omit when a value is required. */
  emptyLabel?: string;
  label?: string;
  compact?: boolean;
  className?: string;
}) {
  const { editable, commit, setActivePath } = useReviewForm();
  return (
    <select
      id={id}
      value={value ?? ""}
      disabled={!editable}
      aria-label={label}
      onFocus={() => setActivePath(path)}
      onChange={(event) => commit({ op: "set", path, value: event.target.value || null })}
      className={cn(
        "h-7 w-full min-w-0 bg-transparent px-1 text-sm outline-none disabled:opacity-100",
        compact
          ? "text-[0.8125rem] focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          : "rounded-sm border border-transparent hover:border-input focus-visible:border-ring focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring/30",
        !editable && "appearance-none hover:border-transparent",
        value === null && "text-muted-foreground",
        className,
      )}
    >
      {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
