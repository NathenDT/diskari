import { expect, it, vi } from "vitest";
import { agentAskerFromEnv, openAiAgent } from "./agent";

const read = { probabilityYes: 64, conviction: 7, rationale: "The print is above the line in the contract." };

it("skips the model when the worker has no OpenAI key", () => {
  expect(agentAskerFromEnv({})).toBeNull();
});

it("parses a structured read and ignores a failed or unusable response", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const fetchImpl = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ output_text: JSON.stringify(read) }))
    .mockResolvedValueOnce(new Response("no", { status: 503 }))
    .mockResolvedValueOnce(Response.json({ output: [{ content: [{ type: "output_text", text: "{}" }] }] }))
    .mockResolvedValueOnce(Response.json({ output_text: "not json" }));
  const ask = openAiAgent("test-key", "gpt-6-luna", fetchImpl);
  const context = {
    ticker: "KXCPI", title: "CPI above 3%", rules: "Resolves yes above 3 percent.",
    brief: "Weigh the print.", side: "yes" as const, yesBidCents: 39, yesAskCents: 41,
    minutesToClose: 12.5, position: "flat" as const,
  };
  expect(await ask(context)).toEqual(read);
  const [url, init] = fetchImpl.mock.calls[0];
  expect(String(url)).toBe("https://api.openai.com/v1/responses");
  expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-key");
  const body = JSON.parse(String(init?.body));
  expect(body.model).toBe("gpt-6-luna");
  expect(body.input).toContain("Weigh the print.");
  expect(body.store).toBe(false);
  expect(await ask(context)).toBeNull();
  expect(await ask(context)).toBeNull();
  expect(await ask(context)).toBeNull();

  const fromEnv = agentAskerFromEnv({ OPENAI_API_KEY: "env-key", OPENAI_MODEL: " " }, fetchImpl);
  fetchImpl.mockResolvedValueOnce(Response.json({ output_text: JSON.stringify(read) }));
  expect(await fromEnv?.(context)).toEqual(read);
  expect(JSON.parse(String(fetchImpl.mock.calls.at(-1)?.[1]?.body)).model).toBe("gpt-6-luna");
});
