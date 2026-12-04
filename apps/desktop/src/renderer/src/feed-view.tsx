import type { Community } from "@kom/core";
import { Plus } from "iconoir-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useEffect } from "react";
import { kom } from "./api";
import { CommunitiesMark, CommunityMark } from "./icons";
import { CommunityPreview } from "./community-preview";
import { GalleryView } from "./gallery-view";
import type { FeedItem, TabDropPreview } from "./types";

export function FeedView({
  community,
  communities,
  items,
  onOpen,
  onOpenUrl,
  onChanged,
  onManage,
  onCreate,
  onOpenCommunity,
  itemsReady,
  dropPreview = null,
  pageEpoch = 0,
  acceptsTabDrop = false,
  onPageLoaded,
}: {
  community: Community | null;
  communities: Community[];
  items: FeedItem[];
  onOpen: (item: FeedItem) => void;
  onOpenUrl: (url: string) => void;
  onChanged: () => void;
  onManage: () => void;
  onCreate: () => void;
  onOpenCommunity: (communityId: string) => void;
  itemsReady: boolean;
  dropPreview?: TabDropPreview | null;
  pageEpoch?: number;
  acceptsTabDrop?: boolean;
  onPageLoaded?: () => void;
}) {
  const title = community?.name ?? "My Communities";

  useEffect(() => {
    if (!dropPreview) return;
    const viewport = document.querySelector("[data-tab-drop] [data-slot='scroll-area-viewport']");
    if (viewport instanceof HTMLElement) viewport.scrollTop = 0;
  }, [dropPreview]);

  async function like(item: FeedItem) {
    await kom().feedback({ communityId: item.communityId, itemId: item.id, url: item.url, signal: "like" });
  }

  async function skip(item: FeedItem) {
    await kom().feedback({ communityId: item.communityId, itemId: item.id, url: item.url, signal: "skip" });
    onChanged();
  }

  const showPreview = !community && communities.length === 0 && items.length === 0;

  if (showPreview) {
    return (
      <ScrollArea className="min-h-0 flex-1">
        <CommunitiesEmptyPage onCreate={onCreate} />
      </ScrollArea>
    );
  }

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
          {community ? <CommunityActions onDetails={onManage} /> : null}
        </div>
        <GalleryView
          communityId={community?.id ?? null}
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

function CommunityActions({ onDetails }: { onDetails: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="More">
          <DetailsDots className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuItem onSelect={onDetails}>Details</DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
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
