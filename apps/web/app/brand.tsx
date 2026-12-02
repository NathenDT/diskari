import { Activity } from "lucide-react";
import Link from "next/link";

export function Brand({ href = "/", onNavigate }: { href?: string; onNavigate?: () => void }) {
  return <Link className="brand" href={href} aria-label="Diskari home" onNavigate={onNavigate}>
    <Activity className="brand-mark" size={24} strokeWidth={1.75} aria-hidden="true" />
    <span>Diskari</span>
  </Link>;
}
