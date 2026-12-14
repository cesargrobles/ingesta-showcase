"use client";

import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { Lamp, confidenceTone } from "@/components/documents/status-lamp";
import { Button } from "@/components/ui/button";
import { es } from "@/i18n/es";
import type { ValidationIssue } from "@/lib/extraction/issues";
import { NORMALIZED_UNITS } from "@/lib/extraction/schema/albaran";
import { formatConfidence } from "@/lib/format";
import { LINE_CELLS, LINE_CELL_KIND, linePath, originalLineIndex, type LineCell, type ReviewedLine } from "@/lib/review/reviewed";
import { cn } from "@/lib/utils";
import { alternativeAt, fieldId, issueMessage, issuesAt } from "./fields";
import { useReviewForm, ValueInput, ValueSelect } from "./value-input";

const UNIT_OPTIONS = NORMALIZED_UNITS.map((unit) => ({ value: unit, label: es.unit[unit] }));

/** Width of each column in rem; the description takes what is left, and never less than this. */
const COLUMN_REM: Record<LineCell, number> = {
  supplierArticleCode: 5.75,
  description: 8,
  quantity: 3.75,
  unitAsWritten: 4.5,
  unit: 5,
  unitPrice: 4.25,
  discountPercent: 3.25,
  lineAmount: 4.75,
  serviceDate: 5.5,
};
const NUMBER_COLUMN_REM = 2.25;
const REMOVE_COLUMN_REM = 1.5;

const RIGHT_ALIGNED: ReadonlySet<LineCell> = new Set(["quantity", "unitPrice", "discountPercent", "lineAmount"]);
const TH = "overflow-hidden border-b px-1.5 py-1.5 text-xs font-medium text-ellipsis whitespace-nowrap text-muted-foreground";

