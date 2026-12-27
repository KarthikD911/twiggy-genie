# AI usage

This log records AI assistance on Twiggy Genie. The project was not entirely handwritten.

## Roles

Karthik supplied the competition brief and dataset, chose the project direction, directed the coding work, made the GitHub, Neon, and Render setup decisions, and reviewed the reports and results shared with him.

ChatGPT helped with requirements and dataset analysis, project strategy, the master prompt, phased guidance, evaluation review, and deployment guidance. Earlier assessments were based on the reports Karthik shared. After switching from Cursor, ChatGPT inspected the uploaded source archive directly and assisted with chat reliability, UI refinement, and regression tests. It did not access Karthik’s Mac directly.

Cursor/Grok Build assisted substantially with implementation, tests, documentation, evaluation runs, Git preparation, and deployment checks.

ChatGPT proposed the wording “the AI proposes, the commerce engine validates, and the customer authorizes.” That wording was adopted as a project design principle.

## Verification

The coding agent ran automated tests, browser checks, live Gemini evaluations, and a public deployment check. For this milestone it also ran Hinglish and preference-memory tests and a local browser usual-order check. In the latest live recheck, Gemini previewed one Idli Sambar. The later `haan, lekin do kar do` rejection, cart-state explanation, and refusal to treat that earlier reply as approval were handled by the server.

Combined live intents 1–25 recorded 24 strict passes and 1 strict failure on intent 5. Batch 1 used commit `daaf3d2` with a dirty tree. Batch 2 used commit `102a6e0` with a clean tree. Token usage and cost were unavailable. Detailed results are in [README.md](README.md) and [evals/COMBINED_RESULTS.md](evals/COMBINED_RESULTS.md).

The public check on `https://twiggy-genie-mv4l.onrender.com` verified the wording and SSE milestone. Later public checks covered Hinglish, preference memory, closed-restaurant availability, prompt injection, and duplicate dish IDs. Those later notes are in [FEATURE_CHECKLIST.md](FEATURE_CHECKLIST.md) and [evals/TARGETED_TEST_PLAN.md](evals/TARGETED_TEST_PLAN.md).

## Limitations

Karthik directed the work and reviewed the shared reports. Cursor/Grok Build produced a substantial share of the code, tests, and documentation. The security, checkout, and MCP implementation has not been independently audited, and Karthik did not independently run every test.

A later public deployment check reported that the evaluation showcase was available on Render. The latest frontend changes have not been independently verified on Render.

Remaining unfinished work includes the remaining 15 sample intents and final acceptance and deployment checks. ChatGPT also assisted with browser-native voice input and mocked speech-recognition tests; physical microphone behavior has not yet been verified.

ChatGPT also assisted with the later chat-reliability code changes and local verification. This includes investigation of stale search filters, request-budget command handling, history presentation and interrupted-stream recovery. Live model/database verification of this follow-up remains separate from local tests.
