import { agentForecast, agentInstructions, type AgentAsker } from "@diskari/core";

const schema = {
  type: "object",
  additionalProperties: false,
  required: ["probabilityYes", "conviction", "rationale"],
  properties: {
    probabilityYes: { type: "integer" },
    conviction: { type: "integer" },
    rationale: { type: "string" },
  },
} as const;

function outputText(body: unknown) {
  if (!body || typeof body !== "object") return "";
  const record = body as { output_text?: unknown; output?: unknown };
  if (typeof record.output_text === "string" && record.output_text.trim()) return record.output_text;
  if (!Array.isArray(record.output)) return "";
  const chunks: string[] = [];
  for (const item of record.output) {
    if (!item || typeof item !== "object" || !Array.isArray((item as { content?: unknown }).content)) continue;
    for (const part of (item as { content: unknown[] }).content) {
      if (part && typeof part === "object" && (part as { type?: unknown }).type === "output_text"
        && typeof (part as { text?: unknown }).text === "string") {
        chunks.push((part as { text: string }).text);
      }
    }
  }
  return chunks.join("");
}

export function openAiAgent(apiKey: string, model: string, fetchImpl: typeof fetch = fetch): AgentAsker {
  return async (context) => {
    const response = await fetchImpl("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model,
        instructions: agentInstructions,
        input: JSON.stringify(context),
        text: { format: { type: "json_schema", name: "diskari_agent_read", strict: true, schema } },
        reasoning: { effort: "low" },
        max_output_tokens: 1200,
        store: false,
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
      console.error(`Agent read failed with HTTP ${response.status}`);
      return null;
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return null;
    }
    try {
      const parsed = agentForecast.safeParse(JSON.parse(outputText(body)));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  };
}

export function agentAskerFromEnv(env: NodeJS.ProcessEnv = process.env, fetchImpl?: typeof fetch): AgentAsker | null {
  const key = env.OPENAI_API_KEY?.trim();
  if (!key) return null;
  return openAiAgent(key, env.OPENAI_MODEL?.trim() || "gpt-6-luna", fetchImpl);
}
