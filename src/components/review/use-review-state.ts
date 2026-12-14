"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { es } from "@/i18n/es";
import type { AlbaranExtraction } from "@/lib/extraction/schema/albaran";
import { saveReviewEdits } from "@/lib/review/actions";
import { EditError, applyEdit, editedPaths, removedLineCount, type ReviewEdit } from "@/lib/review/reviewed";
import type { ReviewState } from "@/lib/review/state";

export type SaveStatus = "saved" | "saving";

/**
 * The working copy on screen. An edit shows at once and is sent to the server
 * in the background, in order; the server's answer (with the issues
 * recomputed) then replaces the local copy. If the server refuses an edit,
 * the screen goes back to the last saved state.
 */
export function useReviewState({
  documentId,
  extractionId,
  original,
  initial,
}: {
  documentId: string;
  extractionId: string;
  original: AlbaranExtraction;
  initial: ReviewState;
}) {
  const [state, setState] = useState(initial);
  const [status, setStatus] = useState<SaveStatus>("saved");

  /** What the screen shows, readable from callbacks without waiting for a render. */
  const shown = useRef(initial);
  /** The last state the server confirmed. */
  const saved = useRef(initial);
  const outbox = useRef<ReviewEdit[]>([]);
  const flushing = useRef<Promise<boolean> | null>(null);

  const show = useCallback((next: ReviewState) => {
    shown.current = next;
    setState(next);
  }, []);

  const flush = useCallback((): Promise<boolean> => {
    if (flushing.current) return flushing.current;
    const run = (async () => {
      setStatus("saving");
      while (outbox.current.length > 0) {
        const edits = outbox.current.splice(0);
        let result: Awaited<ReturnType<typeof saveReviewEdits>>;
        try {
          result = await saveReviewEdits({ documentId, extractionId, edits });
        } catch {
          result = { ok: false, error: es.review.errors.saveFailed };
        }
        if (!result.ok) {
          // Back to what is stored; the message says why the edit was not kept.
          outbox.current = [];
          show(saved.current);
          setStatus("saved");
          toast.error(result.error);
          return false;
        }
        saved.current = result.state;
        // Newer edits are still waiting: keep showing them until their own answer arrives.
        if (outbox.current.length === 0) show(result.state);
      }
      setStatus("saved");
      return true;
    })();
    flushing.current = run;
    void run.finally(() => {
      flushing.current = null;
    });
    return run;
  }, [documentId, extractionId, show]);

  /** Applies an edit. Returns false when the value is not valid for the field. */
  const commit = useCallback(
    (edit: ReviewEdit): boolean => {
      let result: ReturnType<typeof applyEdit>;
      try {
        result = applyEdit(original, shown.current.reviewed, edit);
      } catch (error) {
        if (error instanceof EditError) {
          toast.error(es.review.errors.invalidValue);
          return false;
        }
        throw error;
      }
      if (!result.correction) return true;
      show({
        ...shown.current,
        reviewed: result.reviewed,
        edited: editedPaths(original, result.reviewed),
        removedLines: removedLineCount(original, result.reviewed),
      });
      outbox.current.push(edit);
      void flush();
      return true;
    },
    [original, show, flush],
  );

  /** Resolves when every edit made so far is stored; false if the last save failed. */
  const whenSaved = useCallback(async (): Promise<boolean> => {
    if (flushing.current) return flushing.current;
    return outbox.current.length === 0 ? true : flush();
  }, [flush]);

  /** Takes a newer state from the server (someone else's save), unless local edits are on their way. */
  const adopt = useCallback(
    (next: ReviewState) => {
      if (flushing.current || outbox.current.length > 0 || next.revision <= saved.current.revision) return;
      saved.current = next;
      show(next);
    },
    [show],
  );

  // Leaving the page with an edit still on its way would lose it silently.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (flushing.current || outbox.current.length > 0) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  return { state, status, commit, whenSaved, adopt };
}
