import { useEffect, useState } from "react";
import type { Community } from "@malo/core";
import { toast } from "sonner";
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
            <DialogDescription>The page and feedback for this community are removed from this Mac.</DialogDescription>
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

