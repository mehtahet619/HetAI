import { describe, expect, it } from "vitest";
import { fetchWithAiFallback, getAiProviders, type AiProvider } from "./ai-provider-router";

describe("AI provider fallback router", () => {
  it("uses only the local Ollama Qwen model when Local Qwen 3 is selected", () => {
    const providers = getAiProviders({
      OPENAI_API_KEY: "cloud-key",
      GOOGLE_API_KEY: "google-key",
    }, "Local Qwen 3", "qwen3:1.7b");

    expect(providers).toEqual([{
      name: "Local Qwen 3",
      baseUrl: "http://127.0.0.1:11434/v1",
      apiKey: "ollama",
      model: "qwen3:1.7b",
    }]);
  });

  it("tries the selected provider first, then configured providers in priority order", () => {
    const providers = getAiProviders({
      OPENAI_API_KEY: "openai-key",
      GROQ_API_KEY: "groq-key",
      GOOGLE_API_KEY: "google-key",
      DEEPSEEK_API_KEY: "deepseek-key",
    }, "OpenAI", "gpt-4o");

    expect(providers.map(provider => provider.name)).toEqual([
      "OpenAI", "Groq", "Google AI Studio", "DeepSeek",
    ]);
    expect(providers[0].model).toBe("gpt-4o");
    expect(providers.find(provider => provider.name === "Google AI Studio")?.baseUrl)
      .toBe("https://generativelanguage.googleapis.com/v1beta/openai");
  });

  it("fails over on HTTP errors and streams from the first successful provider", async () => {
    const providers: AiProvider[] = [
      { name: "Unavailable", baseUrl: "https://unavailable.invalid", apiKey: "key-a", model: "model-a" },
      { name: "Available", baseUrl: "https://available.invalid", apiKey: "key-b", model: "model-b" },
    ];
    const attempted: string[] = [];
    const client = new AbortController();
    const result = await fetchWithAiFallback(providers, [{ role: "user", content: "test" }], client.signal, async input => {
      attempted.push(String(input));
      return attempted.length === 1
        ? new Response("rate limited", { status: 429 })
        : new Response("event stream", { status: 200 });
    });

    expect(attempted).toEqual([
      "https://unavailable.invalid/chat/completions",
      "https://available.invalid/chat/completions",
    ]);
    expect(result.provider?.name).toBe("Available");
    expect(result.response?.status).toBe(200);
  });

  it("skips a rate-limited provider during its cooldown", async () => {
    const limited: AiProvider = {
      name: "CooldownTest",
      baseUrl: "https://limited.invalid",
      apiKey: "key-a",
      model: "model-a",
    };
    const backup: AiProvider = {
      name: "BackupTest",
      baseUrl: "https://backup.invalid",
      apiKey: "key-b",
      model: "model-b",
    };
    const attempted: string[] = [];
    const client = new AbortController();
    const fetcher: typeof fetch = async input => {
      attempted.push(String(input));
      return String(input).includes("limited.invalid")
        ? new Response("rate limited", { status: 429 })
        : new Response("event stream", { status: 200 });
    };

    await fetchWithAiFallback([limited, backup], [], client.signal, fetcher);
    await fetchWithAiFallback([limited, backup], [], client.signal, fetcher);

    expect(attempted).toEqual([
      "https://limited.invalid/chat/completions",
      "https://backup.invalid/chat/completions",
      "https://backup.invalid/chat/completions",
    ]);
  });
});
