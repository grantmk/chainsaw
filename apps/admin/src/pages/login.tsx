import { useState, type SyntheticEvent } from "react";
import { useLogin, useNotify } from "ra-core";
import { Notification } from "@/components/admin/notification";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient, unwrap } from "@/lib/api";
import { config } from "@/lib/config";
import type { LoginValues } from "@/providers";

/** Same sign-in as the app: an emailed one-time code, then only admins get in. */
export function LoginPage() {
  const login = useLogin();
  const notify = useNotify();
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  const fail = (error: unknown) => {
    notify(error instanceof Error ? error.message : String(error), { type: "error" });
  };

  const sendCode = (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    unwrap(authClient.emailOtp.sendVerificationOtp({ email, type: "sign-in" }))
      .then(() => {
        setSent(true);
      })
      .catch(fail)
      .finally(() => {
        setBusy(false);
      });
  };

  const signIn = (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    const values: LoginValues = { email, otp };
    login(values)
      .catch(fail)
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <div className="text-center">
          <h1 className="text-2xl font-semibold">{config.appName} admin</h1>
          <p className="text-muted-foreground text-sm">
            {sent ? `We emailed a code to ${email}.` : "Sign in with your admin account's email."}
          </p>
        </div>
        {sent ? (
          <form className="flex flex-col gap-3" onSubmit={signIn}>
            <Label htmlFor="otp">Code</Label>
            <Input
              id="otp"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={otp}
              data-testid="code-input"
              onChange={(e) => {
                setOtp(e.target.value.trim());
              }}
            />
            <Button type="submit" disabled={busy || otp.length < 6} data-testid="sign-in">
              Sign in
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setSent(false);
                setOtp("");
              }}
            >
              Use a different email
            </Button>
          </form>
        ) : (
          <form className="flex flex-col gap-3" onSubmit={sendCode}>
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              data-testid="email-input"
              onChange={(e) => {
                setEmail(e.target.value.trim());
              }}
            />
            <Button type="submit" disabled={busy || !email.includes("@")} data-testid="send-code">
              Email me a code
            </Button>
          </form>
        )}
      </div>
      <Notification />
    </div>
  );
}
