# AI usage

This log records AI assistance on Twiggy Genie. The project was not entirely handwritten.

## Roles

Karthik supplied the competition brief and dataset, chose the project direction, directed the coding work, made the GitHub, Neon, and Render setup decisions, and reviewed the reports and results shared with him.

ChatGPT helped with requirements and dataset analysis, project strategy, the master prompt, phased guidance, evaluation review, and deployment guidance. Earlier assessments were based on the reports Karthik shared. After switching from Cursor, ChatGPT inspected the uploaded source archive directly and assisted with chat reliability, UI refinement, and regression tests. It did not access Karthik’s Mac directly.

Cursor/Grok Build assisted substantially with implementation, tests, documentation, evaluation runs, Git preparation, and deployment checks.

ChatGPT proposed the wording “the AI proposes, the commerce engine validates, and the customer authorizes.” That wording was adopted as a project design principle.

## Verification

Cursor/Grok Build assisted with earlier automated tests, browser checks, live Gemini evaluations, and public checks. After the editor switch, ChatGPT assisted with source-archive patches including chat stability, history, active filter controls, Discover matching, voice transcription, onboarding and consumer UI, and final resumable evaluation tooling. The author applied and tested those patches on his Mac.

On December 27 the author ran the final 40-case live evaluation on clean commit `161c26d`: 39 strict passes, one strict failure, zero recorded persisted violations, mean 2.95 tool calls and 25.81 seconds per case. Complete token usage and cost were unavailable. The author generated the sanitized showcase, committed it as `6c9921c`, ran typecheck, lint, build, 178 unit tests and 19 selected integration tests, pushed and manually deployed on Render. His dashboard screenshot confirmed the deployed SHA and his public screenshots showed Discover and simulated order tracking.

ChatGPT assisted with the submission checklist and documentation update, using these user-reported results. It did not run the actual final live evaluation, access the author's Mac, or independently attest the deployed server.

## Limitations

This project was developed with substantial AI coding assistance rather than written entirely by hand. The author directed and tested the implementation; no claim of independent line-by-line review or comprehensive security audit is made. The historical public injection check omitted the description before it reached the model and does not prove resistance to unseen prompt text. Public UI smoke results are not an exhaustive device/browser/MCP acceptance test.
