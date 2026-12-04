// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { sha256Hex } from "./lib/senderProof";
import { SEND_DEDUPE_TTL_MS } from "./lib/sendDedupe";

function testDb() {
  return convexTest({ schema, modules });
}

async function scheduledJobs(t: ReturnType<typeof testDb>) {
  return t.run(async (ctx) => {
    return await ctx.db.system.query("_scheduled_functions").collect();
  });
}

async function seedOwnerAndSession(
  t: ReturnType<typeof testDb>,
  opts?: { vanity?: string },
) {
  const vanity = opts?.vanity ?? "owner";
  const sessionSecret = "session-secret";
  const senderEmail = "ada@example.com";
  await t.run(async (ctx) => {
    await ctx.db.insert("users", {
      email: "owner@example.com",
      workosUserId: "owner-subject",
      vanityName: vanity,
      isPaid: false,
      createdAt: 1,
    });
    await ctx.db.insert("senderProofs", {
      challengeId: "challenge",
      emailHash: await sha256Hex(senderEmail),
      challengeSecretHash: "a".repeat(64),
      sessionSecretHash: await sha256Hex(sessionSecret),
      verifyTokenHash: "b".repeat(64),
      createdAt: 1,
      linkExpiresAt: Date.now() + 60_000,
      confirmedAt: Date.now(),
      sessionExpiresAt: Date.now() + 60_000,
    });
  });
  return { vanity, sessionSecret, senderEmail };
}

function letter(args: {
  vanity: string;
  senderEmail: string;
  sessionSecret: string;
  text: string;
  subject?: string;
  idempotencyKey?: string;
}) {
  return {
    vanity: args.vanity,
    senderName: "Ada Lovelace",
    senderEmail: args.senderEmail,
    subject: args.subject ?? "[NRN] Data request",
    html: `<p>${args.text}</p>`,
    text: args.text,
    sessionSecret: args.sessionSecret,
    idempotencyKey: args.idempotencyKey ?? "client-key-1",
  };
}

describe("submitSend fingerprint dedupe", () => {
  it("schedules one send for two calls with the same fingerprint", async () => {
    const t = testDb();
    const seeded = await seedOwnerAndSession(t);
    const payload = letter({
      ...seeded,
      text: "Please send the figure data.",
    });

    const first = await t.mutation(internal.public.submitSend, payload);
    const second = await t.mutation(internal.public.submitSend, payload);
    const jobs = await scheduledJobs(t);

    expect(first).toEqual({ ok: true });
    expect(second).toEqual({ ok: true });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.name).toBe("emails:sendShortmailEmail");
    expect(jobs[0]?.args[0]?.idempotencyKey).toBe("client-key-1");
  });

  it("still sends when the body changes", async () => {
    const t = testDb();
    const seeded = await seedOwnerAndSession(t);

    const first = await t.mutation(
      internal.public.submitSend,
      letter({ ...seeded, text: "First letter.", idempotencyKey: "key-a" }),
    );
    const second = await t.mutation(
      internal.public.submitSend,
      letter({ ...seeded, text: "Second letter.", idempotencyKey: "key-b" }),
    );
    const jobs = await scheduledJobs(t);

    expect(first).toEqual({ ok: true });
    expect(second).toEqual({ ok: true });
    expect(jobs).toHaveLength(2);
  });

  it("honors a repeated client key even if the fingerprint would differ", async () => {
    const t = testDb();
    const seeded = await seedOwnerAndSession(t);

    const first = await t.mutation(
      internal.public.submitSend,
      letter({
        ...seeded,
        text: "First letter.",
        idempotencyKey: "same-client-key",
      }),
    );
    const second = await t.mutation(
      internal.public.submitSend,
      letter({
        ...seeded,
        text: "Edited after a retry.",
        idempotencyKey: "same-client-key",
      }),
    );
    const jobs = await scheduledJobs(t);

    expect(first).toEqual({ ok: true });
    expect(second).toEqual({ ok: true });
    expect(jobs).toHaveLength(1);
  });

  it("allows the same fingerprint after the TTL expires", async () => {
    const t = testDb();
    const seeded = await seedOwnerAndSession(t);
    const payload = letter({
      ...seeded,
      text: "Please send the figure data.",
    });

    await t.mutation(internal.public.submitSend, payload);
    await t.run(async (ctx) => {
      const rows = await ctx.db.query("sendDedupe").collect();
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        await ctx.db.patch(row._id, { expiresAt: Date.now() - 1 });
      }
    });
    await t.mutation(internal.public.submitSend, payload);
    const jobs = await scheduledJobs(t);

    expect(jobs).toHaveLength(2);
    expect(SEND_DEDUPE_TTL_MS).toBe(10 * 60 * 1000);
  });
});
