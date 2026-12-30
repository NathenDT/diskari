import { type NextRequest, NextResponse } from "next/server";
import { isSupabaseConfigured } from "./utils/supabase/config";
import { updateSession } from "./utils/supabase/middleware";

export function proxy(request: NextRequest) {
  return isSupabaseConfigured ? updateSession(request) : NextResponse.next();
}

export const config = {
  matcher: ["/", "/sign-in", "/sign-up", "/feed", "/bots", "/bots/:path*", "/replay", "/settings", "/share/:path*"],
};
