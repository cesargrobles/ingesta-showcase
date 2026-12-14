"use client";

import { useRef, useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon, MinusIcon, PlusIcon, RotateCwIcon, ScanIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { es } from "@/i18n/es";
import type { ReviewPage } from "@/lib/review/queries";
import { cn } from "@/lib/utils";

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;

/**
 * The original document, one page at a time: page navigation, zoom, a quarter
 * turn for pages the automatic rotation got wrong, and drag to move around a
 * zoomed page. Images come from the authenticated page endpoint.
 */
export function PageViewer({
  documentId,
  pages,
  pageNumber,
  onPageChange,
  children,
}: {
  documentId: string;
  pages: ReviewPage[];
  /** Number of the page shown, as stored (a part of a split file keeps the numbers of the original file). */
  pageNumber: number | null;
  onPageChange: (pageNumber: number) => void;
  /** Shown under the image: where the selected field was read. */
  children?: React.ReactNode;
}) {
  const t = es.review.viewer;
  const [zoom, setZoom] = useState(1);
  /** Extra quarter turns chosen by the reviewer, per page. Only changes the view. */
  const [turns, setTurns] = useState<Record<number, number>>({});
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  const index = Math.max(
    0,
    pages.findIndex((page) => page.number === pageNumber),
  );
  const page = pages[index];

  if (!page) {
    return (
      <section aria-label={t.label} className="flex min-h-0 min-w-0 flex-1 flex-col bg-muted/40">
        <p className="p-6 text-sm text-muted-foreground">{t.noPages}</p>
        {children}
      </section>
    );
  }

  const turn = (turns[page.number] ?? 0) % 4;
  const sideways = turn % 2 === 1;
  const src = `/api/documents/${documentId}/pages/${page.number}${attempt ? `?r=${attempt}` : ""}`;
  const go = (offset: number) => {
    const target = pages[index + offset];
    if (target) onPageChange(target.number);
  };
  const changeZoom = (next: number) => setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(next * 100) / 100)));

  return (
    <section aria-label={t.label} className="flex min-h-0 min-w-0 flex-1 flex-col bg-muted/40">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b bg-card px-2">
        <Button type="button" variant="ghost" size="icon-xs" aria-label={t.previous} title={t.previous} disabled={index === 0} onClick={() => go(-1)}>
          <ChevronLeftIcon aria-hidden />
        </Button>
        <span className="px-1 text-sm whitespace-nowrap" aria-live="polite">
          {t.page(index + 1, pages.length)}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t.next}
          title={t.next}
          disabled={index === pages.length - 1}
          onClick={() => go(1)}
        >
          <ChevronRightIcon aria-hidden />
        </Button>
        {page.blank && <span className="ml-2 truncate text-xs text-muted-foreground">{t.blank}</span>}
        {page.rotationUncertain && !page.blank && <span className="ml-2 truncate text-xs text-caution-ink">{t.rotationUncertain}</span>}

        <div className="ml-auto flex items-center gap-1">
          <Button type="button" variant="ghost" size="icon-xs" aria-label={t.zoomOut} title={t.zoomOut} disabled={zoom <= MIN_ZOOM} onClick={() => changeZoom(zoom - ZOOM_STEP)}>
            <MinusIcon aria-hidden />
          </Button>
          <span className="w-12 text-center text-xs text-muted-foreground">{Math.round(zoom * 100)} %</span>
          <Button type="button" variant="ghost" size="icon-xs" aria-label={t.zoomIn} title={t.zoomIn} disabled={zoom >= MAX_ZOOM} onClick={() => changeZoom(zoom + ZOOM_STEP)}>
            <PlusIcon aria-hidden />
          </Button>
          <Button type="button" variant="ghost" size="icon-xs" aria-label={t.fit} title={t.fit} disabled={zoom === 1} onClick={() => setZoom(1)}>
            <ScanIcon aria-hidden />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t.rotate}
            title={t.rotate}
            onClick={() => setTurns((current) => ({ ...current, [page.number]: ((current[page.number] ?? 0) + 1) % 4 }))}
          >
            <RotateCwIcon aria-hidden />
          </Button>
        </div>
      </div>

      <div
        ref={scroller}
        className={cn("min-h-0 flex-1 overflow-auto p-3", zoom > 1 && "cursor-grab active:cursor-grabbing")}
        onPointerDown={(event) => {
          if (event.button !== 0 || zoom <= 1 || !scroller.current) return;
          drag.current = { x: event.clientX, y: event.clientY, left: scroller.current.scrollLeft, top: scroller.current.scrollTop };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (!drag.current || !scroller.current) return;
          scroller.current.scrollLeft = drag.current.left - (event.clientX - drag.current.x);
          scroller.current.scrollTop = drag.current.top - (event.clientY - drag.current.y);
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        {/* The frame has the shape of the page as shown; the image is turned inside it. */}
        <div
          className="relative mx-auto bg-white ring-1 ring-border"
          style={{
            width: `${zoom * 100}%`,
            aspectRatio: sideways ? `${page.heightPx} / ${page.widthPx}` : `${page.widthPx} / ${page.heightPx}`,
          }}
        >
          {failed === src ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
              <p>{t.loadFailed}</p>
              <Button type="button" variant="outline" size="sm" onClick={() => setAttempt((value) => value + 1)}>
                {es.common.retry}
              </Button>
            </div>
          ) : (
            // Served through an authenticated redirect to a short-lived signed URL, so next/image cannot be used.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={src}
              // The image can finish loading before the page is live, when no event handler is listening yet.
              ref={(node) => {
                if (!node?.complete) return;
                if (node.naturalWidth > 0) setLoaded(src);
                else setFailed(src);
              }}
              src={src}
              alt={t.imageAlt(index + 1)}
              draggable={false}
              onLoad={() => setLoaded(src)}
              onError={() => setFailed(src)}
              className={cn(
                "absolute top-1/2 left-1/2 max-w-none select-none transition-opacity",
                loaded === src ? "opacity-100" : "opacity-0",
              )}
              style={{
                width: sideways ? `${(page.widthPx / page.heightPx) * 100}%` : "100%",
                transform: `translate(-50%, -50%) rotate(${turn * 90}deg)`,
              }}
            />
          )}
          {loaded !== src && failed !== src && <div aria-hidden className="absolute inset-0 animate-pulse bg-muted motion-reduce:animate-none" />}
        </div>
      </div>

      {children}
    </section>
  );
}
