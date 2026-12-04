import type { ReactNode } from "react";
import { toast } from "sonner";
import { InfoCircle, Plus, WarningTriangle } from "iconoir-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { COMMUNITY_ICONS, CommunityMark } from "./icons";
import { Wordmark } from "./wordmark";

const SEMANTIC = [
  ["background", "bg-background"],
  ["foreground", "bg-foreground"],
  ["card", "bg-card"],
  ["popover", "bg-popover"],
  ["primary", "bg-primary"],
  ["secondary", "bg-secondary"],
  ["muted", "bg-muted"],
  ["accent", "bg-accent"],
  ["destructive", "bg-destructive"],
  ["border", "bg-border"],
  ["input", "bg-input"],
  ["ring", "bg-ring"],
] as const;

const NEUTRALS = [
  ["100", "bg-neutral-100"],
  ["200", "bg-neutral-200"],
  ["300", "bg-neutral-300"],
  ["400", "bg-neutral-400"],
  ["500", "bg-neutral-500"],
  ["600", "bg-neutral-600"],
  ["700", "bg-neutral-700"],
  ["800", "bg-neutral-800"],
  ["900", "bg-neutral-900"],
  ["1000", "bg-neutral-1000"],
] as const;

export function KitchenSink() {
  return (
    <div className="flex flex-col gap-10">
      <Section title="Type">
        <div className="flex flex-col gap-3">
          <Wordmark className="text-4xl" />
          <p className="text-2xl font-semibold tracking-tight">Page title</p>
          <p className="text-base">Body copy in Mona Sans. The quick brown fox jumps over the lazy dog.</p>
          <p className="text-sm text-muted-foreground">Secondary text for descriptions and hints.</p>
          <p className="text-xs text-muted-foreground">Caption</p>
        </div>
      </Section>

      <Section title="Color">
        <div className="grid gap-4 lg:grid-cols-2">
          <Palette title="Light" className="light" />
          <Palette title="Dark" className="dark" />
        </div>
        <p className="text-xs text-muted-foreground">
          Neutrals: 100 fill (hsl 98), 200 hover (hsl 95), 300 active (hsl 92), 400 border (hsl 89), 500 hover border, 600 active border, 700 solid, 800 solid hover, 900 secondary text, 1000 primary text.
        </p>
      </Section>

      <Section title="Radius">
        <div className="flex flex-wrap gap-4">
          {(
            [
              ["xs", "rounded-xs"],
              ["sm", "rounded-sm"],
              ["md", "rounded-md"],
              ["lg", "rounded-lg"],
              ["xl", "rounded-xl"],
            ] as const
          ).map(([name, radius]) => (
            <div key={name} className="flex flex-col items-center gap-1.5">
              <div className={cn("size-14 border border-border bg-muted", radius)} />
              <span className="text-xs text-muted-foreground">{name}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Marks">
        <div className="flex flex-wrap gap-3">
          {COMMUNITY_ICONS.map((choice) => (
            <div key={choice.label} className="flex w-16 flex-col items-center gap-1">
              <CommunityMark emoji={choice.emoji} />
              <span className="text-xs text-muted-foreground">{choice.label}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Button">
        <Row label="Variant">
          <Button>Default</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Destructive</Button>
          <Button variant="link">Link</Button>
          <Button disabled>Disabled</Button>
        </Row>
        <Row label="Size">
          <Button size="xs">Extra small</Button>
          <Button size="sm">Small</Button>
          <Button>Default</Button>
          <Button size="lg">Large</Button>
          <Button size="icon-xs" aria-label="Add">
            <Plus />
          </Button>
          <Button size="icon-sm" aria-label="Add">
            <Plus />
          </Button>
          <Button size="icon" aria-label="Add">
            <Plus />
          </Button>
          <Button size="icon-lg" aria-label="Add">
            <Plus />
          </Button>
        </Row>
        <Row label="With input">
          <div className="flex items-end gap-2">
            <Input size="sm" placeholder="Small" className="w-40" />
            <Button size="icon-sm" aria-label="Add">
              <Plus />
            </Button>
          </div>
          <div className="flex items-end gap-2">
            <Input placeholder="Default" className="w-40" />
            <Button size="icon" aria-label="Add">
              <Plus />
            </Button>
          </div>
          <div className="flex items-end gap-2">
            <Input size="lg" placeholder="Large" className="w-40" />
            <Button size="icon-lg" aria-label="Add">
              <Plus />
            </Button>
          </div>
        </Row>
      </Section>

      <Section title="Badge">
        <Row label="Variant">
          <Badge>Default</Badge>
          <Badge variant="secondary">Secondary</Badge>
          <Badge variant="outline">Outline</Badge>
          <Badge variant="ghost">Ghost</Badge>
          <Badge variant="destructive">Destructive</Badge>
          <Badge variant="link">Link</Badge>
        </Row>
      </Section>

      <Section title="Field">
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="sink-name">Name</FieldLabel>
            <Input id="sink-name" placeholder="Neighborhood reading group" />
            <FieldDescription>Shown on the community card.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="sink-note">Note</FieldLabel>
            <Textarea id="sink-note" rows={3} placeholder="A short description" />
          </Field>
          <Field data-invalid="true">
            <FieldLabel htmlFor="sink-invalid">Invalid</FieldLabel>
            <Input id="sink-invalid" aria-invalid placeholder="Required" />
          </Field>
          <Field>
            <FieldLabel htmlFor="sink-disabled">Disabled</FieldLabel>
            <Input id="sink-disabled" disabled placeholder="Unavailable" />
          </Field>
          <Field>
            <FieldLabel>Location</FieldLabel>
            <Select defaultValue="home">
              <SelectTrigger>
                <SelectValue placeholder="Choose" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="home">Home</SelectItem>
                <SelectItem value="nearby">Nearby</SelectItem>
                <SelectItem value="anywhere">Anywhere</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field orientation="horizontal">
            <Switch id="sink-switch" defaultChecked />
            <FieldLabel htmlFor="sink-switch">Weekly reminder</FieldLabel>
          </Field>
          <Field orientation="horizontal">
            <Switch id="sink-switch-sm" size="sm" />
            <FieldLabel htmlFor="sink-switch-sm">Small switch</FieldLabel>
          </Field>
        </FieldGroup>
      </Section>

      <Section title="Toggle">
        <Row label="Single">
          <Toggle>Day</Toggle>
          <Toggle variant="outline" defaultPressed>
            Week
          </Toggle>
        </Row>
        <Row label="Group">
          <ToggleGroup type="single" variant="outline" defaultValue="feed">
            <ToggleGroupItem value="feed">Feed</ToggleGroupItem>
            <ToggleGroupItem value="people">People</ToggleGroupItem>
            <ToggleGroupItem value="places">Places</ToggleGroupItem>
          </ToggleGroup>
        </Row>
      </Section>

      <Section title="Tabs">
        <Tabs defaultValue="one">
          <TabsList>
            <TabsTrigger value="one">One</TabsTrigger>
            <TabsTrigger value="two">Two</TabsTrigger>
          </TabsList>
          <TabsContent value="one" className="pt-3">
            First panel.
          </TabsContent>
          <TabsContent value="two" className="pt-3">
            Second panel.
          </TabsContent>
        </Tabs>
        <Tabs defaultValue="line">
          <TabsList variant="line">
            <TabsTrigger value="line">Line</TabsTrigger>
            <TabsTrigger value="other">Other</TabsTrigger>
          </TabsList>
        </Tabs>
      </Section>

      <Section title="Card">
        <Card className="max-w-sm">
          <CardHeader>
            <CardTitle>Reading group</CardTitle>
            <CardDescription>Thursday evenings</CardDescription>
            <CardAction>
              <Badge variant="secondary">Live</Badge>
            </CardAction>
          </CardHeader>
          <CardContent>A short note about the next meeting.</CardContent>
          <CardFooter>
            <Button size="sm">Open</Button>
          </CardFooter>
        </Card>
      </Section>

      <Section title="Alert">
        <div className="flex flex-col gap-2">
          <Alert>
            <InfoCircle />
            <AlertTitle>Keys stay on this Mac</AlertTitle>
            <AlertDescription>Anthropic, ChatGPT, Google, and OpenRouter keys are stored in the Keychain.</AlertDescription>
          </Alert>
          <Alert variant="destructive">
            <WarningTriangle />
            <AlertTitle>Monthly cap reached</AlertTitle>
            <AlertDescription>New runs wait until the cap resets.</AlertDescription>
          </Alert>
        </div>
      </Section>

      <Section title="Empty">
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <InfoCircle />
            </EmptyMedia>
            <EmptyTitle>No history yet</EmptyTitle>
            <EmptyDescription>Private tabs are not stored.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </Section>

      <Section title="Overlay">
        <Row label="Open">
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline">Dialog</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Invite</DialogTitle>
                <DialogDescription>Share this community with someone you know.</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button>Send</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="outline">Sheet</Button>
            </SheetTrigger>
            <SheetContent>
              <SheetHeader>
                <SheetTitle>Details</SheetTitle>
                <SheetDescription>A side panel for a longer note.</SheetDescription>
              </SheetHeader>
            </SheetContent>
          </Sheet>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">Menu</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuLabel>Community</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem>Open</DropdownMenuItem>
              <DropdownMenuItem variant="destructive">Leave</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="outline">Tooltip</Button>
            </TooltipTrigger>
            <TooltipContent>Shown on hover</TooltipContent>
          </Tooltip>
        </Row>
        <Row label="Toast">
          <Button variant="outline" onClick={() => toast("Saved")}>
            Default
          </Button>
          <Button variant="outline" onClick={() => toast.success("Key saved.")}>
            Success
          </Button>
          <Button variant="outline" onClick={() => toast.error("Could not save.")}>
            Error
          </Button>
        </Row>
      </Section>

      <Section title="Spinner">
        <Row label="Status">
          <Spinner />
          <Button disabled>
            <Spinner />
            Saving
          </Button>
        </Row>
        <Separator />
      </Section>
    </div>
  );
}

function Palette({ title, className }: { title: string; className: string }) {
  return (
    <div className={cn("flex flex-col gap-4 rounded-xl bg-background p-4 text-foreground ring-1 ring-foreground/10", className)}>
      <p className="text-sm font-medium">{title}</p>
      <div className="grid grid-cols-4 gap-2">
        {SEMANTIC.map(([name, fill]) => (
          <Swatch key={name} name={name} className={fill} />
        ))}
      </div>
      <div className="grid grid-cols-5 gap-2">
        {NEUTRALS.map(([name, fill]) => (
          <Swatch key={name} name={name} className={fill} />
        ))}
      </div>
    </div>
  );
}

function Swatch({ name, className }: { name: string; className: string }) {
  return (
    <div className="flex flex-col gap-1">
      <div className={cn("h-8 rounded-md ring-1 ring-foreground/10", className)} />
      <span className="truncate text-[11px] text-muted-foreground">{name}</span>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}
