# JNbot AI APIs (`script.llm` & `script.ai`)

## Cloud AI (`script.llm`)

Cloud AI is available through `script.llm` when the user added an AI provider (Claude, Gemini, OpenAI, OpenRouter or Ollama) in Settings; most users have not, so check `await script.llm.isAvailable()` first and degrade gracefully.

- `script.llm.ask(prompt, { system, tools })` for one answer
- `script.llm.askJson(...)` for parsed JSON
- `script.llm.createChat({ system, tools, memory })` for a conversation that remembers earlier messages (`chat.send(text)` returns the reply)

Tools are `{ name, description, parameters?, run(input) }`; their results are sent back to the model. Use `script.llm` for free-form text such as a chat persona; prefer `script.ai` for local tool calling and extraction.

## Local AI (`script.ai`)

Local AI is available through `script.ai`. Create an agent with explicit tool names, descriptions, object JSON Schemas, and optional handlers. `predict()` returns proposed calls without executing them. `run()` makes one prediction and executes its accepted calls sequentially, retaining completed results if a later handler fails. Handler results are not sent back to the model. Each input is independent; unchanged tools stay prepared. Agents start with no tools and support `setTools`, `addTool`, `removeTool`, and `dispose`.

There is one built-in model. It supports tool calls and `script.ai.extract(text, schema, options)`, which returns a validated object or `null`. Reasoning is disabled by default. Pass `{ reasoning: true }` to `agent.predict()`, `agent.run()`, or `script.ai.extract()` to generate reasoning before tool calls; predictions otherwise return `reasoning: null`.

`windowSize` sets how many tokens the model can look back on (1 to 8192, default 512). Raise it, for example to 1024, when the tool list plus the message is longer than about 512 tokens; larger windows use more memory and are a little slower. Pass it to `createAgent({ tools, windowSize })` or `extract(text, schema, { windowSize })`.

The tool list is prefilled once and cached: later requests with the same tools only process the new message, so keep an agent's tools stable between requests for the fastest responses.

Pass `modelUrl` to `createAgent({ tools, modelUrl })` or `extract(text, schema, { modelUrl })` to use a custom model. The URL must download an HTTPS `.cact` file compatible with the built-in model. Omit it or pass a blank string to use the configured release model. Downloads happen at first inference; creation and tool edits do not load a model. Installed files work offline. Publish new custom model versions at new URLs. Download or loading failures report an error without substituting another model. AI-authored plugins with external network access disabled cannot select custom models.

The model focuses on English. All supplied tools must fit within the model context; registration has no fixed tool count limit. Optional fields can be absent, and confidence can be `null`. Supported schema keywords are the fields of `AiSchema`; unsupported keywords fail at registration. Requests default to a 120-second deadline and 512 output tokens. Options accept `signal`, `timeoutMs`, and `maxNewTokens` where applicable. `run()` has no completion loop or step limit. A running handler cannot recursively call AI. Existing plugin permissions still apply to handlers.

Native support must be packaged for the device. Local inference supports desktop builds, Android ARM64, and iOS device and simulator builds. Other Android architectures return `AI_UNSUPPORTED_PLATFORM`. The app command UI and typing previews are not part of this API.
