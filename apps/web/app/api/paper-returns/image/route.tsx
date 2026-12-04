import { paperReturnSnapshot, snapshotReturnChart, strategySpec } from "@diskari/core";
import type { BotWorkspace } from "@diskari/workspace";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { ImageResponse } from "next/og";
import { z } from "zod";
import { supabaseKey, supabaseUrl } from "../../../../utils/supabase/config";
import { createClient } from "../../../../utils/supabase/server";

export const runtime = "nodejs";

const headers = {
  "Cache-Control": "private, no-store",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};
const imageParameters = z.object({
  bot: z.string().trim().min(1).max(100),
  run: z.uuid(),
  through: z.coerce.number().int().positive().max(2_147_483_647),
});
const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });

export function OPTIONS() {
  return new Response(null, { status: 204, headers });
}

function failure(message: string, status: number) {
  return Response.json({ error: message }, { status, headers });
}

export async function GET(request: Request) {
  if (!supabaseUrl || !supabaseKey) return failure("Paper returns are unavailable.", 503);
  const authorization = request.headers.get("authorization");
  const token = authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (authorization && !token) return failure("Sign in to share paper returns.", 401);

  const client = token
    ? createSupabaseClient(supabaseUrl, supabaseKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
    : createClient(await cookies());
  const { data: session } = await client.auth.getClaims(token);
  const userId = session?.claims.sub;
  if (!userId) return failure("Sign in to share paper returns.", 401);

  const parameters = imageParameters.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parameters.success) return failure("Choose a paper run to share.", 400);
  const { bot, run, through } = parameters.data;
  const [activity, workspace] = await Promise.all([
    client.rpc("paper_return_snapshot", { p_bot_id: bot, p_run_id: run, p_through_sequence: through }),
    client.from("bot_workspaces").select("workspace").eq("user_id", userId).maybeSingle(),
  ]);
  if (activity.error || workspace.error) return failure("Couldn’t load paper returns.", 502);

  const parsed = paperReturnSnapshot.safeParse(activity.data);
  const savedBot = ((workspace.data?.workspace as BotWorkspace | undefined)?.bots ?? []).find(({ id }) => id === bot);
  if (!parsed.success || !savedBot || parsed.data.points.at(-1)?.[2] !== through) {
    return failure("These paper returns are unavailable.", 404);
  }

  const { revisionNumber, points } = parsed.data;
  const revision = savedBot.revisions.find(({ number }) => number === revisionNumber);
  const strategy = strategySpec.safeParse(revision?.strategy);
  if (!strategy.success) return failure("This saved revision is unavailable.", 404);

  const chart = snapshotReturnChart(parsed.data)!;
  const name = strategy.data.name;
  const byTime = [...points].sort(([left], [right]) => Date.parse(left) - Date.parse(right));
  const [firstTime] = byTime[0];
  const [lastTime, lastReturn] = byTime.at(-1)!;
  const range = date.formatRange(new Date(firstTime), new Date(lastTime));
  const observationWindow = date.format(new Date(firstTime)) === date.format(new Date(lastTime))
    ? `${range} · ${time.formatRange(new Date(firstTime), new Date(lastTime))} UTC`
    : `${range} UTC`;
  const ink = lastReturn < 0 ? "#f0a6ae" : "#8de0bb";
  const [lastX, lastY] = chart.points.at(-1)!;

  try {
    const image = new ImageResponse(
      <div style={{
        display: "flex", flexDirection: "column", justifyContent: "center", width: "100%", height: "100%",
        padding: "190px 100px", background: "#151716", color: "#f1f3ee", fontFamily: "sans-serif",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 20, fontSize: 46, fontWeight: 700, marginBottom: 90 }}>
          <svg width="76" height="46" viewBox="0 0 76 46">
            <polyline points="3,24 25,24 35,7 46,39 57,24 73,24" fill="none" stroke="#8de0bb" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Diskari
        </div>
        <div style={{ fontSize: name.length > 52 ? 48 : 64, fontWeight: 700, lineHeight: 1.12, wordBreak: "break-word" }}>{name}</div>
        <div style={{ fontSize: chart.latest.length > 10 ? 108 : 140, fontWeight: 700, color: ink, marginTop: 18 }}>{chart.latest}</div>
        <div style={{ fontSize: 42, color: "#b1b9b2", marginBottom: 80 }}>Simulated paper return</div>
        <svg width="880" height="290" viewBox="0 0 880 290">
          <line x1="12" y1="145" x2="868" y2="145" stroke="#555e57" strokeWidth="2" />
          <polyline points={chart.points.map(([x, y]) => `${12 + x * 8.56},${12 + y * 2.66}`).join(" ")}
            fill="none" stroke={ink} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx={12 + lastX * 8.56} cy={12 + lastY * 2.66} r="7" fill={ink} />
        </svg>
        <div style={{ display: "flex", fontSize: 34, color: "#b1b9b2", marginTop: 24 }}>0% baseline</div>
        <div style={{ fontSize: 40, marginTop: 60 }}>{observationWindow}</div>
        <div style={{ display: "flex", fontSize: 34, color: "#b1b9b2", marginTop: 14 }}>{`Version ${revisionNumber} · Recent observations`}</div>
      </div>,
      { width: 1080, height: 1920 },
    );
    return new Response(await image.arrayBuffer(), { headers: { ...headers, "Content-Type": "image/png" } });
  } catch {
    return failure("Couldn’t render the returns image.", 500);
  }
}
