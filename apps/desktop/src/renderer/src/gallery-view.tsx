import { pageOrder, parseEntryKey, type Block, type Community, type PageLayout, type PagePreview } from "@malo/core";
import { Globe, Heart, HeartSolid, Xmark } from "iconoir-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { malo } from "./api";
import type { FeedItem, TabDropPreview } from "./types";

type Tile =
  | { id: string; kind: "image"; src: string; label: string; community: string }
  | {
      id: string;
      kind: "link";
      url: string;
      title: string;
      image: string;
      item: FeedItem | null;
      community: string;
      meta: string;
      date: string;
    }
  | { id: string; kind: "note"; text: string; url: string; source: string; site: string };

type LoadedPage = { id: string; blocks: Block[]; layout: PageLayout | null };

export function GalleryView({
  communityId,
  communities,
  items,
  itemsReady,
  showCommunity,
  onOpenItem,
  onOpenUrl,
  onLike,
  onSkip,
  dropPreview = null,
  epoch = 0,
  onLoaded,
}: {
  communityId: string | null;
  communities: Community[];
  items: FeedItem[];
  itemsReady: boolean;
  showCommunity: boolean;
  onOpenItem: (item: FeedItem) => void;
  onOpenUrl: (url: string) => void;
  onLike: (item: FeedItem) => Promise<void>;
  onSkip: (item: FeedItem) => void;
  dropPreview?: TabDropPreview | null;
  epoch?: number;
  onLoaded?: () => void;
}) {
  const [pages, setPages] = useState<LoadedPage[] | null>(null);
  const scopeKey = (communityId ? [communityId] : communities.map((community) => community.id)).join("\n");
  const loadedScope = useRef<string | null>(null);
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;

  useEffect(() => {
    let cancelled = false;
    const ids = scopeKey ? scopeKey.split("\n") : [];
    const scopeChanged = loadedScope.current !== scopeKey;
    loadedScope.current = scopeKey;
    if (scopeChanged) setPages(null);
    if (ids.length === 0) {
      setPages([]);
      if (epoch > 0) onLoadedRef.current?.();
      return;
    }
    void Promise.all(
      ids.map(async (id) => {
        const [blocks, layout] = await Promise.all([malo().blocks(id), malo().layout(id)]);
        return { id, blocks, layout };
      }),
    )
      .then((next) => {
        if (cancelled) return;
        setPages(next);
        if (epoch > 0) onLoadedRef.current?.();
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        toast.error(error instanceof Error ? error.message : "Could not open the gallery.");
        setPages([]);
        if (epoch > 0) onLoadedRef.current?.();
      });
    return () => {
      cancelled = true;
    };
  }, [scopeKey, epoch]);

  const pageItems = useMemo(
    () => (itemsReady ? items.filter((item) => !communityId || item.communityId === communityId) : []),
    [items, itemsReady, communityId],
  );

  const tiles = useMemo(() => {
    if (!itemsReady || !pages) return [];
    const seen = new Set<string>();
    const next: Tile[] = [];
    for (const entry of pages) {
      const communityItems = pageItems.filter((item) => item.communityId === entry.id);
      for (const item of communityItems) seen.add(item.id);
      const name = showCommunity ? communities.find((community) => community.id === entry.id)?.name ?? "" : "";
      next.push(...tilesFromPage(entry.blocks, communityItems, entry.layout, name));
    }
    for (const item of pageItems) {
      if (!seen.has(item.id)) next.push(tileFromItem(item, showCommunity ? item.communityName : ""));
    }
    return next;
  }, [communities, itemsReady, pageItems, pages, showCommunity]);

  const ready = itemsReady && pages !== null;
  if (!ready) {
    return (
      <div className="gallery-frame" aria-hidden>
        <div className="gallery-board">
          {dropPreview ? <DropTile preview={dropPreview} /> : null}
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className={cn(shell, "aspect-[4/3] animate-pulse bg-neutral-200 motion-reduce:animate-none")} />
          ))}
        </div>
      </div>
    );
  }
  if (tiles.length === 0 && !dropPreview) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center px-8 text-sm text-muted-foreground">
        Nothing here yet.
      </div>
    );
  }

  return (
    <div className="gallery-frame">
      <section className="gallery-board" aria-label="Gallery">
        {dropPreview ? <DropTile preview={dropPreview} /> : null}
        {tiles.map((tile) => (
          <GalleryTile key={tile.id} tile={tile} onOpenItem={onOpenItem} onOpenUrl={onOpenUrl} onLike={onLike} onSkip={onSkip} />
        ))}
      </section>
    </div>
  );
}

