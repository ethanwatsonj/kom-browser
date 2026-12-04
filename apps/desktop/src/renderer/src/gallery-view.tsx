import {
  blockKey,
  pageOrder,
  parseEntryKey,
  type Block,
  type BlockKind,
  type Community,
  type PageLayout,
  type PagePreview,
} from "@kom/core";
import { Globe, Heart, HeartSolid, Xmark } from "iconoir-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { kom } from "./api";
import { AddBlockButton } from "./page-blocks";
import { LinkPreview, linkPreviewUrl } from "./link-preview";
import type { FeedItem, TabDropPreview } from "./types";

type Tile =
  | { id: string; kind: "image"; src: string; label: string; community: string; communityId: string }
  | {
      id: string;
      kind: "link";
      url: string;
      title: string;
      image: string;
      item: FeedItem | null;
      community: string;
      communityId: string;
      meta: string;
      date: string;
    }
  | { id: string; kind: "note"; text: string; url: string; source: string; site: string; communityId: string };

type LoadedPage = { id: string; blocks: Block[]; layout: PageLayout | null };

export function GalleryView({
  communityId,
  communities,
  items,
  itemsReady,
  showCommunity,
  onOpenItem,
  onOpenUrl,
  onOpenCommunity,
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
  onOpenCommunity: (communityId: string) => void;
  onLike: (item: FeedItem) => Promise<void>;
  onSkip: (item: FeedItem) => void;
  dropPreview?: TabDropPreview | null;
  epoch?: number;
  onLoaded?: () => void;
}) {
  const [pages, setPages] = useState<LoadedPage[] | null>(null);
  const [draft, setDraft] = useState<BlockKind | null>(null);
  const scopeKey = (communityId ? [communityId] : communities.map((community) => community.id)).join("\n");
  const loadedScope = useRef<string | null>(null);
  const loadGen = useRef(0);
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;

  useEffect(() => {
    let cancelled = false;
    const gen = ++loadGen.current;
    const ids = scopeKey ? scopeKey.split("\n") : [];
    const scopeChanged = loadedScope.current !== scopeKey;
    loadedScope.current = scopeKey;
    if (scopeChanged) {
      setPages(null);
      setDraft(null);
    }
    if (ids.length === 0) {
      setPages([]);
      if (epoch > 0) onLoadedRef.current?.();
      return;
    }
    void Promise.all(
      ids.map(async (id) => {
        const [blocks, layout] = await Promise.all([kom().blocks(id), kom().layout(id)]);
        return { id, blocks, layout };
      }),
    )
      .then((next) => {
        if (cancelled || gen !== loadGen.current) return;
        setPages(next);
      })
      .catch((error: unknown) => {
        if (cancelled || gen !== loadGen.current) return;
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
      const id = showCommunity ? entry.id : "";
      next.push(...tilesFromPage(entry.blocks, communityItems, entry.layout, name, id));
    }
    for (const item of pageItems) {
      if (!seen.has(item.id)) next.push(tileFromItem(item, showCommunity ? item.communityName : "", showCommunity ? item.communityId : ""));
    }
    return next;
  }, [communities, itemsReady, pageItems, pages, showCommunity]);

  const media = useGalleryMedia(tiles, scopeKey, itemsReady && pages !== null);
  const shown = useRef<{ scope: string; key: string; tiles: Tile[]; media: MediaPlan } | null>(null);
  const tileKey = mediaKeyOf(tiles);
  if (shown.current && shown.current.scope !== scopeKey) shown.current = null;
  if (
    media?.scope === scopeKey &&
    media.key === tileKey &&
    (shown.current?.key !== tileKey || shown.current.tiles !== tiles || shown.current.media !== media)
  ) {
    shown.current = { scope: scopeKey, key: tileKey, tiles, media };
  }
  const view = shown.current?.scope === scopeKey ? shown.current : null;

  useEffect(() => {
    if (epoch <= 0 || !view || view.key !== tileKey) return;
    onLoadedRef.current?.();
  }, [epoch, tileKey, view]);

  async function commitDraft(fields: { text: string; url: string; title: string }) {
    if (!communityId || !draft) return;
    if (!itemsReady) throw new Error("The page is still opening.");
    const saved = await kom().saveBlock({
      communityId,
      kind: draft,
      text: fields.text,
      url: fields.url,
      title: fields.title,
    });
    const [blocks, layout] = await Promise.all([kom().blocks(communityId), kom().layout(communityId)]);
    const current = pageOrder({ blocks, items: pageItems, layout });
    const key = blockKey(saved.id);
    const visual = current.visual.includes(key) ? current.visual : [...current.visual, key];
    const next = {
      pinned: current.pinned.filter((entry) => entry !== key),
      order: visual,
    };
    const savedLayout = await kom().saveLayout({ communityId, pinned: next.pinned, order: next.order });
    loadGen.current += 1;
    setDraft(null);
    setPages((currentPages) => {
      const base = currentPages?.some((page) => page.id === communityId)
        ? currentPages
        : [{ id: communityId, blocks, layout: savedLayout }];
      return base.map((page) => (page.id === communityId ? { id: communityId, blocks, layout: savedLayout } : page));
    });
  }

  const addBar = communityId ? (
    <div className="pt-4">
      {draft ? (
        <BlockDraft
          key={draft}
          kind={draft}
          onCancel={() => setDraft(null)}
          onCommit={commitDraft}
        />
      ) : (
        <AddBlockButton onAdd={setDraft} />
      )}
    </div>
  ) : null;

  if (!view) {
    return (
      <div>
        <div className="gallery-frame" aria-hidden>
          <div className="gallery-board">
            {dropPreview ? <DropTile preview={dropPreview} /> : null}
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index} className={cn(shell, "aspect-[4/3] animate-pulse bg-neutral-200 motion-reduce:animate-none")} />
            ))}
          </div>
        </div>
        {addBar}
      </div>
    );
  }
  if (view.tiles.length === 0 && !dropPreview && !draft) {
    return (
      <div>
        <div className="flex min-h-[70vh] items-center justify-center text-sm text-muted-foreground">Nothing here yet.</div>
        {addBar}
      </div>
    );
  }

  return (
    <div>
      <div className="gallery-frame">
        <section className="gallery-board" aria-label="Gallery">
          {dropPreview ? <DropTile preview={dropPreview} /> : null}
          {view.tiles.map((tile) => (
            <GalleryTile
              key={tile.id}
              tile={tile}
              frame={mediaFrame(view.media, tile)}
              onOpenItem={onOpenItem}
              onOpenUrl={onOpenUrl}
              onOpenCommunity={onOpenCommunity}
              onLike={onLike}
              onSkip={onSkip}
            />
          ))}
        </section>
      </div>
      {addBar}
    </div>
  );
}

