/**
 * Writes the address and keys of the local Supabase stack into .env.local, so
 * nobody has to copy them by hand from the terminal.
 *
 *   pnpm db:env
 *
 * Creates .env.local from .env.example when it does not exist yet. A variable
 * that already has a value is left as it is. Key values are never printed.
 */
import { execSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const ENV_FILE = ".env.local";
const TEMPLATE = ".env.example";

/** Our variable → the names `supabase status` may give it (newest first). */
const VARIABLES: ReadonlyArray<{ name: string; sources: readonly string[] }> = [
  { name: "NEXT_PUBLIC_SUPABASE_URL", sources: ["API_URL"] },
  { name: "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", sources: ["PUBLISHABLE_KEY", "ANON_KEY"] },
  { name: "SUPABASE_SECRET_KEY", sources: ["SECRET_KEY", "SERVICE_ROLE_KEY"] },
];

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

/** What the running local stack reports, as a flat object of strings. */
function readStackStatus(): Record<string, unknown> {
  let output: string;
  try {
    // Through a shell, so the CLI installed with the project is found on every system.
    output = execSync("supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    fail("The local database is not running. Open Docker Desktop, wait until it is ready, run `pnpm db:start` and try again.");
  }
  // The CLI may print notices around the JSON.
  const start = output.indexOf("{");
  const end = output.lastIndexOf("}");
  try {
    return JSON.parse(output.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    fail("Could not read the local database status. Run `pnpm db:start` and try again.");
  }
}

function main() {
  const status = readStackStatus();

  if (!existsSync(ENV_FILE)) {
    if (!existsSync(TEMPLATE)) fail(`${TEMPLATE} is missing: run this from the project folder.`);
    copyFileSync(TEMPLATE, ENV_FILE);
    console.log(`Created ${ENV_FILE} from ${TEMPLATE}.`);
  }

  let text = readFileSync(ENV_FILE, "utf8");
  const newline = text.includes("\r\n") ? "\r\n" : "\n";

  for (const { name, sources } of VARIABLES) {
    const value = sources.map((source) => status[source]).find((found) => typeof found === "string" && found !== "");
    if (typeof value !== "string") fail(`The local database did not report a value for ${name}. Run \`pnpm db:start\` and try again.`);

    const line = new RegExp(`^${name}=(.*)$`, "m");
    const current = line.exec(text);
    if (current && current[1].trim() !== "") {
      console.log(`${name}: already set, left as it is.`);
    } else if (current) {
      // A function, so that "$" in a value is never read as a replacement pattern.
      text = text.replace(line, () => `${name}=${value}`);
      console.log(`${name}: written.`);
    } else {
      text = `${text.replace(/\s*$/, "")}${newline}${name}=${value}${newline}`;
      console.log(`${name}: added.`);
    }
  }

  writeFileSync(ENV_FILE, text);
  console.log(`${ENV_FILE} is ready for the local database.`);
}

main();
