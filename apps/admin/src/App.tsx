import { CustomRoutes, Resource } from "ra-core";
import { useQuery } from "@tanstack/react-query";
import { Route, useParams } from "react-router-dom";
import { Mail, ScrollText, Users } from "lucide-react";
import { Admin } from "@/components/admin/admin";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/api";
import { config } from "@/lib/config";
import { queryClient } from "@/lib/query";
import { Dashboard, LookupResult } from "@/pages/dashboard";
import { AuditList, EmailList } from "@/pages/logs";
import { LoginPage } from "@/pages/login";
import { UserList, UserShow } from "@/pages/users";
import { authProvider, dataProvider } from "@/providers";

function LookupRoute() {
  const { id = "" } = useParams();
  return <LookupResult id={id} />;
}

/**
 * While an admin views the app as a user, this browser's session is that user's, so the admin pages
 * are closed until they stop.
 */
function Impersonating({ email }: { email: string }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-4 text-center">
      <h1 className="text-xl font-semibold">You're viewing the app as {email}</h1>
      <p className="text-muted-foreground max-w-md text-sm">
        Everything you do in the app happens as them. Stop to get back to the admin.
      </p>
      <div className="flex gap-2">
        <Button variant="outline" onClick={() => window.open(config.appUrl, "_blank", "noopener")}>
          Open the app
        </Button>
        <Button
          data-testid="stop-impersonating"
          onClick={() => {
            void authClient.admin.stopImpersonating().then(() => {
              window.location.reload();
            });
          }}
        >
          Stop viewing as them
        </Button>
      </div>
    </div>
  );
}

export function App() {
  const session = useQuery({
    queryKey: ["session"],
    queryFn: () => authClient.getSession(),
    staleTime: Infinity,
  });
  if (session.isPending) return null;
  const current = session.data?.data;
  if (current?.session.impersonatedBy) return <Impersonating email={current.user.email} />;

  return (
    <Admin
      title={`${config.appName} admin`}
      dataProvider={dataProvider}
      queryClient={queryClient}
      authProvider={authProvider}
      loginPage={LoginPage}
      dashboard={Dashboard}
      requireAuth
      disableTelemetry
    >
      <Resource
        name="users"
        list={UserList}
        show={UserShow}
        icon={Users}
        recordRepresentation="email"
      />
      <Resource name="emails" list={EmailList} icon={Mail} options={{ label: "Email log" }} />
      <Resource
        name="audit-log"
        list={AuditList}
        icon={ScrollText}
        options={{ label: "Audit log" }}
      />
      <CustomRoutes>
        <Route path="/lookup/:id" element={<LookupRoute />} />
      </CustomRoutes>
    </Admin>
  );
}
