import { currentFreeBudget } from "./free-chat-budget";
import { Injectable, Logger, Optional } from "@nestjs/common";
import { and, desc, eq } from "drizzle-orm";
import { db } from "../db";
import {
  aiProviderKeys,
  aiRoutes,
  aiUsageEvents,
  aiUsageLogs,
} from "../db/schema";
import { AiEncryptionService } from "./ai-encryption.service";
import {
  estimateAiCostUsd,
  getAiFeatureOutputTokenLimit,
} from "./ai-cost-policy";
import {
  AiChatMessage,
  AiChatOptions,
  AiChatResult,
  AiChatStreamOptions,
  AiChatStreamResult,
  AiEmbedOptions,
  AiEmbedResult,
  AiGenerateOptions,
  AiGenerateResult,
  AiProvider,
  AiProviderAdapter,
  AiRouteConfig,
  AiToolDefinition,
} from "./ai.types";
import { DeepSeekAdapter, GeminiAdapter } from "./adapters/gemini.adapter";
import { OpenRouterAdapter } from "./adapters/openrouter.adapter";
import { OpenAiAdapter } from "./adapters/openai.adapter";
import { createHash } from "crypto";
import { TtlCache } from "../common/cache/ttl-cache";

/** An adapter proven (by resolveChatRoute) to implement generateChat. */
type ChatCapableAdapter = AiProviderAdapter &
  Required<Pick<AiProviderAdapter, "generateChat">>;