function BlockDraft({
  kind,
  onCommit,
  onCancel,
}: {
  kind: BlockKind;
  onCommit: (fields: { text: string; url: string; title: string }) => Promise<void>;
  onCancel: () => void;
}) {
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const sent = useRef(false);
  const cancelled = useRef(false);
  const picking = useRef(false);
  const link = linkPreviewUrl(url);

  function cancel() {
    cancelled.current = true;
    onCancel();
  }

  async function finish(fields: { text: string; url: string; title: string }) {
    if (cancelled.current || sent.current || picking.current) return;
    const next = { text: fields.text.trim(), url: fields.url.trim(), title: fields.title.trim() };
    if (!next.text && !next.url && !next.title) {
      onCancel();
      return;
    }
    if ((kind === "website" || kind === "image") && !next.url) return;
    if (kind === "website" && !linkPreviewUrl(next.url)) {
      toast.error("That link is not a page Kom can keep.");
      return;
    }
    sent.current = true;
    try {
      await onCommit(next);
    } catch (error) {
      sent.current = false;
      toast.error(error instanceof Error ? error.message : "Could not add that block.");
    }
  }

  function leave(event: FocusEvent<HTMLDivElement>) {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    void finish({ text, url, title });
  }

  return (
    <div className={cn(shell, "max-w-3xl p-3")} onBlur={leave}>
      {kind === "text" ? (
        <Textarea
          autoFocus
          rows={3}
          placeholder="Write"
          aria-label="Text"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") cancel();
          }}
        />
      ) : null}
      {kind === "website" ? (
        <div className="flex flex-col gap-3">
          <Input
            autoFocus
            placeholder="https://"
            aria-label="Link"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") cancel();
            }}
          />
          {link ? <LinkPreview url={link} onOpen={() => undefined} /> : null}
        </div>
      ) : null}
      {kind === "clip" ? (
        <div className="flex flex-col gap-2">
          <Textarea
            autoFocus
            rows={2}
            placeholder="The passage you want to keep"
            aria-label="Piece of the page"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") cancel();
            }}
          />
          <Input
            placeholder="Page it came from"
            aria-label="Source page"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") cancel();
            }}
          />
        </div>
      ) : null}
      {kind === "image" ? (
        <div className="flex flex-col gap-2">
          <Input
            autoFocus
            placeholder="Image URL"
            aria-label="Image URL"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") cancel();
            }}
          />
          <Input
            placeholder="Description"
            aria-label="Image description"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") cancel();
            }}
          />
          <Button
            type="button"
            variant="outline"
            className="self-start"
            onMouseDown={() => {
              picking.current = true;
            }}
            onClick={() => {
              void kom()
                .pickImage()
                .then((picked) => {
                  picking.current = false;
                  if (picked) return finish({ text: "", url: picked, title });
                })
                .catch((error: unknown) => {
                  picking.current = false;
                  toast.error(error instanceof Error ? error.message : "Could not add that image.");
                });
            }}
          >
            Choose a file
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function DropTile({ preview }: { preview: TabDropPreview }) {
  const loaded = usePagePreview(preview.url);
  const image = loaded?.image || "";
  const site = loaded?.site || host(preview.url);
  const label = distinct(loaded?.title || preview.title, site) || preview.title;
  return (
    <div inert className={cn(shell, "gallery-row pointer-events-none ring-2 ring-foreground/30")} aria-hidden>
      <div className="flex min-h-24 items-stretch">
        {loaded === null ? (
          <span className="w-24 shrink-0 animate-pulse bg-neutral-200 motion-reduce:animate-none" />
        ) : image ? (
          <span className="relative w-24 shrink-0 bg-neutral-200">
            <img src={image} alt="" referrerPolicy="no-referrer" className="absolute inset-0 size-full object-cover" />
          </span>
        ) : null}
        {loaded !== null ? <ImageCaption site={site} icon={loaded.icon} title={label} className="min-w-0 flex-1" /> : null}
      </div>
    </div>
  );
}

