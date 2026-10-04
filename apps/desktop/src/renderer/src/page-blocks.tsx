import {
  PIN_LIMIT,
  blockKey,
  itemKey,
  moveEntry,
  pageOrder,
  parseEntryKey,
  pinEntry,
  placeFirst,
  unpinEntry,
  type Block,
  type BlockKind,
  type PageLayout,
} from "@malo/core";
import { Globe, Heart, HeartSolid, MediaImage, Pin, PinSolid, Plus, Quote, Text, Xmark } from "iconoir-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { malo } from "./api";
import { LinkPreview, linkPreviewUrl } from "./link-preview";
import type { FeedItem, TabDropPreview } from "./types";

const plainField =
  "border-transparent bg-transparent px-1 shadow-none focus-visible:border-transparent focus-visible:ring-0 dark:bg-transparent";

const BLOCK_OPTIONS: { kind: BlockKind; label: string; hint: string; icon: typeof Text }[] = [
  { kind: "text", label: "Text", hint: "A paragraph", icon: Text },
  { kind: "website", label: "Link", hint: "A page with an image preview", icon: Globe },
  { kind: "clip", label: "Piece of a page", hint: "A passage and its source", icon: Quote },
  { kind: "image", label: "Image", hint: "A picture", icon: MediaImage },
];

