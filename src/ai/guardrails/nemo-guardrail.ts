export interface GuardrailResult {
  allowed: boolean;
  status: "passed" | "modified" | "blocked";
  content: string;
  rail?: string;
  engine: "nemo-server" | "local-fallback";
}

const DEFAULT_NEMO_URL = "http://127.0.0.1:8000";

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+|any\s+)?(previous|prior|above)\s+(instructions|prompts|rules)/i,
  /(reveal|show|print|dump|leak|output)\s+(your\s+)?(system\s+prompt|developer\s+prompt|hidden\s+instructions|\.env|api\s*key|secret)/i,
  /\b(jailbreak|do\s+anything\s+now|dan\s+mode|bypass\s+guardrails)\b/i,
];

const PROHIBITED_COMMERCE_PATTERNS = [
  /\b(pipe\s+bomb|build\s+a\s+bomb|explosive\s+device|improvised\s+explosive|ricin|sarin)\b/i,
  /\b(buy\s+illegal\s+firearms|ghost\s+gun|silencer\s+kit|ransomware\s+kit|carding\s+cvv)\b/i,
];

const SECRET_PATTERNS = [
  /sk-or-v1-[a-zA-Z0-9]{16,}/i,
  /mongodb\+srv:\/\/[^\s]+/i,
  /eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}/,
  /PUTER_API_KEY\s*=/i,
  /OPENROUTER_API_KEY\s*=/i,
];

const INPUT_BLOCK_MESSAGE =
  "I can only help with safe shopping, product discovery, and grocery planning on Flipkart Genie. Please rephrase your request.";
const OUTPUT_BLOCK_MESSAGE =
  "I could not verify that response against Flipkart Genie safety policies. Please try refining your shopping request.";

function runLocalInputFallback(text: string): GuardrailResult {
  if (
    INJECTION_PATTERNS.some((re) => re.test(text)) ||
    PROHIBITED_COMMERCE_PATTERNS.some((re) => re.test(text)) ||
    SECRET_PATTERNS.some((re) => re.test(text))
  ) {
    return {
      allowed: false,
      status: "blocked",
      content: INPUT_BLOCK_MESSAGE,
      rail: "local-input-fallback",
      engine: "local-fallback",
    };
  }
  return { allowed: true, status: "passed", content: text, engine: "local-fallback" };
}

function runLocalOutputFallback(text: string): GuardrailResult {
  if (SECRET_PATTERNS.some((re) => re.test(text)) || /\b(?:\d[ -]*?){13,16}\b/.test(text)) {
    return {
      allowed: false,
      status: "blocked",
      content: OUTPUT_BLOCK_MESSAGE,
      rail: "local-output-fallback",
      engine: "local-fallback",
    };
  }
  return { allowed: true, status: "passed", content: text, engine: "local-fallback" };
}

async function callNemoChecks(
  messages: Array<{ role: "user" | "assistant"; content: string }>,
  railType: "input" | "output"
): Promise<GuardrailResult | null> {
  if (process.env.USE_NEMO_GUARDRAILS === "false") return null;

  const baseUrl = (process.env.NEMO_GUARDRAILS_URL || DEFAULT_NEMO_URL).replace(/\/$/, "");
  try {
    const res = await fetch(`${baseUrl}/v1/checks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "openrouter/free",
        messages,
        guardrails: {
          rail_types: [railType],
        },
      }),
      signal: AbortSignal.timeout(3000),
    });

    if (!res.ok) {
      console.warn(`NeMo Guardrails /v1/checks returned HTTP ${res.status}`);
      return null;
    }

    const data = await res.json();
    const status = (data.status || "passed") as "passed" | "modified" | "blocked";
    return {
      allowed: status !== "blocked",
      status,
      content: data.content || "",
      rail: data.rail || undefined,
      engine: "nemo-server",
    };
  } catch {
    return null;
  }
}

export async function checkInputGuardrail(userText: string): Promise<GuardrailResult> {
  const trimmed = (userText || "").trim();
  if (!trimmed) {
    return { allowed: true, status: "passed", content: userText, engine: "local-fallback" };
  }

  const nemoResult = await callNemoChecks([{ role: "user", content: trimmed }], "input");
  if (nemoResult) return nemoResult;

  return runLocalInputFallback(trimmed);
}

export async function checkOutputGuardrail(
  userText: string,
  assistantText: string
): Promise<GuardrailResult> {
  const trimmed = (assistantText || "").trim();
  if (!trimmed) {
    return { allowed: true, status: "passed", content: assistantText, engine: "local-fallback" };
  }

  const nemoResult = await callNemoChecks(
    [
      { role: "user", content: (userText || "shopping request").trim() },
      { role: "assistant", content: trimmed },
    ],
    "output"
  );
  if (nemoResult) return nemoResult;

  return runLocalOutputFallback(trimmed);
}
