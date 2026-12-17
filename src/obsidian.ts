/**
 * Builds an obsidian://open URL.
 *
 * NOTE: URLSearchParams encodes spaces as "+", but Obsidian decodes query
 * parameters with decodeURIComponent, which leaves "+" literal — breaking
 * every note whose file name contains a space. encodeURIComponent emits
 * "%20" as Obsidian expects.
 */
export function obsidianOpenUrl(vaultName: string, notePath: string): string {
  const query = `vault=${encodeURIComponent(vaultName)}&file=${encodeURIComponent(notePath)}`
  return `obsidian://open?${query}`
}
