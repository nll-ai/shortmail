import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import path from "node:path";

const httpSource = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "http.ts"),
  "utf8",
);

describe("send HTTP action idempotency key", () => {
  it("does not mint a random UUID as the send dedupe key", () => {
    expect(httpSource).not.toMatch(/idempotencyKey:\s*crypto\.randomUUID\(\)/);
    expect(httpSource).toMatch(/idempotency_key/);
  });
});
