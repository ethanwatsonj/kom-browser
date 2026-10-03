import { useState } from "react";
import { TEMPLATES, type CommunityTemplate } from "@malo/core";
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
import { EmojiPicker } from "./emoji-picker";
import { CommunityMark } from "./twemoji";
import type { ProposedSource } from "./types";

type DraftSource = ProposedSource & { selected: boolean; note?: string };

export function SetupView({ onCreated, onCancel }: { onCreated: (id: string) => Promise<void>; onCancel: () => void }) {
  const [templateId, setTemplateId] = useState("portfolios");
  const template = TEMPLATES.find((entry) => entry.id === templateId) ?? TEMPLATES[1];
  const [name, setName] = useState(template.name);
  const [emoji, setEmoji] = useState(template.emoji);
  const [description, setDescription] = useState(template.description);
  const [about, setAbout] = useState(template.taste.about);
  const [include, setInclude] = useState(template.taste.include.join("\n"));
  const [exclude, setExclude] = useState(template.taste.exclude.join("\n"));
  const [examples, setExamples] = useState(template.taste.examples.join("\n"));
  const [location, setLocation] = useState(template.location ?? "");
  const [profile, setProfile] = useState(template.profileText ?? "");
  const [person, setPerson] = useState("");
  const [hints, setHints] = useState("");
  const [board, setBoard] = useState("");
  const [sources, setSources] = useState<DraftSource[]>(fromTemplate(template));
  const [capture, setCapture] = useState(false);
  const [busy, setBusy] = useState(false);

  function applyTemplate(id: string) {
    const next = TEMPLATES.find((entry) => entry.id === id);
    if (!next) return;
    setTemplateId(id);
    setName(next.name);
    setEmoji(next.emoji);
    setDescription(next.description);
    setAbout(next.taste.about);
    setInclude(next.taste.include.join("\n"));
    setExclude(next.taste.exclude.join("\n"));
    setExamples(next.taste.examples.join("\n"));
    setLocation(next.location ?? "");
    setProfile(next.profileText ?? "");
    setSources(fromTemplate(next));
  }

  function draft() {
    return {
      name: name || person || "Untitled",
      emoji,
      type: template.type,
      description,
      location,
      profileText: profile,
      taste: {
        about,
        include: lines(include),
        exclude: lines(exclude),
        examples: lines(examples),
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
    if (template.id === "jobs" && board.trim()) {
      selected.push({ kind: "greenhouse", label: board.trim(), config: { board: board.trim() }, reason: "", selected: true });
    }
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
        <div className="flex items-center gap-4">
          <CommunityMark emoji={emoji} className="size-14" emojiClassName="size-8" />
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-medium tracking-tight">New community</h1>
            <p className="text-sm text-muted-foreground">One object: a person, a project, or somewhere to go.</p>
          </div>
        </div>
        <ToggleGroup type="single" value={templateId} onValueChange={(value) => value && applyTemplate(value)} spacing={2}>
          <ToggleGroupItem value="person">Person</ToggleGroupItem>
          <ToggleGroupItem value="portfolios">Portfolios</ToggleGroupItem>
          <ToggleGroupItem value="jobs">Jobs</ToggleGroupItem>
          <ToggleGroupItem value="events">Nearby</ToggleGroupItem>
        </ToggleGroup>
        <FieldGroup>
          <EmojiPicker value={emoji} onChange={setEmoji} />
          <Field>
            <FieldLabel htmlFor="name">Name</FieldLabel>
            <Input id="name" value={template.type === "people" ? person || name : name} onChange={(event) => (template.type === "people" ? setPerson(event.target.value) : setName(event.target.value))} />
          </Field>
          <Field>
            <FieldLabel htmlFor="description">Description</FieldLabel>
            <Textarea id="description" value={description} onChange={(event) => setDescription(event.target.value)} rows={3} />
          </Field>
          <Field>
            <FieldLabel htmlFor="about">What it’s about</FieldLabel>
            <Textarea id="about" value={about} onChange={(event) => setAbout(event.target.value)} rows={3} />
          </Field>
          <Field>
            <FieldLabel htmlFor="include">Include</FieldLabel>
            <Textarea id="include" value={include} onChange={(event) => setInclude(event.target.value)} rows={3} />
            <FieldDescription>One rule per line.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="exclude">Exclude</FieldLabel>
            <Textarea id="exclude" value={exclude} onChange={(event) => setExclude(event.target.value)} rows={3} />
          </Field>
          {template.type === "people" ? (
            <Field>
              <FieldLabel htmlFor="hints">Links you already know</FieldLabel>
              <Textarea id="hints" value={hints} onChange={(event) => setHints(event.target.value)} rows={2} />
              <FieldDescription>Confirm the identity before anything is collected. X and LinkedIn stay capture-only.</FieldDescription>
            </Field>
          ) : null}
          {template.type === "project" && template.id === "jobs" ? (
            <Field>
              <FieldLabel htmlFor="profile">Your profile</FieldLabel>
              <Textarea id="profile" value={profile} onChange={(event) => setProfile(event.target.value)} rows={4} />
              <FieldDescription>Used to rank jobs. A Greenhouse board token can be added below.</FieldDescription>
            </Field>
          ) : null}
          {template.id === "jobs" ? (
            <Field>
              <FieldLabel htmlFor="board">Greenhouse board</FieldLabel>
              <Input id="board" value={board} onChange={(event) => setBoard(event.target.value)} placeholder="vercel" />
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

function lines(value: string): string[] {
  return value.split("\n").map((line) => line.trim()).filter(Boolean);
}
