"use client";

import {
  ChevronDown, FlaskConical, LayoutGrid, Newspaper, Plus, Settings, SlidersHorizontal, User,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSelectedLayoutSegment } from "next/navigation";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import { trialEndLabel, trialStatus, trialTimeRemaining, type AccountPlan, type CommunityExample, type Market } from "@diskari/core";
import { createSupabaseWorkspaceStore, useBetaPaper, useBotChatSession, useBotHosting, useChatReplays, useWorkspace } from "@diskari/workspace";
import { createClient } from "../utils/supabase/client";
import { Brand } from "./brand";
import { BotHosting } from "./bot-hosting";
import { ReplayScreen } from "./replay-screen";
import { Feed } from "./feed";
import { ManagedAccounts } from "./managed-accounts";
import { PaperBetaScreen } from "./paper-beta";
import { SignOutButton } from "./sign-out-button";

const strategyProposalUrl = "/api/strategy-proposals";
const replayStorage = {
  read: async (key: string) => window.localStorage.getItem(key),
  write: async (key: string, value: string) => window.localStorage.setItem(key, value),
};
const syncLabels = {
  loading: "Loading workspace…", saved: "Synced to your account",
  saving: "Syncing changes…", error: "Sync unavailable", conflict: "Sync paused",
};

const pages = {
  feed: { nav: "Feed", title: "Feed", text: "Share a strategy and compare replay notes", icon: Newspaper },
  bots: { nav: "My bots", title: "My bots", text: "Open a strategy to edit its rules or run a replay", icon: LayoutGrid },
  replay: { nav: "Replay", title: "Historical replay", text: "Test a saved strategy or compare two revisions on the same quote history", icon: FlaskConical },
  settings: { nav: "Settings", title: "Settings", text: "Manage your account and Kalshi connection", icon: Settings },
} as const;
type Page = keyof typeof pages;
const desktopPages = ["feed", "bots", "replay"] as const;
const mobilePages = [...desktopPages, "settings"] as const;
const betaPages = {
  ...pages,
  bots: { ...pages.bots, text: "Open a strategy to edit its rules or enter a paper round" },
  replay: { ...pages.replay, nav: "Paper trading", title: "Paper trading", text: "Run one strategy each round with simulated cash" },
  settings: { ...pages.settings, text: "Manage your account" },
};
const betaDesktopPages = ["replay", "bots"] as const;
const betaMobilePages = [...betaDesktopPages, "settings"] as const;

function accountName(email: string) {
  const name = email.split("@")[0]?.trim();
  return name || "Account";
}

const WorkspaceContext = createContext<{
  model: ReturnType<typeof useWorkspace>;
  hosting: ReturnType<typeof useBotHosting>;
  beta: boolean;
  betaClient: ReturnType<typeof createClient> | null;
  betaPaper: ReturnType<typeof useBetaPaper>;
  imports: Market[];
  chatReplays: ReturnType<typeof useChatReplays>;
  chatSession: ReturnType<typeof useBotChatSession>;
  addImport: (market: Market) => void;
  fork: (example: CommunityExample) => void;
  save: () => ReturnType<ReturnType<typeof useWorkspace>["save"]>;
  createBot: () => void;
  accountId: string;
  email: string;
  plan: AccountPlan;
} | null>(null);

export function useDiskariWorkspace() {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error("Workspace provider is missing.");
  return workspace;
}

function AccountMenu({ email, disabled, current }: { email: string; disabled: boolean; current: boolean }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const username = accountName(email);

  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    function onPointer(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return <div className="account-menu" ref={root} onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    {open && <div className="account-popover" id="account-menu" role="menu" aria-label="Account" onKeyDown={(event) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')];
      const next = items.indexOf(document.activeElement as HTMLElement) + (event.key === "ArrowDown" ? 1 : -1);
      event.preventDefault();
      items[(next + items.length) % items.length]?.focus();
    }}>
      <Link role="menuitem" href="/settings" onNavigate={() => setOpen(false)}><Settings size={16} aria-hidden="true" /> Settings</Link>
      <SignOutButton className="account-menu-item" disabled={disabled} menuitem />
    </div>}
    <button ref={trigger} type="button" className={`account-trigger ${current ? "current" : ""}`} aria-haspopup="menu"
      aria-controls={open ? "account-menu" : undefined} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      <span className="account-avatar"><User size={16} aria-hidden="true" /></span>
      <span className="account-name">{username}</span>
      <ChevronDown className="account-chevron" size={16} aria-hidden="true" />
    </button>
  </div>;
}

