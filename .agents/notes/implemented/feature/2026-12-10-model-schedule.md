# Agent Note: Wall-clock model switching — claim-time selection and the validation it cannot have

Status: implemented

English | [中文](2026-12-10-model-schedule.zh.md)

## Problem

A person who wants a cheaper model during work hours and a stronger one at night has to change the Session model by hand on every turn, because a model selection belongs to the Session and a turn boundary is where AgentLoop captures it. Automatic switching therefore needs an extension point that is both before the loop reads the selection and synchronous, and a durable statement of the person's own choice so the schedule never fights it.

## Decision

One package, `@deepseek-ai/dsh-llm-model-schedule` (`packages/llm/model-schedule`), holds the pure wall-clock resolution, the pin file, and the `ctx.modelSchedule` service. The shipped Web bundle mounts it as the host row `model-schedule`, and the General Settings page edits its volatile settings through the shared configuration-form service.

### The claim is the only safe hook

`agent/inbox/claimed` is emitted inside `ReactLoopInbox.claim`, which `ReactLoopAgent.preStep` calls as its first statement; `agent.model.current()` is the next statement, and `select()` is synchronous. A listener on that event can therefore record the window's route before the step fixes its model selection. The alternatives fail for concrete reasons: `agent/pre-step` receives an already captured `modelSelection`, `agent/request` is documented as unable to change provider or model, and `agent/turn-stopping` only reaches the following turn.

The claim fires again on a turn's later steps, so the plugin keeps the turn number it served per Session and applies at most one switch per turn. A `model/selection` appended in the listener is durable, which keeps the "model-visible means logged" rule intact: the transcript records the route every request used.

### Selection carries no adapter validation

`ctx.llm.resolveCallConfig` returns a promise, and nothing asynchronous can run between the synchronous emit and the loop's synchronous read, so a window route is recorded without asking the adapter to resolve it. The alternative — validating one turn earlier at `agent/turn-stopping` — would make every switch lag a turn and still leave the first turn unvalidated.

The compensation is a contract on authoring: the settings editor offers provider and model choices from the live model catalog, so a window saved through the Web client names an advertised route. A `windows` entry written directly into the composition is selected verbatim; an unknown route fails that turn's model request, which is the loud failure the loop already reports.

### Pins are explicit, and manual detection is deliberately absent

The Session controller records a person's model choice with the same `agent.model.select()` call the schedule uses, and emits no event that distinguishes the two. Listening to durable `model/selection` events would therefore also pin Sessions that AgentLoop configured at creation, which would silently disable the schedule everywhere. The plugin instead owns the pin file `$DSH_HOME/model-schedule.json` and exposes `pin`/`unpin` on `ctx.modelSchedule`; nothing pins a Session automatically, and the General Settings card does not call those methods yet. This is the documented gap, not an oversight: a future user-selection event or a pin control in the card closes it.

The master switch stays in the settings document rather than in process state, and `setEnabled` writes that document, so one field is the single authority. `model-schedule.json` sits directly under `$DSH_HOME` as requested; the home-path categories guide would place a new file under `state/`.

## Alternatives considered

- **`agent/turn-stopping` with asynchronous validation** — legal, but every window takes effect one turn late and the first turn after a window opens never switches.
- **Pinning every Session that records a selection** — simplest manual-override detection, and wrong: it pins fresh Sessions at creation and disables the feature.
- **Selecting through `agent/request`** — that hook must keep the captured provider, model, and effort, so it cannot switch.

## Consequences

The switch never delays a turn: the claim listener selects synchronously, so an unresolvable route fails that turn's model request instead of holding the queue. Nothing pins a Session automatically, so the transcript's `model/selection` is the only record that a turn ran on a window's route. The pin file places one durable state file directly under `$DSH_HOME`, outside the `state/` category the home-path guide assigns; manual pins stay API-only until the settings card grows a control.

## Verification

- `packages/llm/model-schedule/tests/schedule.spec.ts` fixes the wall-clock rules: a plain zone, both America/New_York transitions, cross-midnight windows, day filters, an unsorted window list, invalid windows, and boundary instants.
- `packages/llm/model-schedule/tests/plugin.spec.ts` mounts the plugin on a hand-built context and asserts that a disabled plugin does nothing, a covering window selects once per turn, a pinned Session is never switched, an unmatched time leaves the selection alone, and `pin`/`unpin` round-trip through the pin file.
- `tsc -b` for the plugin and settings-page solutions, plus both packages' vitest suites, are the acceptance commands.
