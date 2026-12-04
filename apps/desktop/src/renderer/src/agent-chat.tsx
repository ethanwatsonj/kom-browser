import { useEffect, useRef, useState } from "react";
import { isHomeChatId, jobBoardFromUrl, scoreToConfidence, type Community } from "@kom/core";
import { NavArrowRight, Send, SoundHigh, Square, Xmark } from "iconoir-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { kom } from "./api";
import type { ChatPageEdit, ChatRecommendation, ChatResult, ChatTurn, ConsideredResult } from "./types";

export function AgentChat({
  community,
  open,
  ttsEnabled,
  onClose,
  onLooked,
  onBoardChanged,
  onOpenUrl,
}: {
  community: Community;
  open: boolean;
  ttsEnabled: boolean;
  onClose: () => void;
  onLooked: () => Promise<void>;
  onBoardChanged?: () => Promise<void> | void;
  onOpenUrl?: (url: string) => void;
}) {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [thinkingSteps, setThinkingSteps] = useState<string[]>([]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const onLookedRef = useRef(onLooked);
  const onBoardChangedRef = useRef(onBoardChanged);
  const historyByCommunity = useRef(new Map<string, ChatTurn[]>());
  const activeCommunityId = useRef<string | null>(null);
  const turnsRef = useRef<ChatTurn[]>([]);
  const ttsEnabledRef = useRef(ttsEnabled);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const speakTokenRef = useRef(0);
  onLookedRef.current = onLooked;
  onBoardChangedRef.current = onBoardChanged;
  turnsRef.current = turns;
  ttsEnabledRef.current = ttsEnabled;

  function stopSpeech() {
    speakTokenRef.current += 1;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
  }

  async function playSpeech(text: string, options?: { force?: boolean }) {
    const trimmed = text.trim();
    const force = Boolean(options?.force);
    if (!trimmed || (!force && !ttsEnabledRef.current)) return;
    stopSpeech();
    const token = speakTokenRef.current;
    try {
      const result = await kom().speak({ text: trimmed });
      if (token !== speakTokenRef.current) return;
      if (!force && !ttsEnabledRef.current) return;
      const bytes = Uint8Array.from(atob(result.audioBase64), (char) => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: result.mimeType || "audio/mpeg" }));
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => {
        if (audioUrlRef.current === url) {
          URL.revokeObjectURL(url);
          audioUrlRef.current = null;
          audioRef.current = null;
        }
      };
      await audio.play();
    } catch (error) {
      if (token !== speakTokenRef.current) return;
      toast.error(error instanceof Error ? error.message : "Could not play voice.");
    }
  }

  useEffect(() => {
    const communityId = community.id;

    if (!open) {
      if (activeCommunityId.current) {
        const snapshot = turnsRef.current;
        historyByCommunity.current.set(activeCommunityId.current, snapshot);
        void persistHistory(activeCommunityId.current, snapshot);
        void kom().stopChat(activeCommunityId.current).catch(() => undefined);
      }
      stopSpeech();
      setDraft("");
      setBusy(false);
      setThinkingSteps([]);
      if (activeCommunityId.current && activeCommunityId.current !== communityId) {
        activeCommunityId.current = null;
        setTurns([]);
      }
      return;
    }

    if (activeCommunityId.current === communityId && turnsRef.current.length > 0) {
      return;
    }

    if (activeCommunityId.current && activeCommunityId.current !== communityId) {
      const previousId = activeCommunityId.current;
      const snapshot = turnsRef.current;
      historyByCommunity.current.set(previousId, snapshot);
      void persistHistory(previousId, snapshot);
      void kom().stopChat(previousId).catch(() => undefined);
      stopSpeech();
    }

    activeCommunityId.current = communityId;
    setDraft("");
    setBusy(false);
    setThinkingSteps([]);

    const cached = historyByCommunity.current.get(communityId);
    if (cached && cached.length > 0) {
      setTurns(cached);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const stored = normalizeTurns(await kom().chatHistory(communityId));
        if (cancelled || activeCommunityId.current !== communityId) return;
        const next = stored.length > 0 ? stored : [welcomeTurn(community)];
        historyByCommunity.current.set(communityId, next);
        setTurns(next);
      } catch {
        if (cancelled || activeCommunityId.current !== communityId) return;
        setTurns([welcomeTurn(community)]);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, community]);

  useEffect(() => {
    if (!open || activeCommunityId.current !== community.id || turns.length === 0) return;
    historyByCommunity.current.set(community.id, turns);
    const handle = window.setTimeout(() => {
      void persistHistory(community.id, turns);
    }, 250);
    return () => window.clearTimeout(handle);
  }, [open, community.id, turns]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [turns, busy, thinkingSteps]);

  useEffect(() => {
    if (!open) return;
    return kom().onChatProgress((progress) => {
      if (progress.communityId !== community.id) return;
      const step = progress.step.trim();
      if (!step) return;
      setThinkingSteps((current) => (current[current.length - 1] === step ? current : [...current, step]));
    });
  }, [open, community.id]);

  useEffect(() => () => stopSpeech(), []);

  useEffect(() => {
    if (!ttsEnabled) stopSpeech();
  }, [ttsEnabled]);

  async function ask(message: string, forceLook = false) {
    const text = message.trim();
    if (!text || busy) return;
    const scopeId = community.id;
    stopSpeech();
    setBusy(true);
    setThinkingSteps([]);
    setDraft("");
    const history = turns.map((turn) => ({ role: turn.role, text: turn.text }));
    const userTurn: ChatTurn = { id: crypto.randomUUID(), role: "user", text };
    setTurns((current) => [...current, userTurn]);
    try {
      const result = await kom().chat({
        communityId: scopeId,
        message: text,
        history,
        forceLook,
      });
      const reply = assistantTurn(result, result.thinking ?? []);
      if (activeCommunityId.current === scopeId) {
        setTurns((current) => [...current, reply]);
      } else {
        const prior = historyByCommunity.current.get(scopeId) ?? [userTurn];
        const next = [...prior, reply];
        historyByCommunity.current.set(scopeId, next);
        void persistHistory(scopeId, next);
      }
      if (result.looked && activeCommunityId.current === scopeId) await onLookedRef.current();
      if (result.stopped) return;
      if (result.errors[0] && !result.message.includes(result.errors[0])) {
        toast.error(result.errors[0]);
      }
      if (result.message.trim() && activeCommunityId.current === scopeId) void playSpeech(result.message);
    } catch (error) {
      if (activeCommunityId.current === scopeId) {
        toast.error(error instanceof Error ? error.message : "Chat failed.");
      }
    } finally {
      if (activeCommunityId.current === scopeId) {
        setBusy(false);
        setThinkingSteps([]);
      }
    }
  }

  async function stop() {
    if (!busy) return;
    stopSpeech();
    setThinkingSteps((current) => (current[current.length - 1] === "Stopping…" ? current : [...current, "Stopping…"]));
    try {
      await kom().stopChat(community.id);
    } catch {
      // The in-flight chat still settles via finally.
    }
  }

  async function addRecommendation(recommendation: ChatRecommendation, turnId: string) {
    try {
      await kom().saveSource({
        id: crypto.randomUUID(),
        communityId: community.id,
        kind: recommendation.kind,
        label: recommendation.label,
        config: recommendation.config,
        confirmed: true,
      });
      await kom().dismissSuggestion(recommendation.id);
      setTurns((current) =>
        current.map((turn) => (turn.id === turnId ? { ...turn, recommendation: null } : turn)),
      );
      toast.success(`Added ${recommendation.label} to the space.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not add that source.");
    }
  }

  async function dismissRecommendation(recommendation: ChatRecommendation, turnId: string) {
    try {
      await kom().dismissSuggestion(recommendation.id);
    } catch {
      // Local dismiss still clears the card.
    }
    setTurns((current) =>
      current.map((turn) => (turn.id === turnId ? { ...turn, recommendation: null } : turn)),
    );
  }

  async function addSuggestion(row: ConsideredResult, turnId: string) {
    try {
      await kom().addItem({
        communityId: community.id,
        url: row.url,
        title: row.title,
        summary: row.summary,
        kind: row.kind,
        score: row.score,
      });
      setTurns((current) =>
        current.map((turn) =>
          turn.id === turnId
            ? {
                ...turn,
                considered: (turn.considered ?? []).map((entry) =>
                  entry.url === row.url ? { ...entry, status: "added" as const } : entry,
                ),
              }
            : turn,
        ),
      );
      await onBoardChangedRef.current?.();
      toast.success("Added to the board.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not add that listing.");
    }
  }

  async function dismissSuggestion(row: ConsideredResult, turnId: string) {
    try {
      await kom().feedback({
        communityId: community.id,
        url: row.url,
        signal: "skip",
      });
    } catch {
      // Local dismiss still clears the card.
    }
    setTurns((current) =>
      current.map((turn) =>
        turn.id === turnId
          ? {
              ...turn,
              considered: (turn.considered ?? []).map((entry) =>
                entry.url === row.url ? { ...entry, status: "dismissed" as const } : entry,
              ),
            }
          : turn,
      ),
    );
  }

  async function confirmPageEdit(edit: ChatPageEdit, turnId: string) {
    try {
      const result = await kom().applyPageEdit({
        communityId: community.id,
        summary: edit.summary,
        ops: edit.ops,
      });
      setTurns((current) =>
        current.map((turn) =>
          turn.id === turnId && turn.pageEdit
            ? { ...turn, pageEdit: { ...turn.pageEdit, status: "applied" as const } }
            : turn,
        ),
      );
      await onBoardChangedRef.current?.();
      if (result.applied === 0) toast.message("Nothing to change on the page.");
      else if (result.removed && !result.edited && !result.added) {
        toast.success(result.removed === 1 ? "Removed 1 entry." : `Removed ${result.removed} entries.`);
      } else {
        toast.success(result.applied === 1 ? "Updated the page." : `Applied ${result.applied} changes.`);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update the page.");
    }
  }

  function dismissPageEdit(turnId: string) {
    setTurns((current) =>
      current.map((turn) =>
        turn.id === turnId && turn.pageEdit
          ? { ...turn, pageEdit: { ...turn.pageEdit, status: "dismissed" as const } }
          : turn,
      ),
    );
  }

  if (!open) return null;

  const home = isHomeChatId(community.id);

  return (
    <aside className="flex h-full w-[22rem] shrink-0 flex-col overflow-hidden rounded-lg border bg-white">
      <div className="flex items-center justify-between gap-2 px-4 py-3">
        <p className="min-w-0 truncate text-sm font-medium">{community.name}</p>
        <Button variant="ghost" size="icon-xs" className="cursor-pointer" aria-label="Close chat" onClick={onClose}>
          <Xmark className="size-4" />
        </Button>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-3 px-4 py-4">
          {turns.map((turn) => {
            const pending = (turn.considered ?? []).filter((row) => row.accepted && row.status !== "dismissed");
            const openSuggestions = pending.filter((row) => row.status !== "added");
            const pageEdit = turn.pageEdit && turn.pageEdit.status !== "dismissed" ? turn.pageEdit : null;
            return (
              <div key={turn.id} className="flex flex-col gap-2">
                {turn.role === "assistant" && turn.thinking && turn.thinking.length > 0 ? (
                  <ThinkingBlock steps={turn.thinking} active={false} />
                ) : null}
                <div className={turn.role === "user" ? "ml-6 rounded-lg bg-muted px-3 py-2 text-sm" : "mr-2 text-sm leading-relaxed"}>
                  {turn.role === "assistant" ? <p className="mb-1 text-[11px] font-medium text-muted-foreground">Kom</p> : null}
                  <p className="whitespace-pre-wrap">{turn.text}</p>
                  {turn.looked ? (
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {pending.length === 0
                        ? "No suggestions"
                        : openSuggestions.length === 0
                          ? "All suggestions reviewed"
                          : `${openSuggestions.length} suggestion${openSuggestions.length === 1 ? "" : "s"}`}
                    </p>
                  ) : null}
                  {turn.role === "assistant" && turn.text.trim() ? (
                    <div className="mt-1 flex justify-start">
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label="Play voice again"
                        onClick={() => void playSpeech(turn.text, { force: true })}
                      >
                        <SoundHigh className="size-3.5" />
                      </Button>
                    </div>
                  ) : null}
                </div>
                {pageEdit ? (
                  <PageEditCard
                    edit={pageEdit}
                    onConfirm={() => void confirmPageEdit(pageEdit, turn.id)}
                    onDismiss={() => dismissPageEdit(turn.id)}
                  />
                ) : null}
                {openSuggestions.map((row) => (
                  <ListingCard
                    key={row.url}
                    row={row}
                    onAdd={() => void addSuggestion(row, turn.id)}
                    onDismiss={() => void dismissSuggestion(row, turn.id)}
                    onOpen={() => onOpenUrl?.(row.url)}
                  />
                ))}
                {turn.recommendation ? (
                  <RecommendationCard
                    recommendation={turn.recommendation}
                    onAdd={() => void addRecommendation(turn.recommendation!, turn.id)}
                    onDismiss={() => void dismissRecommendation(turn.recommendation!, turn.id)}
                  />
                ) : null}
              </div>
            );
          })}
          {busy ? <ThinkingBlock steps={thinkingSteps} active /> : null}
          <div ref={bottomRef} />
        </div>
      </ScrollArea>
      <form
        className="flex items-end gap-2 p-3"
        onSubmit={(event) => {
          event.preventDefault();
          void ask(draft);
        }}
      >
        <Textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (busy) return;
              void ask(draft);
            }
          }}
          placeholder={home ? "Ask about your communities…" : "Ask, look, or edit the page…"}
          rows={1}
          disabled={busy}
          className="max-h-40 flex-1 resize-none"
        />
        {busy ? (
          <Button
            type="button"
            variant="secondary"
            className="shrink-0 gap-1.5 px-3"
            aria-label="Stop search"
            title="Stop search"
            onClick={() => void stop()}
          >
            <Square className="size-3.5 fill-current" />
            Stop
          </Button>
        ) : (
          <Button type="submit" size="icon" disabled={!draft.trim()} aria-label="Send">
            <Send />
          </Button>
        )}
      </form>
    </aside>
  );
}

async function persistHistory(communityId: string, turns: ChatTurn[]) {
  try {
    await kom().saveChatHistory({ communityId, turns: turns.slice(-100) });
  } catch {
    // History is still kept in memory for this session.
  }
}

function normalizeTurns(value: unknown): ChatTurn[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const row = entry as Record<string, unknown>;
    const role = row.role === "user" || row.role === "assistant" ? row.role : null;
    const text = typeof row.text === "string" ? row.text : "";
    if (!role || !text.trim()) return [];
    const turn: ChatTurn = {
      id: typeof row.id === "string" && row.id ? row.id : crypto.randomUUID(),
      role,
      text,
    };
    if ("recommendation" in row) turn.recommendation = (row.recommendation as ChatTurn["recommendation"]) ?? null;
    if (typeof row.looked === "boolean") turn.looked = row.looked;
    if (typeof row.itemsFound === "number") turn.itemsFound = row.itemsFound;
    if (Array.isArray(row.considered)) turn.considered = row.considered as ChatTurn["considered"];
    if ("pageEdit" in row) turn.pageEdit = (row.pageEdit as ChatTurn["pageEdit"]) ?? null;
    if (Array.isArray(row.thinking)) {
      turn.thinking = row.thinking.filter((step): step is string => typeof step === "string");
    }
    return [turn];
  });
}

function welcomeTurn(community: Community): ChatTurn {
  return {
    id: crypto.randomUUID(),
    role: "assistant",
    text: isHomeChatId(community.id)
      ? "Ask about your communities, which space to open next, or what to create."
      : `Ask anything about ${community.name}, look for more, or tell me what to change on the page.`,
  };
}

function assistantTurn(result: ChatResult, thinking: string[] = []): ChatTurn {
  return {
    id: crypto.randomUUID(),
    role: "assistant",
    text: result.message,
    recommendation: result.recommendation,
    looked: result.looked,
    itemsFound: result.itemsFound,
    considered: (result.considered ?? []).map((row) => ({ ...row, status: "pending" as const })),
    pageEdit: result.pageEdit
      ? { ...result.pageEdit, status: "pending" as const }
      : null,
    thinking: thinking.length > 0 ? thinking : undefined,
  };
}

function ThinkingBlock({ steps, active }: { steps: string[]; active: boolean }) {
  const [open, setOpen] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const latestStep = steps[steps.length - 1];

  useEffect(() => {
    if (!active) {
      setElapsedSec(0);
      return;
    }
    setElapsedSec(0);
    const started = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - started) / 1000)));
    }, 250);
    return () => window.clearInterval(id);
  }, [active]);

  const header = active ? `Working for ${elapsedSec}s` : "Thought";

  return (
    <div className="mr-2">
      <button
        type="button"
        className={cn(
          "flex items-center gap-1.5 text-sm transition-colors hover:text-foreground",
          active ? "text-neutral-600" : "text-muted-foreground",
        )}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span>{header}</span>
        <NavArrowRight className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")} />
      </button>
      {active && !open ? (
        <p className="mt-1 text-sm text-shimmer">{latestStep || "Thinking"}</p>
      ) : null}
      {open ? (
        <div className="mt-1.5 border-l border-border/70 pl-3">
          {steps.length > 0 ? (
            <ul className="space-y-1 text-xs leading-relaxed text-muted-foreground">
              {steps.map((step, index) => {
                const isLatest = active && index === steps.length - 1;
                return (
                  <li key={`${index}-${step}`} className={isLatest ? "font-medium text-shimmer" : undefined}>
                    {step}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className={cn("text-xs", active ? "font-medium text-shimmer" : "text-muted-foreground")}>
              {active ? "Thinking" : "Working through the request…"}
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function formatBoardName(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function companyFromListing(row: Pick<ConsideredResult, "url" | "title">): string | null {
  const board = jobBoardFromUrl(row.url);
  if (board?.board) return formatBoardName(board.board);
  const fromTitle = row.title.match(/\s+@\s+(.+)$/);
  if (fromTitle?.[1]?.trim()) return fromTitle[1].trim();
  return null;
}

function ListingCard({
  row,
  onAdd,
  onDismiss,
  onOpen,
}: {
  row: ConsideredResult;
  onAdd: () => void;
  onDismiss: () => void;
  onOpen?: () => void;
}) {
  const host = hostOf(row.url);
  const company = companyFromListing(row);
  const meta = company ? `${company} · ${host}` : host;
  return (
    <div className="rounded-lg border px-3 py-2">
      <button
        type="button"
        className={cn(
          "block w-full rounded-md text-left outline-none transition-colors",
          onOpen ? "cursor-pointer hover:bg-muted/50 focus-visible:bg-muted/50" : "cursor-default",
        )}
        onClick={() => onOpen?.()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium leading-snug">{row.title || host}</p>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{meta}</p>
          </div>
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
            {scoreToConfidence(row.score)}/5
          </span>
        </div>
        {row.summary ? <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{row.summary}</p> : null}
      </button>
      <div className="mt-2 flex gap-2">
        <Button size="sm" onClick={onAdd}>
          Add to board
        </Button>
        <Button size="sm" variant="ghost" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
    </div>
  );
}

function RecommendationCard({
  recommendation,
  onAdd,
  onDismiss,
}: {
  recommendation: ChatRecommendation;
  onAdd: () => void;
  onDismiss: () => void;
}) {
  const detail =
    recommendation.config.url ||
    recommendation.config.repo ||
    recommendation.config.board ||
    recommendation.config.site ||
    recommendation.kind;
  return (
    <div className="rounded-lg border px-3 py-2">
      <p className="text-sm font-medium">{recommendation.label}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>
      {recommendation.reason ? <p className="mt-1 text-xs text-muted-foreground">{recommendation.reason}</p> : null}
      <div className="mt-2 flex gap-2">
        <Button size="sm" onClick={onAdd}>
          Add to space
        </Button>
        <Button size="sm" variant="ghost" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
    </div>
  );
}

function PageEditCard({
  edit,
  onConfirm,
  onDismiss,
}: {
  edit: ChatPageEdit;
  onConfirm: () => void;
  onDismiss: () => void;
}) {
  const applied = edit.status === "applied";
  const labels = edit.labels.filter(Boolean);
  const shown = labels.slice(0, 6);
  const rest = Math.max(0, labels.length - shown.length);
  const count = edit.ops.length;
  return (
    <div className="rounded-lg border px-3 py-2">
      <p className="text-sm font-medium">{edit.summary || (count === 1 ? "1 page change" : `${count} page changes`)}</p>
      {shown.length > 0 ? (
        <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
          {shown.map((label, index) => (
            <li key={`${label}-${index}`} className="truncate">
              {label}
            </li>
          ))}
          {rest > 0 ? <li>+{rest} more</li> : null}
        </ul>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">
          {count === 1 ? "1 change ready" : `${count} changes ready`}
        </p>
      )}
      {applied ? (
        <p className="mt-2 text-xs text-muted-foreground">Applied</p>
      ) : (
        <div className="mt-2 flex gap-2">
          <Button size="sm" onClick={onConfirm}>
            Confirm
          </Button>
          <Button size="sm" variant="ghost" onClick={onDismiss}>
            Dismiss
          </Button>
        </div>
      )}
    </div>
  );
}
