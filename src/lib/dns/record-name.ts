const LABEL = /^(?:\*|[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?)$/;

export function qualifyRecordName(input: string | undefined, ownedName: string, rootDomain: string): string | null {
  const apex = `${ownedName}.${rootDomain}`.toLowerCase();
  const value = input?.trim().toLowerCase() ?? "";
  if (!value || value === "@" || value === ownedName.toLowerCase()) return apex;

  const explicitFqdn = value.endsWith(".");
  const name = value.replace(/\.$/, "");
  const root = rootDomain.toLowerCase();
  if (name === root) return null;

  let qualified = name;
  if (name !== apex && !name.endsWith(`.${apex}`)) {
    if (explicitFqdn || name.endsWith(`.${root}`)) return null;
    qualified = `${name}.${apex}`;
  }

  if (qualified.length > 253) return null;
  const labels = qualified.split(".");
  return labels.every((label, index) => LABEL.test(label) && (label !== "*" || index === 0))
    ? qualified
    : null;
}
