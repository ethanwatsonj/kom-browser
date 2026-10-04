import { applyCommunityProfile, communityProfile, type Community } from "@malo/core";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { malo } from "./api";

export function CommunityProfile({ community, onSaved }: { community: Community; onSaved: () => void }) {
  const saved = communityProfile(community);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(saved);
  const [text, setText] = useState(saved);
  const skipBlur = useRef(false);
  const editingRef = useRef(false);

  useEffect(() => {
    if (editingRef.current) return;
    setDraft(saved);
    setText(saved);
  }, [saved]);

  function beginEdit() {
    editingRef.current = true;
    setDraft(text);
    setEditing(true);
  }

  async function commit() {
    editingRef.current = false;
    const nextText = draft.trim();
    setEditing(false);
    setText(nextText);
    if (nextText === saved.trim()) return;
    const next = applyCommunityProfile(community, nextText);
    try {
      await malo().saveCommunity({
        ...next,
        taste: { ...next.taste, include: [], exclude: [] },
      });
      onSaved();
    } catch (error) {
      setDraft(saved);
      setText(saved);
      toast.error(error instanceof Error ? error.message : "Could not save the community profile.");
    }
  }

  function cancel() {
    skipBlur.current = true;
    editingRef.current = false;
    setDraft(saved);
    setText(saved);
    setEditing(false);
  }

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">Community profile</h2>
        {editing ? null : (
          <Button variant="ghost" size="sm" onClick={beginEdit}>
            Edit
          </Button>
        )}
      </div>
      {editing ? (
        <Textarea
          aria-label="Community profile"
          placeholder="What this page should look for on the internet."
          value={draft}
          rows={5}
          autoFocus
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            if (skipBlur.current) {
              skipBlur.current = false;
              return;
            }
            void commit();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              cancel();
            }
          }}
        />
      ) : (
        <button type="button" className="text-left" onClick={beginEdit}>
          {text ? (
            <ProfileText text={text} />
          ) : (
            <p className="text-sm leading-relaxed text-muted-foreground">
              Describe what this page should find on the internet.
            </p>
          )}
        </button>
      )}
      <p className="text-xs text-muted-foreground">
        Refresh uses this to find new pages. You can edit it, and it updates as the page fills in.
      </p>
    </section>
  );
}

function ProfileText({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g).filter((part) => part.length > 0);
  return (
    <p className="text-sm leading-relaxed whitespace-pre-wrap">
      {parts.map((part, index) => {
        const bold = part.startsWith("**") && part.endsWith("**") && part.length > 4;
        if (!bold) return <span key={index}>{part}</span>;
        return (
          <strong key={index} className="font-semibold">
            {part.slice(2, -2)}
          </strong>
        );
      })}
    </p>
  );
}
