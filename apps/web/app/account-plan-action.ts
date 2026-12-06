"use server";

import { planChoiceSchema } from "@diskari/core";
import { selectAccountPlan } from "@diskari/workspace/account-plan";
import { refresh } from "next/cache";
import { cookies } from "next/headers";
import { createClient } from "../utils/supabase/server";
import { requireWorkspaceSession } from "../utils/supabase/session";

export async function savePlanChoice(_previous: string | null, fields: FormData) {
  await requireWorkspaceSession();
  const choice = planChoiceSchema.safeParse(fields.get("plan"));
  if (!choice.success) return "Choose an available plan.";
  try {
    await selectAccountPlan(createClient(await cookies()), choice.data);
  } catch {
    return "Couldn’t save your plan choice. Try again.";
  }
  refresh();
  return null;
}