function GalleryTile({
  tile,
  frame,
  onOpenItem,
  onOpenUrl,
  onOpenCommunity,
  onLike,
  onSkip,
}: {
  tile: Tile;
  frame: Frame;
  onOpenItem: (item: FeedItem) => void;
  onOpenUrl: (url: string) => void;
  onOpenCommunity: (communityId: string) => void;
  onLike: (item: FeedItem) => Promise<void>;
  onSkip: (item: FeedItem) => void;
}) {
  const frameRef = useRef(frame);
  const stable = frameRef.current;
  const openCommunity = tile.communityId ? () => onOpenCommunity(tile.communityId) : undefined;
  if (tile.kind === "image") {
    return <ImageTile src={tile.src} label={tile.label} community={tile.community} frame={stable} onOpenCommunity={openCommunity} />;
  }
  if (tile.kind === "note") {
    return (
      <NoteTile
        text={tile.text}
        source={tile.source}
        site={tile.site}
        onOpen={tile.url ? () => onOpenUrl(tile.url) : undefined}
        onOpenCommunity={openCommunity}
      />
    );
  }
  const item = tile.item;
  return (
    <LinkTile
      tile={tile}
      frame={stable}
      onOpen={() => (item ? onOpenItem(item) : onOpenUrl(tile.url))}
      onOpenCommunity={openCommunity}
      onLike={item ? () => onLike(item) : undefined}
      onSkip={item ? () => onSkip(item) : undefined}
      liked={item?.liked ?? false}
    />
  );
}

function ImageTile({
  src,
  label,
  community,
  frame,
  onOpenCommunity,
}: {
  src: string;
  label: string;
  community: string;
  frame: Frame;
  onOpenCommunity?: () => void;
}) {
  const [broken, setBroken] = useState(false);
  const ratio = frame.kind === "ratio" ? frame.ratio : DEFAULT_RATIO;
  return (
    <figure className={shell}>
      {broken ? (
        <NoteBody text={label || "Image"} source={community} onOpenCommunity={onOpenCommunity} />
      ) : (
        <FadePhoto src={src} alt={label || "Image"} ratio={ratio} onError={() => setBroken(true)} />
      )}
      {!broken ? <ImageCaption community={community} title={label} onOpenCommunity={onOpenCommunity} /> : null}
    </figure>
  );
}

