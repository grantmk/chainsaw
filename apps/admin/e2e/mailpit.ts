const MAILPIT = process.env.MAILPIT_URL ?? "http://localhost:8025/api/v1";

export async function clearMailpit(): Promise<void> {
  await fetch(`${MAILPIT}/messages`, { method: "DELETE" });
}

/** Waits for the newest email to `to` and returns the 6-digit code in it. */
export async function latestCode(to: string): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const list = (await (await fetch(`${MAILPIT}/messages`)).json()) as {
      messages: { ID: string; To: { Address: string }[] }[];
    };
    const message = list.messages.find((m) => m.To[0]?.Address === to);
    if (message) {
      const full = (await (await fetch(`${MAILPIT}/message/${message.ID}`)).json()) as {
        Text: string;
      };
      const code = /\b(\d{6})\b/.exec(full.Text)?.[1];
      if (code) return code;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No email arrived for ${to}`);
}
