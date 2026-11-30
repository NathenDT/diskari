import type { SupabaseClient } from "@supabase/supabase-js";
import type { BotWorkspace, WorkspaceStore } from "./persistence";

export function createSupabaseWorkspaceStore(client: () => SupabaseClient, accountId: string): WorkspaceStore {
  let revision = 0;
  let readCount = 0;

  return {
    async read() {
      const request = ++readCount;
      const { data, error } = await client()
        .from("bot_workspaces")
        .select("workspace, revision")
        .eq("user_id", accountId)
        .maybeSingle();
      if (error) throw error;
      if (request === readCount) revision = data?.revision ?? 0;
      return data?.workspace ?? null;
    },
    async write(workspace: BotWorkspace) {
      const { data, error, status } = await client().rpc("save_bot_workspace", {
        account_id: accountId,
        expected_revision: revision,
        workspace_data: workspace,
      });
      if (status === 409) return "conflict";
      if (error) throw error;
      revision = data;
      return "saved";
    },
  };
}
