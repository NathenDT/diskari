import { botHostingLabel, type BotHostingStatus } from "@diskari/workspace";

export function BotHosting({ status, id }: { status: BotHostingStatus; id?: string }) {
  return <span id={id} className={`bot-hosting ${status}`}>
    <span className="bot-hosting-dot" aria-hidden="true" />
    {botHostingLabel[status]}
  </span>;
}
