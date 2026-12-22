export function isLikelyQuestion(text: string): boolean {
  return /\?|\b(what|why|how|when|where|who|which|can|could|explain|compare|difference)\b/i.test(text);
}
