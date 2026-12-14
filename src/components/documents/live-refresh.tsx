"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";

/** Several rows usually change together; refresh once for the burst. */
const REFRESH_DELAY_MS = 600;
/** Safety net in case the live connection drops while documents are in progress. */
const POLL_INTERVAL_MS = 15_000;

/**
 * Keeps a server-rendered document list up to date: listens for changes to
 * documents (the browser may only read, under row level security) and
 * re-renders the page when something moves.
 */
export function LiveRefresh({ batchId, poll = false }: { batchId?: string; poll?: boolean }) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const supabase = createClient();
    const schedule = () => {
      if (timer.current) return;
      timer.current = setTimeout(() => {
        timer.current = null;
        router.refresh();
      }, REFRESH_DELAY_MS);
    };

    let cancelled = false;
    let channel: RealtimeChannel | null = null;
    void (async () => {
      // Row level security decides what a subscriber may see, so the channel
      // must join with the user's token. Right after the page loads the
      // session is still being read; joining before that is refused.
      await supabase.realtime.setAuth();
      if (cancelled) return;
      channel = supabase
        .channel(`documents:${batchId ?? "all"}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "documents", ...(batchId ? { filter: `batch_id=eq.${batchId}` } : {}) },
          schedule,
        )
        .subscribe();
    })();
    const interval = poll ? setInterval(schedule, POLL_INTERVAL_MS) : null;

    return () => {
      cancelled = true;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      if (interval) clearInterval(interval);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [router, batchId, poll]);

  return null;
}
