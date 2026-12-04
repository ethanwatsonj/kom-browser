import { useEffect, useState } from "react";
import { CONFIDENCE_OPTIONS, resolveConfidenceLevel } from "@kom/core";
import { Check } from "iconoir-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { kom } from "./api";
import { Wordmark } from "./wordmark";
import { CommunitiesEmptyPage } from "./feed-view";
import { KitchenSink } from "./kitchen-sink";
import type { Appearance, Settings } from "./types";

const TTS_VOICES = [
  ["aura-2-thalia-en", "Thalia"],
  ["aura-2-apollo-en", "Apollo"],
  ["aura-2-athena-en", "Athena"],
  ["aura-2-zeus-en", "Zeus"],
  ["aura-2-helena-en", "Helena"],
  ["aura-2-orion-en", "Orion"],
  ["aura-2-andromeda-en", "Andromeda"],
  ["aura-2-arcas-en", "Arcas"],
  ["aura-2-harmonia-en", "Harmonia"],
  ["aura-2-odysseus-en", "Odysseus"],
] as const;

export const SETTINGS_SECTIONS = [
  ["general", "General"],
  ["caps", "Caps"],
  ["browser", "Browser"],
  ["about", "About"],
  ["sink", "Kitchen sink"],
  ["empty", "My Communities"],
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number][0];

const SECRET_FIELDS = [
  ["anthropic", "Anthropic"],
  ["openai", "ChatGPT"],
  ["google", "Google"],
  ["openrouter", "OpenRouter"],
] as const;

const MODEL_PROVIDERS = [
  ["anthropic", "Anthropic"],
  ["openai", "ChatGPT"],
  ["google", "Google"],
  ["openrouter", "OpenRouter"],
] as const;

