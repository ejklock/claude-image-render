---
type: Issue
title: Images pasted into a submitted prompt are drawn as thumbnails under the user message
description: Images pasted into a submitted prompt are drawn as thumbnails under the user message, read from the session's messages.
status: open
timestamp: 2026-12-07T12:12:02Z
---

## 0010. Images pasted into a submitted prompt are drawn as thumbnails under the user message

## What / Why

The mod draws only what tools return (`Read`, MCP screenshots); an image the owner pastes and submits in the prompt is not drawn. The owner asked for it on 2026-12-07, in the line of opencode's `session.image_preview`, which draws user attachments in the transcript.

Evidence (2026-12-07): the `UserMessage` render props carry the text alone (`.claude-plugin/types/claude-code/index.d.ts`, `UserMessage`); `$.session.messages({ as: "api" })` returns each message's blocks with media inline as the engine holds it (`ApiMessage`); `prompt.submit` lists pasted items by `id`, which `$.prompt.media` reads only while the submission is in flight (`PromptSubmitAttachment`, `PromptMedia`).

### Scope

- Under a `UserMessage` row whose message carries `image` blocks, the mod draws them as thumbnails side by side, about 20 columns each, as many per line as the width holds, each with a button opening the issue 0009 viewer on it.
- The bytes come from `$.session.messages({ as: "api" })`; nothing is rewritten (Hard rule 1).
- First step, a spike: tie a `UserMessage` row (its `requestId`, the message id) to its API message, which carries no id. Inference to test: by the row's text and order. If no reliable tie exists, the owner decides again (the option not taken was reading at `prompt.submit`).
- Out: images in a prompt a plugin submits (the engine does not expand them).

### Decision

- 2026-12-07, owner: the pictures come from the session's messages in API form, so they survive a resume and are gone after a compaction. Not taken: reading them at `prompt.submit` into memory, lost on a restart.
- 2026-12-07, owner: they are drawn as thumbnails side by side under the user message, each opening the issue 0009 viewer's gallery on itself. Not taken: one 60-column picture per image as a `Read` draws.

### Acceptance

- Spike result recorded here: how a row is tied to its message, with the command or test that proved it.
- Tests (red first): a user message with two images draws two thumbnails; a user message without images draws as `next(e)` returns; a thumbnail button opens the viewer at that picture.
- `claude plugin test .`, `claude plugin validate .`, `se-gates check` and `living-docs check` pass.
- Demo: the owner pastes a screenshot, submits, sees its thumbnail under the message and opens it in the viewer.
