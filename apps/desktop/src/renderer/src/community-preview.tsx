import type { CommunityColor } from "@malo/core";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { CommunityMark } from "./icons";

type PreviewImage = { src: string; title: string; detail?: string };

type PreviewCommunity = {
  name: string;
  emoji: string;
  color: CommunityColor;
  images: PreviewImage[];
};

const DWELL_MS = 5600;
const FADE_MS = 240;

const PREVIEWS: PreviewCommunity[] = [
  {
    name: "Product Hunt",
    emoji: "🔥",
    color: "mango",
    images: [
      {
        title: "Notion",
        src: "https://images.ctfassets.net/spoqsaf9291f/3kVtQWll6jUqQepQ0kaYlz/382b34f23ecb349129239f0b649aba8c/web-homepage-hero-1920x1200_final.jpg",
      },
      {
        title: "Mercury",
        src: "https://www.datocms-assets.com/115132/1746056008-2025-04-30_fem_homepage-social_1200x630.webp?auto=format&fit=crop&w=1600",
      },
      {
        title: "Loom",
        src: "https://cdn.sanity.io/images/pvn35iyy/production/6f62a5ee8e9e6a4a980876e632eb1f58c3125591-2400x1254.jpg",
      },
      {
        title: "Framer",
        src: "https://framerusercontent.com/images/4dSrVgS0I0XvJg2hlhEERFeaI4.jpg",
      },
      {
        title: "Stripe",
        src: "https://b.stripecdn.com/mkt-ssr-statics/assets/_next/static/media/stripe.37119086.jpg",
      },
      {
        title: "Notion",
        src: "https://images.ctfassets.net/spoqsaf9291f/2XOwZG5qSO7T8y8num2KEC/b168f64f6421d00e96edeb655daa4153/NotionAI-AcmeMobile-1600x1600.jpg",
      },
    ],
  },
  {
    name: "Hudson River School",
    emoji: "🎨",
    color: "pool",
    images: [
      {
        title: "The Oxbow",
        detail: "Thomas Cole",
        src: "https://upload.wikimedia.org/wikipedia/commons/thumb/b/b1/Cole_Thomas_The_Oxbow_%28The_Connecticut_River_near_Northampton_1836%29.jpg/1920px-Cole_Thomas_The_Oxbow_%28The_Connecticut_River_near_Northampton_1836%29.jpg",
      },
      {
        title: "The Titan's Goblet",
        detail: "Thomas Cole",
        src: "https://upload.wikimedia.org/wikipedia/commons/thumb/5/5f/Thomas_Cole_-_The_Titan%27s_Goblet.jpg/1920px-Thomas_Cole_-_The_Titan%27s_Goblet.jpg",
      },
      {
        title: "The Consummation",
        detail: "Thomas Cole",
        src: "https://upload.wikimedia.org/wikipedia/commons/thumb/1/1a/Cole_Thomas_The_Consummation_The_Course_of_the_Empire_1836.jpg/1920px-Cole_Thomas_The_Consummation_The_Course_of_the_Empire_1836.jpg",
      },
      {
        title: "View on the Catskill",
        detail: "Thomas Cole",
        src: "https://upload.wikimedia.org/wikipedia/commons/b/b1/Cole_Thomas_View_on_the_Catskill_Early_Autumn_1837.jpg",
      },
      {
        title: "Among the Sierra Nevada",
        detail: "Albert Bierstadt",
        src: "https://upload.wikimedia.org/wikipedia/commons/thumb/5/5c/Albert_Bierstadt_-_Among_the_Sierra_Nevada%2C_California_-_Google_Art_Project.jpg/1920px-Albert_Bierstadt_-_Among_the_Sierra_Nevada%2C_California_-_Google_Art_Project.jpg",
      },
      {
        title: "Kindred Spirits",
        detail: "Asher Durand",
        src: "https://upload.wikimedia.org/wikipedia/commons/thumb/5/55/Kindred_Spirits_-_Asher_Brown_Durand.jpg/1920px-Kindred_Spirits_-_Asher_Brown_Durand.jpg",
      },
      {
        title: "Kaaterskill Clove",
        detail: "Sanford Gifford",
        src: "https://upload.wikimedia.org/wikipedia/commons/thumb/9/96/Gifford_Sanford_Robinson_A_Gorge_In_The_Mountains.jpg/1920px-Gifford_Sanford_Robinson_A_Gorge_In_The_Mountains.jpg",
      },
      {
        title: "Autumn on the Hudson River",
        detail: "Jasper Cropsey",
        src: "https://upload.wikimedia.org/wikipedia/commons/thumb/d/d7/Autumn--On_the_Hudson_River-1860-Jasper_Francis_Cropsey.jpg/1920px-Autumn--On_the_Hudson_River-1860-Jasper_Francis_Cropsey.jpg",
      },
    ],
  },
];