export function Diskari({ accountId, email, plan, beta = false, children }: {
  accountId: string; email: string; plan: AccountPlan; beta?: boolean; children: ReactNode;
}) {
  const planRouter = useRouter();
  useEffect(() => {
    const remaining = trialTimeRemaining(plan);
    if (plan.role === "admin" || plan.activePlan || remaining === 0) return;
    const timer = setTimeout(() => planRouter.refresh(), remaining);
    return () => clearTimeout(timer);
  }, [plan, planRouter]);
  const store = useMemo(() => createSupabaseWorkspaceStore(createClient, accountId), [accountId]);
  const hosting = useBotHosting(createClient, accountId, !beta);
  const betaClient = useMemo(() => beta ? createClient() : null, [beta]);
  const betaPaper = useBetaPaper(betaClient);
  const refreshPaper = betaPaper.refreshNow;
  useEffect(() => {
    if (!beta) return;
    function resume() {
      if (document.visibilityState === "visible") refreshPaper();
    }
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", refreshPaper);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", refreshPaper);
    };
  }, [beta, refreshPaper]);
  const pathname = usePathname();
  const model = useWorkspace(store, replayStorage, accountId, strategyProposalUrl, pathname === "/bots/new", beta);
  const chatReplays = useChatReplays(accountId, replayStorage, "/api/kalshi/replay");
  const router = useRouter();
  const segment = useSelectedLayoutSegment();
  const page: Page = segment === "bots" || segment === "replay" || segment === "settings" ? segment : "feed";
  const detailId = page === "bots" ? pathname.match(/^\/bots\/([^/]+)$/)?.[1] : undefined;
  const detailBot = detailId && detailId !== "new" ? model.state.bots.find((item) => item.id === detailId) : undefined;
  const chatting = detailId === "new" || Boolean(detailId && (!model.ready || detailBot));
  const [imports, setImports] = useState<Market[]>([]);
  const [status, setStatus] = useState<{ page: Page; message: string } | null>(null);
  const chatSession = useBotChatSession(model, strategyProposalUrl, (id) => {
    setStatus({ page: "bots", message: "New bot created." });
    router.replace(`/bots/${id}`);
  }, { kalshi: !beta, beta });
  const pageLabels = beta ? betaPages : pages;
  const current = pageLabels[page];

  function navigationLink(key: Page) {
    const item = pageLabels[key];
    const Icon = item.icon;
    return <Link key={key} href={`/${key}`} className={`nav-link ${key === page ? "active" : ""}`}
      aria-current={key === page ? (pathname === `/${key}` ? "page" : "location") : undefined}
      onNavigate={() => setStatus(null)}><Icon size={16} aria-hidden="true" /><span>{item.nav}</span></Link>;
  }

  function fork(example: CommunityExample) {
    if (!model.ready) return;
    const created = model.fork(example);
    setStatus({ page: "bots", message: "Private fork created." });
    router.push(`/bots/${created.id}`);
  }

  function save() {
    const revision = model.save();
    if (revision) setStatus({ page: "bots", message: `Version ${revision.number} created.` });
    return revision;
  }

  function createBot() {
    const id = model.commitNew();
    if (!id) return;
    setStatus({ page: "bots", message: "New bot created." });
    router.push(`/bots/${id}`);
  }

  return <div className="app-shell">
    <a className="skip-link" href="#main">Skip to content</a>
    <aside className="sidebar">
      <Brand href={beta ? "/replay" : "/feed"} onNavigate={() => setStatus(null)} />
      <nav className="desktop-nav" aria-label="Workspace">
        {(beta ? betaDesktopPages : desktopPages).map(navigationLink)}
      </nav>
      <div className="sidebar-bots">
        <div className="sidebar-bots-heading"><h2>Saved bots</h2>
          <Link className="new-bot" href="/bots/new" aria-label="New bot" aria-current={pathname === "/bots/new" ? "page" : undefined}
            onNavigate={() => setStatus(null)}><Plus size={16} aria-hidden="true" /></Link>
        </div>
        {model.ready && model.state.bots.length === 0 && <p className="sidebar-empty">No bots yet</p>}
        <ul>{model.ready && model.state.bots.map((bot) => <li key={bot.id}><Link className={`bot-link ${pathname === `/bots/${bot.id}` ? "selected" : ""}`}
          href={`/bots/${bot.id}`} aria-labelledby={`sidebar-bot-name-${bot.id}`} aria-describedby={beta ? undefined : `sidebar-bot-hosting-${bot.id}`}
          aria-current={pathname === `/bots/${bot.id}` ? "page" : undefined} onNavigate={() => setStatus(null)}>
          {beta ? <SlidersHorizontal size={16} aria-hidden="true" />
            : <BotHosting id={`sidebar-bot-hosting-${bot.id}`} status={hosting.status(bot.id)} dotOnly />}
          <span id={`sidebar-bot-name-${bot.id}`} className="sidebar-bot-name">{bot.draft.name.trim() || "Untitled strategy"}</span>
        </Link></li>)}</ul>
      </div>
      <AccountMenu email={email} disabled={model.syncStatus === "saving"} current={page === "settings"} />
    </aside>

    <div className="app-main">
      <main className={`main-content ${chatting ? "bot-chat" : page}-main`} id="main" tabIndex={-1}>
        {page === "feed" ? <h1 className="sr-only">{current.title}</h1>
          : !detailId && <header className="screen-heading"><h1>{current.title}</h1><p>{current.text}</p></header>}
        <div className="sr-only" role="status">{status?.page === page ? status.message : ""}</div>
        {model.storageError ? <div className="workspace-notice notice error">
          <p role="alert">{model.storageError}</p>
          {model.syncStatus === "conflict"
            ? <button className="secondary-button" onClick={model.reloadWorkspace}>Discard unsynced edits and reload</button>
            : <button className="secondary-button" onClick={model.retrySync}>{model.ready ? "Retry sync" : "Retry loading"}</button>}
        </div> : (page === "bots" || !model.ready) && <p className="workspace-sync" role="status">{syncLabels[model.syncStatus]}</p>}
        <WorkspaceContext.Provider value={{ model, hosting, beta, betaClient, betaPaper, imports, chatReplays, chatSession, fork, save, createBot, accountId, email, plan,
          addImport: (market) => setImports((currentImports) => [
            ...currentImports.filter((item) => item.id !== market.id), market,
          ]),
        }}>
          {children}
        </WorkspaceContext.Provider>
      </main>
    </div>
    <nav className="mobile-nav" aria-label="Workspace">
      {(beta ? betaMobilePages : mobilePages).map(navigationLink)}
    </nav>
  </div>;
}

