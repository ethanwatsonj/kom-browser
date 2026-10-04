import type { Community } from "./types.ts";

export function plainProfile(value: string): string {
  return value.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/\s+/g, " ").trim();
}

export function communityProfile(community: Pick<Community, "description" | "taste">): string {
  const written = community.description.trim();
  const about = community.taste.about.trim();
  if (!written) return about;
  if (!about) return written;
  const plain = plainProfile(written);
  if (plain === about) return written;
  if (about.includes(plain) || plain.includes(about)) return plain.length >= about.length ? written : about;
  return `${written}\n\n${about}`;
}

export function applyCommunityProfile(community: Community, profile: string): Community {
  const text = profile.trim().slice(0, 2_000);
  return {
    ...community,
    description: text,
    taste: { ...community.taste, about: plainProfile(text) },
  };
}
