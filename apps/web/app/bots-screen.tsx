"use client";

import { GitFork, LayoutGrid, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { btc15mBot } from "@diskari/workspace";
import { KalshiMarket } from "./kalshi-market";
import { Assistant, RuleEditor, StrategyPreview } from "./builder";
import { useDiskariWorkspace } from "./diskari";

function botName(name: string) {
  return name.trim() || "Untitled strategy";
}

function DeleteBot({ id, name, redirect }: { id: string; name: string; redirect?: boolean }) {
  const { model } = useDiskariWorkspace();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  function remove() {
    if (!model.remove(id)) return;
    if (redirect) router.push("/bots");
  }
  if (confirming) return <div className="bot-delete-confirm">
    <span>Delete {name}?</span>
    <button type="button" className="secondary-button" onClick={() => setConfirming(false)}>Cancel</button>
    <button type="button" className="secondary-button" onClick={remove}>Delete</button>
  </div>;
  return redirect
    ? <button type="button" className="secondary-button" onClick={() => setConfirming(true)}><Trash2 size={16} /> Delete bot</button>
    : <button type="button" className="icon-button" aria-label={`Delete ${name}`} onClick={() => setConfirming(true)}><Trash2 size={15} /></button>;
}

function Builder({ intent }: { intent: "create" | "save" }) {
  const router = useRouter();
  const { model, save, createBot } = useDiskariWorkspace();
  const onSave = intent === "create" ? createBot : save;
  const onReplay = intent === "create" ? createBot : () => { if (save()) router.push("/replay"); };
  return <div className="builder-grid">
    <div className="screen-stack">
      <Assistant model={model} />
      <RuleEditor model={model} onSave={onSave} intent={intent} />
    </div>
    <StrategyPreview model={model} onReplay={onReplay} intent={intent} />
  </div>;
}

export function BotList() {
  const { model } = useDiskariWorkspace();
  if (!model.ready) return null;
  const bots = model.state.bots;
  return <section className="panel bot-index" aria-labelledby="bot-index-title">
    <div className="panel-heading">
      <span className="feature-icon"><LayoutGrid size={19} /></span>
      <div>
        <h2 id="bot-index-title">Saved bots</h2>
        <p>{bots.length === 1 ? "1 strategy" : `${bots.length} strategies`}</p>
      </div>
      <Link className="primary-button bot-index-action" href="/bots/new"><Plus size={16} /> New bot</Link>
    </div>
    {bots.length === 0 ? <p className="text-muted">No bots yet. Create one to start a strategy.</p> : <ul className="bot-index-list">
      {bots.map((bot) => {
        const latest = bot.revisions.at(-1);
        const name = botName(bot.draft.name);
        return <li key={bot.id} className="bot-index-row">
          <Link href={`/bots/${bot.id}`}>
            <span className="bot-index-title">{name}</span>
            {bot.draft.description.trim() && <p>{bot.draft.description}</p>}
            <span className="bot-index-meta">
              <span className={`side-tag ${bot.draft.side}`}><span /> {bot.draft.side.toUpperCase()}</span>
              <span className={`revision-tag ${latest ? "" : "unsaved"}`}>{latest ? `Version ${latest.number}` : "Draft"}</span>
              {bot.source && <span className="bot-index-source"><GitFork size={14} /> Forked from {bot.source.name} by @{bot.source.creator}</span>}
            </span>
          </Link>
          <DeleteBot id={bot.id} name={name} />
        </li>;
      })}
    </ul>}
  </section>;
}

export function BotCreate() {
  const { model } = useDiskariWorkspace();
  if (!model.ready) return null;
  return <Builder intent="create" />;
}

export function BotDetail({ id }: { id: string }) {
  const { model } = useDiskariWorkspace();
  const saved = model.state.bots.find((item) => item.id === id);
  useEffect(() => {
    if (model.ready && saved) model.select(saved.id);
  }, [model, saved]);
  if (!model.ready) return null;
  if (!saved) return <section className="panel missing-bot">
    <h2>This bot is not in your account.</h2>
    <p>The link may be out of date.</p>
    <Link className="secondary-button" href="/bots">Back to bots</Link>
  </section>;
  if (model.bot?.id !== id) return null;
  return <div className="screen-stack">
    <KalshiMarket series={saved.kalshiSeries ?? ""} showSignal={saved.id === btc15mBot.id} />
    <div className="bot-detail-delete"><DeleteBot id={saved.id} name={botName(saved.draft.name)} redirect /></div>
    <Builder intent="save" />
  </div>;
}
