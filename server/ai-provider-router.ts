export interface AiProvider {
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface AiMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AiProviderResult {
  provider: AiProvider | null;
  response: Response | null;
  failures: string[];
}

const DEFAULT_PROVIDERS = [
  { name: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.1-8b-instant", key: "GROQ_API_KEY" },
  { name: "Cerebras", baseUrl: "https://api.cerebras.ai/v1", model: "llama3.1-8b", key: "CEREBRAS_API_KEY" },
  {
    name: "Google AI Studio",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-flash-lite",
    key: "GOOGLE_API_KEY",
    alternateKey: "GEMINI_API_KEY",
  },
  { name: "Mistral", baseUrl: "https://api.mistral.ai/v1", model: "mistral-small-latest", key: "MISTRAL_API_KEY" },
  { name: "DeepSeek", baseUrl: "https://api.deepseek.com", model: "deepseek-chat", key: "DEEPSEEK_API_KEY" },
  {
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "google/gemma-4-26b-a4b-it:free",
    key: "OPENROUTER_API_KEY",
  },
  { name: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", key: "OPENAI_API_KEY" },
] as const;

const PROVIDER_TIMEOUT_MS = 8_000;
const RATE_LIMIT_COOLDOWN_MS = 60_000;
const cooldownUntil = new Map<string, number>();

export function getAiProviders(
  env: Record<string, string | undefined>,
  preferredProvider?: string,
  preferredModel?: string,
): AiProvider[] {
  if (preferredProvider === "Local Qwen 3") {
    return [{
      name: "Local Qwen 3",
      baseUrl: "http://127.0.0.1:11434/v1",
      apiKey: "ollama",
      model: preferredModel?.trim() || "qwen3:1.7b",
    }];
  }

  // Ergo uses Amazon Bedrock's OpenAI-compatible Chat Completions endpoint.
  // Keep it isolated from the generic cloud fallback chain so a selected
  // Bedrock request never silently falls through to a different provider.
  if (preferredProvider === "Amazon Ergo") {
    const apiKey = env.AWS_BEARER_TOKEN_BEDROCK?.trim();
    const region = (env.AWS_REGION || "us-west-2").trim();
    if (!apiKey || !/^[a-z]{2}(?:-gov)?-[a-z]+-\d$/.test(region)) return [];
    const model = preferredModel === "us.amazon.ergo-1.0"
      ? "us.amazon.ergo-1.0"
      : "global.amazon.ergo-1.0";
    return [{
      name: "Amazon Ergo",
      baseUrl: `https://bedrock-runtime.${region}.amazonaws.com/openai/v1`,
      apiKey,
      model,
    }];
  }

  const configured = DEFAULT_PROVIDERS.flatMap(definition => {
    const apiKey = env[definition.key] || ("alternateKey" in definition ? env[definition.alternateKey] : undefined);
    if (!apiKey?.trim()) return [];
    return [{
      name: definition.name,
      baseUrl: definition.baseUrl,
      apiKey: apiKey.trim(),
      model: definition.model,
    }];
  });

  if (preferredProvider !== "OpenAI" && preferredProvider !== "OpenRouter") return configured;
  const preferred = configured.find(provider => provider.name === preferredProvider);
  if (!preferred) return configured;

  return [
    { ...preferred, model: preferredModel?.trim() || preferred.model },
    ...configured.filter(provider => provider.name !== preferredProvider),
  ];
}

export async function fetchWithAiFallback(
  providers: AiProvider[],
  messages: AiMessage[],
  clientSignal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<AiProviderResult> {
  const failures: string[] = [];

  for (const provider of providers) {
    const cooldown = cooldownUntil.get(provider.name);
    if (cooldown !== undefined && cooldown > Date.now()) {
      failures.push(`${provider.name}: rate-limited cooldown`);
      continue;
    }
    if (cooldown !== undefined) cooldownUntil.delete(provider.name);

    let response: Response;
    try {
      response = await fetcher(`${provider.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Authorization": `Bearer ${provider.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: provider.model,
          stream: true,
          messages,
          temperature: 0.3,
          ...(provider.name === "Amazon Ergo" ? { max_completion_tokens: 8192, reasoning_effort: "medium" } : {}),
        }),
        signal: AbortSignal.any([
          clientSignal,
          AbortSignal.timeout(
            provider.name === "Local Qwen 3" ? 120_000 : provider.name === "Amazon Ergo" ? 30_000 : PROVIDER_TIMEOUT_MS,
          ),
        ]),
      });
    } catch (error) {
      if (clientSignal.aborted) throw error;
      const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      failures.push(`${provider.name}: ${timedOut ? "timeout" : "network error"}`);
      console.warn(`${provider.name} ${timedOut ? "timed out" : "could not be reached"}; trying the next provider.`);
      continue;
    }

    if (response.ok && response.body) return { provider, response, failures };

    if (response.status === 429) cooldownUntil.set(provider.name, Date.now() + RATE_LIMIT_COOLDOWN_MS);
    const failure = response.ok
      ? `${provider.name}: empty response stream`
      : `${provider.name}: HTTP ${response.status}`;
    failures.push(failure);
    console.warn(`${provider.name} returned ${response.ok ? "an empty stream" : `HTTP ${response.status}`}; trying the next provider.`);
    await response.body?.cancel().catch(() => undefined);
  }

  return { provider: null, response: null, failures };
}
