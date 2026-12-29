import { parseFeedPostId, sharedPostPath } from "@diskari/core";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { isSupabaseConfigured } from "../../../utils/supabase/config";
import { createClient } from "../../../utils/supabase/server";
import { workspaceHome } from "../../../utils/trading-profile";
import { sharedPostCookie } from "../shared-post";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const cookieStore = await cookies();
  const sharedPost = parseFeedPostId(cookieStore.get(sharedPostCookie)?.value);

  if (code && isSupabaseConfigured) {
    const supabase = createClient(cookieStore);
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      if (sharedPost) cookieStore.set(sharedPostCookie, "", { path: "/auth/callback", maxAge: 0 });
      redirect(sharedPost ? sharedPostPath(sharedPost) : workspaceHome());
    }
  }

  redirect(`/sign-in?confirmation=failed${sharedPost ? `&sharedPost=${sharedPost}` : ""}`);
}
