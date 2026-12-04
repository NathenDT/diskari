"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

export function BotDialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const trigger = document.activeElement;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    return () => {
      if (dialog.open && typeof dialog.close === "function") dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  return <dialog ref={ref} className="bot-dialog" aria-labelledby={id} onCancel={(event) => {
    event.preventDefault();
    onClose();
  }}>
    <h2 id={id}>{title}</h2>
    {children}
  </dialog>;
}
