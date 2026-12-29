"use client";

import { botDeploymentLabel, type FeedSuggestionLink } from "@diskari/workspace";
import { GitFork, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BotChat } from "./bot-chat";
import { BotShare } from "./bot-share";
import { PaperReturnMini } from "./chart";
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
    {!beta && hosting.deployedCount !== undefined && <p className="bot-index-deployed" role="status">{hosting.deployedCount} deployed</p>}
    {bots.length === 0 ? <p className="text-muted bot-index-empty">No bots yet. Create one to start a strategy.</p> : <ul className="bot-index-list">
      {bots.map((bot) => {
        const latest = bot.revisions.at(-1);
        const name = botName(bot.draft.name);
        const status = hosting.status(bot.id);
        const returns = hosting.returns(bot.id);
        return <li key={bot.id} className="bot-index-row">
          <Link href={`/bots/${bot.id}`} className="bot-index-summary">
            <span className="bot-index-description">
              <span className="bot-index-title">{name}</span>
              {!beta && <span className={`deployment-label ${status}`}>{botDeploymentLabel[status]}</span>}
              {(!latest || beta) && <span className="text-muted">{latest ? `Version ${latest.number}` : "Draft"}</span>}
              {bot.draft.description.trim() && <span className="text-muted">{bot.draft.description}</span>}
              {bot.source && <span className="bot-index-source"><GitFork size={14} /> Forked from {bot.source.name} by @{bot.source.creator}</span>}
            </span>
            {!beta && (returns
              ? <PaperReturnMini snapshot={returns.snapshot} inactive={status === "inactive"} />
              : status === "inactive" || status === "hosted" ? <span className="text-muted">No returns yet</span> : null)}
          </Link>
          {!beta && <BotShare bot={bot} />}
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

export function BotDetail({ id, suggestion }: { id: string; suggestion?: FeedSuggestionLink }) {
  const { model, hosting, beta, betaPaper, betaClient } = useDiskariWorkspace();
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
  return <BotChat key={JSON.stringify([id, suggestion])} intent="save" suggestion={beta ? undefined : suggestion}
    hosting={!beta && <BotHosting status={hosting.status(id)} />}
    paper={beta ? <BetaEnrollment model={model} betaPaper={betaPaper} client={betaClient} /> : <PaperDeployment model={model} deployedCount={hosting.deployedCount} onDeploymentChange={hosting.refresh} />}
    toolbar={<>{!beta && <BotShare bot={saved} labeled />}<DeleteBot id={saved.id} name={botName(saved.draft.name)} redirect /></>} />;
}
