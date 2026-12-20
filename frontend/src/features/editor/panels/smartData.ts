import type { Opt } from "./fields";

/** Node types that share the LLM-style provider/model/apiKey fields. */
export const AI_NODE_TYPES = [
  "llm",
  "embeddings",
  "classifier",
  "structured-output",
  "summarizer",
  "ai-agent",
  "image-gen",
];

export const STT_TTS_NODES = ["stt", "tts"];

export const SCRIPT_LANGUAGES = ["typescript", "python", "bash"] as const;

/** Provider → default model per AI node type. */
export const DEFAULT_MODELS: Record<string, Record<string, string>> = {
  openai: {
    llm: "gpt-4o",
    embeddings: "text-embedding-3-small",
    classifier: "gpt-4o-mini",
    "structured-output": "gpt-4o",
    summarizer: "gpt-4o-mini",
    "ai-agent": "gpt-4o",
    "image-gen": "dall-e-3",
  },
  anthropic: {
    llm: "claude-sonnet-4-20250514",
    classifier: "claude-haiku-3-5-20241022",
    "structured-output": "claude-sonnet-4-20250514",
    summarizer: "claude-haiku-3-5-20241022",
    "ai-agent": "claude-sonnet-4-20250514",
  },
  ollama: {
    llm: "llama3",
    classifier: "llama3",
    "structured-output": "llama3.1",
    summarizer: "llama3",
    "ai-agent": "llama3.1",
    embeddings: "nomic-embed-text",
  },
  stability: { "image-gen": "stable-diffusion-xl-1024-v1-0" },
};

const o = (value: string, label: string): Opt => ({ value, label });

export const MODELS_BY_PROVIDER: Record<string, Record<string, Opt[]>> = {
  openai: {
    llm: [
      o("gpt-4o", "GPT-4o"),
      o("gpt-4o-mini", "GPT-4o Mini"),
      o("gpt-4-turbo", "GPT-4 Turbo"),
      o("gpt-3.5-turbo", "GPT-3.5 Turbo"),
      o("o1", "o1"),
      o("o1-mini", "o1 Mini"),
      o("o3-mini", "o3 Mini"),
    ],
    embeddings: [
      o("text-embedding-3-small", "Embedding 3 Small"),
      o("text-embedding-3-large", "Embedding 3 Large"),
      o("text-embedding-ada-002", "Embedding Ada 002"),
    ],
    classifier: [o("gpt-4o-mini", "GPT-4o Mini"), o("gpt-4o", "GPT-4o")],
    "structured-output": [
      o("gpt-4o", "GPT-4o"),
      o("gpt-4o-mini", "GPT-4o Mini"),
    ],
    summarizer: [
      o("gpt-4o-mini", "GPT-4o Mini"),
      o("gpt-4o", "GPT-4o"),
      o("gpt-3.5-turbo", "GPT-3.5 Turbo"),
    ],
    "ai-agent": [
      o("gpt-4o", "GPT-4o"),
      o("gpt-4o-mini", "GPT-4o Mini"),
      o("gpt-4-turbo", "GPT-4 Turbo"),
    ],
    "image-gen": [o("dall-e-3", "DALL-E 3"), o("dall-e-2", "DALL-E 2")],
  },
  anthropic: {
    llm: [
      o("claude-sonnet-4-20250514", "Claude Sonnet 4"),
      o("claude-opus-4-20250514", "Claude Opus 4"),
      o("claude-haiku-3-5-20241022", "Claude Haiku 3.5"),
      o("claude-3-5-sonnet-20241022", "Claude 3.5 Sonnet"),
    ],
    classifier: [
      o("claude-haiku-3-5-20241022", "Claude Haiku 3.5"),
      o("claude-sonnet-4-20250514", "Claude Sonnet 4"),
    ],
    "structured-output": [
      o("claude-sonnet-4-20250514", "Claude Sonnet 4"),
      o("claude-haiku-3-5-20241022", "Claude Haiku 3.5"),
    ],
    summarizer: [
      o("claude-haiku-3-5-20241022", "Claude Haiku 3.5"),
      o("claude-sonnet-4-20250514", "Claude Sonnet 4"),
    ],
    "ai-agent": [
      o("claude-sonnet-4-20250514", "Claude Sonnet 4"),
      o("claude-opus-4-20250514", "Claude Opus 4"),
      o("claude-haiku-3-5-20241022", "Claude Haiku 3.5"),
    ],
    embeddings: [],
    "image-gen": [],
  },
  ollama: {
    llm: [
      o("llama3", "LLaMA 3"),
      o("llama3.1", "LLaMA 3.1"),
      o("llama3.2", "LLaMA 3.2"),
      o("mistral", "Mistral"),
      o("mixtral", "Mixtral"),
      o("codellama", "Code LLaMA"),
      o("deepseek-coder", "DeepSeek Coder"),
      o("phi3", "Phi-3"),
      o("llava", "LLaVA (Vision)"),
    ],
    classifier: [o("llama3", "LLaMA 3"), o("mistral", "Mistral")],
    "structured-output": [o("llama3.1", "LLaMA 3.1"), o("mistral", "Mistral")],
    summarizer: [o("llama3", "LLaMA 3"), o("mistral", "Mistral")],
    "ai-agent": [
      o("llama3.1", "LLaMA 3.1 (Tool Use)"),
      o("llama3.2", "LLaMA 3.2 (Tool Use)"),
      o("mistral", "Mistral"),
    ],
    embeddings: [
      o("nomic-embed-text", "Nomic Embed Text"),
      o("mxbai-embed-large", "MxBai Embed Large"),
      o("all-minilm", "All-MiniLM"),
    ],
    "image-gen": [],
  },
  stability: {
    "image-gen": [
      o("stable-diffusion-xl-1024-v1-0", "SDXL 1.0"),
      o("stable-diffusion-v1-6", "SD 1.6"),
    ],
  },
};

