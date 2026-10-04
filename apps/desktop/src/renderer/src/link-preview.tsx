import type { PagePreview } from "@malo/core";
import { Globe } from "iconoir-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { malo } from "./api";

function emptyPreview(): PagePreview {
  return { title: "", description: "", image: "", imageWidth: 0, imageHeight: 0, video: "", icon: "", site: "" };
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
  const [videoOk, setVideoOk] = useState(true);
  const [iconOk, setIconOk] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setPreview(null);
    setImageOk(true);
    setVideoOk(true);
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
  const showVideo = Boolean(preview?.video && videoOk);
  const showImage = Boolean(preview?.image && imageOk && !showVideo);

  return (
    <button
      id={id}
      type="button"
      aria-label={title ? `Open ${title}` : `Open ${site}`}
      className="flex w-full cursor-pointer flex-col overflow-hidden rounded-lg bg-card text-left shadow-sm ring-1 ring-foreground/10 transition-shadow hover:shadow-lg"
      onClick={onOpen}
    >
      {showVideo ? (
        <span className="relative h-40 w-full bg-neutral-100">
          <video
            src={preview?.video}
            poster={preview?.image || undefined}
            muted
            loop
            playsInline
            autoPlay
            aria-hidden
            referrerPolicy="no-referrer"
            className="pointer-events-none absolute inset-0 size-full object-cover"
            onError={() => setVideoOk(false)}
          />
        </span>
      ) : null}
      <span className="flex min-w-0 flex-1 items-stretch">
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
            <span className="truncate underline-offset-2 hover:underline">{site}</span>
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
      </span>
    </button>
  );
}

export function linkPreviewUrl(value: string): string {
  const trimmed = value.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[\w.-]+\.[a-z]{2,}([/:?#]|$)/i.test(trimmed)) return `https://${trimmed}`;
  return "";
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
