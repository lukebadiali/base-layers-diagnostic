# Conversational agent: server/frontend contract (11 Dec 2026, Hugh)

Hugh's brief: no buttons. No client / pillar / format pickers. You just talk to it and it
tells you. Answers short: never more than about a third of a page. Look and motion like AIBA
(~/Desktop/AIBA-v2/design/ai-board-adviser.html). Client side: only their own material.
Admin side: mention a client in plain words; ask for insights across several clients.

## Server: knowledgeAsk
Input (all existing fields still accepted for backward compatibility):
  { question, history?: [{question, answer}] (<=6), scope?: "auto", contextOrgIds?: string[] (<=5) }
- Caller role client: IGNORE scope/contextOrgIds/orgId entirely; orgId from the token only;
  clientAccess gate unchanged. (Existing guarantees stay; add tests.)
- Staff with scope "auto" (the new default the frontend sends):
  1. Resolve which orgs the question is about IN CODE (deterministic), from the question and,
     if it names none, from the latest history question: match org names from `orgs` (skip
     deleted), case-insensitive, ignoring Ltd/Limited/PLC/LLP/Inc/LLC/Corp/Group/Consulting-style
     suffix noise, whole-word, also a unique first word ("Octopus" -> "Octopus Consulting") when
     unambiguous. Ambiguous partial matches are not guessed.
  2. Internal workspace `_bedeveloped_internal` when the question says internal / our playbook /
     our delivery framework / our process (word list in code), or names "BeDeveloped (internal)".
     NB an org literally named "BeDeveloped" exists: plain "BeDeveloped" matches that org, not internal.
  3. Mode: one org -> single-client ask (as today, with sources). Several orgs -> cross-client
     ask restricted to exactly those orgs (each searched separately, labelled, fail-closed).
     None named -> use contextOrgIds if given and valid (the frontend passes back the last
     resolved orgs so follow-ups stay on the same client) -> else all clients (as today,
     internal excluded).
  4. Response adds `resolved: { mode: "client" | "clients" | "all" | "internal",
     orgs: [{ id, name }] }` so the UI can show "Looked at: Octopus Consulting".
- Logging: log the resolved orgs (orgId for single, ALL_CLIENTS marker + orgIds list for multi).

## Server: answer length and style (all callers)
Replace the bullets/short formats with one style: lead with the direct answer in one or two
sentences; add at most 4 short bullets only when they add real information; never pad,
never restate the question, never add filler about documents or dates unless asked; hard
target <= 120 words. `format` input is accepted and ignored. Keep every existing rule
(grounding, statuses, current-wins, history rule, not-covered sentence). MAX_ANSWER_TOKENS
can drop accordingly but keep headroom for the JSON wrapper.

## Frontend
- Remove client picker, pillar filter, format switch from the Agent page and widget (staff).
  Client mode has none already. Keep Clear (new conversation) and Help.
- Send { question, history, scope: "auto", contextOrgIds } for staff; { question, history }
  for clients. Keep the last `resolved.orgs` ids per conversation as contextOrgIds.
- Show resolved as a quiet line/chip above the answer: "Looked at: Octopus Consulting",
  "Compared: A, B", "Across all clients", "BeDeveloped internal". Display only.
- One conversation (not per client) for staff, since the agent picks the client itself.
- Starter prompts become examples of natural questions, e.g. "What did Octopus agree on
  their ideal customer?", "Which clients still have decisions pending?", "Compare Fosway and
  Inspiros on pricing".
