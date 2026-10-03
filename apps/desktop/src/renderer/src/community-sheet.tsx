import { useEffect, useState } from "react";
import type { Community, TasteProfile } from "@malo/core";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { malo } from "./api";
import { EmojiPicker } from "./emoji-picker";
import { CommunityMark } from "./twemoji";
import type { CommunityDetail } from "./types";

export function CommunitySheet({
  communityId,
  onClose,
  onChanged,
}: {
  communityId: string | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<CommunityDetail | null>(null);
  const [rewrite, setRewrite] = useState<TasteProfile | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!communityId) {
      setDetail(null);
      return;
    }
    void malo().community(communityId).then(setDetail);
  }, [communityId]);

  if (!communityId) return null;
  const community = detail?.community;

  async function save(next: Community) {
    await malo().saveCommunity(next);
    onChanged();
    const fresh = await malo().community(next.id);
    setDetail(fresh);
  }

  return (
    <>
    <Sheet open={Boolean(communityId)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="sm:max-w-md">
        <SheetHeader>
          <div className="flex items-center gap-3 pr-8">
            {community ? <CommunityMark emoji={community.emoji} /> : null}
            <div className="flex min-w-0 flex-col gap-0.5">
              <SheetTitle className="truncate">{community?.name ?? "Community"}</SheetTitle>
              <SheetDescription>Taste, sources, and the run log.</SheetDescription>
            </div>
          </div>
        </SheetHeader>
        {community && detail ? (
          <ScrollArea className="min-h-0 flex-1">
            <div className="flex flex-col gap-5 px-4 pb-6">
              <FieldGroup>
                <EmojiPicker
                  value={community.emoji}
                  onChange={(emoji) => {
                    const next = { ...community, emoji };
                    setDetail({ ...detail, community: next });
                    void save(next);
                  }}
                />
                <Field>
                  <FieldLabel htmlFor="taste-about">Taste</FieldLabel>
                  <Textarea
                    id="taste-about"
                    value={community.taste.about}
                    onChange={(event) => setDetail({ ...detail, community: { ...community, taste: { ...community.taste, about: event.target.value } } })}
                    onBlur={(event) =>
                      void save({ ...community, taste: { ...community.taste, about: event.target.value } })
                    }
                    rows={4}
                  />
                </Field>
                <Field orientation="horizontal">
                  <Switch
                    checked={community.captureEnabled}
                    onCheckedChange={(captureEnabled) => {
                      const next = { ...community, captureEnabled };
                      setDetail({ ...detail, community: next });
                      void save(next);
                    }}
                    id="capture-on"
                  />
                  <FieldLabel htmlFor="capture-on">Capture while browsing</FieldLabel>
                </Field>
                <Field>
                  <FieldLabel>Schedule</FieldLabel>
                  <Select
                    value={community.schedule}
                    onValueChange={(schedule) => {
                      const next = { ...community, schedule: schedule as Community["schedule"] };
                      void save(next);
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="manual">Manual</SelectItem>
                        <SelectItem value="daily">Daily</SelectItem>
                        <SelectItem value="weekly">Weekly</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </FieldGroup>
              <Button
                variant="outline"
                onClick={() => {
                  void malo().rewrite(community.id).then((result) => {
                    if (result.error) toast.error(result.error);
                    else setRewrite(result.taste);
                  });
                }}
              >
                Rewrite taste from feedback
              </Button>
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-medium">Sources</h3>
                {detail.sources.map((source) => (
                  <div key={source.id} className="flex items-start justify-between gap-2 rounded-lg border px-3 py-2">
                    <div className="flex min-w-0 flex-col gap-1">
                      <p className="truncate text-sm">{source.label}</p>
                      <p className="truncate text-xs text-muted-foreground">{source.lastError || source.kind}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={source.health === "working" ? "secondary" : source.health === "degraded" ? "outline" : "destructive"}>
                        {source.health}
                      </Badge>
                      <Button variant="ghost" size="sm" onClick={() => void malo().deleteSource(source.id).then(() => malo().community(community.id).then(setDetail))}>
                        Remove
                      </Button>
                    </div>
                  </div>
                ))}
                <AddSource communityId={community.id} onAdded={() => void malo().community(community.id).then(setDetail)} />
              </div>
              {detail.suggestions.length > 0 ? (
                <div className="flex flex-col gap-2">
                  <h3 className="text-sm font-medium">To check</h3>
                  {detail.suggestions.map((suggestion) => (
                    <div key={suggestion.id} className="flex items-center justify-between gap-2">
                      <p className="truncate text-sm">{suggestion.label}</p>
                      <div className="flex gap-1">
                        <Button size="sm" variant="outline" onClick={() => void malo().acceptSuggestion(suggestion.id).then(() => malo().community(community.id).then(setDetail))}>
                          Add
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => void malo().dismissSuggestion(suggestion.id).then(() => malo().community(community.id).then(setDetail))}>
                          Skip
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-medium">Runs</h3>
                {detail.runs.length === 0 ? <p className="text-sm text-muted-foreground">No runs yet.</p> : null}
                {detail.runs.map((run) => (
                  <p key={run.id} className="text-sm text-muted-foreground">
                    {run.itemsFound} items · ${run.costUsd.toFixed(3)}{run.stopped ? " · stopped" : ""}{run.errors[0] ? ` · ${run.errors[0]}` : ""}
                  </p>
                ))}
              </div>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => void malo().exportCommunity(community.id)}>
                  Export
                </Button>
                <Button variant="destructive" onClick={() => setConfirmDelete(true)}>
                  Delete
                </Button>
              </div>
            </div>
          </ScrollArea>
        ) : null}
      </SheetContent>
    </Sheet>
      <Dialog open={Boolean(rewrite)} onOpenChange={(open) => !open && setRewrite(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rewritten taste</DialogTitle>
            <DialogDescription>Nothing changes until you keep it.</DialogDescription>
          </DialogHeader>
          <p className="text-sm">{rewrite?.about}</p>
          <DialogFooter>
            <Button
              onClick={() => {
                if (!community || !rewrite) return;
                void save({ ...community, taste: { ...community.taste, ...rewrite } }).then(() => setRewrite(null));
              }}
            >
              Keep
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {community?.name}?</DialogTitle>
            <DialogDescription>The feed, sources, and feedback for this community are removed from this Mac.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="destructive"
              onClick={() => {
                if (!community) return;
                void malo().deleteCommunity(community.id).then(() => {
                  setConfirmDelete(false);
                  onClose();
                  onChanged();
                });
              }}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function AddSource({ communityId, onAdded }: { communityId: string; onAdded: () => void }) {
  const [kind, setKind] = useState("rss");
  const [label, setLabel] = useState("");
  const [value, setValue] = useState("");
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const config =
          kind === "search" ? { query: value } : kind === "github" ? { repo: value } : kind === "greenhouse" || kind === "ashby" ? { board: value } : kind === "lever" ? { site: value } : kind === "bandsintown" ? { artist: value } : { url: value };
        void malo()
          .saveSource({ communityId, kind, label: label || value, config })
          .then(() => {
            setLabel("");
            setValue("");
            onAdded();
          })
          .catch((error: Error) => toast.error(error.message));
      }}
    >
      <div className="flex gap-2">
        <Select value={kind} onValueChange={setKind}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="rss">RSS</SelectItem>
              <SelectItem value="search">Search</SelectItem>
              <SelectItem value="github">GitHub</SelectItem>
              <SelectItem value="greenhouse">Greenhouse</SelectItem>
              <SelectItem value="lever">Lever</SelectItem>
              <SelectItem value="ashby">Ashby</SelectItem>
              <SelectItem value="jsonld">Page</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
        <Input value={value} onChange={(event) => setValue(event.target.value)} placeholder="URL, query, or board" aria-label="Source value" />
      </div>
      <Button type="submit" variant="outline" disabled={!value.trim()}>
        Add source
      </Button>
    </form>
  );
}
