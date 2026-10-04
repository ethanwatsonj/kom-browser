import { COMMUNITY_COLORS, communityShade, type CommunityColor } from "@malo/core";
import { Field, FieldLabel } from "@/components/ui/field";

const COLOR_LABEL: Record<CommunityColor, string> = {
  neutral: "Neutral",
  punch: "Punch",
  grape: "Grape",
  mango: "Mango",
  lime: "Lime",
  pool: "Pool",
  honey: "Honey",
};

export function ColorPicker({ value, onChange }: { value: CommunityColor; onChange: (color: CommunityColor) => void }) {
  return (
    <Field>
      <FieldLabel>Color</FieldLabel>
      <div className="flex flex-wrap items-center gap-2">
        {COMMUNITY_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            aria-label={COLOR_LABEL[color]}
            aria-pressed={value === color}
            className={value === color ? "size-8 rounded-full" : "size-7 rounded-full"}
            style={{
              backgroundColor: communityShade(color, 500),
              boxShadow: value === color ? `0 0 0 2px var(--background), 0 0 0 4px ${communityShade(color, 700)}` : undefined,
            }}
            onClick={() => onChange(color)}
          />
        ))}
      </div>
    </Field>
  );
}
