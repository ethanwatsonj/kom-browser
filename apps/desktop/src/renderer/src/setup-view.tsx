import { useEffect, useState } from "react";
import { plainProfile, TEMPLATES, type CommunityColor, type CommunityTemplate } from "@malo/core";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { malo } from "./api";
import { ColorPicker } from "./color-picker";
import { IconMenu } from "./emoji-picker";
import { CommunityMark } from "./icons";
import type { ProposedSource } from "./types";

type DraftSource = ProposedSource & { selected: boolean; note?: string };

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
  const [hints, setHints] = useState("");
  const [sources, setSources] = useState<DraftSource[]>(fromTemplate(template));
  const [capture, setCapture] = useState(false);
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
    setSources(fromTemplate(next));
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

  async function propose() {
    setBusy(true);
    try {
      const result = await malo().propose(draft());
      if (result.error) toast.error(result.error);
      setSources((current) => [
        ...current,
        ...result.sources.map((source) => ({ ...source, selected: true })),
      ]);
    } finally {
      setBusy(false);
    }
  }

  async function resolvePerson() {
    setBusy(true);
    try {
      const result = await malo().identity(person || name, hints);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      if (result.nodes.length === 0) toast.error("No public pages came back. Add links yourself.");
      setSources(
        result.sources.map((source) => ({
          kind: source.kind,
          label: source.label,
          config: source.config,
          reason: source.note,
          selected: source.automate,
          note: source.automate ? undefined : source.note,
        })),
      );
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    const selected = sources.filter((source) => source.selected);
    setBusy(true);
    try {
      const community = await malo().saveCommunity({
        ...draft(),
        name: (name || person).trim(),
        schedule: "daily",
        captureEnabled: capture,
        sources: selected.map(({ kind, label, config }) => ({ kind, label, config, confirmed: true })),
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
              className="h-auto border-transparent bg-transparent px-0 py-0 font-heading text-2xl tracking-tight shadow-none focus-visible:border-transparent focus-visible:ring-0 md:text-2xl dark:bg-transparent"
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
            <FieldLabel htmlFor="community-profile">Skill</FieldLabel>
            <Textarea id="community-profile" value={profile} onChange={(event) => setProfile(event.target.value)} rows={5} placeholder="What this page should look for on the internet." />
            <FieldDescription>Refresh uses this to find new pages. You can edit it, and it updates as the page fills in.</FieldDescription>
          </Field>
          {template.type === "people" ? (
            <Field>
              <FieldLabel htmlFor="hints">Links you already know</FieldLabel>
              <Textarea id="hints" value={hints} onChange={(event) => setHints(event.target.value)} rows={2} />
              <FieldDescription>Confirm the identity before anything is collected. X and LinkedIn stay capture-only.</FieldDescription>
            </Field>
          ) : null}
          {template.type === "connecting" ? (
            <Field>
              <FieldLabel htmlFor="location">Location</FieldLabel>
              <Input id="location" value={location} onChange={(event) => setLocation(event.target.value)} placeholder="New York" />
            </Field>
          ) : null}
          <Field orientation="horizontal">
            <Switch checked={capture} onCheckedChange={setCapture} id="capture" />
            <FieldLabel htmlFor="capture">Capture while browsing</FieldLabel>
          </Field>
        </FieldGroup>
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-medium">Sources</h2>
            <div className="flex gap-2">
              {template.type === "people" ? (
                <Button variant="outline" disabled={busy} onClick={() => void resolvePerson()}>
                  Resolve public pages
                </Button>
              ) : (
                <Button variant="outline" disabled={busy} onClick={() => void propose()}>
                  Suggest sources
                </Button>
              )}
            </div>
          </div>
          {sources.length === 0 ? <p className="text-sm text-muted-foreground">No sources yet. You can add them after creating the community.</p> : null}
          {sources.map((source, index) => (
            <label key={`${source.label}-${index}`} className="flex items-start gap-3 rounded-lg border px-3 py-2">
              <Switch checked={source.selected} onCheckedChange={(selected) => setSources((current) => current.map((entry, entryIndex) => entryIndex === index ? { ...entry, selected } : entry))} />
              <span className="flex flex-col gap-0.5">
                <span className="text-sm">{source.label}</span>
                <span className="text-xs text-muted-foreground">{source.note || source.reason || source.config.url || source.config.query || source.kind}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="flex gap-2">
          <Button disabled={busy || !(name || person).trim()} onClick={() => void create()}>
            {busy ? <Spinner data-icon="inline-start" /> : null}
            Create and sweep
          </Button>
          <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      </div>
    </ScrollArea>
  );
}

function fromTemplate(template: CommunityTemplate): DraftSource[] {
  return template.sources.map((source) => ({
    kind: source.kind,
    label: source.label,
    config: source.config,
    reason: "",
    selected: true,
  }));
}
