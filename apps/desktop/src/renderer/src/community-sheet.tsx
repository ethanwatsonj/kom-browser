import { useEffect, useState } from "react";
import type { Community } from "@malo/core";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { malo } from "./api";
import { ColorPicker } from "./color-picker";
import { CommunityProfile } from "./community-profile";
import { EmojiPicker } from "./emoji-picker";
import { CommunityMark } from "./icons";
import type { CommunityDetail } from "./types";

export function CommunitySheet({
  communityId,
  onClose,
  onChanged,
  onPaint,
}: {
  communityId: string | null;
  onClose: () => void;
  onChanged: () => void;
  onPaint?: (community: Community) => void;
}) {
  const [detail, setDetail] = useState<CommunityDetail | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!communityId) {
      setDetail(null);
      return;
    }
    void malo().community(communityId).then(setDetail);
    return malo().onProfile((id) => {
      if (id !== communityId) return;
      void malo().community(communityId).then(setDetail);
    });
  }, [communityId]);

  if (!communityId) return null;
  const community = detail?.community;

  async function save(next: Community) {
    try {
      await malo().saveCommunity(next);
      onChanged();
      setDetail(await malo().community(next.id));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the community.");
      setDetail(await malo().community(next.id));
    }
  }

  return (
    <>
    <Sheet open={Boolean(communityId)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="sm:max-w-md">
        <SheetHeader>
          <div className="flex items-center gap-3 pr-8">
            {community ? <CommunityMark emoji={community.emoji} color={community.color} /> : null}
            <SheetTitle className="min-w-0 truncate">{community?.name ?? "Community"}</SheetTitle>
          </div>
        </SheetHeader>
        {community && detail ? (
          <ScrollArea className="min-h-0 w-full flex-1">
            <div className="flex w-full min-w-0 flex-col gap-5 px-4 pb-6">
              <FieldGroup className="min-w-0">
                <Field>
                  <FieldLabel htmlFor="community-name">Name</FieldLabel>
                  <Input
                    id="community-name"
                    value={community.name}
                    onChange={(event) =>
                      setDetail({ ...detail, community: { ...community, name: event.target.value } })
                    }
                    onBlur={(event) => {
                      const name = event.target.value.trim();
                      if (!name) {
                        void malo().community(community.id).then(setDetail);
                        return;
                      }
                      void save({ ...community, name });
                    }}
                  />
                </Field>
                <EmojiPicker
                  value={community.emoji}
                  color={community.color}
                  onChange={(emoji) => {
                    const next = { ...community, emoji };
                    setDetail({ ...detail, community: next });
                    void save(next);
                  }}
                />
                <ColorPicker
                  value={community.color}
                  onChange={(color) => {
                    const next = { ...community, color };
                    setDetail({ ...detail, community: next });
                    onPaint?.(next);
                    void save(next);
                  }}
                />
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
              <CommunityProfile
                key={community.id}
                community={community}
                onSaved={() => {
                  onChanged();
                  void malo().community(community.id).then(setDetail);
                }}
              />
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold">Sources</h3>
                {detail.sources.map((source) => (
                  <div key={source.id} className="flex w-full min-w-0 items-start justify-between gap-2 rounded-lg border px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm">{source.label}</p>
                      <p className="truncate text-xs text-muted-foreground">{source.lastError || source.kind}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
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
                  <h3 className="text-sm font-semibold">To check</h3>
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
                <h3 className="text-sm font-semibold">Runs</h3>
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
              <Button
                variant="outline"
                onClick={() =>
                  void malo()
                    .clearSkips(community.id)
                    .then(() => {
                      onChanged();
                      toast.success("Skips reset.");
                    })
                    .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not reset skips."))
                }
              >
                Reset skips
              </Button>
            </div>
          </ScrollArea>
        ) : null}
      </SheetContent>
    </Sheet>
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
          kind === "github" ? { repo: value } : kind === "greenhouse" || kind === "ashby" ? { board: value } : kind === "lever" ? { site: value } : { url: value };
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
              <SelectItem value="github">GitHub</SelectItem>
              <SelectItem value="greenhouse">Greenhouse</SelectItem>
              <SelectItem value="lever">Lever</SelectItem>
              <SelectItem value="ashby">Ashby</SelectItem>
              <SelectItem value="jsonld">Page</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
        <Input value={value} onChange={(event) => setValue(event.target.value)} placeholder="URL or board" aria-label="Source value" />
      </div>
      <Button type="submit" variant="outline" disabled={!value.trim()}>
        Add source
      </Button>
    </form>
  );
}
