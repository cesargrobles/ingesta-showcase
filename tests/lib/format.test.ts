import { describe, expect, it } from "vitest";
import { parseDocumentFilters } from "@/lib/documents/filters";
import { countGroup, STATUS_GROUPS, STATUS_GROUP_SLUGS, statusGroupFromSlug, STATUS_TONE } from "@/lib/documents/status-groups";
import { originalStoragePath } from "@/lib/documents/register";
import { DOCUMENT_STATUSES } from "@/lib/domain/document";
import {
  formatConfidence,
  formatDate,
  formatDateTime,
  formatFileSize,
  formatMoney,
  formatNumber,
  officeDayBounds,
  officePeriods,
} from "@/lib/format";

describe("Spanish formatting", () => {
  it("writes dates as dd/mm/aaaa", () => {
    expect(formatDate("2026-05-27")).toBe("27/05/2026");
    // An instant is shown in the office's time zone: 23:30 UTC is already the next day in Madrid.
    expect(formatDate("2026-07-31T23:30:00Z")).toBe("01/08/2026");
    expect(formatDateTime("2026-12-12T19:48:00Z")).toBe("12/12/2026 20:48");
    expect(formatDate(null)).toBe("");
    expect(formatDate("not a date")).toBe("");
  });

  it("writes numbers as 1.234,56 and money with its currency", () => {
    expect(formatNumber(1234.5)).toBe("1.234,50");
    expect(formatNumber("387.71")).toBe("387,71");
    expect(formatNumber(1234567, 0)).toBe("1.234.567");
    expect(formatNumber(null)).toBe("");
    expect(formatMoney(387.71, "EUR")).toBe("387,71 €");
    expect(formatMoney("0.1067", "USD", 4)).toBe("0,1067 $");
    expect(formatMoney(5, "CHF")).toBe("5,00 CHF");
    expect(formatConfidence(0.95)).toBe("0,95");
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(91_534)).toBe("89 kB");
    expect(formatFileSize(5 * 1024 * 1024)).toBe("5,0 MB");
  });

  it("finds the start of the day, week and month in the office's time zone", () => {
    // Saturday 12 December 2026, 19:48 UTC = 20:48 in Madrid (UTC+1 in winter).
    const winter = officePeriods(new Date("2026-12-12T19:48:00Z"));
    expect(winter.today.toISOString()).toBe("2026-12-11T23:00:00.000Z");
    expect(winter.week.toISOString()).toBe("2026-12-06T23:00:00.000Z"); // Monday 7 December
    expect(winter.month.toISOString()).toBe("2026-11-30T23:00:00.000Z");
    // In summer Madrid is UTC+2, and 23:30 UTC already belongs to the next day.
    const summer = officePeriods(new Date("2026-07-31T23:30:00Z"));
    expect(summer.today.toISOString()).toBe("2026-07-31T22:00:00.000Z");
    expect(summer.month.toISOString()).toBe("2026-07-31T22:00:00.000Z");

    const day = officeDayBounds("2026-07-15")!;
    expect([day.start.toISOString(), day.end.toISOString()]).toEqual(["2026-07-14T22:00:00.000Z", "2026-07-15T22:00:00.000Z"]);
    expect(officeDayBounds("15/07/2026")).toBeNull();
  });
});

describe("document list filters", () => {
  it("reads filters from the URL and ignores anything invalid", () => {
    expect(
      parseDocumentFilters({ estado: "por-revisar", tipo: "albaran", q: " suministros ", proveedor: "B22222228", desde: "2026-04-01", hasta: "2026-07-31", pagina: "3" }),
    ).toEqual({ group: "review", docType: "albaran", search: "suministros", supplier: "B22222228", from: "2026-04-01", to: "2026-07-31", page: 3 });

    expect(parseDocumentFilters({ estado: "nonsense", tipo: "x", desde: "1/4/2026", pagina: "-2", q: ["a", "b"] })).toEqual({
      group: undefined,
      docType: undefined,
      search: "a",
      supplier: undefined,
      from: undefined,
      to: undefined,
      page: 1,
    });
  });

  it("groups every status a user can see and gives each a signal", () => {
    const grouped = Object.values(STATUS_GROUPS).flat();
    expect(new Set(grouped).size).toBe(grouped.length);
    for (const status of DOCUMENT_STATUSES) expect(STATUS_TONE[status]).toBeTruthy();
    for (const [group, slug] of Object.entries(STATUS_GROUP_SLUGS)) expect(statusGroupFromSlug(slug)).toBe(group);
    expect(statusGroupFromSlug("desconocido")).toBeUndefined();
    expect(countGroup({ uploaded: 2, extracting: 3, extracted: 5 }, "working")).toBe(5);
    expect(countGroup({}, "failed")).toBe(0);
  });
});

describe("storage paths", () => {
  it("keeps originals in the document's own folder under a safe name", () => {
    const id = "952035e2-6fe9-477f-872c-6fbf9f61acb0";
    // The ordinal sign normalizes to a plain letter.
    expect(originalStoragePath(id, "Nº260000001.pdf")).toBe(`${id}/No260000001.pdf`);
    expect(originalStoragePath(id, "ilovepdf_merged (3).pdf")).toBe(`${id}/ilovepdf_merged_3_.pdf`);
    expect(originalStoragePath(id, "../../etc/passwd")).toBe(`${id}/etc_passwd`);
    expect(originalStoragePath(id, "???")).toBe(`${id}/file`);
  });
});
