// The Accounts step: what to sign up for, slowest first (docs/adr/0039). An account counts once
// you tick it, or once its key works on the Keys step.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import type { AccountsStatus } from "../../shared/api.ts";
import { LinkButton } from "@/components/actions";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";

export function AccountsStep({ onKeys }: { onKeys: () => void }) {
  const queryClient = useQueryClient();
  const accounts = useQuery({
    queryKey: ["accounts"],
    queryFn: () => api<AccountsStatus>("GET", "/api/accounts"),
  });
  const tick = useMutation({
    mutationFn: ({ id, have }: { id: string; have: boolean }) =>
      api<AccountsStatus>("PUT", `/api/accounts/${id}`, { have }),
    onSuccess: async (data) => {
      queryClient.setQueryData(["accounts"], data);
      await queryClient.invalidateQueries({ queryKey: ["steps"] });
    },
  });

  if (!accounts.data) return <p className="text-sm text-muted-foreground">Looking…</p>;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Sign up for each one, then tick it. Use your company's details where you have a company: the
        stores show that name. Once an account's key works on the{" "}
        <button type="button" className="underline" onClick={onKeys}>
          Keys
        </button>{" "}
        step, it's ticked for you.
      </p>
      {accounts.data.accounts.map((a) => (
        <Card key={a.id} data-testid={`account-${a.id}`}>
          <CardContent className="flex flex-wrap items-start gap-4">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-medium">{a.name}</h3>
                {a.proven && (
                  <Badge className="bg-success text-white">
                    <CheckCircle2 className="size-3" /> Its key works
                  </Badge>
                )}
              </div>
              <p className="text-sm text-muted-foreground">{a.why}</p>
              <p className="text-xs text-muted-foreground">
                {a.cost} · {a.lead}
              </p>
            </div>
            <div className="flex items-center gap-4">
              <LinkButton href={a.url}>Sign up</LinkButton>
              <div className="flex items-center gap-2">
                <Checkbox
                  id={`have-${a.id}`}
                  checked={a.have || a.proven}
                  disabled={a.proven || tick.isPending}
                  onCheckedChange={(checked) => {
                    tick.mutate({ id: a.id, have: checked === true });
                  }}
                />
                <Label htmlFor={`have-${a.id}`} className="text-sm font-normal">
                  I have this account
                </Label>
              </div>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