export function WorkspaceScreen({ page, shareBot, comparisonId, postId }: {
  page: Exclude<Page, "bots">; shareBot?: string; comparisonId?: string; postId?: string;
}) {
  const router = useRouter();
  const { model, imports, fork, addImport, accountId, email, plan, beta, betaPaper, betaClient, hosting } = useDiskariWorkspace();

  if (page === "settings") return <div className="settings-stack">
    <section className="panel account-panel account-summary">
      <div className="panel-heading">
        <span className="feature-icon"><User size={16} aria-hidden="true" /></span>
        <div>
          <h2>Account</h2><p>{email ? `Signed in as ${email}` : "Signed in"}</p>
          <p>{trialStatus(plan)}</p>
          {plan.trialEndsAt && <p>Trial ends {trialEndLabel(plan)}</p>}
        </div>
      </div>
      <SignOutButton className="secondary-button" disabled={model.syncStatus === "saving"} />
    </section>
    {plan.role === "admin" && <ManagedAccounts />}
  </div>;
  if (beta) return <PaperBetaScreen paper={betaPaper} client={betaClient} />;
  if (page === "feed") return <Feed onFork={fork} ready={model.ready} bots={model.state.bots} accountId={accountId} email={email}
    shareBot={shareBot} paperFor={hosting.returns} postId={postId} comparisonId={comparisonId}
    comparisonShare={model.comparisonShare} clearComparison={() => model.setComparisonShare(null)} />;
  if (!model.ready) return null;
  if (!model.bot) return <section className="panel missing-bot">
    <h2>No bot to replay</h2>
    <p>Create a bot and save a revision to run it on historical quotes</p>
    <Link href="/bots/new" className="primary-button"><Plus size={16} aria-hidden="true" /> New bot</Link>
  </section>;
  return <ReplayScreen key={model.bot.id} model={model} imports={imports}
    addImport={addImport} editBot={() => router.push(`/bots/${model.bot.id}`)} />;
}
