import { botHostingLabel, type BotHostingStatus } from "@diskari/workspace";

export function BotHosting({ status, id, dotOnly = false }: { status: BotHostingStatus; id?: string; dotOnly?: boolean }) {
  const label = botHostingLabel[status];
  if (dotOnly) return <span id={id} className={`sidebar-hosting ${status}`} title={label}>
    <span className="sr-only">{label}</span>
  </span>;
  return <span id={id} className={`bot-hosting ${status}`}>
    <span className="bot-hosting-dot" aria-hidden="true" />
    {label}
  </span>;
}
