import type { Community } from "@malo/core";
import { BookmarkIcon, CalendarIcon, HeartIcon, ThumbsDownIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useState, type ReactNode } from "react";
import { malo } from "./api";
import { CommunityMark, Twemoji } from "./twemoji";
import { KIND_LABEL, type FeedItem } from "./types";

export function FeedView({
  community,
  items,
  digest,
  onOpen,
  onChanged,
  onRefresh,
  onManage,
  onCreate,
}: {
  community: Community | null;
  items: FeedItem[];
  digest: FeedItem[];
  onOpen: (item: FeedItem) => void;
  onChanged: () => void;
  onRefresh: () => Promise<void>;
  onManage: () => void;
  onCreate: () => void;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const title = community?.name ?? "All communities";

  async function signal(item: FeedItem, name: "like" | "dislike" | "save" | "skip") {
    await malo().feedback({ communityId: item.communityId, itemId: item.id, url: item.url, signal: name });
    onChanged();
  }

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-8 py-8">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <CommunityMark emoji={community?.emoji ?? "🏠"} className="size-14 rounded-2xl" emojiClassName="size-8" />
            <div className="flex min-w-0 flex-col gap-1">
              <h1 className="text-2xl font-medium tracking-tight">{title}</h1>
              <p className="text-sm text-muted-foreground">
                {community?.description || "A mix of what your communities found."}
              </p>
            </div>
          </div>
          {community ? (
            <div className="flex gap-2">
              <Button variant="outline" onClick={onManage}>
                Sources
              </Button>
              <Button
                disabled={refreshing}
                onClick={() => {
                  setRefreshing(true);
                  void onRefresh().finally(() => setRefreshing(false));
                }}
              >
                {refreshing ? <Spinner data-icon="inline-start" /> : null}
                Refresh
              </Button>
            </div>
          ) : null}
        </div>
        {digest.length > 0 ? (
          <section className="flex flex-col gap-2">
            <h2 className="text-sm font-medium">Coming up</h2>
            {digest.map((item) => (
              <button key={item.id} className="rounded-lg border px-3 py-2 text-left" onClick={() => onOpen(item)}>
                <p className="text-sm">{item.title}</p>
                <p className="text-xs text-muted-foreground">
                  {[item.eventDate, item.venue, item.price].filter(Boolean).join(" · ")}
                </p>
              </button>
            ))}
          </section>
        ) : null}
        {items.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyTitle>{community ? "Nothing here yet" : "No communities yet"}</EmptyTitle>
              <EmptyDescription>
                {community
                  ? "Refresh to check this community’s sources, or save a page while you read."
                  : "A community can be a person, a project, or something nearby."}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              {community ? null : <Button onClick={onCreate}>New community</Button>}
            </EmptyContent>
          </Empty>
        ) : (
          <div className="flex flex-col">
            {items.map((item) => (
              <article key={item.id} className="flex flex-col gap-2 border-t py-4">
                <div className="flex items-center gap-2">
                  <Badge variant="secondary">{KIND_LABEL[item.kind]}</Badge>
                  {!community ? (
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Twemoji emoji={item.communityEmoji} className="size-3.5" />
                      {item.communityName}
                    </span>
                  ) : null}
                  <span className="text-xs text-muted-foreground">{host(item.url)}</span>
                  <span className="ml-auto text-xs text-muted-foreground">{item.score.toFixed(2)}</span>
                </div>
                <button className="text-left" onClick={() => onOpen(item)}>
                  <h2 className="text-base font-medium">{item.title}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">{item.summary}</p>
                </button>
                <div className="flex items-center gap-1">
                  <Signal label="Like" onClick={() => void signal(item, "like")}>
                    <HeartIcon />
                  </Signal>
                  <Signal label="Not for me" onClick={() => void signal(item, "dislike")}>
                    <ThumbsDownIcon />
                  </Signal>
                  <Signal label="Save" onClick={() => void signal(item, "save")}>
                    <BookmarkIcon />
                  </Signal>
                  <Signal label="Skip" onClick={() => void signal(item, "skip")}>
                    <XIcon />
                  </Signal>
                  {item.kind === "job" ? (
                    <Select
                      value={item.status ?? "none"}
                      onValueChange={(status) => {
                        void malo()
                          .setStatus(item.id, status === "none" ? null : status)
                          .then(onChanged)
                          .catch((error: Error) => toast.error(error.message));
                      }}
                    >
                      <SelectTrigger size="sm">
                        <SelectValue placeholder="Status" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="none">No status</SelectItem>
                          <SelectItem value="interested">Interested</SelectItem>
                          <SelectItem value="saved">Saved</SelectItem>
                          <SelectItem value="applied">Applied</SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  ) : null}
                  {item.kind === "event" ? (
                    <Button variant="ghost" size="sm" onClick={() => void malo().saveCalendar(item.id)}>
                      <CalendarIcon data-icon="inline-start" />
                      Calendar
                    </Button>
                  ) : null}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </ScrollArea>
  );
}

function Signal({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} onClick={onClick}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function host(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
