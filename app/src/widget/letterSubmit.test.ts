/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SEND_BUSY_LABEL,
  SEND_IDLE_LABEL,
  bindLetterSubmit,
} from "./letterSubmit";

function mountForm() {
  const form = document.createElement("form");
  const sendButton = document.createElement("button");
  sendButton.type = "submit";
  sendButton.textContent = SEND_IDLE_LABEL;
  const messageEl = document.createElement("textarea");
  messageEl.value = "Please send the figure data.";
  form.append(messageEl, sendButton);
  document.body.append(form);
  return { form, sendButton, messageEl };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

async function flush(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

describe("widget letter submit lock", () => {
  it("two submit events during an open fetch produce one request", async () => {
    const { form, sendButton, messageEl } = mountForm();
    let resolveFetch: (value: Response) => void = () => undefined;
    const fetchImpl = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const beforeSend = vi.fn(async () => "send" as const);
    const keys: string[] = [];

    bindLetterSubmit({
      form,
      sendButton,
      messageEl,
      sendUrl: "https://example.convex.site/api/send/demo",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      randomId: () => "stable-client-key",
      validate: () => null,
      beforeSend,
      contentFingerprint: () => "fp-1",
      buildBody: (idempotencyKey) => {
        keys.push(idempotencyKey);
        return new URLSearchParams({
          message: messageEl.value,
          idempotency_key: idempotencyKey,
        });
      },
      showError: () => undefined,
      onSuccess: () => undefined,
    });

    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await Promise.resolve();
    await Promise.resolve();

    expect(sendButton.disabled).toBe(true);
    expect(sendButton.textContent).toBe(SEND_BUSY_LABEL);
    expect(sendButton.getAttribute("aria-busy")).toBe("true");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(beforeSend).toHaveBeenCalledTimes(1);
    expect(keys).toEqual(["stable-client-key"]);

    resolveFetch(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await Promise.resolve();
    await Promise.resolve();
    expect(sendButton.disabled).toBe(true);
  });

  it("sets the in-flight lock before the verification await", async () => {
    const { form, sendButton, messageEl } = mountForm();
    let release: () => void = () => undefined;
    const beforeSend = vi.fn(
      () =>
        new Promise<"defer">((resolve) => {
          release = () => resolve("defer");
        }),
    );
    const fetchImpl = vi.fn();

    bindLetterSubmit({
      form,
      sendButton,
      messageEl,
      sendUrl: "https://example.convex.site/api/send/demo",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      validate: () => null,
      beforeSend,
      contentFingerprint: () => "fp-1",
      buildBody: () => new URLSearchParams(),
      showError: () => undefined,
      onSuccess: () => undefined,
    });

    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await Promise.resolve();

    expect(sendButton.disabled).toBe(true);
    expect(sendButton.textContent).toBe(SEND_BUSY_LABEL);
    expect(beforeSend).toHaveBeenCalledTimes(1);
    expect(fetchImpl).not.toHaveBeenCalled();

    release();
    await Promise.resolve();
    await Promise.resolve();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("keeps the lock after a thrown fetch until the message changes", async () => {
    const { form, sendButton, messageEl } = mountForm();
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    const errors: string[] = [];

    bindLetterSubmit({
      form,
      sendButton,
      messageEl,
      sendUrl: "https://example.convex.site/api/send/demo",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      randomId: () => "key-1",
      validate: () => null,
      beforeSend: async () => "send",
      contentFingerprint: () => messageEl.value,
      buildBody: (idempotencyKey) =>
        new URLSearchParams({
          message: messageEl.value,
          idempotency_key: idempotencyKey,
        }),
      showError: (text) => {
        errors.push(text);
      },
      onSuccess: () => undefined,
    });

    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flush();

    expect(errors).toEqual(["Network error — please try again."]);
    expect(sendButton.disabled).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await Promise.resolve();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    messageEl.value = "Edited after the network error.";
    messageEl.dispatchEvent(new Event("input", { bubbles: true }));
    expect(sendButton.disabled).toBe(false);

    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flush();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("unlocks after a non-OK validation error", async () => {
    const { form, sendButton, messageEl } = mountForm();
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "disposable_email" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      }),
    );

    bindLetterSubmit({
      form,
      sendButton,
      messageEl,
      sendUrl: "https://example.convex.site/api/send/demo",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      validate: () => null,
      beforeSend: async () => "send",
      contentFingerprint: () => "fp-1",
      buildBody: () => new URLSearchParams(),
      showError: () => undefined,
      onSuccess: () => undefined,
    });

    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(sendButton.disabled).toBe(false);
    });
    expect(sendButton.getAttribute("aria-busy")).toBeNull();
    expect(sendButton.textContent).toBe(SEND_IDLE_LABEL);
  });

  it("regenerates the idempotency key when the filled form changes", async () => {
    const { form, sendButton, messageEl } = mountForm();
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "daily_cap_exceeded" }), {
        status: 429,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const keys: string[] = [];
    let n = 0;

    bindLetterSubmit({
      form,
      sendButton,
      messageEl,
      sendUrl: "https://example.convex.site/api/send/demo",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      randomId: () => `key-${++n}`,
      validate: () => null,
      beforeSend: async () => "send",
      contentFingerprint: () => messageEl.value,
      buildBody: (idempotencyKey) => {
        keys.push(idempotencyKey);
        return new URLSearchParams({ idempotency_key: idempotencyKey });
      },
      showError: () => undefined,
      onSuccess: () => undefined,
    });

    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(sendButton.disabled).toBe(false);
    });
    messageEl.value = "A different letter.";
    messageEl.dispatchEvent(new Event("input", { bubbles: true }));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(keys).toEqual(["key-1", "key-2"]);
    });
  });
});
