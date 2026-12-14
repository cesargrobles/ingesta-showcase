"use client";

import { useCallback, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileTextIcon, UploadIcon, XIcon } from "lucide-react";
import { Lamp } from "@/components/documents/status-lamp";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { es } from "@/i18n/es";
import { DOC_TYPES, type DocType } from "@/lib/domain/document";
import { checkDuplicates, prepareUploads, registerUploads, type ExistingCopy, type PreparedUpload } from "@/lib/documents/actions";
import type { ExtractorOption } from "@/lib/documents/queries";
import type { Tone } from "@/lib/documents/status-groups";
import { formatDate, formatFileSize } from "@/lib/format";
import { detectFileType, FILE_TYPE_MIME, type FileType } from "@/lib/preprocess/file-type";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const ORIGINALS_BUCKET = "originals";
/** Formats the storage bucket accepts. */
const ACCEPTED: readonly FileType[] = ["pdf", "jpeg", "png", "tiff", "heic"];
const ACCEPT_ATTRIBUTE = ".pdf,.jpg,.jpeg,.png,.tif,.tiff,.heic,application/pdf,image/jpeg,image/png,image/tiff,image/heic";
const PARALLEL_UPLOADS = 3;

type ItemState = "checking" | "ready" | "rejected" | "uploading" | "uploaded" | "failed";
type Rejection = keyof typeof es.upload.rejected;

interface Item {
  key: string;
  file: File;
  state: ItemState;
  fileType: FileType | null;
  hash: string | null;
  rejection?: Rejection;
  /** Earlier uploads with the same content. */
  copies: ExistingCopy[];
  upload?: PreparedUpload;
}

const STATE_TONE: Record<ItemState, Tone> = {
  checking: "idle",
  ready: "run",
  rejected: "stop",
  uploading: "run",
  uploaded: "go",
  failed: "stop",
};

const SELECT =
  "h-8 w-full rounded-md border border-input bg-card px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30";
const LABEL = "mb-1 block text-sm";
const TH = "border-b px-3 py-2 text-left text-xs font-medium text-muted-foreground";
const TD = "border-b px-3 py-2 align-top";