export const AI_PROVIDERS: Opt[] = [
  o("openai", "OpenAI"),
  o("anthropic", "Anthropic"),
  o("ollama", "Ollama (Local)"),
];

/** Anthropic has no embeddings endpoint; the server accepts openai and ollama only. */
export const EMBEDDING_PROVIDERS: Opt[] = AI_PROVIDERS.filter(
  (p) => p.value !== "anthropic",
);

export const IMAGE_PROVIDERS: Opt[] = [
  o("openai", "OpenAI (DALL-E)"),
  o("stability", "Stability AI"),
];

export const STT_PROVIDERS: Opt[] = [
  o("openai", "OpenAI (Whisper)"),
  o("deepgram", "Deepgram"),
  o("google", "Google Cloud"),
];

export const TTS_PROVIDERS: Opt[] = [
  o("openai", "OpenAI TTS"),
  o("elevenlabs", "ElevenLabs"),
  o("google", "Google Cloud"),
];

export const STT_TTS_DEFAULT_MODELS: Record<string, Record<string, string>> = {
  stt: { openai: "whisper-1", deepgram: "nova-2", google: "default" },
  tts: {
    openai: "tts-1",
    elevenlabs: "eleven_monolingual_v1",
    google: "en-US-Standard-A",
  },
};

export const STT_TTS_MODELS: Record<string, Record<string, Opt[]>> = {
  stt: {
    openai: [o("whisper-1", "Whisper 1")],
    deepgram: [o("nova-2", "Nova 2"), o("nova", "Nova"), o("base", "Base")],
    google: [
      o("default", "Default"),
      o("latest_long", "Latest Long"),
      o("latest_short", "Latest Short"),
    ],
  },
  tts: {
    openai: [o("tts-1", "TTS-1"), o("tts-1-hd", "TTS-1 HD")],
    elevenlabs: [
      o("eleven_monolingual_v1", "Monolingual v1"),
      o("eleven_multilingual_v2", "Multilingual v2"),
      o("eleven_turbo_v2", "Turbo v2"),
    ],
    google: [
      o("en-US-Standard-A", "Standard A"),
      o("en-US-Standard-B", "Standard B"),
      o("en-US-Wavenet-A", "WaveNet A"),
      o("en-US-Neural2-A", "Neural2 A"),
    ],
  },
};

export const TTS_VOICES: Record<string, Opt[]> = {
  openai: [
    o("alloy", "Alloy"),
    o("echo", "Echo"),
    o("fable", "Fable"),
    o("onyx", "Onyx"),
    o("nova", "Nova"),
    o("shimmer", "Shimmer"),
  ],
  elevenlabs: [
    o("21m00Tcm4TlvDq8ikWAM", "Rachel"),
    o("AZnzlk1XvdvUeBnXmlld", "Domi"),
    o("EXAVITQu4vr4xnSDxMaL", "Bella"),
    o("ErXwobaYiN019PkySvjV", "Antoni"),
    o("MF3mGyEYCl7XYWbV9V6O", "Elli"),
    o("TxGEqnHWrfWFTfGW9XjX", "Josh"),
  ],
  google: [
    o("en-US-Standard-A", "Female A"),
    o("en-US-Standard-B", "Male B"),
    o("en-US-Standard-C", "Female C"),
    o("en-US-Standard-D", "Male D"),
  ],
};

export const IF_ELSE_OPERATORS: Opt[] = [
  o("==", "== (equals)"),
  o("!=", "!= (not equal)"),
  o(">", "> (greater than)"),
  o("<", "< (less than)"),
  o(">=", ">= (greater or equal)"),
  o("<=", "<= (less or equal)"),
  o("contains", "contains"),
  o("not_contains", "not contains"),
  o("starts_with", "starts with"),
  o("ends_with", "ends with"),
  o("matches", "matches (regex)"),
  o("exists", "exists"),
  o("not_exists", "not exists"),
  o("is_empty", "is empty"),
  o("is_not_empty", "is not empty"),
];

export const NO_VALUE_IF_OPERATORS = new Set([
  "exists",
  "not_exists",
  "is_empty",
  "is_not_empty",
]);

export const TIMEZONES: Opt[] = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Bogota",
  "America/Sao_Paulo",
  "America/Mexico_City",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Madrid",
  "Asia/Tokyo",
  "Asia/Shanghai",
].map((z) => o(z, z));

export const WEBHOOK_AUTH_PLACEHOLDERS: Record<string, string> = {
  bearer: "Bearer token (e.g. sk-abc123...)",
  basic: "username:password",
  hmac: "HMAC-SHA256 secret key",
  "hmac-sha256-replay": "HMAC-SHA256 secret key",
};

export const SANITIZE_PATTERNS: { id: string; label: string }[] = [
  { id: "credit_card", label: "Credit Cards" },
  { id: "email", label: "Email Addresses" },
  { id: "bearer_token", label: "Bearer Tokens" },
  { id: "phone", label: "Phone Numbers" },
  { id: "ip_address", label: "IP Addresses" },
];

/** Switch rule operators with human-friendly labels. */
export const SWITCH_OPERATORS: Opt[] = [
  o("eq", "== (equals)"),
  o("neq", "!= (not equal)"),
  o("gt", "> (greater)"),
  o("lt", "< (less)"),
  o("gte", ">= (greater or equal)"),
  o("lte", "<= (less or equal)"),
  o("contains", "contains"),
  o("regex", "matches regex"),
  o("empty", "is empty"),
  o("notempty", "is not empty"),
  o("true", "is truthy"),
  o("false", "is falsy"),
];
