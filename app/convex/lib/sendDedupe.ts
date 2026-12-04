import { normalizeSenderEmail, sha256Hex } from "./senderProof";

/** How long a send fingerprint or client key blocks a repeat. */
export const SEND_DEDUPE_TTL_MS = 10 * 60 * 1000;

/**
 * Prefix a visitor-supplied idempotency key, or null when it is blank.
 *
 * :param idempotencyKey: Client key from the widget, if any.
 */
export function clientDedupeKey(idempotencyKey: string): string | null {
  const key = idempotencyKey.trim();
  return key.length > 0 ? `client:${key}` : null;
}

/**
 * Prefix a content fingerprint for the dedupe table.
 *
 * :param fingerprint: Hex digest from `sendFingerprint`.
 */
export function fingerprintDedupeKey(fingerprint: string): string {
  return `fp:${fingerprint}`;
}

/**
 * Stable hash of the letter a visitor is trying to send.
 *
 * :param args.vanity: Recipient vanity.
 * :param args.senderEmail: Visitor address, normalized inside.
 * :param args.subject: Tagged subject line.
 * :param args.text: Plain-text body handed to Resend.
 */
export async function sendFingerprint(args: {
  vanity: string;
  senderEmail: string;
  subject: string;
  text: string;
}): Promise<string> {
  const bodyHash = await sha256Hex(args.text);
  const email = normalizeSenderEmail(args.senderEmail);
  return sha256Hex(`${args.vanity}\n${email}\n${args.subject}\n${bodyHash}`);
}