function DropTile({ preview }: { preview: TabDropPreview }) {
  const loaded = usePagePreview(preview.url);
  const image = loaded?.image || "";
  const site = loaded?.site || host(preview.url);
  const label = distinct(loaded?.title || preview.title, site) || preview.title;
  return (
    <div inert className={cn(shell, "pointer-events-none ring-2 ring-foreground/30")} aria-hidden>
      {loaded === null ? (
        <div className="aspect-[4/3] animate-pulse bg-neutral-200 motion-reduce:animate-none" />
      ) : image ? (
        <img src={image} alt="" draggable={false} referrerPolicy="no-referrer" className="aspect-[4/3] w-full object-cover" />
      ) : null}
      {loaded !== null ? <ImageCaption site={site} icon={loaded.icon} title={label} /> : null}
    </div>
  );
}

function GalleryTile({
  tile,
  onOpenItem,
  onOpenUrl,
  onLike,
  onSkip,
}: {
  tile: Tile;
  onOpenItem: (item: FeedItem) => void;
  onOpenUrl: (url: string) => void;
  onLike: (item: FeedItem) => Promise<void>;
  onSkip: (item: FeedItem) => void;
}) {
  if (tile.kind === "image") return <ImageTile src={tile.src} label={tile.label} community={tile.community} />;
  if (tile.kind === "note") {
    return <NoteTile text={tile.text} source={tile.source} site={tile.site} onOpen={tile.url ? () => onOpenUrl(tile.url) : undefined} />;
  }
  const item = tile.item;
  return (
    <LinkTile
      tile={tile}
      onOpen={() => (item ? onOpenItem(item) : onOpenUrl(tile.url))}
      onLike={item ? () => onLike(item) : undefined}
      onSkip={item ? () => onSkip(item) : undefined}
      liked={item?.liked ?? false}
    />
  );
}

function ImageTile({ src, label, community }: { src: string; label: string; community: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <figure className={shell}>
      {broken ? (
        <NoteBody text={label || "Image"} source={community} />
      ) : (
        <img
          src={src}
          alt={label || "Image"}
          draggable={false}
          referrerPolicy="no-referrer"
          className="block h-auto w-full"
          onError={() => setBroken(true)}
        />
      )}
      {!broken ? <ImageCaption community={community} title={label} /> : null}
    </figure>
  );
}

function NoteTile({ text, source, site = "", onOpen }: { text: string; source: string; site?: string; onOpen?: () => void }) {
  if (!onOpen) {
    return (
      <div className={shell}>
        <NoteBody text={text} source={source} site={site} />
      </div>
    );
  }
  const label = text || site || source;
  return (
    <button type="button" className={cn(shell, "cursor-pointer text-left")} aria-label={label ? `Open ${label}` : "Open"} onClick={onOpen}>
      <NoteBody text={text} source={source} site={site} />
    </button>
  );
}

function NoteBody({ text, source, site = "" }: { text: string; source: string; site?: string }) {
  const short = text.length > 0 && text.length < 90;
  return (
    <div className="p-4">
      {text ? (
        <p className={cn("text-pretty whitespace-pre-wrap", short ? "font-heading text-xl leading-tight tracking-tight" : "text-sm leading-relaxed")}>
          {text}
        </p>
      ) : null}
      {source || site ? (
        <p className={cn("text-xs text-muted-foreground", text && "mt-3")}>
          {source}
          {source && site ? " · " : null}
          {site ? <span className="underline-offset-2 hover:underline">{site}</span> : null}
        </p>
      ) : null}
    </div>
  );
}

