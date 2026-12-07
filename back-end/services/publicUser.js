// Resolve only the fields intended as public names, never email or login details.
export function publicDisplayName(user) {
  for (const value of [user?.displayName, user?.name]) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "DormShare student";
}