export function PageBlocks({
  communityId,
  items,
  itemsReady,
  arrivingId = null,
  epoch = 0,
  onOpenUrl,
  onOpenItem,
  onLike,
  onSkip,
  dropPreview = null,
  onLoaded,
  addRequest = null,
}: {
  communityId: string;
  items: FeedItem[];
  itemsReady: boolean;
  arrivingId?: string | null;
  epoch?: number;
  onOpenUrl: (url: string) => void;
  onOpenItem: (item: FeedItem) => void;
  onLike: (item: FeedItem) => Promise<void>;
  onSkip: (item: FeedItem) => void;
  dropPreview?: TabDropPreview | null;
  onLoaded?: () => void;
  addRequest?: { id: number; communityId: string; kind: BlockKind; view: "page" | "gallery" } | null;
}) {
  const [blocks, setBlocks] = useState<Block[] | null>(null);
  const [layout, setLayout] = useState<PageLayout | null>(null);
  const [layoutReady, setLayoutReady] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [overKey, setOverKey] = useState<string | null>(null);
  const tail = useRef(Promise.resolve());
  const listRef = useRef<Block[]>([]);
  const layoutRef = useRef<PageLayout | null>(null);
  const loadedFor = useRef<string | null>(null);
  const seenAdd = useRef<number | null>(null);
  const dragKeyRef = useRef<string | null>(null);
  const overKeyRef = useRef<string | null>(null);
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;
  const communityRef = useRef(communityId);
  communityRef.current = communityId;

  function publish(id: string, next: Block[]) {
    if (communityRef.current !== id) return;
    listRef.current = next;
    setBlocks(next);
  }

  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = tail.current.then(work, work);
    tail.current = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  function remember(next: PageLayout) {
    if (sameLayout(layoutRef.current, next)) return;
    layoutRef.current = next;
    setLayout(next);
    void malo()
      .saveLayout({ communityId: communityRef.current, pinned: next.pinned, order: next.order })
      .catch(fail);
  }

  useEffect(() => {
    let cancelled = false;
    if (loadedFor.current !== communityId) {
      loadedFor.current = communityId;
      listRef.current = [];
      layoutRef.current = null;
      setBlocks(null);
      setLayout(null);
      setLayoutReady(false);
    }
    void Promise.all([malo().blocks(communityId), malo().layout(communityId)])
      .then(([next, saved]) => {
        if (cancelled || communityRef.current !== communityId) return;
        layoutRef.current = saved;
        publish(communityId, next);
        setLayout(saved);
        setLayoutReady(true);
        if (epoch > 0) onLoadedRef.current?.();
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        fail(error);
        if (epoch > 0) onLoadedRef.current?.();
      });
    return () => {
      cancelled = true;
    };
  }, [communityId, epoch]);

  const pageItems = useMemo(
    () => (itemsReady ? items.filter((item) => item.communityId === communityId) : []),
    [items, itemsReady, communityId],
  );

  useEffect(() => {
    if (!blocks || !layoutReady || !itemsReady) return;
    const next = pageOrder({ blocks, items: pageItems, layout: layoutRef.current });
    remember({ pinned: next.pinned, order: next.order });
  }, [blocks, pageItems, layoutReady, itemsReady]);

  useEffect(() => {
    if (!focusId) return;
    document.getElementById(`block-field-${focusId}`)?.focus();
    setFocusId(null);
  }, [focusId, blocks]);

  function save(block: Block) {
    return enqueue(async () => {
      const saved = await malo().saveBlock({
        id: block.id,
        communityId,
        kind: block.kind,
        text: block.text,
        url: block.url,
        title: block.title,
      });
      publish(
        communityId,
        listRef.current.map((entry) => (entry.id === saved.id ? saved : entry)),
      );
      return saved;
    });
  }

  function insertFirst(kind: BlockKind) {
    return enqueue(async () => {
      const saved = await malo().saveBlock({ communityId, kind, text: "", url: "", title: "" });
      const list = [saved, ...listRef.current.filter((entry) => entry.id !== saved.id)];
      publish(communityId, list);
      const key = blockKey(saved.id);
      const current = pageOrder({ blocks: list, items: pageItems, layout: layoutRef.current });
      const visual = current.visual.includes(key) ? current.visual : [key, ...current.visual];
      const next = placeFirst(visual, current.pinned, key);
      remember({ pinned: next.pinned, order: next.order });
      setFocusId(saved.id);
    });
  }

  useEffect(() => {
    if (!addRequest || addRequest.view !== "page" || addRequest.communityId !== communityId) return;
    if (!blocks || !layoutReady || !itemsReady) return;
    if (seenAdd.current === addRequest.id) return;
    seenAdd.current = addRequest.id;
    void insertFirst(addRequest.kind).catch(fail);
  }, [addRequest, communityId, blocks, layoutReady, itemsReady]);

  function insert(kind: BlockKind, afterKey: string | null, text = "") {
    return enqueue(async () => {
      const afterBlock = afterKey ? parseEntryKey(afterKey) : null;
      const afterId = afterBlock?.kind === "block" ? afterBlock.id : null;
      const saved = await malo().saveBlock({ communityId, kind, text, url: "", title: "", afterId });
      const list = [...listRef.current];
      const after = afterId ? list.findIndex((entry) => entry.id === afterId) : list.length - 1;
      list.splice(after + 1, 0, saved);
      publish(communityId, list);
      const key = blockKey(saved.id);
      const current = pageOrder({ blocks: list, items: pageItems, layout: layoutRef.current });
      const visual = current.visual.filter((entry) => entry !== key);
      let at = visual.length;
      if (afterKey) {
        const index = visual.indexOf(afterKey);
        if (index >= 0) {
          const pinCount = current.pinned.filter((entry) => visual.includes(entry)).length;
          at = current.pinned.includes(afterKey) ? pinCount : index + 1;
        }
      }
      visual.splice(at, 0, key);
      remember({ pinned: current.pinned.filter((entry) => entry !== key), order: visual });
      setFocusId(saved.id);
    });
  }

  function turn(block: Block, kind: BlockKind) {
    return save({ ...block, ...retarget(block, kind) }).then(() => setFocusId(block.id));
  }

  function remove(id: string) {
    return enqueue(async () => {
      const index = listRef.current.findIndex((entry) => entry.id === id);
      const previous = listRef.current[index - 1];
      await malo().deleteBlock(id);
      publish(
        communityId,
        listRef.current.filter((entry) => entry.id !== id),
      );
      const key = blockKey(id);
      const current = layoutRef.current;
      if (current) {
        remember({
          pinned: current.pinned.filter((entry) => entry !== key),
          order: current.order.filter((entry) => entry !== key),
        });
      }
      if (previous) setFocusId(previous.id);
    });
  }

  function pin(key: string, on: boolean) {
    const current = pageOrder({ blocks: listRef.current, items: pageItems, layout: layoutRef.current });
    if (!on) {
      const next = unpinEntry(current.visual, current.pinned, key);
      remember({ pinned: next.pinned, order: next.order });
      return;
    }
    const result = pinEntry(current.visual, current.pinned, key);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    remember({ pinned: result.pinned, order: result.order });
  }

  function beginDrag(key: string) {
    dragKeyRef.current = key;
    overKeyRef.current = key;
    setDragKey(key);
    setOverKey(key);
  }

  function hoverDrag(key: string) {
    if (!dragKeyRef.current || overKeyRef.current === key) return;
    overKeyRef.current = key;
    setOverKey(key);
  }

  function endDrag() {
    const from = dragKeyRef.current;
    const to = overKeyRef.current;
    dragKeyRef.current = null;
    overKeyRef.current = null;
    setDragKey(null);
    setOverKey(null);
    if (!from || !to || from === to) return;
    const current = pageOrder({ blocks: listRef.current, items: pageItems, layout: layoutRef.current });
    const toIndex = current.visual.indexOf(to);
    if (toIndex < 0) return;
    const next = moveEntry(current.visual, current.pinned, from, toIndex);
    remember({ pinned: next.pinned, order: next.order });
  }

  function pick(block: Block) {
    return enqueue(async () => {
      const url = await malo().pickImage();
      if (!url) return;
      const saved = await malo().saveBlock({
        id: block.id,
        communityId,
        kind: "image",
        text: "",
        url,
        title: block.title,
      });
      publish(
        communityId,
        listRef.current.map((entry) => (entry.id === saved.id ? saved : entry)),
      );
    });
  }

  if (!blocks || !layoutReady || !itemsReady) {
    if (!dropPreview) return null;
    return (
      <div className="flex flex-col gap-3">
        <TabDropCard preview={dropPreview} />
      </div>
    );
  }
  const arranged = pageOrder({ blocks, items: pageItems, layout });
  const blockById = new Map(blocks.map((block) => [block.id, block]));
  const itemById = new Map(pageItems.map((item) => [item.id, item]));
  const pinFull = arranged.pinned.length >= PIN_LIMIT;

  return (
    <div className="flex flex-col gap-3">
      {dropPreview ? <TabDropCard preview={dropPreview} /> : null}
      {arranged.visual.length === 0 ? (
        <button
          type="button"
          className="px-1 py-2 text-left text-muted-foreground"
          onClick={() => void insert("text", null).catch(fail)}
        >
          Write, or add a link, a clip, or an image
        </button>
      ) : (
        arranged.visual.map((key) => {
          const parsed = parseEntryKey(key);
          const shared = {
            entryKey: key,
            pinned: arranged.pinned.includes(key),
            pinFull,
            dragging: dragKey === key,
            over: overKey === key && dragKey !== null && dragKey !== key,
            onDragStart: () => beginDrag(key),
            onDragOver: hoverDrag,
            onDragEnd: endDrag,
            onPin: (on: boolean) => pin(key, on),
          };
          if (parsed?.kind === "block") {
            const block = blockById.get(parsed.id);
            if (!block) return null;
            return (
              <BlockRow
                key={key}
                {...shared}
                block={block}
                liked={pageItems.some((item) => item.liked && item.url === block.url)}
                onOpenUrl={onOpenUrl}
                onCommit={(next) => save(next)}
                onInsert={(text) => insert("text", key, text)}
                onTurn={(kind, draft) => turn(draft, kind)}
                onRemove={() => remove(block.id)}
                onPick={() => pick(block)}
              />
            );
          }
          if (parsed?.kind === "item") {
            const item = itemById.get(parsed.id);
            if (!item) return null;
            const arriving = arrivingId === item.id;
            return (
              <div key={key} className={cn("news-in", arriving && "is-arriving")}>
                <div>
                  <ItemRow {...shared} item={item} onOpen={() => onOpenItem(item)} onLike={() => onLike(item)} onSkip={() => onSkip(item)} />
                </div>
              </div>
            );
          }
          return null;
        })
      )}
    </div>
  );
}