function NoteTile({
  text,
  source,
  site = "",
  onOpen,
  onOpenCommunity,
}: {
  text: string;
  source: string;
  site?: string;
  onOpen?: () => void;
  onOpenCommunity?: () => void;
}) {
  return (
    <div className={shell}>
      <NoteBody text={text} source={source} site={site} onOpen={onOpen} onOpenCommunity={onOpenCommunity} />
    </div>
  );
}

function NoteBody({
  text,
  source,
  site = "",
  onOpen,
  onOpenCommunity,
}: {
  text: string;
  source: string;
  site?: string;
  onOpen?: () => void;
  onOpenCommunity?: () => void;
}) {
  const short = text.length > 0 && text.length < 90;
  const label = text || site || source;
  const copy = text ? (
    <p className={cn("text-pretty whitespace-pre-wrap", short ? "font-heading text-xl leading-tight tracking-tight" : "text-sm leading-relaxed")}>
      {text}
    </p>
  ) : null;
  return (
    <div className="p-4">
      {copy && onOpen ? (
        <button type="button" className="block w-full cursor-pointer text-left" aria-label={label ? `Open ${label}` : "Open"} onClick={onOpen}>
          {copy}
        </button>
      ) : (
        copy
      )}
      {source || site ? (
        <p className={cn("text-xs text-muted-foreground", text && "mt-3")}>
          <CommunityName name={source} onOpen={onOpenCommunity} />
          {source && site ? " · " : null}
          {site && onOpen ? (
            <button type="button" className="cursor-pointer underline-offset-2 hover:underline" onClick={onOpen}>
              {site}
            </button>
          ) : site ? (
            <span className="underline-offset-2 hover:underline">{site}</span>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

function CommunityName({ name, onOpen }: { name: string; onOpen?: () => void }) {
  if (!name) return null;
  if (!onOpen) return name;
  return (
    <button
      type="button"
      className="cursor-pointer text-left underline-offset-2 hover:text-foreground hover:underline"
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
    >
      {name}
    </button>
  );
}

function LinkTile({
  tile,
  frame,
  liked,
  onOpen,
  onOpenCommunity,
  onLike,
  onSkip,
}: {
  tile: Extract<Tile, { kind: "link" }>;
  frame: Frame;
  liked: boolean;
  onOpen: () => void;
  onOpenCommunity?: () => void;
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
  const waiting = frame.kind === "pending" && !tile.image && preview === null;
  const showPhoto = imageOk && (frame.kind === "ratio" || waiting || Boolean(image));

  return (
    <div className={cn(shell, "gallery-row group")}>
      <div className="flex min-h-24 w-full items-stretch">
        {showPhoto ? (
          <button
            type="button"
            className={cn(
              "relative w-24 shrink-0 cursor-pointer bg-neutral-200",
              waiting && !image && "animate-pulse motion-reduce:animate-none",
            )}
            aria-label={`Open ${label || site}`}
            onClick={onOpen}
          >
            {image ? (
              <img
                src={image}
                alt=""
                referrerPolicy="no-referrer"
                className="absolute inset-0 size-full object-cover"
                onError={() => setImageOk(false)}
              />
            ) : null}
          </button>
        ) : null}
        <ImageCaption
          community={tile.community}
          site={site}
          icon={preview?.icon ?? ""}
          date={tile.date}
          title={label}
          detail={tile.meta}
          pending={waiting}
          onOpen={onOpen}
          onOpenCommunity={onOpenCommunity}
          openLabel={showPhoto ? undefined : `Open ${label || site}`}
          className="min-w-0 flex-1 self-center"
        />
      </div>
      {onLike && onSkip ? (
        <div className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
          <div className="pointer-events-auto absolute top-2 right-2 flex gap-1">
            <TileButton
              label="More like this"
              pressed={saved}
              onImage
              onClick={() => {
                if (saved) return;
                setSaved(true);
                void onLike().catch((error: unknown) => {
                  setSaved(false);
                  toast.error(error instanceof Error ? error.message : "Could not save that.");
                });
              }}
            >
              {saved ? <HeartSolid className="size-3.5 text-rose-600" /> : <Heart className="size-3.5" />}
            </TileButton>
            <TileButton label="Skip" onImage onClick={onSkip}>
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
  pending = false,
  onOpen,
  onOpenCommunity,
  openLabel,
  className,
}: {
  community?: string;
  site?: string;
  icon?: string;
  date?: string;
  title: string;
  detail?: string;
  pending?: boolean;
  onOpen?: () => void;
  onOpenCommunity?: () => void;
  openLabel?: string;
  className?: string;
}) {
  const when = date ? shortDate(date) : "";
  const [iconOk, setIconOk] = useState(true);
  useEffect(() => setIconOk(true), [icon]);
  if (!community && !site && !when && !title && !detail && !pending) return null;
  const body = (
    <>
      {title || when || pending ? (
        <span className="flex items-start gap-2">
          {title ? (
            <span className="line-clamp-2 min-w-0 flex-1 text-sm font-medium">{title}</span>
          ) : pending ? (
            <span className="min-h-10 min-w-0 flex-1" />
          ) : (
            <span className="min-w-0 flex-1" />
          )}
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
    </>
  );
  return (
    <span className={cn("block px-3 py-2.5", className)}>
      {community ? (
        onOpenCommunity ? (
          <button
            type="button"
            className="mb-1 block w-fit max-w-full cursor-pointer truncate text-left text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            onClick={(event) => {
              event.stopPropagation();
              onOpenCommunity();
            }}
          >
            {community}
          </button>
        ) : (
          <span className="mb-1 block truncate text-xs text-muted-foreground">{community}</span>
        )
      ) : null}
      {onOpen ? (
        <button type="button" className="block w-full cursor-pointer text-left" aria-label={openLabel} onClick={onOpen}>
          {body}
        </button>
      ) : (
        body
      )}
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
  const [preview, setPreview] = useState<PagePreview | null>(() => {
    if (!url) return EMPTY_PREVIEW;
    return previewResolved.get(url) ?? null;
  });

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    const known = previewResolved.get(url);
    if (known) {
      setPreview(known);
      return;
    }
    setPreview(null);
    void loadPreview(url).then((next) => {
      if (!cancelled) setPreview(next);
    });
    return () => {
      cancelled = true;
    };
  }, [url]);

  return url ? preview : EMPTY_PREVIEW;
}

function FadePhoto({ src, alt, ratio, onError }: { src: string; alt: string; ratio: number; onError?: () => void }) {
  const [visible, setVisible] = useState(false);
  const ref = useRef<HTMLImageElement>(null);

  useLayoutEffect(() => {
    const img = ref.current;
    if (img?.complete && img.naturalWidth > 0) setVisible(true);
  }, [src]);

  return (
    <PhotoSlot ratio={ratio}>
      <img
        ref={ref}
        src={src}
        alt={alt}
        draggable={false}
        referrerPolicy="no-referrer"
        className={cn(
          "absolute inset-0 size-full object-cover transition-opacity duration-200 ease-out motion-reduce:transition-none",
          visible ? "opacity-100" : "opacity-0",
        )}
        onLoad={() => setVisible(true)}
        onError={onError}
      />
    </PhotoSlot>
  );
}

function PhotoSlot({ ratio, pulse = false, children }: { ratio: number; pulse?: boolean; children?: ReactNode }) {
  return (
    <div
      className={cn("relative w-full overflow-hidden bg-neutral-200", pulse && "animate-pulse motion-reduce:animate-none")}
      style={{ aspectRatio: ratio }}
    >
      {children}
    </div>
  );
}

function tilesFromPage(blocks: Block[], items: FeedItem[], layout: PageLayout | null, communityName: string, communityId: string): Tile[] {
  const arranged = pageOrder({ blocks, items, layout });
  const blockById = new Map(blocks.map((block) => [block.id, block]));
  const itemById = new Map(items.map((item) => [item.id, item]));
  const tiles: Tile[] = [];
  for (const key of arranged.visual) {
    const parsed = parseEntryKey(key);
    if (!parsed) continue;
    if (parsed.kind === "block") {
      const block = blockById.get(parsed.id);
      const tile = block ? tileFromBlock(block, communityName, communityId) : null;
      if (tile) tiles.push(tile);
      continue;
    }
    const item = itemById.get(parsed.id);
    if (item) tiles.push(tileFromItem(item, communityName, communityId));
  }
  return tiles;
}

function tileFromBlock(block: Block, communityName: string, communityId: string): Tile | null {
  if (block.kind === "image") {
    if (!block.url) return null;
    return { id: `block:${block.id}`, kind: "image", src: block.url, label: block.title.trim(), community: communityName, communityId };
  }
  if (block.kind === "website") {
    if (!block.url) return null;
    return linkTile(`block:${block.id}`, block.url, block.title, null, communityName, communityId);
  }
  if (block.kind === "clip") {
    const text = block.text.trim();
    if (!text && block.url) return linkTile(`block:${block.id}`, block.url, block.title, null, communityName, communityId);
    if (!text) return null;
    return { id: `block:${block.id}`, kind: "note", text, url: block.url, source: communityName, site: block.url ? host(block.url) : "", communityId };
  }
  const text = block.text.trim();
  if (!text) return null;
  return { id: `block:${block.id}`, kind: "note", text, url: "", source: communityName, site: "", communityId };
}

function tileFromItem(item: FeedItem, communityName: string, communityId: string): Tile {
  return linkTile(`item:${item.id}`, item.url, item.title, item, communityName, communityId);
}

function linkTile(
  id: string,
  url: string,
  title: string,
  item: FeedItem | null,
  communityName: string,
  communityId: string,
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
    communityId,
    meta,
    date: item ? item.eventDate || item.foundAt : "",
  };
}

const EMPTY_PREVIEW: PagePreview = {
  title: "",
  description: "",
  image: "",
  imageWidth: 0,
  imageHeight: 0,
  video: "",
  icon: "",
  site: "",
};

const DEFAULT_RATIO = 4 / 3;
const MEDIA_WAIT_MS = 1000;
const ratioCache = new Map<string, number>();
const ratioLoads = new Map<string, Promise<number>>();
const previewLoads = new Map<string, Promise<PagePreview>>();
const previewResolved = new Map<string, PagePreview>();

type Frame = { kind: "ratio"; ratio: number } | { kind: "pending" } | { kind: "none" };

type MediaPlan = { scope: string; key: string; frames: Map<string, Frame> };

function useGalleryMedia(tiles: Tile[], scopeKey: string, active: boolean): MediaPlan | null {
  const key = mediaKeyOf(tiles);
  const [plan, setPlan] = useState<MediaPlan | null>(null);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const measured = new Map<string, number>();
    let timer = 0;
    const cap = new Promise<void>((resolve) => {
      timer = window.setTimeout(resolve, MEDIA_WAIT_MS);
    });
    const jobs = tiles.map((tile) => measureTile(tile, measured));
    void Promise.race([Promise.all(jobs).then(() => undefined), cap]).then(() => {
      window.clearTimeout(timer);
      if (cancelled) return;
      const frames = framesFor(tiles, measured, true);
      if (!frames) return;
      setPlan({ scope: scopeKey, key, frames });
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [active, key, scopeKey, tiles]);

  if (!active) return null;
  if (plan?.scope === scopeKey && plan.key === key) return plan;
  const cached = framesFor(tiles, new Map(), false);
  if (cached) return { scope: scopeKey, key, frames: cached };
  return null;
}

function mediaFrame(plan: MediaPlan, tile: Tile): Frame {
  const frame = plan.frames.get(tile.id);
  if (frame) return frame;
  if (tile.kind === "note") return { kind: "none" };
  return { kind: "pending" };
}

function mediaKeyOf(tiles: Tile[]): string {
  return tiles
    .map((tile) => {
      if (tile.kind === "image") return `${tile.id}\t${tile.src}`;
      if (tile.kind === "link") return `${tile.id}\t${tile.url}\t${tile.image}`;
      return tile.id;
    })
    .join("\n");
}

function framesFor(tiles: Tile[], measured: Map<string, number>, allowPending: boolean): Map<string, Frame> | null {
  const frames = new Map<string, Frame>();
  for (const tile of tiles) {
    if (tile.kind === "note") continue;
    const direct = tile.kind === "image" ? tile.src : tile.image;
    if (tile.kind === "image" || direct) {
      const ratio = measured.get(tile.id) ?? (direct ? ratioCache.get(direct) : undefined);
      if (!ratio) {
        if (!allowPending) return null;
        frames.set(tile.id, { kind: "ratio", ratio: DEFAULT_RATIO });
        continue;
      }
      frames.set(tile.id, { kind: "ratio", ratio });
      continue;
    }
    const preview = previewResolved.get(tile.url);
    if (!preview) {
      if (!allowPending) return null;
      frames.set(tile.id, { kind: "pending" });
      continue;
    }
    if (!preview.image) {
      frames.set(tile.id, { kind: "none" });
      continue;
    }
    const ratio = measured.get(tile.id) ?? previewRatio(preview) ?? ratioCache.get(preview.image);
    if (!ratio) {
      if (!allowPending) return null;
      frames.set(tile.id, { kind: "ratio", ratio: DEFAULT_RATIO });
      continue;
    }
    frames.set(tile.id, { kind: "ratio", ratio });
  }
  return frames;
}

async function measureTile(tile: Tile, measured: Map<string, number>) {
  if (tile.kind === "note") return;
  try {
    if (tile.kind === "image" || tile.image) {
      measured.set(tile.id, await measureImage(tile.kind === "image" ? tile.src : tile.image));
      return;
    }
    const preview = await loadPreview(tile.url);
    if (!preview.image) return;
    const known = previewRatio(preview);
    if (known) {
      ratioCache.set(preview.image, known);
      measured.set(tile.id, known);
      return;
    }
    measured.set(tile.id, await measureImage(preview.image));
  } catch {
    // The snapshot falls back to a stable frame.
  }
}

function previewRatio(preview: PagePreview): number | null {
  if (!preview.image || preview.imageWidth < 20 || preview.imageHeight < 20) return null;
  return safeRatio(preview.imageWidth / preview.imageHeight);
}

function measureImage(src: string): Promise<number> {
  const cached = ratioCache.get(src);
  if (cached) return Promise.resolve(cached);
  const inflight = ratioLoads.get(src);
  if (inflight) return inflight;
  const pending = new Promise<number>((resolve) => {
    const img = new Image();
    img.referrerPolicy = "no-referrer";
    let resolved = false;
    const finish = (ratio: number, remember: boolean) => {
      if (remember) ratioCache.set(src, ratio);
      if (resolved) return;
      resolved = true;
      window.clearTimeout(timer);
      resolve(ratio);
    };
    const timer = window.setTimeout(() => finish(DEFAULT_RATIO, false), 2500);
    img.onload = () => finish(safeRatio(img.naturalWidth / img.naturalHeight), true);
    img.onerror = () => finish(DEFAULT_RATIO, true);
    img.src = src;
  }).then((ratio) => {
    ratioLoads.delete(src);
    return ratio;
  });
  ratioLoads.set(src, pending);
  return pending;
}

function loadPreview(url: string): Promise<PagePreview> {
  const known = previewResolved.get(url);
  if (known) return Promise.resolve(known);
  const inflight = previewLoads.get(url);
  if (inflight) return inflight;
  const pending = (async () => {
    try {
      const previewPage = kom().previewPage;
      if (typeof previewPage !== "function") return EMPTY_PREVIEW;
      return await previewPage(url);
    } catch {
      return EMPTY_PREVIEW;
    }
  })().then((preview) => {
    if (preview.title || preview.image || preview.description) previewResolved.set(url, preview);
    previewLoads.delete(url);
    return preview;
  });
  previewLoads.set(url, pending);
  return pending;
}

function safeRatio(value: number): number {
  if (!Number.isFinite(value) || value < 0.15 || value > 6) return DEFAULT_RATIO;
  return value;
}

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
  return url.startsWith("kom-media://") || url.startsWith("malo-media://") || /\.(png|jpe?g|gif|webp|avif)(\?|#|$)/i.test(url);
}

function shortDate(value: string): string {
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  const date = dateOnly ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])) : new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}

const shell = "relative overflow-hidden rounded-md bg-card ring-1 ring-foreground/10";
