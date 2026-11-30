"use client";

import {
  Activity, ArrowDownToLine, Bell, ChevronRight, Compass, Database, FlaskConical,
  LayoutGrid, Plus, Save, TerminalSquare,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSelectedLayoutSegment } from "next/navigation";
import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import type { CommunityExample, Market } from "@diskari/core";
import { createSupabaseWorkspaceStore, useWorkspace } from "@diskari/workspace";
import { createClient } from "../utils/supabase/client";
import { Assistant, RuleEditor, StrategyPreview } from "./builder";
import { ReplayScreen } from "./replay-screen";
import { Discover } from "./discover";
import { SignOutButton } from "./sign-out-button";

const replayStorage = {
  read: async (key: string) => window.localStorage.getItem(key),
  write: async (key: string, value: string) => window.localStorage.setItem(key, value),
};
const syncLabels = {
  loading: "Loading from Supabase…", saved: "Synced to your account",
  saving: "Syncing to Supabase…", error: "Sync unavailable", conflict: "Sync paused",
};

const pages = {
  discover: { nav: "Discover", title: "Discover Bots", text: "Explore fictional community strategies, fork a bot, and try the feedback", icon: Compass },
  bots: { nav: "My Bots", title: "Strategy Builder", text: "Build and refine event market strategies", icon: LayoutGrid },
  replay: { nav: "Replay", title: "Historical Replay", text: "Replay a strategy or compare two revisions on the same quote history", icon: FlaskConical },
} as const;
type Page = keyof typeof pages;

const WorkspaceContext = createContext<{
  model: ReturnType<typeof useWorkspace>;
  imports: Market[];
  addImport: (market: Market) => void;
  navigate: (page: Page) => void;
  fork: (example: CommunityExample, comment?: CommunityExample["comments"][number]) => void;
  save: () => void;
} | null>(null);

