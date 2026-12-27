import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";

const admin = { admin: true };
vi.mock("./admin", () => ({ createAdminClient: () => admin }));
import { recordWriter } from "./records";

const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
afterEach(() => { if (key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = key; });

const member = { member: true } as unknown as SupabaseClient;

describe("recordWriter", () => {
  it("writes with the service role, and with the member's client where there is no key", () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = "x";
    expect(recordWriter(member)).toBe(admin);
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    expect(recordWriter(member)).toBe(member);
  });

  // The database refuses these writes from a member's token (schema.sql, "records
  // only the server writes"), and the app shows the refusal as a failed save, or
  // not at all. So a new write through the member's client has to fail here first.
  it("no route writes a locked table through the member's client", () => {
    const LOCKED: Record<string, RegExp> = {
      profiles: /insert|update|upsert|delete/, calls: /insert|update|upsert|delete/,
      daily_briefs: /insert|update|upsert|delete/, property_outlooks: /insert|update|upsert|delete/,
      analyses: /insert|update|upsert/, themes: /insert|update|upsert/, properties: /insert|update|upsert/,
      watchlist: /insert|upsert/,
    };
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/test/.test(e.name) ? [join(dir, e.name)] : []);
    const root = join(__dirname, "../..");
    const found: string[] = [];
    let seen = 0;
    for (const f of [...files(join(root, "app")), ...files(join(root, "lib")), ...files(join(root, "components"))]) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/([\w.()]+)\s*\.from\("(\w+)"\)\s*\.(\w+)\(/g)) {
        const [, client, table, verb] = m;
        if (!LOCKED[table]?.test(verb)) continue;
        seen++;
        if (/(^|\.)sb$/.test(client)) found.push(`${f.slice(root.length + 1)}: ${table}.${verb}`);
      }
    }
    expect(seen).toBeGreaterThan(8);
    expect(found).toEqual([]);
  });
});
