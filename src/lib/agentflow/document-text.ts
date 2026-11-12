/** Text processing shared by the upload API and retrieval runtime. */
export function splitDocumentText(text: string, size = 1200, overlap = 180): string[] {
  if (!Number.isInteger(size) || size < 100 || size > 4000) throw new Error("Chunk size must be between 100 and 4000");
  if (!Number.isInteger(overlap) || overlap < 0 || overlap >= size) throw new Error("Chunk overlap must be smaller than chunk size");
  const normalized = text.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim();
  if (!normalized) return [];
  const chunks: string[] = [];
  let start = 0;
  while (start < normalized.length) {
    let end = Math.min(start + size, normalized.length);
    if (end < normalized.length) {
      const window = normalized.slice(start + Math.floor(size * 0.6), end);
      const split = Math.max(window.lastIndexOf("\n"), window.lastIndexOf(". "));
      if (split >= 0) end = start + Math.floor(size * 0.6) + split + 1;
    }
    const chunk = normalized.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end === normalized.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

export function scoreDocumentChunk(query: string, content: string): number {
  const terms = [...new Set((query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []))].slice(0, 32);
  if (!terms.length) return 0;
  const lower = content.toLowerCase();
  let score = 0;
  for (const term of terms) {
    const count = lower.split(term).length - 1;
    if (count) score += 1 + Math.log2(count);
  }
  return score / Math.sqrt(Math.max(1, content.length / 500));
}
