export function parseProviderChunk(data: string): string | null {
  if (data === "[DONE]") return null;
  const chunk = JSON.parse(data);
  const content = chunk.choices?.[0]?.delta?.content;
  return typeof content === "string" ? content : "";
}

export function normalizeContext(value: unknown): Array<{ role: "user" | "assistant"; content: string }> {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is { role: string; content: string } =>
      item !== null && typeof item === "object" &&
      (item.role === "user" || item.role === "assistant") &&
      typeof item.content === "string")
    .slice(-8)
    .map(item => ({ role: item.role as "user" | "assistant", content: item.content.slice(0, 8000) }));
}
