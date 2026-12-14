/**
 * Spanish (Spain) formatting for everything shown to users: dates as
 * dd/mm/aaaa, numbers as 1.234,56, money with its currency. Dates and times
 * are shown in the office's time zone whatever the server's or browser's is.
 *
 * Pure functions with no server dependencies, so both server and client
 * components can use them.
 */
const LOCALE = "es-ES";
export const OFFICE_TIME_ZONE = "Europe/Madrid";

const dateFormat = new Intl.DateTimeFormat(LOCALE, { timeZone: OFFICE_TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric" });
const dateTimeFormat = new Intl.DateTimeFormat(LOCALE, {
  timeZone: OFFICE_TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** dd/mm/aaaa. Accepts a calendar date (YYYY-MM-DD) or an instant. */
export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return "";
  if (typeof value === "string") {
    const dateOnly = DATE_ONLY.exec(value);
    // A calendar date has no time zone: show it as written.
    if (dateOnly) return `${dateOnly[3]}/${dateOnly[2]}/${dateOnly[1]}`;
  }
  const date = typeof value === "string" ? new Date(value) : value;
  return Number.isNaN(date.getTime()) ? "" : dateFormat.format(date);
}

/** dd/mm/aaaa hh:mm in the office's time zone. */
export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return "";
  const date = typeof value === "string" ? new Date(value) : value;
  return Number.isNaN(date.getTime()) ? "" : dateTimeFormat.format(date).replace(",", "");
}

/** 1.234,56 (always with the thousands separator, which es-ES omits for four digits). */
export function formatNumber(value: number | string | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || value === "") return "";
  const number = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(number)) return "";
  return new Intl.NumberFormat(LOCALE, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: "always",
  }).format(number);
}

const CURRENCY_SYMBOLS: Record<string, string> = { EUR: "€", USD: "$", GBP: "£" };

/** 1.234,56 € — the amount, a space and the currency symbol (or its code). */
export function formatMoney(value: number | string | null | undefined, currency: string | null | undefined, decimals = 2): string {
  const amount = formatNumber(value, decimals);
  if (!amount) return "";
  const code = (currency ?? "EUR").toUpperCase();
  return `${amount}\u00a0${CURRENCY_SYMBOLS[code] ?? code}`;
}

const DECIMAL_STRING = /^(-?)(\d+)(?:\.(\d+))?$/;

/**
 * An exact decimal ("1234.5") the Spanish way ("1.234,5"), digit for digit:
 * nothing is rounded, so what was read or typed is what is shown. Money asks
 * for at least two decimals.
 */
export function formatDecimal(value: string | null | undefined, minDecimals = 0): string {
  const match = value ? DECIMAL_STRING.exec(value) : null;
  if (!match) return "";
  const [, sign, whole, fraction = ""] = match;
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const decimals = fraction.padEnd(minDecimals, "0");
  return `${sign}${grouped}${decimals ? `,${decimals}` : ""}`;
}

/**
 * Reads a number typed by a person into an exact decimal string, or null when
 * it is not a number. The comma is the decimal sign and dots group thousands
 * ("1.234,56"). Without a comma, a dot is a decimal sign unless it groups
 * thousands exactly: "3.5" is 3,5 but "1.500" is one thousand five hundred.
 */
export function parseDecimalInput(text: string): string | null {
  const compact = text.replace(/\s/g, "");
  let canonical: string;
  if (compact.includes(",")) {
    canonical = compact.replace(/\./g, "").replace(",", ".");
  } else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(compact)) {
    canonical = compact.replace(/\./g, "");
  } else {
    canonical = compact;
  }
  const match = DECIMAL_STRING.exec(canonical);
  if (!match) return null;
  const [, sign, whole, fraction] = match;
  return `${sign}${whole.replace(/^0+(?=\d)/, "")}${fraction ? `.${fraction}` : ""}`;
}

/** Reads a date typed as dd/mm/aaaa (also with - or ., or a two-digit year) into YYYY-MM-DD, or null. */
export function parseDateInput(text: string): string | null {
  const trimmed = text.trim();
  const typed = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(trimmed);
  const iso = DATE_ONLY.exec(trimmed);
  if (!typed && !iso) return null;
  const day = Number(typed ? typed[1] : iso![3]);
  const month = Number(typed ? typed[2] : iso![2]);
  const yearText = typed ? typed[3] : iso![1];
  const year = yearText.length === 2 ? 2000 + Number(yearText) : Number(yearText);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Confidence from 0 to 1 as written in the settings: 0,95. */
export function formatConfidence(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : formatNumber(value, 2);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}\u00a0B`;
  if (bytes < 1024 * 1024) return `${formatNumber(bytes / 1024, 0)}\u00a0kB`;
  return `${formatNumber(bytes / (1024 * 1024), 1)}\u00a0MB`;
}

/** Calendar parts of an instant in the office's time zone. */
function officeParts(instant: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: OFFICE_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value);
  return { year: part("year"), month: part("month"), day: part("day"), hour: part("hour"), minute: part("minute"), second: part("second") };
}

/** The instant at which the given calendar day starts in the office's time zone. */
export function officeDayStart(year: number, month: number, day: number): Date {
  // Midnight UTC of that date, corrected by the zone's offset on that day.
  const guess = new Date(Date.UTC(year, month - 1, day));
  const seen = officeParts(guess);
  const offsetMs = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute, seen.second) - guess.getTime();
  return new Date(guess.getTime() - offsetMs);
}

/** Start of today, of this week (Monday) and of this month, in the office's time zone. */
export function officePeriods(now: Date = new Date()): { today: Date; week: Date; month: Date } {
  const { year, month, day } = officeParts(now);
  const weekday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7; // Monday = 0
  const monday = new Date(Date.UTC(year, month - 1, day - weekday));
  return {
    today: officeDayStart(year, month, day),
    week: officeDayStart(monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate()),
    month: officeDayStart(year, month, 1),
  };
}

/** The instants that bound a calendar day (YYYY-MM-DD) in the office's time zone: [start, start of next day). */
export function officeDayBounds(isoDay: string): { start: Date; end: Date } | null {
  const match = DATE_ONLY.exec(isoDay);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return {
    start: officeDayStart(year, month, day),
    end: officeDayStart(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()),
  };
}

/** Today's date (YYYY-MM-DD) in the office's time zone. */
export function officeToday(now: Date = new Date()): string {
  const { year, month, day } = officeParts(now);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
