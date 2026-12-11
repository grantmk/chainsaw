/**
 * react-admin glue (docs/adr/0024-react-admin.md): the data provider reads our `/v1/admin/*` routes,
 * the auth provider signs in with Better Auth's emailed code and lets in only admins.
 */
import type { AuthProvider, DataProvider, GetListParams, RaRecord } from "ra-core";
import { ApiError } from "@chainsaw/api-client";
import type { AdminListQuery } from "@chainsaw/shared";
import { api, authClient, unwrap } from "./lib/api.ts";

function listQuery(params: GetListParams): Partial<AdminListQuery> {
  const q: unknown = (params.filter as Record<string, unknown> | undefined)?.q;
  return {
    page: params.pagination?.page ?? 1,
    perPage: params.pagination?.perPage ?? 25,
    ...(params.sort?.field && params.sort.field !== "id" ? { sort: params.sort.field } : {}),
    order: params.sort?.order === "ASC" ? "asc" : "desc",
    ...(typeof q === "string" && q !== "" ? { q } : {}),
  };
}

const lists = {
  users: (q: Partial<AdminListQuery>) => api.admin.users(q),
  emails: (q: Partial<AdminListQuery>) => api.admin.emails(q),
  "audit-log": (q: Partial<AdminListQuery>) => api.admin.auditLog(q),
} as const;

function readOnly(): never {
  throw new Error("The admin changes data through actions, not by editing records.");
}

export const dataProvider: DataProvider = {
  async getList(resource, params) {
    // chainsaw's lists are typed; an app's own admin list is any `GET /v1/admin/<resource>`.
    const page =
      resource in lists
        ? await lists[resource as keyof typeof lists](listQuery(params))
        : await api.admin.list(resource, listQuery(params));
    // react-admin's types want `any` records; ours are the typed shapes from @chainsaw/shared.
    return page as { data: never[]; total: number };
  },
  async getOne(resource, params) {
    if (resource !== "users") throw new Error(`No detail view for ${resource}`);
    const detail = await api.admin.user(String(params.id));
    const record: RaRecord = { ...detail.user, sessions: detail.sessions, emails: detail.emails };
    return { data: record as never };
  },
  async getMany(resource, params) {
    if (resource !== "users") return { data: [] };
    const users = await Promise.all(params.ids.map((id) => api.admin.user(String(id))));
    return { data: users.map((u) => u.user) as never[] };
  },
  getManyReference: () => Promise.resolve({ data: [], total: 0 }),
  create: readOnly,
  update: readOnly,
  updateMany: readOnly,
  delete: readOnly,
  deleteMany: readOnly,
};

/** Login values from our two-step email-code login page. */
export interface LoginValues {
  email: string;
  otp: string;
}

export const authProvider: AuthProvider = {
  async login(values: LoginValues) {
    await unwrap(authClient.signIn.emailOtp({ email: values.email, otp: values.otp }));
    const session = await authClient.getSession();
    if (session.data?.user.role !== "admin") {
      await authClient.signOut();
      throw new Error("That account isn't an admin.");
    }
  },
  async logout() {
    await authClient.signOut();
  },
  async checkAuth() {
    const session = await authClient.getSession();
    if (session.data?.user.role !== "admin") throw new Error("Sign in as an admin.");
  },
  checkError(error: unknown) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      return Promise.reject(new Error("Your session has ended."));
    }
    return Promise.resolve();
  },
  async getIdentity() {
    const session = await authClient.getSession();
    const user = session.data?.user;
    if (!user) throw new Error("Not signed in.");
    return { id: user.id, fullName: user.email };
  },
  async getPermissions() {
    const session = await authClient.getSession();
    return session.data?.user.role ?? "user";
  },
};
