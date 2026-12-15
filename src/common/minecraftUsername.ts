/**
 * Why `username` cannot be an alt's name, or null. An alt may keep the name it
 * already has (`currentName`), so alts saved under older, looser rules stay editable.
 */
export function minecraftUsernameError(username: string, currentName?: string): string | null {
  if (currentName && username.toLowerCase() === currentName.toLowerCase()) return null;
  if (username.length < 3) return 'Use at least 3 characters';
  if (username.length > 16) return 'Use no more than 16 characters';
  if (!/^[A-Za-z0-9_]+$/.test(username)) return 'Only letters, numbers, and underscores are allowed';
  return null;
}