const newLineKey = () => `n${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;

/** Whether a line needs a person's attention: an issue on it, or a low confidence nobody has corrected. */
export function lineNeedsCheck(
  line: ReviewedLine,
  issues: readonly ValidationIssue[],
  edited: ReadonlySet<string>,
  highConfidence: number,
): boolean {
  const prefix = linePath(line.key);
  if (issues.some((issue) => issue.path === prefix || issue.path.startsWith(`${prefix}.`))) return true;
  const touched = originalLineIndex(line.key) === null || LINE_CELLS.some((cell) => edited.has(linePath(line.key, cell)));
  return !touched && line.confidence < highConfidence;
}

function LineRow({ line, columns }: { line: ReviewedLine; columns: readonly LineCell[] }) {
  const { state, edited, editable, thresholds, activePath, setActivePath, commit, consensus } = useReviewForm();
  const path = linePath(line.key);
  const added = originalLineIndex(line.key) === null;
  const touched = added || LINE_CELLS.some((cell) => edited.has(linePath(line.key, cell)));
  const rowIssues = issuesAt(state.issues, path);
  const active = activePath === path || (activePath?.startsWith(`${path}.`) ?? false);
  const status = added
    ? es.review.lines.added
    : touched
      ? es.review.form.edited
      : es.review.form.confidence(formatConfidence(line.confidence));

  return (
    <tr className={cn("group", active && "bg-run-soft")}>
      <td className="border-b px-1.5 py-0 text-xs whitespace-nowrap text-muted-foreground" title={[status, ...rowIssues.map(issueMessage)].join(" ")}>
        <span className="inline-flex items-center gap-1.5">
          {touched ? <PencilIcon aria-hidden className="size-3 text-foreground" /> : <Lamp tone={confidenceTone(line.confidence, thresholds)} className="size-2" />}
          <span className="sr-only">{status}</span>
          {line.lineNumber}
        </span>
      </td>
      {columns.map((cell) => {
        const cellPath = linePath(line.key, cell);
        const issues = issuesAt(state.issues, cellPath);
        const severity = issues[0]?.severity;
        const label = es.review.validation.line(line.lineNumber, es.lineCell[cell]);
        // What the second extractor read goes in the tooltip; the strip under the page offers to use it.
        const hints = [...issues.map(issueMessage), alternativeAt(consensus, edited, cellPath)?.text].filter(Boolean);
        return (
          <td
            key={cell}
            title={hints.length > 0 ? hints.join(" ") : undefined}
            className={cn(
              "relative border-b border-l p-0",
              severity === "error" && "bg-stop-soft",
              severity === "warning" && "bg-caution-soft",
              // A corner mark, as in a spreadsheet, on cells a person has changed.
              edited.has(cellPath) &&
                "after:pointer-events-none after:absolute after:top-0 after:right-0 after:border-4 after:border-transparent after:border-t-foreground/70 after:border-r-foreground/70",
            )}
          >
            {cell === "unit" ? (
              <ValueSelect id={fieldId(cellPath)} path={cellPath} value={line.unit} options={UNIT_OPTIONS} emptyLabel={es.common.noValue} label={label} compact />
            ) : (
              <ValueInput id={fieldId(cellPath)} path={cellPath} kind={LINE_CELL_KIND[cell]} value={line[cell]} label={label} compact />
            )}
          </td>
        );
      })}
      <td className="border-b border-l p-0 text-center">
        {editable && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={es.review.lines.remove(line.lineNumber)}
            title={es.review.lines.remove(line.lineNumber)}
            className="text-muted-foreground opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100"
            onFocus={() => setActivePath(path)}
            onClick={() => commit({ op: "remove_line", key: line.key })}
          >
            <Trash2Icon aria-hidden />
          </Button>
        )}
      </td>
    </tr>
  );
}

/** The lines of the document as an editable table. */
export function LinesTable() {
  const { state, edited, editable, thresholds, onlyToCheck, commit } = useReviewForm();
  const { reviewed } = state;

  // The per-line date only matters for services; keep the table narrow otherwise.
  const showDate = reviewed.subtype.value === "S" || reviewed.lines.some((line) => line.serviceDate !== null);
  const columns = LINE_CELLS.filter((cell) => cell !== "serviceDate" || showDate);
  const lines = onlyToCheck ? reviewed.lines.filter((line) => lineNeedsCheck(line, state.issues, edited, thresholds.high)) : reviewed.lines;
  const minWidthRem = NUMBER_COLUMN_REM + REMOVE_COLUMN_REM + columns.reduce((total, cell) => total + COLUMN_REM[cell], 0);

  return (
    <div>
      {lines.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full table-fixed border-collapse" style={{ minWidth: `${minWidthRem}rem` }}>
            <colgroup>
              <col style={{ width: `${NUMBER_COLUMN_REM}rem` }} />
              {columns.map((cell) => (
                <col key={cell} style={cell === "description" ? undefined : { width: `${COLUMN_REM[cell]}rem` }} />
              ))}
              <col style={{ width: `${REMOVE_COLUMN_REM}rem` }} />
            </colgroup>
            <thead>
              <tr>
                <th scope="col" className={cn(TH, "text-left")}>
                  {es.review.lines.number}
                </th>
                {columns.map((cell) => (
                  <th key={cell} scope="col" title={es.lineCell[cell]} className={cn(TH, "border-l", RIGHT_ALIGNED.has(cell) ? "text-right" : "text-left")}>
                    {es.lineCellHeading[cell] ?? es.lineCell[cell]}
                  </th>
                ))}
                <th scope="col" className={cn(TH, "border-l")}>
                  <span className="sr-only">{es.common.remove}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <LineRow key={line.key} line={line} columns={columns} />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        !onlyToCheck && <p className="border-b px-3 py-2 text-sm text-muted-foreground">{es.review.lines.none}</p>
      )}

      {!onlyToCheck && (editable || state.removedLines > 0) && (
        <div className="flex flex-wrap items-center gap-3 border-b px-3 py-1.5">
          {editable && (
            <Button type="button" variant="outline" size="xs" onClick={() => commit({ op: "add_line", key: newLineKey(), afterKey: null })}>
              <PlusIcon aria-hidden />
              {es.review.lines.add}
            </Button>
          )}
          {state.removedLines > 0 && <span className="text-xs text-muted-foreground">{es.review.lines.removed(state.removedLines)}</span>}
        </div>
      )}
    </div>
  );
}
