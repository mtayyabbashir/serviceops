/** Minimal Mailpit client for the LOCAL email catcher (http://127.0.0.1:54324). Never real email. */
const MAILPIT = process.env.E2E_MAILPIT_URL ?? 'http://127.0.0.1:54324';

interface Summary {
  ID: string;
  Subject: string;
  Created: string;
}

export async function clearMailbox(to: string) {
  await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`, { method: 'DELETE' });
}

/** Waits for the newest message to `to` whose subject matches, and returns its HTML and text. */
export async function waitForEmail(to: string, subject: RegExp, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    const { messages = [] } = (await res.json()) as { messages?: Summary[] };
    const hit = messages.find((m) => subject.test(m.Subject));
    if (hit) {
      const msg = (await (await fetch(`${MAILPIT}/api/v1/message/${hit.ID}`)).json()) as {
        HTML: string;
        Text: string;
        Subject: string;
      };
      return msg;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`No email to ${to} matching ${subject} within ${timeoutMs}ms`);
}

export async function countEmails(to: string) {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
  const { messages = [] } = (await res.json()) as { messages?: Summary[] };
  return messages.length;
}

/** Extracts the /auth/confirm link path+query (the email uses the configured site URL). */
export function confirmPath(html: string) {
  const href = /href="([^"]*\/auth\/confirm\?[^"]+)"/.exec(html)?.[1]?.replace(/&amp;/g, '&');
  if (!href) throw new Error('confirm link not found in email');
  const url = new URL(href);
  return `${url.pathname}${url.search}`;
}

export function sixDigitCode(text: string) {
  const code = /\b(\d{6})\b/.exec(text)?.[1];
  if (!code) throw new Error('6-digit code not found in email');
  return code;
}
