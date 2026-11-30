import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { supabaseKey, supabaseUrl } from "./config";

export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  const cacheHeaders = new Headers();

  const supabase = createServerClient(supabaseUrl!, supabaseKey!, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        for (const [name, value] of Object.entries(headers)) {
          cacheHeaders.set(name, value);
        }

        const updatedResponse = NextResponse.next({ request, headers: cacheHeaders });
        for (const cookie of response.cookies.getAll()) {
          updatedResponse.cookies.set(cookie);
        }
        for (const { name, value, options } of cookiesToSet) {
          updatedResponse.cookies.set(name, value, options);
        }
        response = updatedResponse;
      },
    },
  });

  await supabase.auth.getClaims();
  return response;
}
