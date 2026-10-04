import type { Block, BlockKind } from "@malo/core";
import { Drag, Globe, MediaImage, Plus, Quote, Text } from "iconoir-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { malo } from "./api";
import { LinkPreview } from "./link-preview";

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
  epoch = 0,
  onOpenUrl,
}: {
  communityId: string;
  epoch?: number;
  onOpenUrl: (url: string) => void;
}) {
  const [blocks, setBlocks] = useState<Block[] | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const tail = useRef(Promise.resolve());
  const listRef = useRef<Block[]>([]);
  const loadedFor = useRef<string | null>(null);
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

  useEffect(() => {
    let cancelled = false;
    if (loadedFor.current !== communityId) {
      loadedFor.current = communityId;
      listRef.current = [];
      setBlocks(null);
    }
    void malo()
      .blocks(communityId)
      .then((next) => {
        if (!cancelled) publish(communityId, next);
      })
      .catch((error: unknown) => {
        if (!cancelled) fail(error);
      });
    return () => {
      cancelled = true;
    };
  }, [communityId, epoch]);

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

  function insert(kind: BlockKind, afterId: string | null, text = "") {
    return enqueue(async () => {
      const saved = await malo().saveBlock({ communityId, kind, text, url: "", title: "", afterId });
      const list = [...listRef.current];
      const after = afterId ? list.findIndex((entry) => entry.id === afterId) : list.length - 1;
      list.splice(after + 1, 0, saved);
      publish(communityId, list);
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
      if (previous) setFocusId(previous.id);
    });
  }

  function move(id: string, direction: "up" | "down") {
    return enqueue(async () => {
      publish(communityId, await malo().moveBlock(id, direction));
    });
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

  if (!blocks) return null;
  const lastId = blocks.at(-1)?.id ?? null;

  return (
    <div className="flex flex-col gap-1">
      {blocks.length === 0 ? (
        <button
          type="button"
          className="px-1 py-2 text-left text-muted-foreground"
          onClick={() => void insert("text", null).catch(fail)}
        >
          Write, or add a link, a clip, or an image
        </button>
      ) : (
        blocks.map((block, index) => (
          <BlockRow
            key={block.id}
            block={block}
            isFirst={index === 0}
            isLast={index === blocks.length - 1}
            onOpenUrl={onOpenUrl}
            onCommit={(next) => save(next)}
            onInsert={(text) => insert("text", block.id, text)}
            onTurn={(kind, draft) => turn(draft, kind)}
            onRemove={() => remove(block.id)}
            onMove={(direction) => move(block.id, direction)}
            onPick={() => pick(block)}
            onAdd={(kind) => insert(kind, block.id)}
          />
        ))
      )}
      <AddMenu labeled onAdd={(kind) => void insert(kind, lastId).catch(fail)} />
    </div>
  );
}

function BlockRow({
  block,
  isFirst,
  isLast,
  onOpenUrl,
  onCommit,
  onInsert,
  onTurn,
  onRemove,
  onMove,
  onPick,
  onAdd,
}: {
  block: Block;
  isFirst: boolean;
  isLast: boolean;
  onOpenUrl: (url: string) => void;
  onCommit: (block: Block) => Promise<Block>;
  onInsert: (text: string) => Promise<void>;
  onTurn: (kind: BlockKind, draft: Block) => Promise<void>;
  onRemove: () => Promise<void>;
  onMove: (direction: "up" | "down") => Promise<void>;
  onPick: () => Promise<void>;
  onAdd: (kind: BlockKind) => Promise<void>;
}) {
  const [text, setText] = useState(block.text);
  const [url, setUrl] = useState(block.url);
  const [title, setTitle] = useState(block.title);
  const [slashIndex, setSlashIndex] = useState(0);
  const [menuBox, setMenuBox] = useState<{ top: number; left: number } | null>(null);
  const [broken, setBroken] = useState(false);
  const [editingLink, setEditingLink] = useState(!block.url);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);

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
    <div ref={rowRef} className="group flex">
      <div className="-ml-8 mr-1 flex w-7 shrink-0 flex-col items-center gap-0.5 pt-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 group-has-data-[state=open]:opacity-100">
        <AddMenu onAdd={(kind) => void onAdd(kind).catch(fail)} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-xs" aria-label="Block actions">
              <Drag />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuGroup>
              <DropdownMenuLabel>Turn into</DropdownMenuLabel>
              {BLOCK_OPTIONS.map((option) => (
                <DropdownMenuItem key={option.kind} onSelect={() => void onTurn(option.kind, draft).catch(fail)}>
                  <option.icon />
                  {option.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem disabled={isFirst} onSelect={() => void onMove("up").catch(fail)}>
                Move up
              </DropdownMenuItem>
              <DropdownMenuItem disabled={isLast} onSelect={() => void onMove("down").catch(fail)}>
                Move down
              </DropdownMenuItem>
              {block.kind === "image" ? (
                <DropdownMenuItem onSelect={() => void onPick().catch(fail)}>Choose image</DropdownMenuItem>
              ) : null}
              {block.kind === "website" && block.url ? (
                <DropdownMenuItem
                  onSelect={() => {
                    setEditingLink(true);
                    setTimeout(() => document.getElementById(`block-field-${block.id}`)?.focus(), 0);
                  }}
                >
                  Edit link
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem variant="destructive" onSelect={() => void onRemove().catch(fail)}>
                Delete
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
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
            ) : (
              <LinkPreview id={`block-field-${block.id}`} url={block.url} onOpen={() => onOpenUrl(block.url)} />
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
    </div>
  );
}

function AddMenu({ labeled, onAdd }: { labeled?: boolean; onAdd: (kind: BlockKind) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {labeled ? (
          <Button variant="ghost" size="sm" className="self-start">
            <Plus data-icon="inline-start" />
            Add a block
          </Button>
        ) : (
          <Button variant="ghost" size="icon-xs" aria-label="Add a block below">
            <Plus />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent>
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

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : "Could not save that block.";
  toast.error(message);
}
