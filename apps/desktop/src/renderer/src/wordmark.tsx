import { cn } from "@/lib/utils";

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("font-heading tracking-tight", className)} aria-label="Kom">
      <span aria-hidden>
        <span className="text-muted-foreground">.kom</span>
        munity
      </span>
    </span>
  );
}
