import { managedAccountCommand } from "@diskari/core";
import { readAccountPlan } from "@diskari/workspace/account-plan";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { allowsApiOrigin, apiBearer, bearerCors } from "../../../utils/supabase/api-access";
import { isSupabaseConfigured, supabaseKey, supabaseUrl } from "../../../utils/supabase/config";
import { createClient } from "../../../utils/supabase/server";
import { createServiceClient } from "../../../utils/supabase/service";

const headers = bearerCors("GET, POST, OPTIONS");

function failure(message: string, status: number) {
  return Response.json({ error: message }, { headers, status });
}

async function adminSession(request: Request) {
  const bearer = apiBearer(request);
  if (!allowsApiOrigin(request, bearer)) return failure("Open Diskari at the same API origin.", 403);
  if (bearer === null) return failure("Sign in again to manage accounts.", 401);
  if (!isSupabaseConfigured) return failure("Managed accounts are unavailable.", 503);

  const client = bearer ? createSupabaseClient(supabaseUrl!, supabaseKey!, {
    global: { headers: { Authorization: `Bearer ${bearer}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }) : createClient(await cookies());
  const { data } = await client.auth.getClaims(bearer);
  if (!data?.claims.sub) return failure("Sign in again to manage accounts.", 401);
  const plan = await readAccountPlan(client).catch(() => null);
  if (!plan) return failure("Couldn’t verify access to managed accounts.", 503);
  if (plan.role !== "admin") return failure("Diskari Admin access is required.", 403);
  return { client, adminId: data.claims.sub };
}

export function OPTIONS() {
  return new Response(null, { headers, status: 204 });
}

export async function GET(request: Request) {
  const session = await adminSession(request);
  if (session instanceof Response) return session;
  const { data, error } = await session.client.rpc("managed_accounts");
  if (error?.code === "42501") return failure("Diskari Admin access is required.", 403);
  if (error) return failure("Couldn’t load managed accounts. Try again.", 503);
  return Response.json(data, { headers });
}

export async function POST(request: Request) {
  const session = await adminSession(request);
  if (session instanceof Response) return session;
  const parsed = managedAccountCommand.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return failure("Enter a valid account email and a password of 12 to 72 characters when creating an account.", 400);
  const command = parsed.data;

  const service = createServiceClient();
  if (command.action !== "revoke" && !service) {
    return failure("The server is missing its Supabase secret key.", 503);
  }

  if (command.action === "create") {
    const { data, error } = await service!.auth.admin.createUser({
      email: command.email,
      password: command.password,
      email_confirm: true,
      app_metadata: { diskari_managed_by: session.adminId },
    });
    if (error?.code === "email_exists" || error?.code === "user_already_exists") {
      return failure("An account already uses that email.", 409);
    }
    if (error?.code === "weak_password" || error?.code === "validation_failed") {
      return failure("Check the email and choose a stronger password.", 400);
    }
    if (error || !data.user) return failure("Couldn’t create the account. Check the list before trying again.", 503);
    return Response.json({ id: data.user.id, email: command.email, grantedAt: null }, { headers, status: 201 });
  }

  const { data, error } = await session.client.rpc("set_managed_codex_grant", {
    p_user_id: command.accountId,
    p_enabled: command.action === "grant",
  });
  if (error?.code === "42501") return failure("Diskari Admin access is required.", 403);
  if (error?.code === "22023") return failure("That managed account is unavailable.", 404);
  if (error) return failure("Couldn’t update Codex access. Refresh the account list before trying again.", 503);
  return Response.json(data, { headers });
}
