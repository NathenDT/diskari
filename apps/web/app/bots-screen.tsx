"use client";

import { sideLabel } from "@diskari/core";
import { GitFork, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BotChat } from "./bot-chat";
import { BotHosting } from "./bot-hosting";
import { PaperDeployment } from "./paper-deployment";
import { BetaEnrollment } from "./paper-beta";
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
    : <button type="button" className="icon-button" aria-label={`Delete ${name}`} onClick={() => setConfirming(true)}><Trash2 size={16} aria-hidden="true" /></button>;
}

export function BotList() {
  const { model, hosting, beta } = useDiskariWorkspace();
  if (!model.ready) return null;
  const bots = model.state.bots;
  return <section className="panel bot-index" aria-labelledby="bot-index-title">
    <div className="bot-index-actions">
      <h2 id="bot-index-title">{bots.length === 1 ? "1 strategy" : `${bots.length} strategies`}</h2>
      <Link className="primary-button" href="/bots/new"><Plus size={16} aria-hidden="true" /> New bot</Link>
    </div>
    {bots.length === 0 ? <p className="text-muted bot-index-empty">No bots yet. Create one to start a strategy.</p> : <ul className="bot-index-list">
      {bots.map((bot) => {
        const latest = bot.revisions.at(-1);
        const name = botName(bot.draft.name);
        return <li key={bot.id} className="bot-index-row">
          <Link href={`/bots/${bot.id}`}>
            <span className="bot-index-title">{name}</span>
            {bot.draft.description.trim() && <p>{bot.draft.description}</p>}
            <span className="bot-index-meta">
              <span className={`side-tag ${bot.draft.side}`}><span aria-hidden="true" /> {sideLabel(bot.draft.side)}</span>
              {!beta && <BotHosting status={hosting.status(bot.id)} />}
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
  return <BotChat intent="create" />;
}

export function BotDetail({ id }: { id: string }) {
  const { model, hosting, beta, betaPaper } = useDiskariWorkspace();
  const saved = model.state.bots.find((item) => item.id === id);
  useEffect(() => {
    if (model.ready && saved) model.select(saved.id);
  }, [model, saved]);
  if (!model.ready) return null;
  if (!saved) return <section className="panel missing-bot">
    <h1>This bot is not in your account.</h1>
    <p>The link may be out of date.</p>
    <Link className="secondary-button" href="/bots">Back to bots</Link>
  </section>;
  if (model.bot?.id !== id) return null;
  return <BotChat key={saved.id} intent="save" hosting={!beta && <BotHosting status={hosting.status(id)} />}
    paper={beta ? <BetaEnrollment model={model} betaPaper={betaPaper} /> : <PaperDeployment model={model} onDeploymentChange={hosting.refresh} />}
    toolbar={<DeleteBot id={saved.id} name={botName(saved.draft.name)} redirect />} />;
}
