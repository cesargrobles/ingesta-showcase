"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon, MinusIcon, PlusIcon, RotateCwIcon, ScanIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { es } from "@/i18n/es";
import type { ReviewPage } from "@/lib/review/queries";
import type { Box } from "@/lib/source/locate";
import { cn } from "@/lib/utils";

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;
/** Pointer travel (px) after which a press on the page is a drag, not a click. */
const DRAG_THRESHOLD = 4;
/** Breathing room around a marked area, as a fraction of the page. */
const REGION_PADDING = 0.003;

/** A field whose source text has been found on the page being shown. */
export interface PageRegion {
  /** Field path, as the form knows it. */
  path: string;
  label: string;
  boxes: Box[];
}

const area = (region: PageRegion) => region.boxes.reduce((sum, box) => sum + box.w * box.h, 0);

/**
 * The original document, one page at a time: page navigation, zoom, a quarter
 * turn for pages the automatic rotation got wrong, and drag to move around a
 * zoomed page. Fields found on the page are marked on it: the selected one is
 * filled, the others show on hover, and clicking one selects its field.
 * Images come from the authenticated page endpoint.
 */
export function PageViewer({
  documentId,
  pages,
  pageNumber,
  onPageChange,
  regions = [],
  activeRegion = null,
  onRegionSelect,
  children,
}: {
  documentId: string;
  pages: ReviewPage[];
  /** Number of the page shown, as stored (a part of a split file keeps the numbers of the original file). */
  pageNumber: number | null;
  onPageChange: (pageNumber: number) => void;
  /** Fields located on the page shown. */
  regions?: PageRegion[];
  /** Path of the region to mark as selected. */
  activeRegion?: string | null;
  onRegionSelect?: (path: string) => void;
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
  const drag = useRef<{ x: number; y: number; left: number; top: number; moving: boolean } | null>(null);
  /** A drag ends with a click on whatever is under the pointer; that click must not select a field. */
  const justDragged = useRef(false);

  const index = Math.max(
    0,
    pages.findIndex((page) => page.number === pageNumber),
  );
  const page = pages[index];

  const turnOfPage = page ? (turns[page.number] ?? 0) % 4 : 0;
  // Bring the selected field's place on the page into view: it may be off screen when zoomed in.
  useEffect(() => {
    const view = scroller.current;
    const marks = view ? [...view.querySelectorAll<HTMLElement>("[data-active-region]")] : [];
    if (!view || marks.length === 0) return;
    const frame = view.getBoundingClientRect();
    const rects = marks.map((mark) => mark.getBoundingClientRect());
    const left = Math.min(...rects.map((rect) => rect.left));
    const right = Math.max(...rects.map((rect) => rect.right));
    const top = Math.min(...rects.map((rect) => rect.top));
    const bottom = Math.max(...rects.map((rect) => rect.bottom));
    if (left >= frame.left && right <= frame.right && top >= frame.top && bottom <= frame.bottom) return;
    // Centre it; when it is wider or taller than the view, show where it starts.
    const margin = 16;
    const dx = right - left > frame.width ? left - frame.left - margin : (left + right) / 2 - (frame.left + frame.right) / 2;
    const dy = bottom - top > frame.height ? top - frame.top - margin : (top + bottom) / 2 - (frame.top + frame.bottom) / 2;
    view.scrollTo({ left: view.scrollLeft + dx, top: view.scrollTop + dy, behavior: "smooth" });
  }, [activeRegion, page?.number, zoom, turnOfPage, loaded]);

  if (!page) {
    return (
      <section aria-label={t.label} className="flex min-h-0 min-w-0 flex-1 flex-col bg-muted/40">
        <p className="p-6 text-sm text-muted-foreground">{t.noPages}</p>
        {children}
      </section>
    );
  }

  const turn = turnOfPage;
  const sideways = turn % 2 === 1;
  const src = `/api/documents/${documentId}/pages/${page.number}${attempt ? `?r=${attempt}` : ""}`;
  const go = (offset: number) => {
    const target = pages[index + offset];
    if (target) onPageChange(target.number);
  };
  const changeZoom = (step: number) => setZoom((current) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round((current + step) * 100) / 100)));
  // Larger areas first, so a small one inside a large one stays on top and can be clicked.
  const ordered = [...regions].sort((a, b) => area(b) - area(a));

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
          <Button type="button" variant="ghost" size="icon-xs" aria-label={t.zoomOut} title={t.zoomOut} disabled={zoom <= MIN_ZOOM} onClick={() => changeZoom(-ZOOM_STEP)}>
            <MinusIcon aria-hidden />
          </Button>
          <span className="w-12 text-center text-xs text-muted-foreground">{Math.round(zoom * 100)} %</span>
          <Button type="button" variant="ghost" size="icon-xs" aria-label={t.zoomIn} title={t.zoomIn} disabled={zoom >= MAX_ZOOM} onClick={() => changeZoom(ZOOM_STEP)}>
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
          justDragged.current = false;
          if (event.button !== 0 || zoom <= 1 || !scroller.current) return;
          drag.current = { x: event.clientX, y: event.clientY, left: scroller.current.scrollLeft, top: scroller.current.scrollTop, moving: false };
        }}
        onPointerMove={(event) => {
          const current = drag.current;
          if (!current || !scroller.current) return;
          const dx = event.clientX - current.x;
          const dy = event.clientY - current.y;
          if (!current.moving) {
            if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
            current.moving = true;
            event.currentTarget.setPointerCapture(event.pointerId);
          }
          scroller.current.scrollLeft = current.left - dx;
          scroller.current.scrollTop = current.top - dy;
        }}
        onPointerUp={() => {
          justDragged.current = drag.current?.moving ?? false;
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onClickCapture={(event) => {
          if (!justDragged.current) return;
          justDragged.current = false;
          event.stopPropagation();
          event.preventDefault();
        }}
      >
        {/* The frame has the shape of the page as shown; the sheet inside it carries the image and the marks, and turns as one. */}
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
            <div
              className="absolute top-1/2 left-1/2"
              style={{
                width: sideways ? `${(page.widthPx / page.heightPx) * 100}%` : "100%",
                aspectRatio: `${page.widthPx} / ${page.heightPx}`,
                transform: `translate(-50%, -50%) rotate(${turn * 90}deg)`,
              }}
            >
              {/* Served through an authenticated redirect to a short-lived signed URL, so next/image cannot be used. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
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
                className={cn("block size-full max-w-none select-none transition-opacity", loaded === src ? "opacity-100" : "opacity-0")}
              />
              {loaded === src && ordered.length > 0 && (
                <div role="group" aria-label={t.regions}>
                  {ordered.flatMap((region) => {
                    const active = region.path === activeRegion;
                    return region.boxes.map((box, boxIndex) => (
                      <button
                        key={`${region.path}-${boxIndex}`}
                        data-active-region={active ? "" : undefined}
                        type="button"
                        // Reached through the form; the marks are a pointer shortcut, not extra tab stops.
                        tabIndex={-1}
                        aria-label={region.label}
                        aria-pressed={active}
                        title={region.label}
                        onClick={() => onRegionSelect?.(region.path)}
                        className={cn(
                          "absolute cursor-pointer rounded-[2px] outline-none",
                          active ? "bg-run/20 ring-2 ring-run" : "hover:bg-run/10 hover:ring-1 hover:ring-run/70",
                        )}
                        style={{
                          left: `${Math.max(0, box.x - REGION_PADDING) * 100}%`,
                          top: `${Math.max(0, box.y - REGION_PADDING) * 100}%`,
                          width: `${(box.w + REGION_PADDING * 2) * 100}%`,
                          height: `${(box.h + REGION_PADDING * 2) * 100}%`,
                        }}
                      />
                    ));
                  })}
                </div>
              )}
            </div>
          )}
          {loaded !== src && failed !== src && <div aria-hidden className="absolute inset-0 animate-pulse bg-muted motion-reduce:animate-none" />}
        </div>
      </div>

      {children}
    </section>
  );
}
