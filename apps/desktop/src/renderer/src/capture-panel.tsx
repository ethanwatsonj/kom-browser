import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { malo } from "./api";
import { CommunityIcon } from "./icons";
import type { CaptureOffer } from "./types";

export function CapturePanel({
  offer,
  preferredId,
  onDone,
  onSaved,
}: {
  offer: CaptureOffer;
  preferredId: string;
  onDone: () => void;
  onSaved: () => void;
}) {
  const [communityId, setCommunityId] = useState(preferredId);
  const [summary, setSummary] = useState(offer.description || offer.title);
  const [busy, setBusy] = useState(false);

  async function add() {
    setBusy(true);
    try {
      await malo().captureAdd({ communityId, url: offer.url, title: offer.title, summary });
      toast.success("Saved to the community.");
      onSaved();
      onDone();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  async function skip() {
    await malo().feedback({ communityId, url: offer.url, signal: "skip" });
    onDone();
  }

  return (
    <aside className="flex w-80 shrink-0 flex-col gap-4 border-l p-4">
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium">Save this page</p>
        <p className="text-xs text-muted-foreground">Capture is local. Malo stores the link, title, and this note.</p>
      </div>
      <p className="text-sm">{offer.title}</p>
      <FieldGroup>
        <Field>
          <FieldLabel>Community</FieldLabel>
          <Select value={communityId} onValueChange={setCommunityId}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {offer.communities.map((community) => (
                  <SelectItem key={community.id} value={community.id}>
                    <CommunityIcon emoji={community.emoji} color={community.color} className="size-4" />
                    {community.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor="capture-note">Note</FieldLabel>
          <Textarea id="capture-note" value={summary} onChange={(event) => setSummary(event.target.value)} rows={5} />
        </Field>
      </FieldGroup>
      <div className="flex gap-2">
        <Button disabled={busy} onClick={() => void add()}>
          Add
        </Button>
        <Button variant="outline" onClick={() => void skip()}>
          Skip
        </Button>
      </div>
    </aside>
  );
}
