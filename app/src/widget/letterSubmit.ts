/**
 * Client-side send lock and idempotency for the ShortMail widget.
 *
 * The in-flight flag is set before any await so a second submit during
 * verification or fetch cannot start another request.
 */

export const SEND_IDLE_LABEL = "Send shortmail";
export const SEND_BUSY_LABEL = "Sending…";

export const UNLOCK_ON_ERROR = new Set([
  "daily_cap_exceeded",
  "disposable_email",
  "email_unverified",
  "sender_rate_limited",
  "spam_detected",
  "invalid_email",
  "sender_name_required",
  "message_required",
  "message_too_long",
  "subject_required",
  "user_not_found",
]);

export type BeforeSendResult = "send" | "defer";

export type LetterSubmitBindings = {
  form: HTMLFormElement;
  sendButton: HTMLButtonElement;
  messageEl: HTMLTextAreaElement;
  sendUrl: string;
  fetchImpl?: typeof fetch;
  randomId?: () => string;
  validate: () => string | null;
  beforeSend: () => Promise<BeforeSendResult>;
  contentFingerprint: () => string;
  buildBody: (idempotencyKey: string) => URLSearchParams;
  showError: (text: string) => void;
  onSuccess: () => void;
  errorMessages?: {
    network: string;
    generic: string;
    byCode: Record<string, string>;
  };
};

/**
 * Wire one letter form so double submits cannot fire two requests.
 *
 * :param bindings: Form controls, send URL, and the surrounding widget hooks.
 */
export function bindLetterSubmit(bindings: LetterSubmitBindings): void {
  let inFlight = false;
  let lockedUntilEdit = false;
  let succeeded = false;
  let lastFingerprint = "";
  let clientKey = "";
  const randomId = bindings.randomId ?? (() => crypto.randomUUID());
  const fetchImpl = bindings.fetchImpl ?? fetch;
  const networkError =
    bindings.errorMessages?.network ?? "Network error — please try again.";
  const genericError =
    bindings.errorMessages?.generic ?? "Something went wrong — please try again.";

  const paintBusy = (): void => {
    bindings.sendButton.disabled = true;
    bindings.sendButton.textContent = SEND_BUSY_LABEL;
    bindings.sendButton.setAttribute("aria-busy", "true");
  };

  const paintIdle = (disabled: boolean): void => {
    bindings.sendButton.disabled = disabled;
    bindings.sendButton.textContent = SEND_IDLE_LABEL;
    bindings.sendButton.removeAttribute("aria-busy");
  };

  bindings.messageEl.addEventListener("input", () => {
    if (succeeded || !lockedUntilEdit) return;
    lockedUntilEdit = false;
    paintIdle(false);
  });

  bindings.form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (inFlight || lockedUntilEdit || succeeded) return;
    inFlight = true;
    paintBusy();

    const gap = bindings.validate();
    if (gap) {
      bindings.showError(gap);
      inFlight = false;
      paintIdle(false);
      return;
    }

    const gate = await bindings.beforeSend();
    if (gate !== "send") {
      inFlight = false;
      paintIdle(false);
      return;
    }

    const fingerprint = bindings.contentFingerprint();
    if (fingerprint !== lastFingerprint) {
      lastFingerprint = fingerprint;
      clientKey = randomId();
    }

    try {
      const res = await fetchImpl(bindings.sendUrl, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: bindings.buildBody(clientKey).toString(),
      });
      if (res.ok) {
        succeeded = true;
        inFlight = false;
        bindings.sendButton.disabled = true;
        bindings.sendButton.setAttribute("aria-busy", "false");
        bindings.onSuccess();
        return;
      }
      const raw = await res.text();
      let data: { error?: string } = {};
      try {
        data = JSON.parse(raw) as { error?: string };
      } catch {
        data = {};
      }
      const code = data.error ?? "";
      const mapped = code ? bindings.errorMessages?.byCode[code] : undefined;
      bindings.showError(mapped ?? genericError);
      inFlight = false;
      if (UNLOCK_ON_ERROR.has(code)) {
        paintIdle(false);
        return;
      }
      lockedUntilEdit = true;
      paintIdle(true);
    } catch {
      bindings.showError(networkError);
      inFlight = false;
      lockedUntilEdit = true;
      paintIdle(true);
    }
  });
}
