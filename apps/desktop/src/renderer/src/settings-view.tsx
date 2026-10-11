import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { malo } from "./api";
import { Wordmark } from "./wordmark";
import { CommunitiesEmptyPage } from "./feed-view";
import { KitchenSink } from "./kitchen-sink";
import type { Appearance, Settings } from "./types";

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
    void malo().history().then(setHistory);
    void malo().downloads().then(setDownloads);
  }, []);

  async function save(key: string, value: string) {
    const next = await malo().setSetting(key, value);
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
                <h2 className="text-sm font-semibold">Keys</h2>
                <p className="text-sm text-muted-foreground">Bring your own key for Anthropic, ChatGPT, or Google. Keys stay in the macOS Keychain.</p>
              </div>
              <FieldGroup>
                {SECRET_FIELDS.map(([name, label]) => (
                  <SecretField
                    key={name}
                    name={name}
                    label={label}
                    saved={Boolean(settings.secrets[name])}
                    onSaved={async () => onChange({ ...settings, secrets: await malo().state().then((state) => state.settings.secrets) })}
                  />
                ))}
                <Field>
                  <FieldLabel htmlFor="model">Model name</FieldLabel>
                  <Input id="model" defaultValue={settings.modelName} placeholder="claude-haiku-4-5 or gpt-4o-mini" onBlur={(event) => void save("model.name", event.target.value)} />
                  <FieldDescription>Leave blank to use the default small model for whichever key is saved.</FieldDescription>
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
              <Button variant="outline" size="sm" onClick={() => void malo().clearHistory().then(() => setHistory([]))}>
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
                void malo()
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

function SecretField({ name, label, saved, onSaved }: { name: string; label: string; saved: boolean; onSaved: () => Promise<void> }) {
  const [value, setValue] = useState("");
  return (
    <Field>
      <FieldLabel htmlFor={name}>{label}</FieldLabel>
      <div className="flex gap-2">
        <Input id={name} type="password" value={value} placeholder={saved ? "Saved in Keychain" : "Not set"} onChange={(event) => setValue(event.target.value)} />
        <Button
          variant="outline"
          onClick={() => {
            void malo()
              .setSecret(name, value)
              .then(() => {
                setValue("");
                toast.success(value ? "Key saved." : "Key removed.");
                return onSaved();
              })
              .catch((error: Error) => toast.error(error.message));
          }}
        >
          {value ? "Save" : saved ? "Clear" : "Save"}
        </Button>
      </div>
    </Field>
  );
}
