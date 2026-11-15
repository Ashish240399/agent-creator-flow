// Flow categories (Phase 5): short labels people put on flows and assistants to group them in the Flows list.
// Shared by the server (to clean what is saved) and the Flows list (to filter and edit).

export const MAX_CATEGORIES = 10;
export const MAX_CATEGORY_LENGTH = 30;

/** Cleans a label: single spaces, no leading "#", at most 30 characters. Empty means "drop it". */
export function cleanCategory(value: string): string {
  return value.replace(/\s+/g, " ").trim().replace(/^#+\s*/, "").slice(0, MAX_CATEGORY_LENGTH).trim();
}

/**
 * Cleans a list of labels: drops empty ones and repeats (case does not count, the first spelling wins),
 * and keeps the first 10.
 */
export function normalizeCategories(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const label = cleanCategory(value);
    const key = label.toLowerCase();
    if (!label || seen.has(key)) continue;
    seen.add(key);
    result.push(label);
    if (result.length >= MAX_CATEGORIES) break;
  }
  return result;
}

/** Reads what someone typed in the editor: labels separated by commas or new lines. */
export function parseCategoryInput(text: string): string[] {
  return normalizeCategories(text.split(/[,\n]/));
}

/** Every label used in a set of flows, with how many flows have it, sorted by name. */
export function categoryCounts(flows: readonly { categories?: readonly string[] }[]): { name: string; count: number }[] {
  const counts = new Map<string, { name: string; count: number }>();
  for (const flow of flows) {
    for (const label of flow.categories ?? []) {
      const key = label.toLowerCase();
      const entry = counts.get(key);
      if (entry) entry.count += 1;
      else counts.set(key, { name: label, count: 1 });
    }
  }
  return [...counts.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/** Whether a flow has a label (case does not count). */
export function hasCategory(flow: { categories?: readonly string[] }, label: string): boolean {
  const key = label.toLowerCase();
  return (flow.categories ?? []).some((item) => item.toLowerCase() === key);
}
