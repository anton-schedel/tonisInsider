// The written outlook by Claude (lib/leagueAnalysis.ts), where the Worker has an Anthropic key: it reads a table of
// names and numbers more carefully than the model the bot comments use, which stays the fallback without a key.
import Anthropic from "@anthropic-ai/sdk";

export const CLAUDE_MODEL = "claude-opus-5-5";

/** One answer as plain text, and what it used (for the log: what an outlook costs). */
export async function askClaude(key: string, prompt: { system: string; user: string }): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
  const client = new Anthropic({ apiKey: key, timeout: 90_000 });
  const response = await client.beta.messages.create({
    model: CLAUDE_MODEL,
    max_tokens: 16000,
    // A request the model declines is run again on the model Anthropic names for it, in the same call.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium" },
    system: prompt.system,
    messages: [{ role: "user", content: prompt.user }],
  });
  if (response.stop_reason === "refusal") throw new Error("claude: declined");
  const text = response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
  return { text, inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens };
}