export function CommunityPreview() {
  const [index, setIndex] = useState(0);
  const [shown, setShown] = useState(true);
  const [cycle, setCycle] = useState(0);
  const hold = useRef(false);
  const preview = PREVIEWS[index] ?? PREVIEWS[0]!;

  useEffect(() => {
    for (const entry of PREVIEWS) {
      for (const image of entry.images) {
        const preload = new Image();
        preload.src = image.src;
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    function step() {
      if (cancelled) return;
      if (hold.current || document.hidden) {
        timer = window.setTimeout(step, 500);
        return;
      }
      if (reduce) {
        setIndex((current) => (current + 1) % PREVIEWS.length);
        timer = window.setTimeout(step, DWELL_MS);
        return;
      }
      setShown(false);
      timer = window.setTimeout(() => {
        if (cancelled) return;
        setIndex((current) => (current + 1) % PREVIEWS.length);
        setShown(true);
        timer = window.setTimeout(step, DWELL_MS);
      }, FADE_MS);
    }

    timer = window.setTimeout(step, DWELL_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [cycle]);

  function choose(next: number) {
    setIndex(next);
    setShown(true);
    setCycle((current) => current + 1);
  }

  return (
    <div onMouseEnter={() => { hold.current = true; }} onMouseLeave={() => { hold.current = false; }}>
      <div className="flex items-center gap-3 px-8 pt-2">
        <p className="min-w-0 text-sm text-muted-foreground">Preview · an example of a community you could make</p>
        <div className="flex shrink-0 items-center" role="tablist" aria-label="Example communities">
          {PREVIEWS.map((entry, entryIndex) => (
            <button
              key={entry.name}
              type="button"
              role="tab"
              aria-selected={entryIndex === index}
              aria-label={entry.name}
              className="flex size-4 items-center justify-center"
              onClick={() => choose(entryIndex)}
            >
              <span className={cn("size-1.5 rounded-full", entryIndex === index ? "bg-foreground" : "bg-neutral-500")} />
            </button>
          ))}
        </div>
      </div>
      <div className="preview-swap" data-shown={shown ? "true" : "false"}>
        <div className="flex items-center gap-2 px-8 pt-4 pb-1">
          <CommunityMark emoji={preview.emoji} color={preview.color} className="size-10 rounded-xl" emojiClassName="size-6" />
          <h2 className="font-heading text-xl tracking-tight" aria-live="polite">{preview.name}</h2>
        </div>
        <div className="gallery-frame">
          <div className="gallery-board" aria-label={`${preview.name} preview`}>
            {preview.images.map((image) => (
              <PreviewTile key={image.src} image={image} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function PreviewTile({ image }: { image: PreviewImage }) {
  const [broken, setBroken] = useState(false);
  if (broken) return null;
  return (
    <figure className="relative overflow-hidden rounded-md bg-card ring-1 ring-foreground/10">
      <img
        src={image.src}
        alt={image.title}
        draggable={false}
        className="block h-auto w-full"
        onError={() => setBroken(true)}
      />
      <figcaption className="block px-3 py-2.5">
        {image.detail ? <span className="block truncate text-[11px] text-muted-foreground">{image.detail}</span> : null}
        <span className="line-clamp-2 block text-sm font-medium">{image.title}</span>
      </figcaption>
    </figure>
  );
}