function LinkTile({
  tile,
  liked,
  onOpen,
  onLike,
  onSkip,
}: {
  tile: Extract<Tile, { kind: "link" }>;
  liked: boolean;
  onOpen: () => void;
  onLike?: () => Promise<void>;
  onSkip?: () => void;
}) {
  const preview = usePagePreview(tile.image ? "" : tile.url);
  const [imageOk, setImageOk] = useState(true);
  const [saved, setSaved] = useState(liked);

  useEffect(() => setImageOk(true), [tile.url, tile.image]);
  useEffect(() => setSaved(liked), [liked]);
  const image = imageOk ? tile.image || preview?.image || "" : "";
  const site = preview?.site || host(tile.url);
  const label = distinct(preview?.title || tile.title, site);
  const loading = !tile.image && preview === null;

  return (
    <div className={cn(shell, "group")}>
      <button type="button" className="block w-full cursor-pointer text-left" aria-label={`Open ${label || site}`} onClick={onOpen}>
        {loading ? (
          <span className="block aspect-[4/3] w-full animate-pulse bg-neutral-200 motion-reduce:animate-none" />
        ) : image ? (
          <img
            src={image}
            alt=""
            draggable={false}
            referrerPolicy="no-referrer"
            className="block h-auto w-full"
            onError={() => setImageOk(false)}
          />
        ) : null}
        {loading ? null : (
          <ImageCaption community={tile.community} site={site} icon={preview?.icon ?? ""} date={tile.date} title={label} detail={tile.meta} />
        )}
      </button>
      {onLike && onSkip ? (
        <div className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
          <div className="pointer-events-auto absolute top-2 right-2 flex gap-1">
            <TileButton
              label="More like this"
              pressed={saved}
              onImage={Boolean(image)}
              onClick={() => {
                if (saved) return;
                setSaved(true);
                void onLike().catch((error: unknown) => {
                  setSaved(false);
                  toast.error(error instanceof Error ? error.message : "Could not save that.");
                });
              }}
            >
              {saved ? (
                <HeartSolid className={cn("size-3.5", image ? "text-rose-600" : "text-rose-300")} />
              ) : (
                <Heart className="size-3.5" />
              )}
            </TileButton>
            <TileButton label="Skip" onImage={Boolean(image)} onClick={onSkip}>
              <Xmark className="size-3.5" />
            </TileButton>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ImageCaption({
  community = "",
  site = "",
  icon = "",
  date = "",
  title,
  detail = "",
}: {
  community?: string;
  site?: string;
  icon?: string;
  date?: string;
  title: string;
  detail?: string;
}) {
  const when = date ? shortDate(date) : "";
  const [iconOk, setIconOk] = useState(true);
  useEffect(() => setIconOk(true), [icon]);
  if (!community && !site && !when && !title && !detail) return null;
  return (
    <span className="block px-3 py-2.5">
      {community ? <span className="mb-1 block truncate text-xs text-muted-foreground">{community}</span> : null}
      {title || when ? (
        <span className="flex items-start gap-2">
          {title ? <span className="line-clamp-2 min-w-0 flex-1 text-sm font-medium">{title}</span> : <span className="min-w-0 flex-1" />}
          {when ? <time className="shrink-0 pt-0.5 text-xs text-muted-foreground">{when}</time> : null}
        </span>
      ) : null}
      {site ? (
        <span className={cn("flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground", (title || when || community) && "mt-1")}>
          {icon && iconOk ? (
            <img
              src={icon}
              alt=""
              referrerPolicy="no-referrer"
              className="size-3.5 shrink-0 rounded-sm"
              onError={() => setIconOk(false)}
            />
          ) : (
            <Globe className="size-3.5 shrink-0" />
          )}
          <span className="truncate underline-offset-2 hover:underline">{site}</span>
        </span>
      ) : null}
      {detail ? <span className="mt-0.5 block truncate text-xs text-muted-foreground">{detail}</span> : null}
    </span>
  );
}

function TileButton({
  label,
  pressed,
  onImage = false,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  onImage?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      className={cn(
        "flex size-7 items-center justify-center rounded-xs",
        onImage ? "bg-card text-foreground hover:bg-neutral-200" : "bg-black/55 text-white hover:bg-black/75",
      )}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function usePagePreview(url: string): PagePreview | null {
  const [preview, setPreview] = useState<PagePreview | null>(null);

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    setPreview(null);
    try {
      const previewPage = malo().previewPage;
      if (typeof previewPage !== "function") {
        setPreview(EMPTY_PREVIEW);
        return;
      }
      void previewPage(url).then(
        (next) => {
          if (!cancelled) setPreview(next);
        },
        () => {
          if (!cancelled) setPreview(EMPTY_PREVIEW);
        },
      );
    } catch {
      if (!cancelled) setPreview(EMPTY_PREVIEW);
    }
    return () => {
      cancelled = true;
    };
  }, [url]);

  return url ? preview : EMPTY_PREVIEW;
}

function tilesFromPage(blocks: Block[], items: FeedItem[], layout: PageLayout | null, communityName: string): Tile[] {
  const arranged = pageOrder({ blocks, items, layout });
  const blockById = new Map(blocks.map((block) => [block.id, block]));
  const itemById = new Map(items.map((item) => [item.id, item]));
  const tiles: Tile[] = [];
  for (const key of arranged.visual) {
    const parsed = parseEntryKey(key);
    if (!parsed) continue;
    if (parsed.kind === "block") {
      const block = blockById.get(parsed.id);
      const tile = block ? tileFromBlock(block, communityName) : null;
      if (tile) tiles.push(tile);
      continue;
    }
    const item = itemById.get(parsed.id);
    if (item) tiles.push(tileFromItem(item, communityName));
  }
  return tiles;
}

function tileFromBlock(block: Block, communityName: string): Tile | null {
  if (block.kind === "image") {
    if (!block.url) return null;
    return { id: `block:${block.id}`, kind: "image", src: block.url, label: block.title.trim(), community: communityName };
  }
  if (block.kind === "website") {
    if (!block.url) return null;
    return linkTile(`block:${block.id}`, block.url, block.title, null, communityName);
  }
  if (block.kind === "clip") {
    const text = block.text.trim();
    if (!text && block.url) return linkTile(`block:${block.id}`, block.url, block.title, null, communityName);
    if (!text) return null;
    return { id: `block:${block.id}`, kind: "note", text, url: block.url, source: communityName, site: block.url ? host(block.url) : "" };
  }
  const text = block.text.trim();
  if (!text) return null;
  return { id: `block:${block.id}`, kind: "note", text, url: "", source: communityName, site: "" };
}

function tileFromItem(item: FeedItem, communityName: string): Tile {
  return linkTile(`item:${item.id}`, item.url, item.title, item, communityName);
}

function linkTile(
  id: string,
  url: string,
  title: string,
  item: FeedItem | null,
  communityName: string,
): Extract<Tile, { kind: "link" }> {
  const meta = item ? [item.venue, item.price].filter(Boolean).join(" · ") : "";
  return {
    id,
    kind: "link",
    url,
    title,
    image: isDirectImage(url) ? url : "",
    item,
    community: communityName,
    meta,
    date: item ? item.eventDate || item.foundAt : "",
  };
}

const EMPTY_PREVIEW: PagePreview = { title: "", description: "", image: "", video: "", icon: "", site: "" };

function distinct(title: string, site: string): string {
  const trimmed = title.trim();
  if (!trimmed || trimmed.toLowerCase() === site.toLowerCase()) return "";
  return trimmed;
}

function host(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function isDirectImage(url: string): boolean {
  return url.startsWith("malo-media://") || /\.(png|jpe?g|gif|webp|avif)(\?|#|$)/i.test(url);
}

function shortDate(value: string): string {
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  const date = dateOnly ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])) : new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}

const shell = "relative overflow-hidden rounded-md bg-card ring-1 ring-foreground/10";