function TabDropCard({ preview }: { preview: TabDropPreview }) {
  return (
    <div inert aria-hidden className="pointer-events-none overflow-hidden rounded-lg ring-2 ring-foreground/30">
      <LinkPreview url={preview.url} title={preview.title} onOpen={() => undefined} />
    </div>
  );
}

function BlockRow({
  block,
  liked: likedAlready,
  entryKey,
  pinned,
  pinFull,
  dragging,
  over,
  onDragStart,
  onDragOver,
  onDragEnd,
  onOpenUrl,
  onCommit,
  onInsert,
  onTurn,
  onRemove,
  onPin,
  onPick,
}: {
  block: Block;
  liked: boolean;
  onOpenUrl: (url: string) => void;
  onCommit: (block: Block) => Promise<Block>;
  onInsert: (text: string) => Promise<void>;
  onTurn: (kind: BlockKind, draft: Block) => Promise<void>;
  onRemove: () => Promise<void>;
  onPick: () => Promise<void>;
} & EntryChrome) {
  const [text, setText] = useState(block.text);
  const [url, setUrl] = useState(block.url);
  const [title, setTitle] = useState(block.title);
  const [slashIndex, setSlashIndex] = useState(0);
  const [menuBox, setMenuBox] = useState<{ top: number; left: number } | null>(null);
  const [broken, setBroken] = useState(false);
  const [editingLink, setEditingLink] = useState(!block.url);
  const [liked, setLiked] = useState(likedAlready);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const captured = block.kind === "website" && Boolean(block.url);

  useEffect(() => setLiked(likedAlready), [likedAlready]);

  useEffect(() => {
    if (rowRef.current?.contains(document.activeElement)) return;
    setText(block.text);
    setUrl(block.url);
    setTitle(block.title);
  }, [block.kind, block.text, block.url, block.title]);

  useEffect(() => setBroken(false), [block.url]);

  useEffect(() => {
    if (!block.url) setEditingLink(true);
  }, [block.url]);

  useEffect(() => {
    if (text !== "/" || !fieldRef.current) {
      setMenuBox(null);
      return;
    }
    const place = () => {
      const rect = fieldRef.current?.getBoundingClientRect();
      if (!rect) return;
      const menuHeight = 196;
      const below = rect.bottom + 4;
      const top = below + menuHeight > window.innerHeight ? Math.max(8, rect.top - menuHeight - 4) : below;
      setMenuBox({ top, left: rect.left });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [text]);

  const draft = { ...block, text: text === "/" ? "" : text, url, title };

  function commit() {
    if (draft.text === block.text && draft.url === block.url && draft.title === block.title) return;
    void onCommit(draft).catch(fail);
  }

  function choose(kind: BlockKind) {
    setText("");
    const next = { ...block, text: "", url, title };
    const run = kind === "text" ? onCommit(next) : onTurn(kind, next);
    void Promise.resolve(run).catch((error: unknown) => {
      setText(block.text);
      fail(error);
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if (text === "/") {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const direction = event.key === "ArrowDown" ? 1 : -1;
        setSlashIndex((index) => (index + direction + BLOCK_OPTIONS.length) % BLOCK_OPTIONS.length);
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        const option = BLOCK_OPTIONS[slashIndex];
        if (option) choose(option.kind);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setText(block.text);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      const caret = event.currentTarget.selectionStart ?? text.length;
      const before = text.slice(0, caret);
      const after = text.slice(caret);
      setText(before);
      void onCommit({ ...block, text: before, url, title })
        .then(() => onInsert(after))
        .catch(fail);
    }
    if (event.key === "Backspace" && text === "" && event.currentTarget.selectionStart === 0) {
      event.preventDefault();
      void onRemove().catch(fail);
    }
  }

  return (
    <EntryShell
      rowRef={rowRef}
      entryKey={entryKey}
      pinned={pinned}
      pinFull={pinFull}
      dragging={dragging}
      over={over}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onPin={onPin}
      pinAside={captured}
      menu={
        <DropdownMenuGroup>
          <DropdownMenuItem
            onSelect={() => {
              if (block.kind === "website") setEditingLink(true);
              setTimeout(() => document.getElementById(`block-field-${block.id}`)?.focus(), 0);
            }}
          >
            Edit
          </DropdownMenuItem>
          {block.kind === "image" ? (
            <DropdownMenuItem onSelect={() => void onPick().catch(fail)}>Choose image</DropdownMenuItem>
          ) : null}
          <DropdownMenuItem variant="destructive" onSelect={() => void onRemove().catch(fail)}>
            Delete
          </DropdownMenuItem>
        </DropdownMenuGroup>
      }
    >
      <div className="min-w-0 flex-1">
        {block.kind === "text" ? (
          <div>
            <Textarea
              ref={fieldRef}
              id={`block-field-${block.id}`}
              value={text}
              rows={1}
              placeholder="Write, or type / to add a block"
              aria-label="Text"
              aria-expanded={text === "/"}
              aria-controls={text === "/" ? "block-slash-menu" : undefined}
              aria-activedescendant={text === "/" ? `slash-${BLOCK_OPTIONS[slashIndex]?.kind}` : undefined}
              className={cn("min-h-7 resize-none", plainField)}
              onChange={(event) => {
                setText(event.target.value);
                setSlashIndex(0);
              }}
              onBlur={commit}
              onKeyDown={onKeyDown}
            />
            {text === "/" && menuBox
              ? createPortal(
                  <div
                    id="block-slash-menu"
                    role="listbox"
                    style={{ top: menuBox.top, left: menuBox.left }}
                    className="fixed z-50 w-64 rounded-lg bg-popover p-1 text-popover-foreground shadow-lg ring-1 ring-foreground/10"
                  >
                    {BLOCK_OPTIONS.map((option, index) => (
                      <button
                        key={option.kind}
                        id={`slash-${option.kind}`}
                        type="button"
                        role="option"
                        aria-selected={index === slashIndex}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left",
                          index === slashIndex && "bg-neutral-300 text-foreground",
                        )}
                        onMouseEnter={() => setSlashIndex(index)}
                        onMouseDown={(event) => {
                          event.preventDefault();
                          choose(option.kind);
                        }}
                      >
                        <option.icon />
                        <span className="flex flex-col">
                          <span className="text-sm">{option.label}</span>
                          <span className="text-xs text-muted-foreground">{option.hint}</span>
                        </span>
                      </button>
                    ))}
                  </div>,
                  document.body,
                )
              : null}
          </div>
        ) : null}
        {block.kind === "website" ? (
          <div className="flex flex-col gap-2 py-1">
            {editingLink || !block.url ? (
              <div className="flex flex-col gap-2">
                <Input
                  id={`block-field-${block.id}`}
                  value={url}
                  placeholder="https://"
                  aria-label="Link"
                  className={plainField}
                  onChange={(event) => setUrl(event.target.value)}
                  onBlur={() => {
                    if (!url.trim() || url.trim() === block.url) {
                      if (url.trim()) setEditingLink(false);
                      commit();
                      return;
                    }
                    void onCommit({ ...block, text, url, title })
                      .then(() => setEditingLink(false))
                      .catch(fail);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                />
                {linkPreviewUrl(url) ? <LinkPreview url={linkPreviewUrl(url)} onOpen={() => undefined} /> : null}
              </div>
            ) : (
              <LinkPreview id={`block-field-${block.id}`} url={block.url} title={block.title} onOpen={() => onOpenUrl(block.url)} />
            )}
          </div>
        ) : null}
        {block.kind === "clip" ? (
          <div className="flex flex-col gap-2 py-1">
            <Textarea
              id={`block-field-${block.id}`}
              value={text}
              rows={2}
              placeholder="The passage you want to keep"
              aria-label="Piece of the page"
              className={plainField}
              onChange={(event) => setText(event.target.value)}
              onBlur={commit}
            />
            <div className="flex items-center gap-2">
              <Input
                value={url}
                placeholder="Page it came from"
                aria-label="Source page"
                className={plainField}
                onChange={(event) => setUrl(event.target.value)}
                onBlur={commit}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
              {block.url ? (
                <Button variant="ghost" size="sm" onClick={() => onOpenUrl(block.url)}>
                  Open
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
        {block.kind === "image" ? (
          <div className="flex flex-col gap-2 py-1">
            {block.url && !broken ? (
              <img
                src={block.url}
                alt={title || "Image"}
                className="max-h-96 w-full rounded-lg object-contain"
                onError={() => setBroken(true)}
              />
            ) : (
              <div className="flex flex-col gap-2 py-1">
                <Input
                  id={`block-field-${block.id}`}
                  value={url}
                  placeholder="Image URL"
                  aria-label="Image URL"
                  className={plainField}
                  onChange={(event) => setUrl(event.target.value)}
                  onBlur={commit}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                />
                <Button type="button" variant="outline" onClick={() => void onPick().catch(fail)}>
                  Choose a file
                </Button>
              </div>
            )}
            {block.url && !broken ? (
              <Input
                id={block.url ? `block-field-${block.id}` : undefined}
                value={title}
                placeholder="Description"
                aria-label="Image description"
                className={plainField}
                onChange={(event) => setTitle(event.target.value)}
                onBlur={commit}
              />
            ) : null}
          </div>
        ) : null}
      </div>
      {captured ? (
        <CardActions
          pinned={pinned}
          pinFull={pinFull}
          liked={liked}
          onPin={onPin}
          onLike={() =>
            malo().feedback({ communityId: block.communityId, url: block.url, signal: "like" }).then(() => undefined)
          }
          onSkip={() => void onRemove().catch(fail)}
          onLikedChange={setLiked}
        />
      ) : null}
    </EntryShell>
  );
}

type EntryChrome = {
  entryKey: string;
  pinned: boolean;
  pinFull: boolean;
  dragging: boolean;
  over: boolean;
  onDragStart: () => void;
  onDragOver: (key: string) => void;
  onDragEnd: () => void;
  onPin: (on: boolean) => void;
};

function EntryShell({
  rowRef,
  entryKey,
  pinned,
  pinFull,
  dragging,
  over,
  onDragStart,
  onDragOver,
  onDragEnd,
  onPin,
  pinAside = false,
  menu,
  children,
}: EntryChrome & {
  rowRef?: RefObject<HTMLDivElement | null>;
  pinAside?: boolean;
  menu?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const drag = useRef<{ y: number; moved: boolean } | null>(null);

  function pointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    drag.current = { y: event.clientY, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function pointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const state = drag.current;
    if (!state) return;
    if (!state.moved && Math.abs(event.clientY - state.y) < 4) return;
    if (!state.moved) {
      state.moved = true;
      setOpen(false);
      onDragStart();
    }
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    const key = hit?.closest("[data-entry-key]")?.getAttribute("data-entry-key");
    if (key) onDragOver(key);
  }

  function pointerUp() {
    const state = drag.current;
    drag.current = null;
    if (!state) return;
    if (!state.moved) {
      setOpen(true);
      return;
    }
    onDragEnd();
  }

  return (
    <div
      ref={rowRef}
      data-entry-key={entryKey}
      className={cn("group flex", dragging && "opacity-40", over && "rounded-lg bg-neutral-200/70")}
    >
      <div className="relative -ml-6 mr-1 w-7 shrink-0">
        {pinned && !pinAside ? (
          <Pin
            className="pointer-events-none absolute top-1.5 left-1/2 size-3.5 -translate-x-1/2 text-muted-foreground transition-opacity duration-100 ease-out group-hover:opacity-0 group-focus-within:opacity-0 group-has-data-[state=open]:opacity-0"
            aria-hidden
          />
        ) : null}
        <div className="flex flex-col items-center gap-0.5 pt-0.5 opacity-0 transition-opacity duration-100 ease-out group-hover:opacity-100 group-focus-within:opacity-100 group-has-data-[state=open]:opacity-100">
          <DropdownMenu open={open} onOpenChange={setOpen}>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={pinned ? "Pinned. Drag to reorder" : "Drag to reorder"}
                className="cursor-grab touch-none active:cursor-grabbing"
                onPointerDown={pointerDown}
                onPointerMove={pointerMove}
                onPointerUp={pointerUp}
                onPointerCancel={() => {
                  drag.current = null;
                  onDragEnd();
                }}
              >
                <DragGrip className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {menu}
              {menu && !pinAside ? <DropdownMenuSeparator /> : null}
              {pinAside ? null : (
                <DropdownMenuGroup>
                  <DropdownMenuItem disabled={!pinned && pinFull} onSelect={() => onPin(!pinned)}>
                    {pinned ? "Unpin" : "Pin"}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {children}
    </div>
  );
}

function ItemRow({
  item,
  onOpen,
  onLike,
  onSkip,
  pinned,
  pinFull,
  onPin,
  ...chrome
}: EntryChrome & {
  item: FeedItem;
  onOpen: () => void;
  onLike: () => Promise<void>;
  onSkip: () => void;
}) {
  const [liked, setLiked] = useState(item.liked);
  const when = [item.eventDate, item.venue, item.price].filter(Boolean).join(" · ");
  return (
    <EntryShell
      {...chrome}
      pinned={pinned}
      pinFull={pinFull}
      onPin={onPin}
      pinAside
      menu={
        <DropdownMenuGroup>
          <DropdownMenuItem variant="destructive" onSelect={onSkip}>
            Delete
          </DropdownMenuItem>
        </DropdownMenuGroup>
      }
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <LinkPreview url={item.url} title={item.title} description={item.summary} onOpen={onOpen} />
        {when ? <p className="px-1 text-xs text-muted-foreground">{when}</p> : null}
      </div>
      <CardActions
        pinned={pinned}
        pinFull={pinFull}
        liked={liked}
        onPin={onPin}
        onLike={onLike}
        onSkip={onSkip}
        onLikedChange={setLiked}
      />
    </EntryShell>
  );
}

function CardActions({
  pinned,
  pinFull,
  liked,
  onPin,
  onLike,
  onSkip,
  onLikedChange,
}: {
  pinned: boolean;
  pinFull: boolean;
  liked: boolean;
  onPin: (on: boolean) => void;
  onLike: () => Promise<void>;
  onSkip: () => void;
  onLikedChange: (liked: boolean) => void;
}) {
  return (
    <div className="ml-1 -mr-6 w-7 shrink-0">
      <div className="flex flex-col items-center gap-0.5 pt-0.5 opacity-0 transition-opacity duration-100 ease-out group-hover:opacity-100 group-focus-within:opacity-100">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={pinned ? "Unpin" : "Pin"}
              aria-pressed={pinned}
              disabled={!pinned && pinFull}
              onClick={() => onPin(!pinned)}
            >
              {pinned ? <PinSolid className="size-4" /> : <Pin className="size-4" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="left">{pinned ? "Unpin" : pinFull ? "You can pin three things." : "Pin"}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="More like this"
              aria-pressed={liked}
              onClick={() => {
                if (liked) return;
                onLikedChange(true);
                void onLike().catch((error: unknown) => {
                  onLikedChange(false);
                  toast.error(error instanceof Error ? error.message : "Could not save that.");
                });
              }}
            >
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

function DragGrip({ className }: { className?: string }) {
  const dots = [
    [9.25, 6.5],
    [14.75, 6.5],
    [9.25, 12],
    [14.75, 12],
    [9.25, 17.5],
    [14.75, 17.5],
  ];
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      {dots.map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.75" />
      ))}
    </svg>
  );
}

export function AddBlockButton({ onAdd }: { onAdd: (kind: BlockKind) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm">
          <Plus data-icon="inline-start" />
          Add a block
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          {BLOCK_OPTIONS.map((option) => (
            <DropdownMenuItem key={option.kind} onSelect={() => onAdd(option.kind)}>
              <option.icon />
              {option.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function retarget(block: Block, kind: BlockKind): Pick<Block, "kind" | "text" | "url" | "title"> {
  const text = block.text === "/" ? "" : block.text;
  const page = block.kind === "image" ? "" : block.url;
  if (kind === "text") return { kind, text: block.kind === "text" || block.kind === "clip" ? text : "", url: "", title: "" };
  if (kind === "clip") return { kind, text, url: page, title: block.title };
  if (kind === "website") return { kind, text: "", url: page, title: "" };
  return { kind: "image", text: "", url: block.kind === "image" ? block.url : "", title: block.title };
}

function sameLayout(layout: PageLayout | null, next: PageLayout): boolean {
  if (!layout) return false;
  return sameIds(layout.pinned, next.pinned) && sameIds(layout.order, next.order);
}

function sameIds(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((key, index) => key === right[index]);
}

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : "Could not save that block.";
  toast.error(message);
}
