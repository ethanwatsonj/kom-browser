import type { Community } from "@malo/core";
import { MoreHoriz } from "iconoir-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { malo } from "./api";
import { PageBlocks } from "./page-blocks";
import { CommunityIcon, CommunityMark } from "./icons";
import { LinkPreview } from "./link-preview";
import type { FeedItem } from "./types";

export function FeedView({
  community,
  items,
  digest,
  onOpen,
  onOpenUrl,
  onChanged,
  onRefresh,
  onManage,
  onCreate,
}: {
  community: Community | null;
  items: FeedItem[];
  digest: FeedItem[];
  onOpen: (item: FeedItem) => void;
  onOpenUrl: (url: string) => void;
  onChanged: () => void;
  onRefresh: () => Promise<void>;
  onManage: () => void;
  onCreate: () => void;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const [pageEpoch, setPageEpoch] = useState(0);
  const title = community?.name ?? "My Communities";

  async function keep(item: FeedItem) {
    const blocks = await malo().blocks(item.communityId);
    const kept = blocks.some((block) => block.kind === "website" && block.url === item.url);
    if (!kept) {
      await malo().saveBlock({
        communityId: item.communityId,
        kind: "website",
        text: "",
        url: item.url,
        title: "",
        afterId: blocks.at(-1)?.id ?? null,
      });
    }
    await malo().feedback({ communityId: item.communityId, itemId: item.id, url: item.url, signal: "save" });
    if (community?.id === item.communityId) setPageEpoch((epoch) => epoch + 1);
    onChanged();
  }

  async function skip(item: FeedItem) {
    await malo().feedback({ communityId: item.communityId, itemId: item.id, url: item.url, signal: "skip" });
    onChanged();
  }

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-8 py-8">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <CommunityMark emoji={community?.emoji ?? "🏠"} color={community?.color} className="size-14 rounded-2xl" emojiClassName="size-8" />
            <h1 className="min-w-0 font-heading text-2xl tracking-tight">{title}</h1>
          </div>
          {community ? (
            <div className="flex gap-2">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label="Details" onClick={onManage}>
                    <MoreHoriz />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Details</TooltipContent>
              </Tooltip>
              <Button
                variant="ghost"
                disabled={refreshing}
                onClick={() => {
                  setRefreshing(true);
                  void onRefresh().finally(() => setRefreshing(false));
                }}
              >
                {refreshing ? <Spinner data-icon="inline-start" /> : null}
                Look for news
              </Button>
            </div>
          ) : null}
        </div>
        <div className={cn("flex flex-col gap-6", community && "pl-[4.5rem]")}>
          {community ? <PageBlocks communityId={community.id} epoch={pageEpoch} onOpenUrl={onOpenUrl} /> : null}
          {digest.length > 0 ? (
            <section className="flex flex-col gap-3">
              <h2 className="font-heading text-sm">Coming up</h2>
              {digest.map((item) => (
                <ItemBlock
                  key={item.id}
                  item={item}
                  showCommunity={!community}
                  onOpen={() => onOpen(item)}
                  onKeep={() => void keep(item).catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not keep that."))}
                  onSkip={() => void skip(item).catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not skip that."))}
                />
              ))}
            </section>
          ) : null}
          {items.length === 0 ? (
            community ? null : (
              <Empty className="border">
                <EmptyHeader>
                  <EmptyTitle>No communities yet</EmptyTitle>
                  <EmptyDescription>A community can be a person, a project, or something nearby.</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button onClick={onCreate}>New community</Button>
                </EmptyContent>
              </Empty>
            )
          ) : (
            <section className="flex flex-col gap-3">
              {items.map((item) => (
                <ItemBlock
                  key={item.id}
                  item={item}
                  showCommunity={!community}
                  onOpen={() => onOpen(item)}
                  onKeep={() => void keep(item).catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not keep that."))}
                  onSkip={() => void skip(item).catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not skip that."))}
                />
              ))}
            </section>
          )}
        </div>
      </div>
    </ScrollArea>
  );
}

function ItemBlock({
  item,
  showCommunity = false,
  onOpen,
  onKeep,
  onSkip,
}: {
  item: FeedItem;
  showCommunity?: boolean;
  onOpen: () => void;
  onKeep: () => void;
  onSkip: () => void;
}) {
  const when = [item.eventDate, item.venue, item.price].filter(Boolean).join(" · ");
  return (
    <div className="flex flex-col gap-1">
      {showCommunity ? (
        <span className="inline-flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
          <CommunityIcon emoji={item.communityEmoji} color={item.communityColor} className="size-3.5" />
          {item.communityName}
        </span>
      ) : null}
      <LinkPreview url={item.url} title={item.title} description={item.summary} onOpen={onOpen} />
      {when ? <p className="px-1 text-xs text-muted-foreground">{when}</p> : null}
      <ItemActions onKeep={onKeep} onSkip={onSkip} />
    </div>
  );
}

function ItemActions({ onKeep, onSkip }: { onKeep: () => void; onSkip: () => void }) {
  return (
    <div className="flex items-center gap-1">
      <Button variant="outline" size="sm" onClick={onKeep}>
        Keep
      </Button>
      <Button variant="ghost" size="sm" onClick={onSkip}>
        Skip
      </Button>
    </div>
  );
}