async function sha256Hex(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Type from the file's first bytes, never from its name. */
async function inspect(file: File): Promise<Pick<Item, "state" | "fileType" | "hash" | "rejection">> {
  if (file.size === 0) return { state: "rejected", fileType: null, hash: null, rejection: "empty" };
  const fileType = detectFileType(new Uint8Array(await file.slice(0, 2048).arrayBuffer()));
  if (!fileType || !ACCEPTED.includes(fileType)) return { state: "rejected", fileType, hash: null, rejection: "unknownType" };
  if (file.size > MAX_FILE_BYTES) return { state: "rejected", fileType, hash: null, rejection: "tooLarge" };
  return { state: "ready", fileType, hash: await sha256Hex(file) };
}

export function Uploader({ extractors, defaultExtractorId }: { extractors: ExtractorOption[]; defaultExtractorId: string | null }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const ids = useId();
  const [items, setItems] = useState<Item[]>([]);
  const [dragging, setDragging] = useState(false);
  const [docType, setDocType] = useState<DocType | "">("");
  const [extractor, setExtractor] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, startSubmit] = useTransition();

  const patch = useCallback((key: string, changes: Partial<Item>) => {
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...changes } : item)));
  }, []);

  const addFiles = useCallback(
    (files: FileList | File[]) => {
      const added: Item[] = Array.from(files).map((file) => ({
        key: crypto.randomUUID(),
        file,
        state: "checking",
        fileType: null,
        hash: null,
        copies: [],
      }));
      if (added.length === 0) return;
      setError(null);
      setItems((current) => [...current, ...added]);

      void (async () => {
        const hashes: string[] = [];
        for (const item of added) {
          const result = await inspect(item.file).catch(() => ({ state: "rejected" as const, fileType: null, hash: null, rejection: "unknownType" as const }));
          patch(item.key, result);
          if (result.hash) hashes.push(result.hash);
        }
        if (hashes.length === 0) return;
        const copies = await checkDuplicates(hashes).catch(() => ({}) as Record<string, ExistingCopy[]>);
        setItems((current) => current.map((item) => (item.hash && copies[item.hash] ? { ...item, copies: copies[item.hash] } : item)));
      })();
    },
    [patch],
  );

  const pending = items.filter((item) => item.state === "ready" || item.state === "failed" || item.state === "uploaded");
  const checking = items.some((item) => item.state === "checking");
  const noExtractor = extractors.length === 0;
  const defaultLabel = extractors.find((option) => option.id === defaultExtractorId)?.label;

  const submit = () => {
    startSubmit(async () => {
      setError(null);
      const toUpload = items.filter((item) => item.state === "ready" || item.state === "failed");
      const done = new Map<string, PreparedUpload>(
        items.filter((item) => item.state === "uploaded" && item.upload).map((item) => [item.key, item.upload!]),
      );

      if (toUpload.length > 0) {
        const prepared = await prepareUploads(toUpload.map((item) => ({ name: item.file.name, sizeBytes: item.file.size, fileType: item.fileType as never })));
        if (!prepared.ok) {
          setError(prepared.error);
          return;
        }
        const storage = createClient().storage.from(ORIGINALS_BUCKET);
        const queue = toUpload.map((item, index) => ({ item, upload: prepared.uploads[index] }));
        await Promise.all(
          Array.from({ length: Math.min(PARALLEL_UPLOADS, queue.length) }, async () => {
            for (let next = queue.shift(); next; next = queue.shift()) {
              const { item, upload } = next;
              patch(item.key, { state: "uploading" });
              const { error: uploadError } = await storage.uploadToSignedUrl(upload.storagePath, upload.token, item.file, {
                contentType: FILE_TYPE_MIME[item.fileType as FileType],
              });
              if (uploadError) {
                patch(item.key, { state: "failed" });
              } else {
                patch(item.key, { state: "uploaded", upload });
                done.set(item.key, upload);
              }
            }
          }),
        );
        const failures = toUpload.length - toUpload.filter((item) => done.has(item.key)).length;
        if (failures > 0) {
          setError(es.upload.errors.someFailed(failures));
          return;
        }
      }

      const files = items
        .filter((item) => done.has(item.key))
        .map((item) => ({
          id: done.get(item.key)!.id,
          name: item.file.name,
          storagePath: done.get(item.key)!.storagePath,
          sizeBytes: item.file.size,
          fileHash: item.hash!,
          fileType: item.fileType as never,
        }));
      if (files.length === 0) return;
      const registered = await registerUploads({ label, docType: docType || null, extractor: extractor || null, files });
      if (!registered.ok) {
        setError(registered.error);
        return;
      }
      router.push(`/carga?lote=${registered.batchId}`);
    });
  };

  const seen = new Set<string>();
  const { drop, files: text, options } = es.upload;

  return (
    <div className="space-y-6">
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          addFiles(event.dataTransfer.files);
        }}
        className={cn(
          "flex flex-col items-center gap-3 rounded-md border-2 border-dashed bg-card px-6 py-10 text-center transition-colors",
          dragging ? "border-primary bg-accent" : "border-input",
        )}
      >
        <UploadIcon aria-hidden className="size-6 text-muted-foreground" />
        <p className="text-base font-medium">{dragging ? drop.active : drop.title}</p>
        <Button type="button" variant="outline" onClick={() => inputRef.current?.click()} disabled={submitting}>
          {drop.browse}
        </Button>
        <p className="text-xs text-muted-foreground">{drop.hint}</p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPT_ATTRIBUTE}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => {
            if (event.currentTarget.files) addFiles(event.currentTarget.files);
            event.currentTarget.value = "";
          }}
        />
      </div>

      {items.length > 0 && (
        <section aria-label={text.label} className="border bg-card">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                <th scope="col" className={TH}>{text.name}</th>
                <th scope="col" className={TH}>{text.type}</th>
                <th scope="col" className={cn(TH, "text-right")}>{text.size}</th>
                <th scope="col" className={TH}>{text.state}</th>
                <th scope="col" className={TH}>
                  <span className="sr-only">{es.common.remove}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const repeated = item.hash !== null && seen.has(item.hash);
                if (item.hash) seen.add(item.hash);
                return (
                  <tr key={item.key}>
                    <td className={cn(TD, "max-w-md")}>
                      <span className="flex items-center gap-2">
                        <FileTextIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                        <span className="truncate" title={item.file.name}>{item.file.name}</span>
                      </span>
                    </td>
                    <td className={TD}>{item.fileType ? es.fileType[item.fileType] : es.common.noValue}</td>
                    <td className={cn(TD, "text-right whitespace-nowrap")}>{formatFileSize(item.file.size)}</td>
                    <td className={TD}>
                      <span className="inline-flex items-center gap-2">
                        <Lamp tone={STATE_TONE[item.state]} hollow={item.state === "ready"} working={item.state === "uploading" || item.state === "checking"} />
                        {item.state === "rejected" && item.rejection ? es.upload.rejected[item.rejection] : es.upload.fileState[item.state as Exclude<ItemState, "rejected">]}
                      </span>
                      {item.state !== "rejected" && item.copies.length > 0 && (
                        <p className="mt-1 max-w-md text-xs text-caution-ink">
                          {es.upload.duplicateOf(item.copies[0].filename, formatDate(item.copies[0].createdAt))}
                        </p>
                      )}
                      {repeated && <p className="mt-1 text-xs text-caution-ink">{es.upload.duplicateInSelection}</p>}
                    </td>
                    <td className={cn(TD, "w-10 text-right")}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={text.remove(item.file.name)}
                        disabled={submitting || item.state === "uploaded"}
                        onClick={() => setItems((current) => current.filter((other) => other.key !== item.key))}
                      >
                        <XIcon aria-hidden />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="px-3 py-2 text-xs text-muted-foreground">{text.pageCountNote}</p>
        </section>
      )}

      <div className="grid max-w-4xl gap-4 sm:grid-cols-3">
        <div>
          <label htmlFor={`${ids}-type`} className={LABEL}>{options.docType}</label>
          <select id={`${ids}-type`} value={docType} onChange={(event) => setDocType(event.target.value as DocType | "")} className={SELECT} disabled={submitting}>
            <option value="">{options.autoDetect}</option>
            {DOC_TYPES.map((type) => (
              <option key={type} value={type}>{es.docType[type]}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${ids}-extractor`} className={LABEL}>{options.extractor}</label>
          <select id={`${ids}-extractor`} value={extractor} onChange={(event) => setExtractor(event.target.value)} className={SELECT} disabled={submitting || noExtractor}>
            {defaultLabel && <option value="">{options.defaultExtractor(defaultLabel)}</option>}
            {extractors
              .filter((option) => option.id !== defaultExtractorId)
              .map((option) => (
                <option key={option.id} value={option.id}>{option.label}</option>
              ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${ids}-label`} className={LABEL}>{options.label}</label>
          <Input id={`${ids}-label`} value={label} maxLength={120} onChange={(event) => setLabel(event.target.value)} placeholder={options.labelPlaceholder} className="h-8 bg-card" disabled={submitting} />
        </div>
      </div>

      {noExtractor && <p role="alert" className="max-w-prose rounded-md bg-caution-soft px-3 py-2 text-sm text-caution-ink">{es.upload.noExtractor}</p>}
      {error && <p role="alert" className="max-w-prose rounded-md bg-stop-soft px-3 py-2 text-sm text-stop-ink">{error}</p>}

      <div className="flex items-center gap-3">
        <Button type="button" size="lg" onClick={submit} disabled={submitting || checking || noExtractor || pending.length === 0}>
          {submitting ? es.upload.submitting : es.upload.submit(pending.length)}
        </Button>
        {items.length > 0 && !submitting && (
          <Button type="button" variant="ghost" onClick={() => setItems([])}>{text.removeAll}</Button>
        )}
      </div>
    </div>
  );
}
