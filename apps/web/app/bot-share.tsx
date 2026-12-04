"use client";

import { returnsImagePath, type Bot } from "@diskari/workspace";
import { Download, ImageIcon, Send, Share2, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { BotDialog } from "./bot-dialog";
import { useDiskariWorkspace } from "./diskari";

function ReturnsPreview({ path }: { path: string }) {
  const [image, setImage] = useState<{ file: File; url: string }>();
  const [error, setError] = useState("");
  const [request, setRequest] = useState(0);
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    void (async () => {
      try {
        const response = await fetch(path, { signal: controller.signal });
        if (!response.ok) throw new Error("The image couldn’t be prepared.");
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        const file = new File([blob], "diskari-paper-returns.png", { type: "image/png" });
        url = URL.createObjectURL(file);
        setImage({ file, url });
      } catch {
        if (!controller.signal.aborted) setError("Couldn’t prepare the returns image.");
      }
    })();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, request]);

  async function share(file: File) {
    setSharing(true);
    setError("");
    try {
      await navigator.share({ files: [file] });
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === "AbortError")) setError("Couldn’t share the image.");
    } finally {
      setSharing(false);
    }
  }

  if (!image) return error
    ? <><p role="alert" className="notice error">{error}</p><button className="secondary-button" type="button" onClick={() => {
      setError(""); setRequest((current) => current + 1);
    }}>Try again</button></>
    : <p role="status" className="text-muted">Preparing returns image…</p>;

  const canShare = typeof navigator.share === "function" && navigator.canShare?.({ files: [image.file] });
  return <div className="bot-share-preview">
    {/* The preview and both actions use the same generated file. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={image.url} alt="Shareable chart showing this bot’s simulated paper return" />
    <div className="bot-share-options">
      <a className="primary-button" href={image.url} download={image.file.name}><Download size={16} /> Download PNG</a>
      {canShare && <button type="button" className="secondary-button" disabled={sharing} onClick={() => void share(image.file)}>
        <Share2 size={16} /> Share
      </button>}
      {error && <p role="alert" className="notice error">{error}</p>}
    </div>
  </div>;
}

export function BotShare({ bot, labeled = false }: { bot: Bot; labeled?: boolean }) {
  const { hosting } = useDiskariWorkspace();
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState("");
  const name = bot.revisions.at(-1)?.strategy.name || bot.draft.name.trim() || "Untitled strategy";
  const returns = hosting.returns(bot.id);

  function close() {
    setOpen(false);
    setPath("");
  }

  return <>
    <button className={labeled ? "secondary-button" : "icon-button"} type="button" aria-label={`Share ${name}`}
      onClick={() => setOpen(true)}>
      <Share2 size={16} aria-hidden="true" />{labeled && "Share"}
    </button>
    {open && <BotDialog title={path ? "Share returns image" : "Share bot"} onClose={close}>
      <button type="button" className="icon-button bot-dialog-close" aria-label="Close share" onClick={close}><X size={18} /></button>
      {path ? <ReturnsPreview path={path} /> : <div className="bot-share-options">
        <p className="text-muted">{name}</p>
        {bot.revisions.length > 0
          ? <Link className="secondary-button" href={`/feed?bot=${encodeURIComponent(bot.id)}`} onClick={close}><Send size={16} /> Post to Feed</Link>
          : <p className="text-muted">Save a revision to post to the Feed.</p>}
        <button className="secondary-button" type="button" disabled={!returns} onClick={() => {
          if (returns) setPath(returnsImagePath(bot.id, returns.runId, returns.snapshot));
        }}><ImageIcon size={16} /> Share returns image</button>
        {!returns && <p className="text-muted">{hosting.status(bot.id) === "checking" ? "Checking for paper returns…"
          : hosting.status(bot.id) === "unavailable" ? "Paper returns are unavailable." : "No returns yet."}</p>}
      </div>}
    </BotDialog>}
  </>;
}
