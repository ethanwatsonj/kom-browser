import type { PagePreview } from "@malo/core";
import { Globe } from "iconoir-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { malo } from "./api";

function emptyPreview(): PagePreview {
  return { title: "", description: "", image: "", icon: "", site: "" };
}

export function LinkPreview({
  id,
  url,
  title: givenTitle = "",
  description: givenDescription = "",
  onOpen,
}: {
  id?: string;
  url: string;
  title?: string;
  description?: string;
  onOpen: () => void;
}) {
  const [preview, setPreview] = useState<PagePreview | null>(null);
  const [imageOk, setImageOk] = useState(true);
  const [iconOk, setIconOk] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setPreview(null);
    setImageOk(true);
    setIconOk(true);
    try {
      const previewPage = malo().previewPage;
      if (typeof previewPage !== "function") return;
      void previewPage(url)
        .then((next) => {
          if (!cancelled) setPreview(next);
        })
        .catch(() => {
          if (!cancelled) setPreview(emptyPreview());
        });
    } catch {
      if (!cancelled) setPreview(emptyPreview());
    }
    return () => {
      cancelled = true;
    };
  }, [url]);

  const site = preview?.site || host(url);
  const title = distinct(preview?.title || givenTitle, site);
  const description = preview?.description || givenDescription;
  const showImage = Boolean(preview?.image && imageOk);

  return (
    <button
      id={id}
      type="button"
      aria-label={title ? `Open ${title}` : `Open ${site}`}
      className="flex w-full items-stretch overflow-hidden rounded-lg bg-card text-left ring-1 ring-foreground/10 hover:bg-neutral-200"
      onClick={onOpen}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-1 p-3">
        <span className={cn("flex items-center gap-1.5", title ? "text-xs text-muted-foreground" : "text-sm font-medium")}>
          {preview?.icon && iconOk ? (
            <img
              src={preview.icon}
              alt=""
              referrerPolicy="no-referrer"
              className="size-3.5 rounded-sm"
              onError={() => setIconOk(false)}
            />
          ) : (
            <Globe className="size-3.5 shrink-0" />
          )}
          <span className="truncate">{site}</span>
        </span>
        {title ? <span className="truncate text-sm font-medium">{title}</span> : null}
        {description ? <span className="line-clamp-2 text-sm text-muted-foreground">{description}</span> : null}
      </span>
      {showImage ? (
        <span className="relative w-28 shrink-0">
          <img
            src={preview?.image}
            alt=""
            referrerPolicy="no-referrer"
            className="absolute inset-0 size-full object-cover"
            onError={() => setImageOk(false)}
          />
        </span>
      ) : null}
    </button>
  );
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
