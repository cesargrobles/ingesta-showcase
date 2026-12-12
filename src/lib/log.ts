/**
 * Structured JSON logs, one line per event, to stderr.
 *
 * GDPR: documents contain personal data, so a log line never carries document
 * content (extracted values, evidence text, original file names). Only ids,
 * counts, codes and timings. Field values are restricted to primitives so a
 * whole object cannot be dumped by accident.
 */
export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogValue = string | number | boolean | null | undefined;
export type LogFields = Record<string, LogValue>;

export interface Logger {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
  child(fields: LogFields): Logger;
}

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function minimumLevel(): LogLevel {
  const configured = process.env.LOG_LEVEL;
  return configured && configured in LEVEL_ORDER ? (configured as LogLevel) : "info";
}

export function createLogger(
  base: LogFields = {},
  sink: (line: string) => void = (line) => process.stderr.write(`${line}\n`),
): Logger {
  const threshold = LEVEL_ORDER[minimumLevel()];
  const write = (level: LogLevel, event: string, fields: LogFields = {}) => {
    if (LEVEL_ORDER[level] < threshold) return;
    sink(JSON.stringify({ ts: new Date().toISOString(), level, event, ...base, ...fields }));
  };
  return {
    debug: (event, fields) => write("debug", event, fields),
    info: (event, fields) => write("info", event, fields),
    warn: (event, fields) => write("warn", event, fields),
    error: (event, fields) => write("error", event, fields),
    child: (fields) => createLogger({ ...base, ...fields }, sink),
  };
}

/** A logger that drops everything (tests, callers that do not care). */
export const silentLogger: Logger = createLogger({}, () => {});