function aiNumberEnv(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function isCallerCancellation(error: unknown, signal?: AbortSignal): boolean {
  return (
    signal?.aborted === true ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function defaultEmbeddingModel(provider: string): string | null {
  if (provider === "openai") return "text-embedding-3-small";
  if (provider === "gemini") return "text-embedding-004";
  return null;
}

// Server-side output-token ceiling applied when a route doesn't set one, so a
// large prompt can't run up an unbounded (and unbudgeted) completion.
const DEFAULT_MAX_OUTPUT_TOKENS = aiNumberEnv(
  process.env.AI_DEFAULT_MAX_OUTPUT_TOKENS,
  4096,
);
// Identical-prompt response cache: only used for deterministic (very low
// temperature) JSON generations, where the same input yields the same output.
const RESPONSE_CACHE_TTL_MS = aiNumberEnv(
  process.env.AI_RESPONSE_CACHE_TTL_MS,
  300_000,
);
const RESPONSE_CACHE_MAX_TEMPERATURE = 0.1;

/**
 * Character-length token estimate for a streamed call whose provider never sent
 * a usage frame. ~4 characters per token is the standard rough figure for
 * OpenAI-dialect BPE tokenisers — good enough to keep spend visible, and always
 * paired with a `tokenUsage: "estimated"` marker on the row so it is never
 * mistaken for a provider-reported count.
 */
const CHARS_PER_TOKEN_ESTIMATE = 4;

/**
 * Metadata key that marks a log/cost row whose token counts were estimated.
 * Set by generateChatStream on `logOptions.metadata`; logUsage lifts it onto
 * `ai_usage_events.token_source` so the cost table itself carries the marker
 * (request_metadata lives only on ai_usage_logs, which finance does not query).
 */
export const ESTIMATED_TOKENS_MARKER = "estimated";

function estimateChatUsage(
  messages: AiChatMessage[],
  tools: AiToolDefinition[] | undefined,
  result: AiChatResult,
): { promptTokens: number; completionTokens: number; totalTokens: number } {
  const promptChars =
    messages.reduce((sum, message) => sum + (message.content?.length ?? 0), 0) +
    (tools?.length ? JSON.stringify(tools).length : 0);
  const completionChars =
    result.text.length +
    result.toolCalls.reduce(
      (sum, call) => sum + call.name.length + call.arguments.length,
      0,
    );
  const promptTokens = Math.ceil(promptChars / CHARS_PER_TOKEN_ESTIMATE);
  const completionTokens = Math.ceil(
    completionChars / CHARS_PER_TOKEN_ESTIMATE,
  );
  return {
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
  };
}

/**
 * Secondary provider for every chat / JSON route. DeepSeek is the primary for
 * all of them, so a DeepSeek outage would otherwise take down the coach, the
 * scraper's extraction and every JSON feature at once. OpenRouter is the only
 * other chat-capable adapter registered here (Gemini is pinned to embeddings),
 * and it is already the second candidate in both existing reroute paths.
 *
 * Admins can still override per feature via ai_routes.fallback_provider.
 */
const CHAT_FALLBACK_PROVIDER = "openrouter";

/**
 * Flattens a chat request into readable text for content sampling. Chat calls
 * log `[chat:N messages]` as their prompt, which is useless for diagnosing an
 * answer; this keeps role labels so the system prompt, history and the user's
 * actual question stay distinguishable in the sampled excerpt.
 */
function serializeChatPrompt(messages: AiChatMessage[]): string {
  return messages
    .map((message) => `${message.role}: ${message.content ?? ""}`)
    .join("\n");
}

/**
 * Default share of calls whose content is sampled into ai_usage_logs: ZERO.
 *
 * Sampling is opt-in in CODE, not merely at deploy time, because the safe state
 * must not depend on anyone remembering to set an env var. `ai_usage_logs` has
 * no purge job, the sampler fires on `cv.draft` and `docs.sop` (verbatim CV
 * text) as well as chat, and every row is joined to `user_id` — so any non-zero
 * default silently accrues personal data forever. Set AI_CONTENT_SAMPLE_RATE
 * (e.g. 0.01) temporarily while debugging a live incident, then unset it.
 */
const DEFAULT_CONTENT_SAMPLE_RATE = 0;

/** Hard cap on each sampled prompt/response excerpt. */
const CONTENT_SAMPLE_MAX_CHARS = 2000;

/**
 * Model used when failing over to OpenRouter, whose ids are namespaced
 * ("vendor/model") and therefore never match a DeepSeek-native model name.
 */
const OPENROUTER_DEFAULT_MODEL = "deepseek/deepseek-chat";

const DEFAULT_ROUTES: Record<
  string,
  Omit<AiRouteConfig, "feature" | "apiKey">
> = {
  "opportunities.image": {
    provider: "openai",
    model: "gpt-image-2.5-sunburst",
    isEnabled: true,
  },
  "chat.coach": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    temperature: 0.2,
    isEnabled: true,
  },
  // Agentic coach: multi-turn tool loop. Warmer temperature for personality;
  // token cap covers tool-call JSON plus the final reply.
  "chat.agent": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    temperature: 0.6,
    maxOutputTokens: 1024,
    isEnabled: true,
  },
  // Documents studio: SOP drafting wants some voice; edits must be surgical.
  "docs.sop": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    temperature: 0.5,
    maxOutputTokens: 2048,
    responseMimeType: "application/json",
    isEnabled: true,
  },
  "docs.edit": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    temperature: 0.2,
    maxOutputTokens: 4096,
    responseMimeType: "application/json",
    isEnabled: true,
  },
  // One-line jovial push copy for proactive coach alerts.
  "coach.pulse": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    temperature: 0.7,
    maxOutputTokens: 160,
    responseMimeType: "application/json",
    isEnabled: true,
  },
  // Post-turn distillation of durable user facts — cheap and deterministic.
  "memory.extract": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    temperature: 0.1,
    maxOutputTokens: 512,
    responseMimeType: "application/json",
    isEnabled: true,
  },
  "chat.transcribe": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    temperature: 0.2,
    isEnabled: true,
  },
  "scraper.extract": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    temperature: 0.05,
    maxOutputTokens: 4096,
    responseMimeType: "application/json",
    isEnabled: true,
  },
  "opportunities.enhance": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    responseMimeType: "application/json",
    isEnabled: true,
  },
  "opportunities.extract": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    responseMimeType: "application/json",
    isEnabled: true,
  },
  "opportunities.rerank": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    temperature: 0.2,
    responseMimeType: "application/json",
    isEnabled: true,
  },
  "opportunities.share_enrich": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    temperature: 0.2,
    responseMimeType: "application/json",
    isEnabled: true,
  },
  "cv.draft": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    temperature: 0.2,
    responseMimeType: "application/json",
    isEnabled: true,
  },
  "auto-apply.cv-import": {
    provider: "openai",
    model: "gpt-4.1-mini",
    temperature: 0,
    responseMimeType: "application/json",
    isEnabled: true,
  },
  "auto-apply.cv-tailor": {
    provider: "openai",
    model: "gpt-4.1-mini",
    temperature: 0,
    responseMimeType: "application/json",
    isEnabled: true,
  },
  "cv.tailor": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    temperature: 0.2,
    responseMimeType: "application/json",
    isEnabled: true,
  },
  "roadmaps.questions": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    temperature: 0.3,
    responseMimeType: "application/json",
    isEnabled: true,
  },
  "roadmaps.intent_tags": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    temperature: 0.2,
    responseMimeType: "application/json",
    isEnabled: true,
  },
  "roadmaps.match": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    temperature: 0.2,
    responseMimeType: "application/json",
    isEnabled: true,
  },
  "roadmaps.opportunity_plan": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    temperature: 0.4,
    responseMimeType: "application/json",
    isEnabled: true,
  },
  "quiz.generate": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    responseMimeType: "application/json",
    isEnabled: true,
  },
  "copilot.kit": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    temperature: 0.3,
    responseMimeType: "application/json",
    isEnabled: true,
  },
  "copilot.outline": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    temperature: 0.4,
    responseMimeType: "application/json",
    isEnabled: true,
  },
  "copilot.feedback": {
    provider: "deepseek",
    fallbackProvider: CHAT_FALLBACK_PROVIDER,
    model: "deepseek-chat",
    temperature: 0.3,
    responseMimeType: "application/json",
    isEnabled: true,
  },
  // Embeddings power semantic recommendation retrieval. Prefer Gemini, then
  // fall back to OpenAI's compatible 768-dimensional embedding model when the
  // Gemini key or endpoint is unavailable.
  "embeddings.opportunity": {
    provider: "gemini",
    model: "text-embedding-004",
    fallbackProvider: "openai",
    fallbackModel: "text-embedding-3-small",
    isEnabled: true,
  },
  "embeddings.profile": {
    provider: "gemini",
    model: "text-embedding-004",
    fallbackProvider: "openai",
    fallbackModel: "text-embedding-3-small",
    isEnabled: true,
  },
  "embeddings.query": {
    provider: "gemini",
    model: "text-embedding-004",
    fallbackProvider: "openai",
    fallbackModel: "text-embedding-3-small",
    isEnabled: true,
  },
};

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private readonly adapters = new Map<AiProvider, AiProviderAdapter>();
  private readonly responseCache = new TtlCache<AiGenerateResult>(
    RESPONSE_CACHE_TTL_MS,
    200,
  );

  constructor(
    private readonly encryption: AiEncryptionService,
    deepseek: DeepSeekAdapter,
    gemini: GeminiAdapter,
    openRouter: OpenRouterAdapter,
    @Optional() openAi?: OpenAiAdapter,
  ) {
    this.adapters.set(deepseek.provider, deepseek);
    this.adapters.set(gemini.provider, gemini);
    this.adapters.set(openRouter.provider, openRouter);
    if (openAi) this.adapters.set(openAi.provider, openAi);
  }

  async generateText(options: AiGenerateOptions): Promise<AiGenerateResult> {
    const startedAt = Date.now();
    const route = await this.resolveRoute(options);
    const adapter = this.adapters.get(route.provider);

    if (!route.isEnabled) {
      throw new Error(`AI feature ${options.feature} is disabled`);
    }

    if (!adapter) {
      throw new Error(`AI provider ${route.provider} is not supported yet`);
    }

    // Identical-prompt cache for deterministic JSON routes (see cacheKeyFor).
    const cacheKey = this.responseCacheKey(route, options);
    if (cacheKey) {
      const cached = this.responseCache.get(cacheKey);
      if (cached) return cached;
    }

    try {
      const result = await adapter.generateText(route, options);
      // Fire-and-forget: don't block the response on the usage-log write
      // (logUsage swallows its own errors).
      void this.logUsage(options, route, result, Date.now() - startedAt);
      if (cacheKey) this.responseCache.set(cacheKey, result);
      return result;
    } catch (error) {
      void this.logUsage(options, route, null, Date.now() - startedAt, error);

      if (currentFreeBudget() || isCallerCancellation(error, options.signal))
        throw error;

      // Keep trying configured providers in order. A stale key on the first
      // fallback must not hide another adapter with a healthy credential.
      const fallbackRoutes = await this.resolveFallbackRoutes(route);
      for (const fallbackRoute of fallbackRoutes) {
        const fallbackAdapter = this.adapters.get(fallbackRoute.provider);
        if (fallbackAdapter) {
          this.logger.warn(
            `AI feature ${options.feature} failed on ${route.provider}; failing over to ${fallbackRoute.provider}`,
          );
          const fallbackStartedAt = Date.now();
          try {
            const result = await fallbackAdapter.generateText(
              fallbackRoute,
              options,
            );
            void this.logUsage(
              options,
              fallbackRoute,
              result,
              Date.now() - fallbackStartedAt,
            );
            if (cacheKey) this.responseCache.set(cacheKey, result);
            return result;
          } catch (fallbackError) {
            void this.logUsage(
              options,
              fallbackRoute,
              null,
              Date.now() - fallbackStartedAt,
              fallbackError,
            );
          }
        }
      }

      throw error;
    }
  }

  async generateImage(options: {
    feature: AiGenerateOptions["feature"];
    prompt: string;
    userId?: string | null;
    signal?: AbortSignal;
    metadata?: Record<string, unknown>;
  }): Promise<{
    data: Buffer;
    mimeType: string;
    provider: "openai";
    model: string;
  }> {
    const startedAt = Date.now();
    const routeOptions: AiGenerateOptions = {
      feature: options.feature,
      prompt: options.prompt,
      userId: options.userId,
      signal: options.signal,
      metadata: options.metadata,
    };
    const configuredRoute = await this.resolveRoute(routeOptions);
    if (!configuredRoute.isEnabled) {
      throw new Error(`AI feature ${options.feature} is disabled`);
    }

    // Image generation is pinned to OpenAI even if an older ai_routes row
    // still points this feature at Gemini. Resolve the OpenAI key separately
    // so the feature consistently uses the configured OpenAI project.
    let openAiApiKey =
      configuredRoute.provider === "openai" ? configuredRoute.apiKey : null;
    if (!openAiApiKey) {
      try {
        openAiApiKey = await this.getLatestKey("openai");
      } catch {
        openAiApiKey = null;
      }
    }
    openAiApiKey ||= this.getEnvKey("openai");
    if (!openAiApiKey) throw new Error("OpenAI API key is not configured");

    const route: AiRouteConfig = {
      ...configuredRoute,
      provider: "openai",
      model:
        configuredRoute.provider === "openai" &&
        /^gpt-image-/i.test(configuredRoute.model)
          ? configuredRoute.model
          : "gpt-image-2.5-sunburst",
      apiKey: openAiApiKey,
    };
    const adapter = this.adapters.get("openai") as OpenAiAdapter | undefined;
    if (!adapter) throw new Error("OpenAI image generation is unavailable");

    try {
      const result = await adapter.generateImage(route, {
        prompt: options.prompt,
        signal: options.signal,
      });
      void this.logUsage(
        routeOptions,
        route,
        { text: "", provider: "openai", model: result.model },
        Date.now() - startedAt,
      );
      return { ...result, provider: "openai" };
    } catch (error) {
      void this.logUsage(
        routeOptions,
        route,
        null,
        Date.now() - startedAt,
        error,
      );
      throw error;
    }
  }

  /**
   * Multi-turn chat with tool calling. Routes like generateText, but hops to
   * a chat-capable adapter when the routed provider lacks generateChat, and
   * never response-caches (conversations are not deterministic).
   */
  /**
   * Resolves the route + adapter for a chat feature, hopping to a chat-capable
   * provider when the routed one can't run a tool-calling conversation.
   * Shared by generateChat and generateChatStream so both see the same route,
   * decrypted key and usage attribution.
   */
  private async resolveChatRoute(
    feature: AiChatOptions["feature"],
  ): Promise<{ route: AiRouteConfig; adapter: ChatCapableAdapter }> {
    let route = await this.resolveRoute({ feature, prompt: "" });

    if (!route.isEnabled) {
      throw new Error(`AI feature ${feature} is disabled`);
    }

    let adapter = this.adapters.get(route.provider);
    if (!adapter?.generateChat) {
      // Same defensive hop as key-less rerouting: prefer any provider whose
      // adapter can actually run a tool-calling conversation.
      for (const candidate of ["deepseek", "openrouter"] as const) {
        const candidateAdapter = this.adapters.get(candidate);
        const candidateKey = this.getEnvKey(candidate);
        if (candidateAdapter?.generateChat && candidateKey) {
          route = {
            ...route,
            provider: candidate,
            model: this.getDefaultModel(candidate) || "deepseek-chat",
            apiKey: candidateKey,
          };
          adapter = candidateAdapter;
          break;
        }
      }
    }
    if (!adapter?.generateChat) {
      throw new Error(`No chat-capable AI provider available for ${feature}`);
    }

    return { route, adapter: adapter as ChatCapableAdapter };
  }

  async generateChat(options: AiChatOptions): Promise<AiChatResult> {
    const startedAt = Date.now();
    const { route, adapter } = await this.resolveChatRoute(options.feature);

    const logOptions: AiGenerateOptions = {
      feature: options.feature,
      userId: options.userId,
      prompt: `[chat:${options.messages.length} messages, ${options.tools?.length ?? 0} tools]`,
      metadata: options.metadata,
    };
    // The prompt above is a placeholder summary, so hand the real conversation
    // to the sampler separately — lazily: the thunk only runs if this call is
    // actually sampled, which is never unless AI_CONTENT_SAMPLE_RATE is set.
    const conversation = () => serializeChatPrompt(options.messages);

    try {
      const result = await adapter.generateChat(route, options);
      void this.logUsage(
        logOptions,
        route,
        {
          text: result.text,
          provider: result.provider,
          model: result.model,
          usage: result.usage,
        },
        Date.now() - startedAt,
        undefined,
        { prompt: conversation, response: result.text },
      );
      return result;
    } catch (error) {
      void this.logUsage(
        logOptions,
        route,
        null,
        Date.now() - startedAt,
        error,
        { prompt: conversation },
      );

      if (currentFreeBudget() || isCallerCancellation(error, options.signal))
        throw error;

      const fallbackRoute = await this.resolveFallbackRoute(route);
      const fallbackAdapter = fallbackRoute
        ? this.adapters.get(fallbackRoute.provider)
        : undefined;
      if (fallbackRoute && fallbackAdapter?.generateChat) {
        this.logger.warn(
          `AI chat feature ${options.feature} failed on ${route.provider}; failing over to ${fallbackRoute.provider}`,
        );
        const fallbackStartedAt = Date.now();
        try {
          const result = await fallbackAdapter.generateChat(
            fallbackRoute,
            options,
          );
          void this.logUsage(
            logOptions,
            fallbackRoute,
            {
              text: result.text,
              provider: result.provider,
              model: result.model,
              usage: result.usage,
            },
            Date.now() - fallbackStartedAt,
            undefined,
            { prompt: conversation, response: result.text },
          );
          return result;
        } catch (fallbackError) {
          void this.logUsage(
            logOptions,
            fallbackRoute,
            null,
            Date.now() - fallbackStartedAt,
            fallbackError,
          );
        }
      }

      throw error;
    }
  }

  /**
   * Token-streaming variant of generateChat, used only for the final (tool-
   * free) round of an agent turn so the user sees prose while it is produced.
   *
   * Contract:
   * - Deltas reach `options.onToken` as they arrive; the resolved result still
   *   carries the COMPLETE text, so non-streaming callers are unaffected.
   * - If the stream never delivers a token (adapter can't stream, HTTP error,
   *   empty stream) this transparently falls back to the buffered generateChat
   *   for the same round — no text has been shown, so nothing is duplicated.
   * - Once a token HAS been delivered there is no retry and no failover: the
   *   partial answer is returned with `truncated: true` rather than replayed.
   * - Streamed responses are logged to ai_usage_logs / ai_usage_events like any
   *   other call, using the token counts from the stream's final usage frame.
   */
  async generateChatStream(
    options: AiChatStreamOptions,
  ): Promise<AiChatStreamResult> {
    const startedAt = Date.now();
    const { route, adapter } = await this.resolveChatRoute(options.feature);

    if (!adapter.generateChatStream) {
      return this.generateChat(options);
    }

    let delivered = false;
    const streamOptions: AiChatStreamOptions = {
      ...options,
      onToken: (delta) => {
        delivered = true;
        options.onToken(delta);
      },
    };

    const logOptions: AiGenerateOptions = {
      feature: options.feature,
      userId: options.userId,
      prompt: `[chat-stream:${options.messages.length} messages, ${options.tools?.length ?? 0} tools]`,
      metadata: options.metadata,
    };

    try {
      const result = await adapter.generateChatStream(route, streamOptions);
      // A provider that drops the final usage frame (the OpenRouter risk, since
      // stream_options is sent unconditionally) would otherwise log null tokens
      // and $0.00000000 for the largest-context call of the turn. Estimate from
      // character length instead, and mark the row so an estimate can never be
      // mistaken for a provider-reported figure.
      const reported = this.hasTokenCounts(result.usage);
      void this.logUsage(
        reported
          ? logOptions
          : {
              ...logOptions,
              metadata: {
                ...logOptions.metadata,
                tokenUsage: ESTIMATED_TOKENS_MARKER,
              },
            },
        route,
        {
          text: result.text,
          provider: result.provider,
          model: result.model,
          usage: reported
            ? result.usage
            : estimateChatUsage(options.messages, options.tools, result),
        },
        Date.now() - startedAt,
        result.truncated ? new Error("stream truncated") : undefined,
        {
          prompt: () => serializeChatPrompt(options.messages),
          response: result.text,
        },
      );
      return result;
    } catch (error) {
      void this.logUsage(
        logOptions,
        route,
        null,
        Date.now() - startedAt,
        error,
        { prompt: () => serializeChatPrompt(options.messages) },
      );

      if (currentFreeBudget() || isCallerCancellation(error, options.signal))
        throw error;

      if (delivered) {
        // Tokens are already on the wire — re-running the round would show the
        // user a second, different answer. Surface the failure instead.
        throw error;
      }

      this.logger.warn(
        `AI chat stream for ${options.feature} failed to establish on ${route.provider}; using the buffered call: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return this.generateChat(options);
    }
  }

  /**
   * Generates embeddings for one or many texts via the routed provider.
   *
   * Graceful-degradation contract: returns `null` — never throws — when the
   * route is disabled, the provider has no embeddings support (e.g. DeepSeek),
   * the API key is missing, or the request fails. Callers must treat `null`
   * as "semantic signal unavailable" and fall back to heuristics.
   */
  async embed(options: AiEmbedOptions): Promise<AiEmbedResult | null> {
    let route: AiRouteConfig;
    try {
      route = await this.resolveRoute({ feature: options.feature, prompt: "" });
    } catch (error) {
      this.logger.warn(
        `Embedding route resolution failed for ${options.feature}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return null;
    }

    // resolveRoute's generic model fallback prefers the provider default chat
    // model (e.g. gemini-2.0-flash); embeddings need an embedding model. Only
    // honor the resolved model when it plausibly is one; otherwise pin the
    // feature's default. Admins can still override via ai_routes with a real
    // embedding model.
    if (!route.isEnabled) {
      this.logger.warn(`Embedding feature ${options.feature} is disabled`);
      return null;
    }

    const logOptions: AiGenerateOptions = {
      feature: options.feature,
      prompt: "",
      metadata: options.metadata,
    };

    const routes = [route, ...(await this.resolveFallbackRoutes(route))];
    for (const candidate of routes) {
      const model = /embedding/i.test(candidate.model)
        ? candidate.model
        : defaultEmbeddingModel(candidate.provider);
      if (!model) continue;
      const candidateRoute = { ...candidate, model };
      const adapter = this.adapters.get(candidateRoute.provider);
      if (!adapter?.generateEmbedding) {
        continue;
      }
      if (!candidateRoute.apiKey) {
        this.logger.warn(
          `No API key for embeddings provider ${candidateRoute.provider} (feature ${options.feature})`,
        );
        continue;
      }

      const startedAt = Date.now();
      try {
        const result = await adapter.generateEmbedding(candidateRoute, {
          dimensions: 768,
          ...options,
        });
        const expectedCount = Array.isArray(options.input)
          ? options.input.length
          : 1;
        if (
          result.embeddings.length !== expectedCount ||
          result.embeddings.some(
            (embedding) =>
              embedding.length !== 768 ||
              embedding.some((value) => !Number.isFinite(value)),
          )
        ) {
          throw new Error(
            `Embedding provider returned vectors incompatible with the 768-dimensional index`,
          );
        }
        void this.logUsage(
          logOptions,
          candidateRoute,
          {
            text: "",
            provider: result.provider,
            model: result.model,
            usage: { totalTokens: result.usage?.totalTokens },
          },
          Date.now() - startedAt,
        );
        if (candidateRoute.provider !== route.provider) {
          this.logger.warn(
            `AI feature ${options.feature} failed or lacked credentials on ${route.provider}; using ${candidateRoute.provider} embeddings`,
          );
        }
        return result;
      } catch (error) {
        void this.logUsage(
          logOptions,
          candidateRoute,
          null,
          Date.now() - startedAt,
          error,
        );
        if (currentFreeBudget() || isCallerCancellation(error, options.signal))
          throw error;
        this.logger.warn(
          `Embedding request failed for ${options.feature} on ${candidateRoute.provider}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    this.logger.warn(
      `No available embeddings provider for ${options.feature} — semantic scoring degraded`,
    );
    return null;
  }

  // Returns a cache key only for deterministic generations — very low
  // temperature AND JSON output — where an identical prompt reliably yields an
  // identical result. Creative/chat routes (higher temperature, prose) are
  // never cached. The key covers everything that can change the output.
  private responseCacheKey(
    route: AiRouteConfig,
    options: AiGenerateOptions,
  ): string | null {
    if (options.sensitiveContent) return null;
    const temperature =
      typeof options.temperature === "number"
        ? options.temperature
        : (route.temperature ?? null);
    const isJson =
      route.responseMimeType === "application/json" ||
      options.responseMimeType === "application/json";

    if (!isJson || temperature === null) return null;
    if (temperature > RESPONSE_CACHE_MAX_TEMPERATURE) return null;

    const material = JSON.stringify({
      feature: options.feature,
      provider: route.provider,
      model: route.model,
      systemPrompt: route.systemPrompt ?? options.systemInstruction ?? null,
      temperature,
      maxOutputTokens: route.maxOutputTokens ?? null,
      responseMimeType: route.responseMimeType ?? options.responseMimeType,
      prompt: options.prompt,
    });
    return createHash("sha256").update(material).digest("hex");
  }

  async generateJson<T = unknown>(
    options: AiGenerateOptions,
  ): Promise<T | null> {
    const result = await this.generateText({
      ...options,
      responseMimeType: options.responseMimeType || "application/json",
    });

    if (!result.text) return null;
    return JSON.parse(this.normalizeJson(result.text)) as T;
  }

  async listConfig() {
    const [routes, keys] = await Promise.all([
      db.select().from(aiRoutes).orderBy(aiRoutes.feature).execute(),
      db
        .select({
          id: aiProviderKeys.id,
          provider: aiProviderKeys.provider,
          label: aiProviderKeys.label,
          keyPreview: aiProviderKeys.keyPreview,
          isActive: aiProviderKeys.isActive,
          createdAt: aiProviderKeys.createdAt,
          updatedAt: aiProviderKeys.updatedAt,
        })
        .from(aiProviderKeys)
        .orderBy(desc(aiProviderKeys.createdAt))
        .execute(),
    ]);

    return { routes, providerKeys: keys, defaults: DEFAULT_ROUTES };
  }

  async saveProviderKey(input: {
    provider: string;
    label: string;
    apiKey: string;
    createdBy?: string | null;
  }) {
    const encryptedKey = this.encryption.encrypt(input.apiKey.trim());
    const [saved] = await db
      .insert(aiProviderKeys)
      .values({
        provider: input.provider.trim().toLowerCase(),
        label: input.label.trim(),
        encryptedKey,
        keyPreview: this.encryption.preview(input.apiKey),
        createdBy: input.createdBy || null,
        isActive: true,
      })
      .returning({
        id: aiProviderKeys.id,
        provider: aiProviderKeys.provider,
        label: aiProviderKeys.label,
        keyPreview: aiProviderKeys.keyPreview,
        isActive: aiProviderKeys.isActive,
      })
      .execute();

    return saved;
  }

  async upsertRoute(input: {
    feature: string;
    provider: string;
    model: string;
    providerKeyId?: string | null;
    systemPrompt?: string | null;
    temperature?: number | null;
    maxOutputTokens?: number | null;
    responseMimeType?: string | null;
    fallbackProvider?: string | null;
    fallbackModel?: string | null;
    isEnabled?: boolean;
    metadata?: Record<string, unknown>;
    updatedBy?: string | null;
  }) {
    const temperature = this.toStoredTemperature(input.temperature);
    const values = {
      feature: input.feature.trim(),
      provider: input.provider.trim().toLowerCase(),
      model: input.model.trim(),
      providerKeyId: input.providerKeyId || null,
      systemPrompt: input.systemPrompt || null,
      temperature,
      maxOutputTokens: input.maxOutputTokens || null,
      responseMimeType: input.responseMimeType || null,
      fallbackProvider: input.fallbackProvider || null,
      fallbackModel: input.fallbackModel || null,
      isEnabled: input.isEnabled ?? true,
      metadata: input.metadata || {},
      updatedBy: input.updatedBy || null,
      updatedAt: new Date(),
    };

    const [saved] = await db
      .insert(aiRoutes)
      .values(values)
      .onConflictDoUpdate({
        target: aiRoutes.feature,
        set: values,
      })
      .returning()
      .execute();

    return saved;
  }

  private async resolveRoute(
    options: AiGenerateOptions,
  ): Promise<AiRouteConfig> {
    // The ai_routes table is an admin override, not a dependency: when the
    // control-plane DB is unreachable, fall back to the built-in defaults and
    // env API keys instead of failing every AI feature.
    let storedRoute: typeof aiRoutes.$inferSelect | undefined;
    try {
      [storedRoute] = await db
        .select()
        .from(aiRoutes)
        .where(eq(aiRoutes.feature, options.feature))
        .limit(1)
        .execute();
    } catch (error) {
      this.logger.warn(
        `ai_routes lookup failed for "${options.feature}" — using env defaults: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
    }

    const fallback = DEFAULT_ROUTES[options.feature] || {
      provider: "deepseek",
      fallbackProvider: CHAT_FALLBACK_PROVIDER,
      model: "deepseek-chat",
      isEnabled: true,
    };

    let provider = this.normalizeProvider(
      storedRoute?.provider || fallback.provider,
    );
    let providerKey: string | null = null;
    try {
      providerKey = storedRoute?.providerKeyId
        ? await this.getKeyById(storedRoute.providerKeyId)
        : await this.getLatestKey(provider);
    } catch {
      // Stored keys unavailable — getEnvKey below still supplies the key.
      providerKey = null;
    }

    let model =
      storedRoute?.model || this.getDefaultModel(provider) || fallback.model;
    let apiKey = providerKey || this.getEnvKey(provider);

    // Defensive rerouting for chat/JSON features (not embeddings): an admin
    // override in ai_routes can point a feature at a provider whose key isn't
    // configured (e.g. gemini). Rather than fail every call with "API key is
    // not configured", switch to any chat provider that does have a key so the
    // feature keeps working. Embeddings keep their pinned provider (only Gemini
    // supports them here) and degrade to null elsewhere.
    if (!apiKey && !options.feature.startsWith("embeddings.")) {
      for (const candidate of ["deepseek", "openrouter", "gemini"] as const) {
        if (candidate === provider) continue;
        const candidateKey = this.getEnvKey(candidate);
        if (candidateKey) {
          this.logger.warn(
            `No API key for ${provider} (feature ${options.feature}); rerouting to ${candidate}`,
          );
          provider = candidate;
          apiKey = candidateKey;
          model = this.getDefaultModel(candidate) || model;
          break;
        }
      }
    }

    const configuredMaxOutputTokens =
      options.maxOutputTokens ||
      storedRoute?.maxOutputTokens ||
      fallback.maxOutputTokens ||
      DEFAULT_MAX_OUTPUT_TOKENS;
    const featureOutputTokenLimit = getAiFeatureOutputTokenLimit(
      options.feature,
    );

    return {
      feature: options.feature,
      provider,
      model,
      apiKey,
      systemPrompt:
        options.systemInstructionMode === "replace"
          ? options.systemInstruction || null
          : storedRoute?.systemPrompt ||
            fallback.systemPrompt ||
            options.systemInstruction ||
            null,
      temperature:
        typeof options.temperature === "number"
          ? options.temperature
          : (this.fromStoredTemperature(storedRoute?.temperature) ??
            fallback.temperature ??
            null),
      maxOutputTokens:
        featureOutputTokenLimit === null
          ? Math.min(
              configuredMaxOutputTokens,
              currentFreeBudget() ? 384 : Infinity,
            )
          : Math.min(
              configuredMaxOutputTokens,
              featureOutputTokenLimit,
              currentFreeBudget() ? 384 : Infinity,
            ),
      responseMimeType:
        options.responseMimeType ||
        storedRoute?.responseMimeType ||
        fallback.responseMimeType ||
        null,
      // The stored row is an override, not the only source: without the
      // DEFAULT_ROUTES fallback below, a feature with no ai_routes row (or a
      // row an admin never gave a fallback) would have no failover at all.
      fallbackProvider: (() => {
        const configured =
          storedRoute?.fallbackProvider || fallback.fallbackProvider;
        if (!configured) return null;
        const normalized = this.normalizeProvider(configured);
        // A default fallback must never point back at the provider actually
        // in use (e.g. an admin already routed this feature to OpenRouter).
        return normalized && normalized !== provider ? normalized : null;
      })(),
      fallbackModel:
        storedRoute?.fallbackModel || fallback.fallbackModel || null,
      isEnabled: storedRoute?.isEnabled ?? fallback.isEnabled,
    };
  }

  /**
   * Builds a route for the configured fallback provider, or null when there is
   * no usable fallback (none configured, same provider, or no API key). Used to
   * survive a single provider outage without taking down every AI feature.
   */
  private async resolveFallbackRoute(
    primary: AiRouteConfig,
  ): Promise<AiRouteConfig | null> {
    return (await this.resolveFallbackRoutes(primary))[0] ?? null;
  }

  private async resolveFallbackRoutes(
    primary: AiRouteConfig,
  ): Promise<AiRouteConfig[]> {
    const candidates = [
      primary.fallbackProvider,
      "openrouter",
      "openai",
      "deepseek",
      "gemini",
    ];
    const providers = Array.from(
      new Set(
        candidates
          .filter((candidate): candidate is string => Boolean(candidate))
          .map((candidate) => this.normalizeProvider(candidate)),
      ),
    );
    const routes: AiRouteConfig[] = [];

    for (const provider of providers) {
      if (!provider || provider === primary.provider) continue;
      if (!this.adapters.has(provider)) continue;

      let storedKey: string | null = null;
      try {
        storedKey = await this.getLatestKey(provider);
      } catch {
        storedKey = null;
      }
      const apiKey = storedKey || this.getEnvKey(provider);
      if (!apiKey) continue;

      routes.push({
        ...primary,
        provider,
        model:
          provider === this.normalizeProvider(primary.fallbackProvider || "")
            ? primary.fallbackModel ||
              this.getDefaultModel(provider) ||
              primary.model
            : this.getDefaultModel(provider) || primary.model,
        apiKey,
        fallbackProvider: null,
        fallbackModel: null,
      });
    }

    return routes;
  }

  private async getKeyById(id: string) {
    const [key] = await db
      .select()
      .from(aiProviderKeys)
      .where(and(eq(aiProviderKeys.id, id), eq(aiProviderKeys.isActive, true)))
      .limit(1)
      .execute();

    return key ? this.encryption.decrypt(key.encryptedKey) : null;
  }

  private async getLatestKey(provider: string) {
    const normalizedProvider = this.normalizeProvider(provider);

    const [key] = await db
      .select()
      .from(aiProviderKeys)
      .where(
        and(
          eq(aiProviderKeys.provider, normalizedProvider),
          eq(aiProviderKeys.isActive, true),
        ),
      )
      .orderBy(desc(aiProviderKeys.createdAt))
      .limit(1)
      .execute();

    if (key) {
      return this.encryption.decrypt(key.encryptedKey);
    }

    return null;
  }

  private getEnvKey(provider: string) {
    const normalizedProvider = this.normalizeProvider(provider);

    if (normalizedProvider === "openrouter")
      return process.env.OPENROUTER_API_KEY || null;
    if (normalizedProvider === "deepseek")
      return process.env.DEEPSEEK_API_KEY || null;
    if (normalizedProvider === "gemini")
      return process.env.GEMINI_API_KEY || null;
    if (normalizedProvider === "openai")
      return process.env.OPENAI_API_KEY || null;
    if (normalizedProvider === "groq") return process.env.GROQ_API_KEY || null;
    return null;
  }

  private getDefaultModel(provider: string) {
    const normalizedProvider = this.normalizeProvider(provider);

    if (normalizedProvider === "deepseek") return "deepseek-chat";
    if (normalizedProvider === "gemini") return "gemini-2.0-flash";
    // OpenRouter ids are namespaced; without this the failover (and the
    // key-missing reroute) would send a DeepSeek-native model name it rejects.
    if (normalizedProvider === "openrouter")
      return process.env.OPENROUTER_MODEL || OPENROUTER_DEFAULT_MODEL;
    if (normalizedProvider === "openai")
      return process.env.OPENAI_MODEL || "gpt-4.1-mini";
    return null;
  }

  private normalizeProvider(provider: string) {
    return (provider || "").toLowerCase();
  }

  private toStoredTemperature(value: number | null | undefined) {
    if (typeof value !== "number") return 20;
    return Math.round(Math.max(0, Math.min(2, value)) * 100);
  }

  private fromStoredTemperature(value: number | null | undefined) {
    if (typeof value !== "number") return null;
    return value / 100;
  }

  private normalizeJson(text: string) {
    return text
      .trim()
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/```\s*$/i, "")
      .trim();
  }

  // Attribute usage to the end user: explicit option first, then the userId
  // most feature services already put in metadata.
  private usageUserId(options: AiGenerateOptions): string | null {
    const fromMeta = options.metadata?.userId ?? options.metadata?.user_id;
    const value = options.userId ?? fromMeta;
    return typeof value === "string" && value ? value.slice(0, 128) : null;
  }

  /** True when the provider actually reported at least one token count. */
  private hasTokenCounts(usage: AiChatResult["usage"]): boolean {
    return (
      typeof usage?.promptTokens === "number" ||
      typeof usage?.completionTokens === "number" ||
      typeof usage?.totalTokens === "number"
    );
  }

  /**
   * Fraction of calls whose prompt and response are persisted for debugging.
   * Prompts contain user personal data, so this defaults to 0 (off) and must
   * stay a small percentage when switched on via AI_CONTENT_SAMPLE_RATE.
   */
  private contentSampleRate(): number {
    const raw = process.env.AI_CONTENT_SAMPLE_RATE;
    if (raw === undefined || raw === "") return DEFAULT_CONTENT_SAMPLE_RATE;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_CONTENT_SAMPLE_RATE;
    return Math.max(0, Math.min(1, parsed));
  }

  /**
   * Token counts alone cannot answer "why did the AI say that". A small,
   * hard-truncated sample of the real prompt/response lands in the existing
   * jsonb ai_usage_logs.requestMetadata (no new table, no new retention story)
   * alongside the turn id, so one bad answer can be reconstructed end to end.
   */
  /**
   * The sample decision, taken BEFORE any content is materialised. Chat calls
   * would otherwise concatenate the whole conversation into a string on every
   * single request only to discard it — 100% of the time now that sampling
   * defaults off.
   */
  private shouldSampleContent(): boolean {
    const rate = this.contentSampleRate();
    return rate > 0 && Math.random() < rate;
  }

  private sampledContent(
    prompt: string,
    response: string | null,
  ): Record<string, unknown> {
    const truncated =
      prompt.length > CONTENT_SAMPLE_MAX_CHARS ||
      (response?.length ?? 0) > CONTENT_SAMPLE_MAX_CHARS;
    return {
      sampledContent: {
        prompt: prompt.slice(0, CONTENT_SAMPLE_MAX_CHARS),
        response: (response ?? "").slice(0, CONTENT_SAMPLE_MAX_CHARS),
        ...(truncated ? { truncated: true } : {}),
      },
    };
  }

  private async logUsage(
    options: AiGenerateOptions,
    route: AiRouteConfig,
    result: AiGenerateResult | null,
    latencyMs: number,
    error?: unknown,
    /**
     * Real content for sampling, when `options.prompt`/`result.text` are not
     * it — chat calls log a `[chat:N messages]` placeholder as their prompt.
     * `prompt` may be a thunk: it is only invoked once this call has already
     * been picked for sampling, so the common (unsampled) path never pays to
     * serialize a whole conversation.
     */
    content?: { prompt?: string | (() => string); response?: string | null },
  ) {
    const errorMessage =
      error instanceof Error
        ? options.sensitiveContent
          ? "Provider request failed"
          : error.message.slice(0, 1000)
        : null;
    const sample =
      !options.sensitiveContent && this.shouldSampleContent()
        ? this.sampledContent(
            (typeof content?.prompt === "function"
              ? content.prompt()
              : content?.prompt) ??
              options.prompt ??
              "",
            content?.response ?? result?.text ?? null,
          )
        : null;
    try {
      await db.insert(aiUsageLogs).values({
        feature: options.feature,
        userId: this.usageUserId(options),
        provider: route.provider,
        model: route.model,
        status: error ? "error" : "success",
        latencyMs,
        promptTokens: result?.usage?.promptTokens ?? null,
        completionTokens: result?.usage?.completionTokens ?? null,
        totalTokens: result?.usage?.totalTokens ?? null,
        errorMessage,
        requestMetadata: { ...(options.metadata || {}), ...(sample || {}) },
      });
    } catch (logError) {
      this.logger.warn(
        `Failed to write AI usage log: ${logError instanceof Error ? logError.message : String(logError)}`,
      );
    }

    // Cost-tracking event (ai_usage_events). Separately guarded so a missing
    // table (migration not applied yet) never affects the legacy log above —
    // and neither write can ever fail the AI call itself.
    try {
      const promptTokens = result?.usage?.promptTokens ?? null;
      const completionTokens = result?.usage?.completionTokens ?? null;
      const totalTokens = result?.usage?.totalTokens ?? null;
      // Chosen over encoding the marker in `route` (e.g. "chat.agent:estimated"):
      // `route` is indexed and grouped on by every spend query, so mutating it
      // would silently split per-route aggregates and under-report the real
      // route. A nullable column is invisible to existing queries once it
      // exists — but the migration adding `token_source` is a HARD DEPLOY
      // PREREQUISITE, not an optional companion. Drizzle's insert builder
      // derives its column list from the `aiUsageEvents` schema, not from the
      // values object passed here: every insert names every schema column
      // (`sql\`default\`` fills the ones absent from `.values()`), so on an
      // un-migrated database *every* insert into `ai_usage_events` — not just
      // estimated ones — fails with `42703 column "token_source" does not
      // exist`. That failure is swallowed by the catch below (a warn only),
      // so it is silent total data loss for the table's whole window, not a
      // partial degradation. Apply the migration before deploying this code.
      const estimated =
        options.metadata?.tokenUsage === ESTIMATED_TOKENS_MARKER;
      const estimatedCostUsd = estimateAiCostUsd({
        provider: route.provider,
        model: route.model,
        promptTokens,
        completionTokens,
        totalTokens,
      });
      await db.insert(aiUsageEvents).values({
        userId: this.usageUserId(options),
        provider: route.provider,
        model: route.model,
        route: options.feature,
        ...(estimated ? { tokenSource: ESTIMATED_TOKENS_MARKER } : {}),
        promptTokens,
        completionTokens,
        totalTokens,
        estimatedCostUsd:
          estimatedCostUsd === null ? null : estimatedCostUsd.toFixed(8),
        latencyMs,
        success: !error,
        error: errorMessage,
      });
    } catch (eventError) {
      this.logger.warn(
        `Failed to write AI usage event: ${eventError instanceof Error ? eventError.message : String(eventError)}`,
      );
    }
  }
}
