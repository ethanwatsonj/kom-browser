import { useEffect, useState } from "react";
import { plainProfile, TEMPLATES, type CommunityColor } from "@malo/core";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { malo } from "./api";
import { ColorPicker } from "./color-picker";
import { IconMenu } from "./emoji-picker";
import { CommunityMark } from "./icons";

export function SetupView({
  onCreated,
  onCancel,
  onColorChange,
}: {
  onCreated: (id: string) => Promise<void>;
  onCancel: () => void;
  onColorChange: (color: CommunityColor) => void;
}) {
  const [templateId, setTemplateId] = useState("person");
  const template = TEMPLATES.find((entry) => entry.id === templateId) ?? TEMPLATES[0];
  const [name, setName] = useState(template.name);
  const [emoji, setEmoji] = useState(template.emoji);
  const [color, setColor] = useState<CommunityColor>("neutral");
  const [profile, setProfile] = useState(template.description);
  const [location, setLocation] = useState(template.location ?? "");
  const [person, setPerson] = useState("");
  const [busy, setBusy] = useState(false);
  const displayName = template.type === "people" ? person || name : name;

  function setDisplayName(value: string) {
    if (template.type === "people") setPerson(value);
    else setName(value);
  }

  useEffect(() => {
    onColorChange(color);
  }, [color, onColorChange]);

  function applyTemplate(id: string) {
    const next = TEMPLATES.find((entry) => entry.id === id);
    if (!next) return;
    setTemplateId(id);
    setName(next.name);
    setEmoji(next.emoji);
    setColor(next.color);
    onColorChange(next.color);
    setProfile(next.description);
    setLocation(next.location ?? "");
  }

  function draft() {
    return {
      name: name || person || "Untitled",
      emoji,
      color,
      type: template.type,
      description: profile,
      location,
      profileText: template.profileText ?? "",
      taste: {
        about: plainProfile(profile),
        include: template.taste.include,
        exclude: template.taste.exclude,
        examples: template.taste.examples,
      },
    };
  }

  async function create() {
    setBusy(true);
    try {
      const community = await malo().saveCommunity({
        ...draft(),
        name: (name || person).trim(),
        schedule: "daily",
        captureEnabled: false,
      });
      const refreshed = await malo().refresh(community.id);
      if (refreshed.errors[0]) toast.error(refreshed.errors[0]);
      else toast.success(`First sweep found ${refreshed.itemsFound} items.`);
      await onCreated(community.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create the community.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-8 py-8">
        <div className="flex min-w-0 items-center gap-4">
          <IconMenu value={emoji} color={color} onChange={setEmoji}>
            <CommunityMark emoji={emoji} color={color} className="size-14" emojiClassName="size-8" />
          </IconMenu>
          <h1 className="min-w-0 flex-1">
            <Input
              id="name"
              aria-label="Name"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="New community"
              className="h-auto border-transparent bg-transparent px-0 py-0 font-heading text-2xl tracking-tight text-neutral-1000 shadow-none placeholder:text-neutral-600 focus-visible:border-transparent focus-visible:ring-0 md:text-2xl dark:bg-transparent"
            />
          </h1>
        </div>
        <ToggleGroup type="single" value={templateId} onValueChange={(value) => value && applyTemplate(value)} spacing={2}>
          <ToggleGroupItem value="person">Person</ToggleGroupItem>
          <ToggleGroupItem value="events">Nearby</ToggleGroupItem>
        </ToggleGroup>
        <FieldGroup>
          <ColorPicker value={color} onChange={setColor} />
          <Field>
            <FieldLabel htmlFor="community-profile">Community profile</FieldLabel>
            <Textarea id="community-profile" value={profile} onChange={(event) => setProfile(event.target.value)} rows={5} placeholder="What this page should look for on the internet." />
            <FieldDescription>Refresh uses this to find new pages. You can edit it, and it updates as the page fills in.</FieldDescription>
          </Field>
          {template.type === "connecting" ? (
            <Field>
              <FieldLabel htmlFor="location">Location</FieldLabel>
              <Input id="location" value={location} onChange={(event) => setLocation(event.target.value)} placeholder="New York" />
            </Field>
          ) : null}
        </FieldGroup>
        <div className="flex gap-2">
          <Button className="bg-neutral-700 text-background hover:bg-neutral-800" disabled={busy || !(name || person).trim()} onClick={() => void create()}>
            {busy ? <Spinner data-icon="inline-start" /> : null}
            Create and look
          </Button>
          <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      </div>
    </ScrollArea>
  );
}
