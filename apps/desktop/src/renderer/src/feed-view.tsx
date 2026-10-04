import type { BlockKind, Community } from "@malo/core";
import { Heart, HeartSolid, Plus, Xmark } from "iconoir-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useEffect, useRef, useState } from "react";
import { malo } from "./api";
import { AddBlockButton, PageBlocks } from "./page-blocks";
import { CommunitiesMark, CommunityMark } from "./icons";
import { CommunityPreview } from "./community-preview";
import { GalleryView } from "./gallery-view";
import { LinkPreview } from "./link-preview";
import type { CommunityView, FeedItem, TabDropPreview } from "./types";

export function FeedView({
  community,
  communities,
  items,
  digest,
  onOpen,
  onOpenUrl,
  onChanged,
  onRefresh,
  onManage,
  onCreate,
  onOpenCommunity,
  itemsReady,
  arrivingId = null,
  view,
  dropPreview = null,
  pageEpoch = 0,
  acceptsTabDrop = false,
  onPageLoaded,
}: {
  community: Community | null;
  communities: Community[];
  items: FeedItem[];
  digest: FeedItem[];
  onOpen: (item: FeedItem) => void;
  onOpenUrl: (url: string) => void;
  onChanged: () => void;
  onRefresh: () => Promise<void>;
  onManage: () => void;
  onCreate: () => void;
  onOpenCommunity: (communityId: string) => void;
  itemsReady: boolean;
  arrivingId?: string | null;
  view: CommunityView;
  dropPreview?: TabDropPreview | null;
  pageEpoch?: number;
  acceptsTabDrop?: boolean;
  onPageLoaded?: () => void;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const blockRequestId = useRef(0);
  const [blockRequest, setBlockRequest] = useState<BlockAddRequest | null>(null);
  const title = community?.name ?? "My Communities";

  useEffect(() => {
    if (!dropPreview) return;
    const viewport = document.querySelector("[data-tab-drop] [data-slot='scroll-area-viewport']");
    if (viewport instanceof HTMLElement) viewport.scrollTop = 0;
  }, [dropPreview]);

  async function like(item: FeedItem) {
    await malo().feedback({ communityId: item.communityId, itemId: item.id, url: item.url, signal: "like" });
  }

  async function skip(item: FeedItem) {
    await malo().feedback({ communityId: item.communityId, itemId: item.id, url: item.url, signal: "skip" });
    onChanged();
  }

  function lookForMore() {
    setRefreshing(true);
    void onRefresh().finally(() => setRefreshing(false));
  }

  function addBlock(kind: BlockKind) {
    if (!community) return;
    blockRequestId.current += 1;
    setBlockRequest({ id: blockRequestId.current, communityId: community.id, kind, view });
  }

  const showPreview = !community && communities.length === 0 && items.length === 0;

  if (view === "gallery" && showPreview) {
    return (
      <ScrollArea className="min-h-0 flex-1">
        <CommunitiesEmptyPage onCreate={onCreate} />
      </ScrollArea>
    );
  }

  if (view === "gallery") {
    return (
      <ScrollArea data-tab-drop={acceptsTabDrop ? "" : undefined} className="min-h-0 flex-1">
        <div className="px-6 pt-10 pb-10">
          <div className="flex items-center justify-between gap-4 pb-2">
            <div className="flex min-w-0 items-center gap-2">
              {community ? (
                <CommunityMark emoji={community.emoji} color={community.color} className="size-14 rounded-2xl" emojiClassName="size-8" />
              ) : (
                <CommunitiesMark className="size-14 rounded-2xl" iconClassName="size-8" />
              )}
              <h1 className="min-w-0 font-heading text-2xl tracking-tight">{title}</h1>
            </div>
            {community ? (
              <CommunityActions refreshing={refreshing} onLook={lookForMore} onDetails={onManage} onAddBlock={addBlock} />
            ) : null}
          </div>
          <GalleryView
              communityId={community?.id ?? null}
              addRequest={blockRequest}
              communities={communities}
              items={items}
              itemsReady={itemsReady}
              showCommunity={!community}
              onOpenItem={onOpen}
              onOpenUrl={onOpenUrl}
              onOpenCommunity={onOpenCommunity}
              onLike={like}
              onSkip={(item) => void skip(item).catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not skip that."))}
              dropPreview={dropPreview}
              epoch={pageEpoch}
              onLoaded={onPageLoaded}
            />
        </div>
      </ScrollArea>
    );
  }

  return (
    <ScrollArea data-tab-drop={acceptsTabDrop ? "" : undefined} className="min-h-0 flex-1">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-10">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-2">
            {community ? (
              <CommunityMark emoji={community.emoji} color={community.color} className="size-14 rounded-2xl" emojiClassName="size-8" />
            ) : (
              <CommunitiesMark className="size-14 rounded-2xl" iconClassName="size-8" />
            )}
            <h1 className="min-w-0 font-heading text-2xl tracking-tight">{title}</h1>
          </div>
          {community ? (
            <CommunityActions refreshing={refreshing} onLook={lookForMore} onDetails={onManage} onAddBlock={addBlock} />
          ) : null}
        </div>
        <div className="flex flex-col gap-6">
          {community ? (
            <PageBlocks
              communityId={community.id}
              addRequest={blockRequest}
              items={items}
              itemsReady={itemsReady}
              arrivingId={arrivingId}
              epoch={pageEpoch}
              onOpenUrl={onOpenUrl}
              onOpenItem={onOpen}
              onLike={like}
              onSkip={(item) => void skip(item).catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not skip that."))}
              dropPreview={dropPreview}
              onLoaded={onPageLoaded}
            />
          ) : null}
          {digest.length > 0 ? (
            <section className="flex flex-col gap-3">
              <h2 className="font-heading text-sm">Coming up</h2>
              {digest.map((item) => (
                <ItemBlock
                  key={item.id}
                  item={item}
                  showCommunity={!community}
                  onOpen={() => onOpen(item)}
                  onOpenCommunity={() => onOpenCommunity(item.communityId)}
                  onLike={() => like(item)}
                  onSkip={() => void skip(item).catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not skip that."))}
                />
              ))}
            </section>
          ) : null}
          {!community && items.length === 0 ? <HomeEmpty onCreate={onCreate} /> : null}
          {!community && items.length > 0 ? (
            <section className="flex flex-col gap-3">
              {items.map((item) => (
                <ItemBlock
                  key={item.id}
                  item={item}
                  showCommunity
                  onOpen={() => onOpen(item)}
                  onOpenCommunity={() => onOpenCommunity(item.communityId)}
                  onLike={() => like(item)}
                  onSkip={() => void skip(item).catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not skip that."))}
                />
              ))}
            </section>
          ) : null}
        </div>
      </div>
    </ScrollArea>
  );
}

export function CommunitiesEmptyPage({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="px-6 pt-10 pb-10">
      <div className="flex items-center justify-between gap-4 pb-2">
        <div className="flex min-w-0 items-center gap-2">
          <CommunitiesMark className="size-14 rounded-2xl" iconClassName="size-8" />
          <h1 className="min-w-0 font-heading text-2xl tracking-tight">My Communities</h1>
        </div>
        <Button className="bg-neutral-700 text-background hover:bg-neutral-800" onClick={onCreate}>
          <Plus data-icon="inline-start" />
          New community
        </Button>
      </div>
      <CommunityPreview />
    </div>
  );
}

function HomeEmpty({ onCreate }: { onCreate: () => void }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyTitle>No communities yet</EmptyTitle>
        <EmptyDescription>Name a community and say what it should look for.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button className="bg-neutral-700 text-background hover:bg-neutral-800" onClick={onCreate}>
          <Plus data-icon="inline-start" />
          New community
        </Button>
      </EmptyContent>
    </Empty>
  );
}

type BlockAddRequest = { id: number; communityId: string; kind: BlockKind; view: CommunityView };

function CommunityActions({
  refreshing,
  onLook,
  onDetails,
  onAddBlock,
}: {
  refreshing: boolean;
  onLook: () => void;
  onDetails: () => void;
  onAddBlock: (kind: BlockKind) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <AddBlockButton onAdd={onAddBlock} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="More">
            {refreshing ? <NewsDance /> : <DetailsDots className="size-4" />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            <DropdownMenuItem disabled={refreshing} onSelect={onLook}>
              {refreshing ? <NewsDance inline /> : null}
              Look for More
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onDetails}>Details</DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function NewsDance({ inline = false }: { inline?: boolean }) {
  return (
    <span className="news-dance" data-icon={inline ? "inline-start" : undefined} aria-hidden>
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} className="news-dance-arm">
          <span className="news-dance-slot">
            <span className="news-dance-dot" />
          </span>
        </span>
      ))}
    </span>
  );
}

function DetailsDots({ className }: { className?: string }) {
  const dots = [
    [6.5, 12],
    [12, 12],
    [17.5, 12],
  ];
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      {dots.map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.75" />
      ))}
    </svg>
  );
}

