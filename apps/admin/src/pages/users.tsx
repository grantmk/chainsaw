import { useState } from "react";
import { useNotify, useRecordContext, useRefresh } from "ra-core";
import type { AdminEmail, AdminSession, AdminUser } from "@chainsaw/shared";
import { BadgeField } from "@/components/admin/badge-field";
import { BooleanField } from "@/components/admin/boolean-field";
import { DataTable } from "@/components/admin/data-table";
import { DateField } from "@/components/admin/date-field";
import { List } from "@/components/admin/list";
import { RecordField } from "@/components/admin/record-field";
import { SearchInput } from "@/components/admin/search-input";
import { Show } from "@/components/admin/show";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { authClient, unwrap } from "@/lib/api";
import { config } from "@/lib/config";

const filters = [<SearchInput key="q" source="q" alwaysOn placeholder="Email or name" />];

export function UserList() {
  return (
    <List filters={filters} sort={{ field: "createdAt", order: "DESC" }} exporter={false}>
      <DataTable rowClick="show" bulkActionButtons={false}>
        <DataTable.Col source="email" />
        <DataTable.Col source="name" />
        <DataTable.Col source="role">
          <BadgeField source="role" />
        </DataTable.Col>
        <DataTable.Col source="banned" disableSort>
          <BooleanField source="banned" />
        </DataTable.Col>
        <DataTable.Col source="createdAt" label="Joined">
          <DateField source="createdAt" showTime />
        </DataTable.Col>
      </DataTable>
    </List>
  );
}

// The list's row shows first (react-admin's placeholder), before the detail adds sessions and emails.
type UserRecord = AdminUser & { sessions?: AdminSession[]; emails?: AdminEmail[] };

function UserActions() {
  const user = useRecordContext<UserRecord>();
  const refresh = useRefresh();
  const notify = useNotify();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  if (!user) return null;

  const run = (label: string, action: () => Promise<unknown>) => {
    setBusy(true);
    action()
      .then(() => {
        notify(label, { type: "success" });
        refresh();
      })
      .catch((error: unknown) => {
        notify(error instanceof Error ? error.message : String(error), { type: "error" });
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Actions</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {user.banned ? (
          <Button
            variant="outline"
            disabled={busy}
            data-testid="unban"
            onClick={() => {
              run("Unbanned", () => unwrap(authClient.admin.unbanUser({ userId: user.id })));
            }}
          >
            Unban
          </Button>
        ) : (
          <div className="flex gap-2">
            <Input
              placeholder="Reason (shown in the audit log)"
              value={reason}
              data-testid="ban-reason"
              onChange={(e) => {
                setReason(e.target.value);
              }}
            />
            <Button
              variant="destructive"
              disabled={busy}
              data-testid="ban"
              onClick={() => {
                run("Banned, and signed out everywhere", () =>
                  unwrap(
                    authClient.admin.banUser({
                      userId: user.id,
                      ...(reason ? { banReason: reason } : {}),
                    }),
                  ),
                );
              }}
            >
              Ban
            </Button>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={busy}
            data-testid="toggle-admin"
            onClick={() => {
              const role = user.role === "admin" ? "user" : "admin";
              run(`Role set to ${role}`, () =>
                unwrap(authClient.admin.setRole({ userId: user.id, role })),
              );
            }}
          >
            {user.role === "admin" ? "Remove admin" : "Make admin"}
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              run("Signed out of every device", () =>
                unwrap(authClient.admin.revokeUserSessions({ userId: user.id })),
              );
            }}
          >
            Sign out everywhere
          </Button>
          <Button
            variant="outline"
            disabled={busy || user.banned}
            data-testid="impersonate"
            onClick={() => {
              run("Viewing as this user", async () => {
                await unwrap(authClient.admin.impersonateUser({ userId: user.id }));
                window.open(config.appUrl, "_blank", "noopener");
                window.location.reload();
              });
            }}
          >
            View the app as this user
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function SessionsAndEmails() {
  const user = useRecordContext<UserRecord>();
  if (!user) return null;
  const sessions = user.sessions ?? [];
  const emails = user.emails ?? [];
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Sessions</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 text-sm">
          {sessions.length === 0 ? <p>None.</p> : null}
          {sessions.map((s) => (
            <div key={s.id} className="border-b pb-2">
              <div>
                {new Date(s.createdAt).toLocaleString()} · {s.ipAddress ?? "unknown IP"}
                {s.impersonatedBy ? (
                  <Badge variant="outline" className="ml-2">
                    impersonated
                  </Badge>
                ) : null}
              </div>
              <div className="text-muted-foreground truncate">{s.userAgent}</div>
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Emails</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 text-sm">
          {emails.length === 0 ? <p>None.</p> : null}
          {emails.map((e) => (
            <div key={e.id} className="border-b pb-2">
              {new Date(e.createdAt).toLocaleString()} · {e.template} ·{" "}
              <Badge variant={e.status === "sent" ? "secondary" : "destructive"}>{e.status}</Badge>
              {e.error ? <div className="text-destructive">{e.error}</div> : null}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

export function UserShow() {
  return (
    <Show actions={false}>
      <div className="flex flex-col gap-4">
        <div className="grid gap-2 sm:grid-cols-2">
          <RecordField source="email" />
          <RecordField source="name" />
          <RecordField source="id" label="User ID" />
          <RecordField source="role" />
          <RecordField source="banned" field={BooleanField} />
          <RecordField source="banReason" label="Ban reason" />
          <RecordField source="createdAt" label="Joined">
            <DateField source="createdAt" showTime />
          </RecordField>
        </div>
        <UserActions />
        <SessionsAndEmails />
      </div>
    </Show>
  );
}