export function Diskari({ accountId, children }: { accountId: string; children: ReactNode }) {
  const store = useMemo(() => createSupabaseWorkspaceStore(createClient, accountId), [accountId]);
  const model = useWorkspace(store, replayStorage, accountId, "/api/strategy-proposals");
  const router = useRouter();
  const segment = useSelectedLayoutSegment();
  const page = segment === "bots" || segment === "replay" ? segment : "discover";
  const [imports, setImports] = useState<Market[]>([]);
  const [status, setStatus] = useState<{ page: Page; message: string } | null>(null);
  const current = pages[page];
  const botName = model.bot.draft.name.trim() || "Untitled strategy";

  function navigate(next: Page) {
    setStatus(null);
    if (next === page) window.scrollTo({ top: 0, behavior: "instant" });
    else router.push(`/${next}`);
  }

  function create() {
    model.create();
    navigate("bots");
    setStatus({ page: "bots", message: "New strategy created." });
  }

  function fork(example: CommunityExample, comment?: CommunityExample["comments"][number]) {
    if (!model.ready) return;
    model.fork(example, comment ?? null);
    navigate("bots");
    setStatus({ page: "bots", message: comment ? "Feedback added to your private fork." : "Private fork created." });
  }

  function save() {
    const revision = model.save();
    if (revision) setStatus({ page: "bots", message: `Version ${revision.number} created.` });
  }

  function nav(className: string) {
    return <nav className={className} aria-label="Workspace">
      {(Object.keys(pages) as Page[]).map((key) => {
        const item = pages[key];
        const Icon = item.icon;
        return <Link key={key} href={`/${key}`} className={`nav-link ${key === page ? "active" : ""}`} aria-current={key === page ? "page" : undefined}
          onNavigate={() => setStatus(null)}><Icon size={19} /><span>{item.nav}</span>{key === page && <ChevronRight className="nav-chevron" size={15} />}</Link>;
      })}
    </nav>;
  }

  return <div className="app-shell">
    <aside className="sidebar">
      <Link className="brand" href="/discover" aria-label="Diskari home" onNavigate={() => setStatus(null)}>
        <span className="brand-mark"><Activity size={24} strokeWidth={2.5} /></span><span>Diskari<span className="brand-period">.</span></span>
      </Link>
      <button className="primary-button new-button" onClick={create} disabled={!model.ready}><Plus size={18} /> New bot</button>
      {nav("desktop-nav")}
      <div className="sidebar-bots">
        <h2>Your strategies</h2>
        <ul>{model.ready && model.state.bots.map((bot) => <li key={bot.id}><button className={`bot-link ${bot.id === model.bot.id && page === "bots" ? "selected" : ""}`}
          aria-pressed={bot.id === model.bot.id && page === "bots"} onClick={() => { model.select(bot.id); navigate("bots"); }}>
          <Bell size={15} /><span>{bot.draft.name.trim() || "Untitled strategy"}</span></button></li>)}</ul>
      </div>
      <div className="sidebar-footer"><span className="local-icon"><Database size={16} /></span><div><strong>Cloud workspace</strong><span>{syncLabels[model.syncStatus]}</span></div></div>
    </aside>

    <div className="app-main">
      <header className="topbar">
        <div className="breadcrumb"><span><TerminalSquare size={16} /> Workspace</span><ChevronRight size={14} /><strong>{page === "bots" && model.ready ? botName : current.nav}</strong></div>
        <Link className="brand mobile-brand" href="/discover" aria-label="Diskari home" onNavigate={() => setStatus(null)}>
          <span className="brand-mark"><Activity size={21} strokeWidth={2.5} /></span><span>Diskari<span className="brand-period">.</span></span>
        </Link>
        <div className="top-actions">
          {page === "bots" && <>
            <button className="secondary-button mobile-new" aria-label="New bot" onClick={create} disabled={!model.ready}><Plus size={18} /></button>
            <button className="secondary-button top-save" aria-label="Save revision" disabled={!model.ready || !model.dirty || !model.validation.success} onClick={save}><Save size={16} /> <span>Save revision</span></button>
          </>}
          <SignOutButton disabled={model.syncStatus === "saving"} />
        </div>
      </header>
      <main className="main-content" id="main">
        <div className="screen-heading"><div><h1>{current.title}</h1><p>{current.text}</p></div>
          {page === "bots" && model.ready && <div className="builder-selection">
            <label className="sr-only" htmlFor="bot-select">Active bot</label>
            <select id="bot-select" value={model.bot.id} onChange={(event) => model.select(event.target.value)}>
              {model.state.bots.map((bot) => <option key={bot.id} value={bot.id}>{bot.draft.name.trim() || "Untitled strategy"}</option>)}
            </select>
          </div>}
          {page === "replay" && <span className="heading-detail"><ArrowDownToLine size={15} /> Quote history</span>}
        </div>
        <div className="sr-only" role="status">{status?.page === page ? status.message : ""}</div>
        {model.storageError ? <div className="workspace-notice notice error">
          <p role="alert">{model.storageError}</p>
          {model.syncStatus === "conflict"
            ? <button className="secondary-button" onClick={model.reloadWorkspace}>Discard unsynced edits and reload</button>
            : <button className="secondary-button" onClick={model.retrySync}>{model.ready ? "Retry sync" : "Retry loading"}</button>}
        </div> : (page === "bots" || !model.ready) && <p className="workspace-sync" role="status">{syncLabels[model.syncStatus]}</p>}
        <WorkspaceContext.Provider value={{ model, imports, navigate, fork, save,
          addImport: (market) => setImports((currentImports) => [...currentImports, market]),
        }}>
          {children}
        </WorkspaceContext.Provider>
      </main>
    </div>
    {nav("mobile-nav")}
  </div>;
}

export function WorkspaceScreen({ page }: { page: Page }) {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error("Workspace provider is missing.");
  const { model, imports, navigate, fork, save, addImport } = workspace;

  if (page === "discover") return <Discover onFork={fork} ready={model.ready} />;
  if (!model.ready) return null;
  if (page === "replay") return <ReplayScreen key={model.bot.id} model={model} imports={imports}
    addImport={addImport} editBot={() => navigate("bots")} />;
  return <div className="builder-grid">
    <div className="screen-stack">
      <Assistant model={model} />
      <RuleEditor model={model} onSave={save} />
    </div>
    <StrategyPreview model={model} onReplay={() => { if (model.save()) navigate("replay"); }} />
  </div>;
}
