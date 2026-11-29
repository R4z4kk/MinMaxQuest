type SecretTest = (this: void, value: unknown) => boolean;

// Secret values (https://warcraft.wiki.gg/wiki/Secret_Values) cannot be compared or computed with by addon code: read as unknown.
// issecretvalue only exists on clients with secret values, such as Forever.
export function plain<T>(value: T): T | null {
  const isSecret = (globalThis as Record<string, unknown>).issecretvalue as SecretTest | null;
  return isSecret != null && isSecret(value) ? null : value;
}
