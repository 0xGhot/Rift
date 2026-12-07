/**
 * Built-in avatars served from /public/avatars: "Notionists" by Zoish via DiceBear, CC0 1.0.
 * New accounts get one at random; users can shuffle or replace it in Settings.
 */
export const AVATAR_COUNT = 40;

export const BUILTIN_AVATAR_RE = /^\/avatars\/\d{2}\.svg$/;

export function avatarPath(n: number) {
  return `/avatars/${String(n).padStart(2, "0")}.svg`;
}

export function randomAvatar(exclude?: string | null) {
  let path: string;
  do path = avatarPath(1 + Math.floor(Math.random() * AVATAR_COUNT));
  while (path === exclude);
  return path;
}
