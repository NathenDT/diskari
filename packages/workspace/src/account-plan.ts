import { accountPlanSchema, type PlanChoice } from "@diskari/core";
import type { SupabaseClient } from "@supabase/supabase-js";

export async function readAccountPlan(client: SupabaseClient) {
  const { data, error } = await client.rpc("account_plan");
  if (error) throw error;
  return accountPlanSchema.parse(data);
}

export async function selectAccountPlan(client: SupabaseClient, choice: PlanChoice) {
  const { data, error } = await client.rpc("select_account_plan", { p_choice: choice });
  if (error) throw error;
  return accountPlanSchema.parse(data);
}
