"""Low-latency, streaming fallback across OpenAI-compatible model APIs.

Set provider API keys in the environment or in a nearby .env file. Each
provider has a 0.8-second HTTP timeout and SDK retries are disabled. This
limits individual connection/read waits, but cannot guarantee end-to-end TTFT
under one second when providers are attempted sequentially.
"""

from __future__ import annotations

import logging
import os
import sys
import threading
import time
from dataclasses import dataclass
from typing import Iterator

from dotenv import load_dotenv
from openai import (
    APIConnectionError,
    APIError,
    APIStatusError,
    APITimeoutError,
    OpenAI,
    RateLimitError,
)

load_dotenv()

logger = logging.getLogger("fast_fallback_router")

PROVIDER_TIMEOUT_SECONDS = 0.8
RATE_LIMIT_COOLDOWN_SECONDS = 60.0


@dataclass(frozen=True)
class Provider:
    name: str
    base_url: str
    model: str
    api_key_env: str
    alternate_api_key_env: str | None = None

    def api_key(self) -> str | None:
        key = os.getenv(self.api_key_env)
        if not key and self.alternate_api_key_env:
            key = os.getenv(self.alternate_api_key_env)
        return key.strip() if key and key.strip() else None


# Keep this sequence in priority order.
PROVIDERS = (
    Provider("Groq", "https://api.groq.com/openai/v1", "llama-3.1-8b-instant", "GROQ_API_KEY"),
    Provider("Cerebras", "https://api.cerebras.ai/v1", "llama3.1-8b", "CEREBRAS_API_KEY"),
    Provider(
        "Google AI Studio",
        "https://generativelanguage.googleapis.com/v1beta/openai/",
        "gemini-2.5-flash-lite",
        "GOOGLE_API_KEY",
        "GEMINI_API_KEY",
    ),
    Provider("Mistral", "https://api.mistral.ai/v1", "mistral-small-latest", "MISTRAL_API_KEY"),
    Provider("DeepSeek", "https://api.deepseek.com", "deepseek-chat", "DEEPSEEK_API_KEY"),
    Provider(
        "OpenRouter",
        "https://openrouter.ai/api/v1",
        "google/gemma-4-26b-a4b-it:free",
        "OPENROUTER_API_KEY",
    ),
)

# Values are monotonic-clock deadlines, not wall-clock timestamps.
COOLDOWN_UNTIL: dict[str, float] = {}
_cooldown_lock = threading.Lock()
_client_cache: dict[str, tuple[str, OpenAI]] = {}
_client_lock = threading.Lock()


class FastResponseUnavailable(RuntimeError):
    """Raised when every configured provider fails before producing a token."""


class FastResponseStreamError(RuntimeError):
    """Raised when a provider stream fails after output has already started."""


def _client_for(provider: Provider, api_key: str) -> OpenAI:
    """Reuse HTTP connections without exposing or logging credentials."""
    with _client_lock:
        cached = _client_cache.get(provider.name)
        if cached and cached[0] == api_key:
            return cached[1]

        client = OpenAI(
            api_key=api_key,
            base_url=provider.base_url,
            timeout=PROVIDER_TIMEOUT_SECONDS,
            max_retries=0,
        )
        if cached:
            cached[1].close()
        _client_cache[provider.name] = (api_key, client)
        return client


def _is_in_cooldown(provider_name: str, now: float) -> bool:
    with _cooldown_lock:
        deadline = COOLDOWN_UNTIL.get(provider_name)
        if deadline is None:
            return False
        if deadline <= now:
            del COOLDOWN_UNTIL[provider_name]
            return False
        return True


def _cool_down(provider_name: str) -> None:
    with _cooldown_lock:
        COOLDOWN_UNTIL[provider_name] = time.monotonic() + RATE_LIMIT_COOLDOWN_SECONDS


def generate_fast_response(prompt: str) -> Iterator[str]:
    """Yield text chunks from the first provider that returns a response.

    Failover is immediate and has no backoff. If streaming fails after text
    has been yielded, an exception is raised rather than mixing two answers.
    """
    if not isinstance(prompt, str) or not prompt.strip():
        raise ValueError("prompt must be a non-empty string")

    request_started = time.perf_counter_ns()
    failures: list[str] = []
    configured_count = 0

    for provider in PROVIDERS:
        api_key = provider.api_key()
        if not api_key:
            logger.debug("Skipping %s: API key is not configured.", provider.name)
            continue
        configured_count += 1

        if _is_in_cooldown(provider.name, time.monotonic()):
            logger.info("Skipping %s: provider is rate-limited and cooling down.", provider.name)
            continue

        emitted_text = False
        try:
            client = _client_for(provider, api_key)
            with client.chat.completions.create(
                model=provider.model,
                messages=[{"role": "user", "content": prompt}],
                stream=True,
                timeout=PROVIDER_TIMEOUT_SECONDS,
            ) as stream:
                for event in stream:
                    if not event.choices:
                        continue
                    content = event.choices[0].delta.content
                    if not isinstance(content, str) or not content:
                        continue

                    if not emitted_text:
                        ttft_ms = (time.perf_counter_ns() - request_started) / 1_000_000
                        logger.info(
                            "Answered by %s (%s); TTFT %.3f ms",
                            provider.name,
                            provider.model,
                            ttft_ms,
                        )
                        emitted_text = True
                    yield content

            if emitted_text:
                return

            failures.append(f"{provider.name}: empty response")
            logger.warning("%s returned no text; trying the next provider.", provider.name)
        except RateLimitError as exc:
            _cool_down(provider.name)
            failures.append(f"{provider.name}: HTTP {exc.status_code}")
            logger.warning("%s rate-limited (HTTP 429); cooling down for 60 seconds.", provider.name)
            if emitted_text:
                raise FastResponseStreamError(
                    f"{provider.name} stream failed after response output began."
                ) from exc
        except (APITimeoutError, APIConnectionError) as exc:
            failures.append(f"{provider.name}: {type(exc).__name__}")
            logger.warning("%s failed (%s); trying the next provider.", provider.name, type(exc).__name__)
            if emitted_text:
                raise FastResponseStreamError(
                    f"{provider.name} stream failed after response output began."
                ) from exc
        except APIStatusError as exc:
            failures.append(f"{provider.name}: HTTP {exc.status_code}")
            logger.warning(
                "%s returned HTTP %s; trying the next provider.",
                provider.name,
                exc.status_code,
            )
            if emitted_text:
                raise FastResponseStreamError(
                    f"{provider.name} stream failed after response output began."
                ) from exc
        except APIError as exc:
            failures.append(f"{provider.name}: {type(exc).__name__}")
            logger.warning("%s API error (%s); trying the next provider.", provider.name, type(exc).__name__)
            if emitted_text:
                raise FastResponseStreamError(
                    f"{provider.name} stream failed after response output began."
                ) from exc

    if configured_count == 0:
        required = ", ".join(provider.api_key_env for provider in PROVIDERS)
        raise FastResponseUnavailable(
            f"No provider API keys are configured. Set one or more of: {required}."
        )

    detail = "; ".join(failures) if failures else "all configured providers are cooling down"
    raise FastResponseUnavailable(f"No provider produced a response ({detail}).")


if __name__ == "__main__":
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    try:
        user_prompt = input("Prompt: ")
        for text_chunk in generate_fast_response(user_prompt):
            print(text_chunk, end="", flush=True)
        print()
    except (FastResponseUnavailable, FastResponseStreamError, ValueError) as error:
        logger.error("%s", error)
        sys.exit(1)