function ItemBlock({
  item,
  showCommunity = false,
  onOpen,
  onOpenCommunity,
  onLike,
  onSkip,
}: {
  item: FeedItem;
  showCommunity?: boolean;
  onOpen: () => void;
  onOpenCommunity?: () => void;
  onLike: () => Promise<void>;
  onSkip: () => void;
}) {
  const [liked, setLiked] = useState(item.liked);
  const when = [item.eventDate, item.venue, item.price].filter(Boolean).join(" · ");
  return (
    <div className="flex flex-col gap-1">
      {showCommunity ? (
        <button
          type="button"
          className="w-fit cursor-pointer rounded-sm px-1 text-left text-xs font-normal text-neutral-800 underline-offset-2 hover:text-foreground hover:underline"
          onClick={onOpenCommunity}
        >
          {item.communityName}
        </button>
      ) : null}
      <div className="group flex">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <LinkPreview url={item.url} title={item.title} description={item.summary} onOpen={onOpen} />
          {when ? <p className="px-1 text-xs text-muted-foreground">{when}</p> : null}
        </div>
        <ItemActions
          liked={liked}
          onLike={() => {
            if (liked) return;
            setLiked(true);
            void onLike().catch((error: unknown) => {
              setLiked(false);
              toast.error(error instanceof Error ? error.message : "Could not save that.");
            });
          }}
          onSkip={onSkip}
        />
      </div>
    </div>
  );
}

function ItemActions({ liked, onLike, onSkip }: { liked: boolean; onLike: () => void; onSkip: () => void }) {
  return (
    <div className="ml-1 -mr-6 w-7 shrink-0">
      <div className="flex flex-col items-center gap-0.5 pt-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-xs" aria-label="More like this" aria-pressed={liked} onClick={onLike}>
              {liked ? <HeartSolid className="size-4 text-rose-600" /> : <Heart className="size-4" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="left">More like this</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-xs" aria-label="Skip" onClick={onSkip}>
              <Xmark className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="left">Skip</TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}


