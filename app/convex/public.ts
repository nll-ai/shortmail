import { internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { bump, bumpIpWindow, bumpVanityDailyCap, utcDay } from "./lib/rateLimit";
import { insertEventRow } from "./lib/events";
import { DAILY_SEND_CAP_DEFAULT } from "./lib/identity";
import { SENDER_DAILY_MAX, normalizeSenderEmail, sha256Hex } from "./lib/senderProof";
import { sessionIsLive } from "./senderProof";
import { sortByOrder } from "./lib/order";
import {
  SEND_DEDUPE_TTL_MS,
  clientDedupeKey,
  fingerprintDedupeKey,
  sendFingerprint,
} from "./lib/sendDedupe";
import type { MutationCtx } from "./_generated/server";

const HOUR_MS = 60 * 60 * 1000;

/**
 * Live row for a client or fingerprint key, or null when missing/expired.
 *
 * :param ctx: Mutation context.
 * :param key: Prefixed dedupe key.
 * :param now: Current time in milliseconds.
 */
async function findLiveDedupe(
  ctx: MutationCtx,
  key: string,
  now: number,
) {
  const existing = await ctx.db
    .query("sendDedupe")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  if (existing && existing.expiresAt > now) return existing;
  return null;
}

/**
 * Remember a send so a repeat within the TTL does not schedule again.
 *
 * :param ctx: Mutation context.
 * :param key: Prefixed dedupe key.
 * :param now: Current time in milliseconds.
 */
async function rememberDedupe(
  ctx: MutationCtx,
  key: string,
  now: number,
): Promise<void> {
  const existing = await ctx.db
    .query("sendDedupe")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  const expiresAt = now + SEND_DEDUPE_TTL_MS;
  if (existing) {
    await ctx.db.patch(existing._id, { createdAt: now, expiresAt });
    return;
  }
  await ctx.db.insert("sendDedupe", { key, createdAt: now, expiresAt });
}

/**
 * Public config for the hosted /send page and the embed widget.
 * Returns null for an unknown vanity (the httpAction maps that to 404).
 */
export const embedConfigValidator = {
  vanityName: v.string(),
  displayName: v.string(),
  headings: v.array(v.string()),
  faqs: v.array(v.object({ question: v.string(), answer: v.string() })),
  isPaid: v.boolean(),
  embedAllowedOrigins: v.array(v.string()),
  theme: v.union(
    v.object({ preset: v.string(), customCss: v.union(v.string(), v.null()) }),
    v.null(),
  ),
};

export const configForVanity = internalQuery({
  args: { vanity: v.string() },
  returns: v.union(v.null(), v.object(embedConfigValidator)),
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_vanity", (q) => q.eq("vanityName", args.vanity))
      .unique();
    if (!user) return null;

    const [headings, faqs] = await Promise.all([
      ctx.db
        .query("subjectHeadings")
        .withIndex("by_owner", (q) => q.eq("ownerId", user._id))
        .collect(),
      ctx.db
        .query("faqs")
        .withIndex("by_owner", (q) => q.eq("ownerId", user._id))
        .collect(),
    ]);
    const orderedHeadings = sortByOrder(headings);
    const orderedFaqs = sortByOrder(faqs);

    return {
      vanityName: user.vanityName,
      displayName: user.displayName ?? user.email,
      headings: orderedHeadings.map((h) => h.heading),
      faqs: orderedFaqs.map((f) => ({ question: f.question, answer: f.answer })),
      theme: await (async () => {
        const settings = await ctx.db
          .query("themeSettings")
          .withIndex("by_owner", (q) => q.eq("ownerId", user._id))
          .unique();
        return settings
          ? { preset: settings.preset, customCss: settings.customCss ?? null }
          : null;
      })(),
      isPaid: user.isPaid,
      embedAllowedOrigins: user.embedAllowedOrigins ?? [],
    };
  },
});

export type SubmitSendResult =
  | { ok: true }
  | {
      ok: false;
      reason: "user_not_found" | "daily_cap_exceeded" | "email_unverified" | "sender_rate_limited";
    };

/**
 * DB side of the send flow, called from the /api/send httpAction after the
 * HTTP-level validation (honeypot, email shape, message length) passed.
 *
 * Per plan §7 the enforced limit is the per-vanity daily cap; the per-IP
 * window is advisory only (x-forwarded-for is attacker-controlled on
 * *.convex.site) — its result is deliberately ignored.
 */
export const submitSend = internalMutation({
  args: {
    vanity: v.string(),
    senderName: v.string(),
    senderEmail: v.string(),
    subject: v.string(), // final subject incl. [RN]/[NRN] tag
    html: v.string(),
    text: v.string(),
    ip: v.optional(v.string()),
    idempotencyKey: v.string(),
    sessionSecret: v.string(),
  },
  handler: async (ctx, args): Promise<SubmitSendResult> => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_vanity", (q) => q.eq("vanityName", args.vanity))
      .unique();
    if (!user) return { ok: false, reason: "user_not_found" };

    const allowed = await sessionIsLive(ctx, args.senderEmail, args.sessionSecret);
    if (!allowed) return { ok: false, reason: "email_unverified" };

    const now = Date.now();
    const fingerprint = await sendFingerprint({
      vanity: args.vanity,
      senderEmail: args.senderEmail,
      subject: args.subject,
      text: args.text,
    });
    const clientKey = clientDedupeKey(args.idempotencyKey);
    if (clientKey && (await findLiveDedupe(ctx, clientKey, now))) {
      return { ok: true };
    }
    const fpKey = fingerprintDedupeKey(fingerprint);
    if (await findLiveDedupe(ctx, fpKey, now)) {
      return { ok: true };
    }

    // Advisory per-IP window (5/hour): recorded, never blocks.
    if (args.ip) {
      await bumpIpWindow(ctx, "send", args.ip, HOUR_MS, 5);
    }

    const emailHash = await sha256Hex(normalizeSenderEmail(args.senderEmail));
    const senderCap = await bump(
      ctx,
      `verify:send:${emailHash}:${args.vanity}:${utcDay()}`,
      null,
      SENDER_DAILY_MAX,
    );
    if (!senderCap.ok) return { ok: false, reason: "sender_rate_limited" };

    const cap = await bumpVanityDailyCap(ctx, "send", args.vanity, DAILY_SEND_CAP_DEFAULT);
    if (!cap.ok) return { ok: false, reason: "daily_cap_exceeded" };

    if (clientKey) await rememberDedupe(ctx, clientKey, now);
    await rememberDedupe(ctx, fpKey, now);

    const resendKey = args.idempotencyKey.trim() || fingerprint;
    await ctx.scheduler.runAfter(0, internal.emails.sendShortmailEmail, {
      ownerId: user._id,
      replyTo: args.senderEmail,
      subject: args.subject,
      html: args.html,
      text: args.text,
      idempotencyKey: resendKey,
    });

    return { ok: true };
  },
});

/**
 * Event write used by the email action (`send_success` after a Resend 2xx).
 * P4 builds the collector + read side on top of this row shape.
 */
export const recordEvent = internalMutation({
  args: {
    ownerId: v.id("users"),
    type: v.union(v.literal("form_view"), v.literal("send_success")),
    subject: v.optional(v.string()),
    path: v.optional(v.string()),
    ref: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await insertEventRow(ctx, {
      ownerId: args.ownerId,
      type: args.type,
      subject: args.subject,
      path: args.path,
      ref: args.ref,
    });
  },
});
