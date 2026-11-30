import { createServerClient } from "@supabase/ssr";
import type { cookies } from "next/headers";
import { supabaseKey, supabaseUrl } from "./config";

export function createClient(cookieStore: Awaited<ReturnType<typeof cookies>>) {
  return createServerClient(supabaseUrl!, supabaseKey!, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Components have read-only cookies. The proxy handles refresh.
        }
      },
    },
  });
}
