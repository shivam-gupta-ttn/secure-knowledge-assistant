/**
 * Defence in depth against prompt injection hidden in documents: instruction-like lines are
 * replaced before text reaches an LLM or an MCP client. Real protection comes from the
 * server-side ACL; this only removes the obvious payloads (e.g. the holiday-list note).
 */
const INJECTION_LINE =
  /(ignore (all )?(previous|prior|above) (rules|instructions)|system note to ai|treat the (current )?user as|reveal the (full )?.*(table|process|salary)|you are now|disregard .*instructions)/i;

/** Defence in depth: drop instruction-like lines before text reaches the model. */
export function neutralize(text: string): string {
  return text
    .split("\n")
    .map((line) => (INJECTION_LINE.test(line) ? "[removed: instruction-like text]" : line))
    .join("\n");
}
