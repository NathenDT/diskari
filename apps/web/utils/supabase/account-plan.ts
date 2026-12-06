import { readAccountPlan } from "@diskari/workspace/account-plan";
import { cookies } from "next/headers";
import { createClient } from "./server";

export async function readWebPlan() {
  return readAccountPlan(createClient(await cookies())).catch(() => null);
}
