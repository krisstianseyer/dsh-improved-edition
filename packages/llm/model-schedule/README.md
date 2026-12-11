---
description: "Wall-clock model switching per Session, with the pin file and settings namespace the Web client edits."
kind: "package-reference"
---

# @deepseek-ai/dsh-llm-model-schedule

English | [中文](README.zh.md)

## Summary

`dsh-llm-model-schedule` switches a Session's model by the local wall clock: while a configured window covers the current time in a named IANA zone, the next turn records that window's provider, model, and reasoning effort for the Session. A pin stops the switching for one Session, and the `enabled` field is the deployment-wide master switch. The window list, zone, and switch are live settings, so the Web client edits them without restarting the Host.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount one row where Sessions should follow a schedule. The plugin does nothing while `enabled` is false, and it never touches a Session whose id is pinned.

```yaml
- id: model-schedule
  name: '@deepseek-ai/dsh-llm-model-schedule'
  config:
    enabled: true
    timeZone: Asia/Shanghai
    windows:
      - days: weekdays
        start: '09:00'
        end: '18:00'
        provider: deepseek-official
        model: deepseek-chat
      - days: all
        start: '22:00'
        end: '06:00'
        provider: deepseek-official
        model: deepseek-reasoner
```

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `false` | Master switch; false leaves every Session's selection untouched |
| `timeZone` | `Asia/Shanghai` | IANA zone whose wall clock places the windows |
| `windows` | `[]` | Windows in priority order; the first one covering the current time wins |
| `pinsFile` | `$DSH_HOME/model-schedule.json` | Pin file the service reads at load and rewrites atomically |

Each window carries `days` (`all`, `weekdays`, `weekends`), `start` and `end` as `HH:MM`, `provider`, `model`, and an optional `reasoningEffort`. A window whose `start` is later than its `end` runs across midnight: the time after `start` belongs to the window that started that day, and the time before `end` belongs to the one that started the previous day, so the day filter follows the starting day. A window with equal start and end times, a malformed clock, or an empty provider or model is ignored.

### The service

`ctx.modelSchedule` owns the switch and the pins.

| Method | Contract |
|---|---|
| `snapshot()` | Detached `enabled`, `timeZone`, `windows`, and `pins` (Session id to route key) |
| `pin(sessionId, selection)` | Record the route as that Session's pin and stop switching it |
| `unpin(sessionId)` | Drop the pin; the schedule applies again on the Session's next turn |
| `setEnabled(enabled)` | Write `enabled` into this plugin's settings entry |

The pin file is JSON: `{"version": 1, "pins": {"<session id>": "<provider>/<model>"}}`. The first `/` separates the route's two parts. Nothing else records a pin, so deleting an entry or the whole file unpins those Sessions after the next load.

### Editable settings

Every configuration field is volatile. The Web client's Settings page writes this plugin's `model-schedule` settings entry through the shared configuration-form service, and the plugin samples the new values on the next turn. The window rows offer provider and model choices from the live model catalog, so a saved window names a route the Host advertises.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Hook choice

The plugin listens on `agent/inbox/claimed`. AgentLoop claims a turn's first input, emits that event, and only then reads `agent.model.current()`, so a synchronous listener can call the synchronous `agent.model.select(selection)` and the step prepares with the window's route. `agent/pre-step` is too late, because the loop captures the step's model selection before dispatching it. `agent/turn-stopping` would only reach the next turn.

The claim also fires on later steps of the same turn, so the plugin records the turn number it served per Session and applies at most one switch per turn. The route it selects is durable: `select()` appends a `model/selection` session event, so the transcript records which model produced which turns and the switch survives resume.

### Validation limit

No validation point exists between the claim and the loop's read of `agent.model.current()`: `ctx.llm.resolveCallConfig` is asynchronous, and a queued microtask cannot run before the loop's synchronous read. The plugin therefore selects the window's route without asking the adapter whether it resolves, and trusts the settings editor to save only routes the live catalog advertises. A hand-written `windows` entry in the composition is selected verbatim; an unknown route surfaces as the failed model request of that turn.

### Source map

| File | Role |
|---|---|
| [`src/schedule.ts`](src/schedule.ts) | Pure wall-clock window resolution, boundary computation, and pin semantics |
| [`src/pins.ts`](src/pins.ts) | Pin document decoding and the atomic replacement |
| [`src/index.ts`](src/index.ts) | Plugin entry, service, claim listener, and the one switch per turn |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [LLM group map](../README.md) — sibling model-provider and model-routing packages.
- [Settings](../../settings/settings/README.md) — the durable user-settings seam behind the editable fields.
- [Generated configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-llm-model-schedule) — every accepted config field and its source declaration.

-----

<a id="model-experience"></a>
## Dev Note

Non-authoritative working notes, not a contract.

- The pin file lives directly under `$DSH_HOME`; the home-path categories would place new state under `state/`, so a later move needs a migration.
- Manual pinning has service methods but no settings control; the card edits only the switch, zone, and windows.

## Model Experience

### Scheduled route selection

#### What the model sees

Nothing new is injected. A switch appends the same durable `model/selection` event a person's choice records, and the existing model-change notice marks the point in history where the route moved.

#### Token effect

No change from the equivalent manual selection; the notice is appended the first time a request uses the new route.

#### KV Cache effect

A route change follows the same prefix break as any other model switch: the next request starts a new KV Cache series for the new model.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define how far the schedule reaches. They are current package constraints.

- **No adapter validation at selection time** — the window route is recorded without resolving it through `ctx.llm.resolveCallConfig`; see [Validation limit](#validation-limit).
- **Manual selections do not pin automatically** — the Session controller records a person's choice with `agent.model.select()` and emits no distinguishable event, so the plugin cannot tell a person's choice from its own. `pin(sessionId, selection)` is the only path that pins, and no client surface calls it yet.
- **One switch per turn** — a turn that spans two windows keeps the route it opened with until the next turn.
- **Pins are per Session id** — a forked Session carries the parent's transcript but not its pin; it follows the schedule on its first turn.
- **Daylight-saving gaps** — a start or end the zone skips resolves to the instant computed with the offset in force before the transition, so the boundary lands inside the skipped hour; a repeated wall clock resolves to the earlier instant.
- **`setEnabled` needs the settings service** — a deployment without it must edit the `enabled` field in the composition.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