export function SettingsView({
  settings,
  section,
  onChange,
  onImport,
}: {
  settings: Settings;
  section: SettingsSection;
  onChange: (settings: Settings) => void;
  onImport: (id: string) => Promise<void>;
}) {
  const [history, setHistory] = useState<{ id: string; title: string; url: string; visitedAt: string }[]>([]);
  const [downloads, setDownloads] = useState<{ id: string; filename: string; state: string }[]>([]);

  useEffect(() => {
    void kom().history().then(setHistory);
    void kom().downloads().then(setDownloads);
  }, []);

  async function save(key: string, value: string) {
    const next = await kom().setSetting(key, value);
    onChange(next);
  }

  if (section === "empty") {
    return (
      <ScrollArea className="community-page min-h-0 flex-1" data-community-color="neutral">
        <CommunitiesEmptyPage onCreate={() => toast("New community")} />
      </ScrollArea>
    );
  }

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className={cn("mx-auto flex w-full flex-col gap-6 px-8 py-8", section === "sink" ? "max-w-4xl" : "max-w-2xl")}>
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">{SETTINGS_SECTIONS.find(([id]) => id === section)?.[1]}</h1>
        </div>
        {section === "general" ? (
          <div className="flex flex-col gap-8">
            <Field>
              <FieldLabel id="appearance-label">Appearance</FieldLabel>
              <ToggleGroup
                type="single"
                variant="outline"
                spacing={0}
                value={settings.appearance}
                aria-labelledby="appearance-label"
                onValueChange={(value) => {
                  if (value === "light" || value === "dark" || value === "system") void save("appearance", value);
                }}
              >
                {(
                  [
                    ["light", "Light"],
                    ["dark", "Dark"],
                    ["system", "System"],
                  ] as const satisfies readonly (readonly [Appearance, string])[]
                ).map(([value, label]) => (
                  <ToggleGroupItem key={value} value={value}>
                    {label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </Field>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1">
                <h2 className="text-sm font-semibold">Connections</h2>
                <p className="text-sm text-muted-foreground">
                  Bring your own key for Anthropic, ChatGPT, Google, or OpenRouter. Keys stay in the macOS Keychain. OpenRouter’s free models need no card.
                </p>
              </div>
              <div className="flex flex-col gap-3">
                {SECRET_FIELDS.map(([name, label]) => (
                  <SecretField
                    key={name}
                    name={name}
                    label={label}
                    saved={Boolean(settings.secrets[name])}
                    onSaved={async () => onChange({ ...settings, secrets: await kom().state().then((state) => state.settings.secrets) })}
                  />
                ))}
              </div>
              <Field>
                <FieldLabel htmlFor="model-provider">Preferred provider</FieldLabel>
                <Select
                  value={
                    MODEL_PROVIDERS.some(([id]) => id === settings.modelProvider) ? settings.modelProvider : "anthropic"
                  }
                  onValueChange={(value) => {
                    if (value) void save("model.provider", value);
                  }}
                >
                  <SelectTrigger id="model-provider" className="w-56">
                    <SelectValue placeholder="Choose a provider" />
                  </SelectTrigger>
                  <SelectContent>
                    {MODEL_PROVIDERS.map(([id, label]) => (
                      <SelectItem key={id} value={id}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>Kom uses this provider only. It will not fall back to another key if this one is missing.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="model">Model name</FieldLabel>
                <Input
                  id="model"
                  defaultValue={settings.modelName}
                  placeholder="openrouter/free or claude-haiku-4-5"
                  onBlur={(event) => void save("model.name", event.target.value)}
                />
                <FieldDescription>
                  Leave blank for the default small model. For OpenRouter free routing use openrouter/free, or a specific id like meta-llama/llama-3.3-70b-instruct:free.
                </FieldDescription>
              </Field>
            </div>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1">
                <h2 className="text-sm font-semibold">Web search</h2>
                <p className="text-sm text-muted-foreground">
                  Tavily finds live job and page results for project looks. Uses Kom’s built-in key—no setup in Connections. Without it, Kom falls back to model search grounding plus public HTML search.
                </p>
              </div>
            </div>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1">
                <h2 className="text-sm font-semibold">Kernel</h2>
                <p className="text-sm text-muted-foreground">
                  Optional cloud browser add-on for community refresh. Kom still uses your normal sources and local fetch; Kernel only renders hard HTML pages when enabled. Free Developer plan includes about $5 of credits each month—set a $0 spending cap in Kernel billing so nothing bills after credits. If credits run out, Kom keeps working on local fetch alone.
                </p>
              </div>
              <FieldGroup>
                <Field orientation="horizontal" className="items-start">
                  <Switch
                    id="kernel-enabled"
                    checked={settings.kernelEnabled}
                    onCheckedChange={(checked) => void save("kernel.enabled", checked ? "1" : "0")}
                  />
                  <FieldContent>
                    <FieldLabel htmlFor="kernel-enabled">Use Kernel for agent page loads</FieldLabel>
                    <FieldDescription>
                      Headless Chromium via kernel.sh. Needs an API key below. Existing RSS and API sources stay on local fetch.
                    </FieldDescription>
                  </FieldContent>
                </Field>
              </FieldGroup>
              <SecretField
                name="kernel"
                label="Kernel"
                hint="Cloud browser API key"
                saved={Boolean(settings.secrets.kernel)}
                onSaved={async () => onChange({ ...settings, secrets: await kom().state().then((state) => state.settings.secrets) })}
              />
            </div>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1">
                <h2 className="text-sm font-semibold">Chat</h2>
                <p className="text-sm text-muted-foreground">
                  Voice replies and how selective Kom is when suggesting new items.
                </p>
              </div>
              <FieldGroup>
                <Field orientation="horizontal" className="items-start">
                  <Switch
                    id="chat-tts"
                    checked={settings.ttsEnabled}
                    onCheckedChange={(checked) => void save("chat.tts", checked ? "1" : "0")}
                  />
                  <FieldContent>
                    <FieldLabel htmlFor="chat-tts">Speak replies</FieldLabel>
                    <FieldDescription>
                      Play assistant messages aloud with Deepgram. Uses Kom’s built-in key—no setup in Connections.
                    </FieldDescription>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel htmlFor="chat-tts-voice">Voice</FieldLabel>
                  <Select
                    value={settings.ttsVoice}
                    onValueChange={(value) => {
                      if (value) void save("chat.tts.voice", value);
                    }}
                  >
                    <SelectTrigger id="chat-tts-voice" className="w-56">
                      <SelectValue placeholder="Choose a voice" />
                    </SelectTrigger>
                    <SelectContent>
                      {TTS_VOICES.map(([id, label]) => (
                        <SelectItem key={id} value={id}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel id="chat-confidence-label">Suggestion confidence</FieldLabel>
                  <FieldDescription>Only show new suggestions at this level or higher.</FieldDescription>
                  <div className="mt-2 flex flex-col gap-1" role="radiogroup" aria-labelledby="chat-confidence-label">
                    {CONFIDENCE_OPTIONS.map((option) => {
                      const selected = resolveConfidenceLevel(settings.chatConfidence) === option.level;
                      return (
                        <button
                          key={option.level}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          className={cn(
                            "rounded-md px-2.5 py-2 text-left transition-colors",
                            selected ? "bg-muted" : "hover:bg-muted/60",
                          )}
                          onClick={() => void save("chat.confidence", String(option.level))}
                        >
                          <span className="text-sm font-medium">
                            {option.level} · {option.label}
                          </span>
                          <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                            {option.description}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </Field>
              </FieldGroup>
            </div>
            <FieldGroup>
              <Field orientation="horizontal" className="items-start">
                <Switch
                  id="home-backdrop"
                  checked={settings.homeBackdrop}
                  onCheckedChange={(checked) => void save("home.backdrop", checked ? "1" : "0")}
                />
                <FieldContent>
                  <FieldLabel htmlFor="home-backdrop">Painting</FieldLabel>
                  <FieldDescription>The landscape behind My Communities.</FieldDescription>
                </FieldContent>
              </Field>
            </FieldGroup>
          </div>
        ) : null}
        {section === "caps" ? (
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="per-run">Per-run cap (USD)</FieldLabel>
                <Input id="per-run" defaultValue={settings.perRunUsd} onBlur={(event) => void save("cost.perRunUsd", event.target.value)} />
              </Field>
              <Field>
                <FieldLabel htmlFor="monthly">Monthly cap (USD)</FieldLabel>
                <Input id="monthly" defaultValue={settings.monthlyUsd} onBlur={(event) => void save("cost.monthlyUsd", event.target.value)} />
                <FieldDescription>${settings.spentThisMonth.toFixed(2)} spent this month. Figures for model tokens are estimates.</FieldDescription>
              </Field>
            </FieldGroup>
        ) : null}
        {section === "browser" ? (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">History</h2>
              <Button variant="outline" size="sm" onClick={() => void kom().clearHistory().then(() => setHistory([]))}>
                Clear
              </Button>
            </div>
            {history.length === 0 ? <p className="text-sm text-muted-foreground">No history yet. Private tabs are not stored.</p> : null}
            {history.slice(0, 30).map((entry) => (
              <p key={entry.id} className="truncate text-sm">{entry.title}</p>
            ))}
            <h2 className="text-sm font-semibold">Downloads</h2>
            {downloads.length === 0 ? <p className="text-sm text-muted-foreground">No downloads yet.</p> : null}
            {downloads.map((entry) => (
              <p key={entry.id} className="text-sm">{entry.filename} · {entry.state}</p>
            ))}
            <Button
              variant="outline"
              onClick={() => {
                void kom()
                  .importCommunity()
                  .then((id) => {
                    if (id) return onImport(id);
                  })
                  .catch((error: Error) => toast.error(error.message));
              }}
            >
              Import a community file
            </Button>
          </div>
        ) : null}
        {section === "sink" ? <KitchenSink /> : null}
        {section === "about" ? (
          <div className="flex flex-col gap-3">
            <Wordmark className="text-3xl" />
            <p className="text-sm">Kom {settings.version}. A companion browser for community time, not a Chrome replacement.</p>
            <p className="text-sm text-muted-foreground">
              Chromium security fixes come from Electron. Packaged builds check for an update on launch when a release feed is configured. Until then, install new builds yourself and stay on the current stable Electron.
            </p>
            <p className="text-sm text-muted-foreground">
              Shortcuts: Command-T new tab, Command-Shift-N private tab, Command-L address, Command-F find, Command-[ and Command-] back and forward.
            </p>
          </div>
        ) : null}
      </div>
    </ScrollArea>
  );
}

function ConnectionStatus({ connected }: { connected: boolean }) {
  return (
    <span className={cn("settings-status", connected ? "is-ok" : "is-off")}>
      {connected ? <Check className="size-3" strokeWidth={2.5} /> : <span className="settings-status__dot" aria-hidden />}
      {connected ? "Connected" : "Not connected"}
    </span>
  );
}

function SecretField({
  name,
  label,
  hint,
  saved,
  onSaved,
}: {
  name: string;
  label: string;
  hint?: string;
  saved: boolean;
  onSaved: () => Promise<void>;
}) {
  const [value, setValue] = useState("");
  const subtitle = saved ? "API key saved in Keychain" : (hint ?? "Bring your own API key");

  async function persist(next: string) {
    try {
      await kom().setSecret(name, next);
      setValue("");
      toast.success(next ? "Connected." : "Disconnected.");
      await onSaved();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update key.");
    }
  }

  return (
    <div className={cn("settings-connection", saved ? "is-connected" : "is-disconnected")}>
      <div className="settings-connection-head">
        <div className="settings-connection-title">
          <span>{label}</span>
          <span>{subtitle}</span>
        </div>
        <ConnectionStatus connected={saved} />
      </div>
      {!saved ? (
        <div className="flex gap-2">
          <Input
            id={name}
            type="password"
            value={value}
            placeholder="API key"
            aria-label={`${label} API key`}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && value.trim()) void persist(value);
            }}
          />
          <Button variant="default" disabled={!value.trim()} onClick={() => void persist(value)}>
            Connect
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => void persist("")}>
            Disconnect
          </Button>
        </div>
      )}
    </div>
  );
}
