import { betaRoundMs, betaStartingCash, starterStrategy, toDraft, type PaperReturnSnapshot } from "../../packages/core/src";
import type { BetaFill, BetaRun } from "../../packages/workspace/src/beta-paper";
import { btc15mBot, type BotWorkspace } from "../../packages/workspace/src/persistence";

export const accountId = "00000000-0000-4000-8000-000000000001";
export const starterId = "initial-closing-bell";
const marketId = "rate-decision";
const otherUser = "10000000-0000-4000-8000-000000000001";
const otherPost = "20000000-0000-4000-8000-000000000001";
const createdAt = "2025-03-19T19:00:00Z";

export function savedWorkspace(compare = false): BotWorkspace {
  const revisions = [{ number: 1, savedAt: 0, strategy: starterStrategy }];
  if (compare) revisions.push({ number: 2, savedAt: 1, strategy: { ...starterStrategy, contracts: 5 } });
  return { version: 1, activeId: starterId, bots: [{
    id: starterId, suggestedMarketId: marketId, draft: toDraft(revisions.at(-1)!.strategy), revisions,
  }, btc15mBot] };
}

export function workspaceServer(workspace: BotWorkspace = savedWorkspace(), paperActivityCount = 1, beta = false) {
  workspace = JSON.parse(JSON.stringify(workspace)) as BotWorkspace;
  const writes: BotWorkspace[] = [];
  const botRevisions = new Map(workspace.bots.map((bot) => [bot.id, 1]));
  const paperActions: { action: string; botId: string }[] = [];
  const betaPaper = {
    time: 2_000_001 * betaRoundMs + 60_000,
    runs: [] as BetaRun[],
    fills: new Map<string, BetaFill[]>(),
  };
  const paperRuns: {
    id: string; bot_id: string; revision_number: number; target: unknown; status: string;
    market_ticker: string; sequence: number; started_at: string;
  }[] = [];
  const posts = [{
    id: otherPost, user_id: otherUser, author_name: "fellow.reader",
    body: "Try a smaller position in the final hour.", market_id: marketId,
    strategy: { ...starterStrategy, side: "no" }, created_at: createdAt,
    repost_of: null as string | null, original_author_name: null as string | null, paper_return: null as PaperReturnSnapshot | null,
  }];
  let comments: { id: string; post_id: string; user_id: string; author_name: string; body: string; created_at: string }[] = [];
  let likes: { post_id: string; user_id: string }[] = [];
  const fail = { read: false, feed: false, conflict: false, stop: false };
  let inserts = 0;
  const nextId = () => "30000000-0000-4000-8000-" + String(++inserts).padStart(12, "0");

  const activity = Array.from({ length: paperActivityCount }, (_, index) => ({
    sequence: paperActivityCount - index, observed_at: new Date(Date.parse(createdAt) - index * 10_000).toISOString(),
    market_ticker: "KXBTC15M-CURRENT", market_side: "yes",
    market_percent: 62.5, move_points: 2, return_percent: 0.25 - index * 0.05,
    trade: index === 0 ? { type: "entry", side: "yes", contracts: 2 } : null,
  }));

  function snapshot(run: (typeof paperRuns)[number], through = paperActivityCount): PaperReturnSnapshot | null {
    const points = activity.filter((entry) => entry.sequence <= through).slice(0, 32).reverse()
      .map(({ observed_at, return_percent, sequence }) => [observed_at, return_percent, sequence] as PaperReturnSnapshot["points"][number]);
    return points.length ? { revisionNumber: run.revision_number, points } : null;
  }

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const path = url.pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const deletedId = url.searchParams.get("id")?.slice(3);
    if (path.endsWith("/rpc/trading_profile")) return Response.json(beta ? "beta" : "public");
    if (beta && path.endsWith("/rpc/beta_paper_clock")) return Response.json(betaPaper.time);
    if (beta && path.endsWith("/beta_paper_runs")) {
      const before = Number(url.searchParams.get("round")?.slice(3) ?? Infinity);
      const limit = Number(url.searchParams.get("limit") ?? 21);
      return Response.json(betaPaper.runs.filter((run) => run.round < before).slice(0, limit));
    }
    if (beta && path.endsWith("/beta_paper_fills")) {
      return Response.json(betaPaper.fills.get(url.searchParams.get("run_id")?.slice(3) ?? "") ?? []);
    }
    if (beta && path.endsWith("/rpc/start_beta_paper_run")) {
      const revision = workspace.bots.find((bot) => bot.id === body.p_bot_id)?.revisions.at(-1);
      if (!revision || revision.number !== body.p_revision_number) return Response.json({ message: "Save first" }, { status: 400 });
      const run = { id: nextId(), bot_id: body.p_bot_id, revision_number: revision.number,
        strategy: revision.strategy, round: body.p_round, cash: betaStartingCash, outcome: null };
      betaPaper.runs.unshift(run);
      return Response.json(run.id);
    }
    if (path.endsWith("/rpc/read_bot_workspace")) {
      if (fail.read) return Response.json({ message: "Read unavailable" }, { status: 500 });
      return Response.json({
        ...workspace,
        bots: workspace.bots.map((bot) => ({ ...bot, syncRevision: botRevisions.get(bot.id) ?? 1 })),
      });
    }
    if (path.endsWith("/rpc/save_bot") && method === "POST") {
      if (fail.conflict) return Response.json({ message: "Workspace revision conflict" }, { status: 409 });
      const bot = body.p_bot;
      const index = workspace.bots.findIndex((item) => item.id === bot.id);
      if (index >= 0) workspace.bots[index] = bot;
      else workspace.bots.push(bot);
      const next = (botRevisions.get(bot.id) ?? 0) + 1;
      botRevisions.set(bot.id, next);
      writes.push(JSON.parse(JSON.stringify(workspace)));
      return Response.json(next);
    }
    if (path.endsWith("/rpc/delete_bot") && method === "POST") {
      workspace = {
        ...workspace,
        bots: workspace.bots.filter((bot) => bot.id !== body.p_bot_id),
        activeId: workspace.activeId === body.p_bot_id ? workspace.bots.find((bot) => bot.id !== body.p_bot_id)?.id ?? "" : workspace.activeId,
      };
      botRevisions.delete(body.p_bot_id);
      writes.push(JSON.parse(JSON.stringify(workspace)));
      return new Response(null, { status: 204 });
    }
    if (path.endsWith("/rpc/set_active_bot") && method === "POST") {
      workspace = { ...workspace, activeId: body.p_bot_id ?? "" };
      writes.push(JSON.parse(JSON.stringify(workspace)));
      return new Response(null, { status: 204 });
    }
    if (path.endsWith("/rpc/bot_paper_summaries")) {
      const latest = paperRuns.filter((run, index) => paperRuns.findIndex((candidate) => candidate.bot_id === run.bot_id) === index);
      return Response.json({
        deployedCount: latest.filter((run) => run.status !== "stopped" && run.status !== "complete").length,
        bots: Object.fromEntries(latest.map((run) => [run.bot_id, {
          deployed: run.status !== "stopped" && run.status !== "complete",
          runId: run.id, returns: snapshot(run),
        }])),
      });
    }
    if (path.endsWith("/rpc/publish_feed_bot_with_returns")) {
      const bot = workspace.bots.find((item) => item.id === body.p_bot_id);
      const revision = bot?.revisions.at(-1);
      const run = paperRuns.find((item) => item.id === body.p_run_id && item.bot_id === bot?.id);
      const returns = run && snapshot(run, body.p_through_sequence);
      if (!bot || !revision || !returns || returns.revisionNumber !== revision.number) {
        return Response.json({ message: "Returns unavailable" }, { status: 400 });
      }
      const post = {
        id: nextId(), created_at: createdAt, user_id: accountId, author_name: body.p_author_name, body: body.p_body,
        market_id: bot.suggestedMarketId, strategy: revision.strategy, paper_return: returns, repost_of: null, original_author_name: null,
      };
      posts.unshift(post);
      return Response.json(post);
    }
    if (path.endsWith("/bot_deployments")) {
      const id = url.searchParams.get("bot_id")?.slice(3);
      const run = paperRuns.find((item) => item.bot_id === id);
      return Response.json(run ? [{ status: run.status === "stopped" || run.status === "complete" ? "stopped" : "live" }] : []);
    }
    if (path.endsWith("/paper_runs")) {
      return Response.json(paperRuns.filter((run) => run.bot_id === url.searchParams.get("bot_id")?.slice(3)));
    }
    if (path.endsWith("/paper_activity")) {
      const before = Number(url.searchParams.get("sequence")?.slice(3) ?? paperActivityCount + 1);
      const limit = Number(url.searchParams.get("limit") ?? paperActivityCount);
      return Response.json(activity.filter((entry) => entry.sequence < before).slice(0, limit));
    }
    if (path.endsWith("/rpc/deploy_paper_bot")) {
      const bot = workspace.bots.find((item) => item.id === body.p_bot_id);
      const revision = bot?.revisions.at(-1);
      if (!revision || revision.number !== body.p_revision_number) return Response.json({ message: "Save first" }, { status: 400 });
      paperActions.push({ action: "deploy", botId: body.p_bot_id });
      const run = { id: nextId(), bot_id: body.p_bot_id, revision_number: revision.number,
        target: revision.kalshiTarget ?? { ticker: "KXBTC15M" }, status: "running",
        market_ticker: "KXBTC15M-CURRENT", sequence: 1, started_at: createdAt };
      paperRuns.unshift(run);
      return Response.json(run.id);
    }
    if (path.endsWith("/rpc/stop_paper_bot")) {
      if (fail.stop) return Response.json({ message: "Stop unavailable" }, { status: 500 });
      paperActions.push({ action: "stop", botId: body.p_bot_id });
      const run = paperRuns.find((item) => item.id === body.p_run_id);
      if (run && paperRuns.find((item) => item.bot_id === run.bot_id)?.id === run.id) run.status = "stopped";
      return new Response(null, { status: 204 });
    }
    if (path.endsWith("/feed_posts")) {
      if (method === "GET") {
        if (fail.feed) return Response.json({ message: "Feed unavailable" }, { status: 500 });
        return Response.json(url.searchParams.has("repost_of") ? posts.filter(({ repost_of }) => repost_of) : posts);
      }
      if (method === "POST") {
        const saved = { repost_of: null, original_author_name: null, ...body, id: nextId(), created_at: createdAt,
          paper_return: posts.find(({ id }) => id === body.repost_of)?.paper_return ?? null };
        posts.unshift(saved);
        return Response.json(saved, { status: 201 });
      }
      if (method === "DELETE") {
        const index = posts.findIndex(({ id }) => id === deletedId);
        return Response.json(index < 0 ? [] : posts.splice(index, 1).map(({ id }) => ({ id })));
      }
    }
    if (path.endsWith("/feed_likes")) {
      if (method === "GET") return Response.json(likes);
      if (method === "POST") likes.push(body);
      if (method === "DELETE") likes = likes.filter(({ post_id }) => post_id !== url.searchParams.get("post_id")?.slice(3));
      return new Response(null, { status: 204 });
    }
    if (path.endsWith("/feed_comments")) {
      if (method === "GET") return Response.json(comments);
      if (method === "POST") {
        const saved = { ...body, id: nextId(), created_at: createdAt };
        comments.push(saved);
        return Response.json(saved, { status: 201 });
      }
      if (method === "DELETE") {
        comments = comments.filter(({ id }) => id !== deletedId);
        return Response.json([{ id: deletedId }]);
      }
    }
    throw new Error("Unexpected Supabase request: " + method + " " + path);
  };

  return { fetch, writes, fail, paperActions, paperRuns, betaPaper };
}
