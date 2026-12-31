---
name: html-widget-datastar
description: Encourages Datastar v1 attributes instead of custom JavaScript for local UI state in single-file Pi Roam HTML widgets. Use when writing or editing a Pi Roam HTML widget (`pi.html-widgets.widget`).
---

# HTML Widget Datastar

Use this skill whenever you write or edit a Pi Roam HTML widget (`pi.html-widgets.widget`).

## Rules

- **Prefer Datastar over custom JavaScript for local UI.** Use Datastar HTML attributes for tabs, toggles, filters, disclosures, and quizzes instead of hand-written DOM scripts.
- **Load the pinned CDN bundle explicitly.** Put this tag in `<head>`:

  ```html
  <script type="module" src="https://cdn.jsdelivr.net/gh/starfederation/datastar@v1.0.2/bundles/datastar.js"></script>
  ```

  The widget frame allows `https:` scripts, so this bundle loads directly. Do not inline Datastar. Do not use `/js/datastar-pro-v1.js`.
- **Use `_` signals and v1 attributes for local UI state.** Prefix local UI signals with `_`. Initialize them with `data-signals` and wire interactions with v1 attributes such as `data-on:click`, `data-show`, and `data-attr:aria-expanded`.
- **Hide `data-show` elements by default.** Put `style="display: none"` on every element hidden by `data-show` so conditional UI stays closed before Datastar loads. Do not use a stylesheet rule like `[data-show] { display: none }`, because Datastar toggles inline display state.
- **Keep one person's view local.** Active tab, filter, quiz answer, expanded section, and scroll position stay in `_` signals, not in shared `pi.state`.
- **Use `pi.state` only for shared live state.** Put a value in `pi.state` only when other viewers or the agent must see or change it live, such as a shared checklist or team poll. If Datastar should render that shared state, write one small bridge script from `pi.state` into Datastar signals (and write back with `pi.state.change(...)`). That bridge is the exception to "no custom JavaScript", along with small calls to `pi.presence`, `pi.send`, or `pi.download`.
- **Do not use Datastar `@get`, `@post`, or SSE in a widget.** The widget sandbox cannot reach a local backend. Server-backed Datastar belongs in a Go Vamos applet.

## Example widget fragment

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Quick Check</title>
  <script type="module" src="https://cdn.jsdelivr.net/gh/starfederation/datastar@v1.0.2/bundles/datastar.js"></script>
  <style>
    body { font-family: system-ui, sans-serif; margin: 1.5rem; background: #fff; color: #111; }
    button { margin-right: 0.5rem; padding: 0.4rem 0.75rem; }
  </style>
</head>
<body data-signals="{_choice: '', _showHint: false}">
  <section>
    <h2>Where does a server-backed SSE dashboard belong?</h2>

    <button type="button" data-on:click="$_choice = 'widget'">HTML widget</button>
    <button type="button" data-on:click="$_choice = 'vamos'">Go Vamos applet</button>

    <p style="display: none" data-show="$_choice === 'widget'">
      Not quite. HTML widgets are client-only and cannot reach a local backend.
    </p>
    <p style="display: none" data-show="$_choice === 'vamos'">
      Correct. Build a Go Vamos applet for backend code and live SSE streams.
    </p>

    <div>
      <button
        type="button"
        data-on:click="$_showHint = !$_showHint"
        data-attr:aria-expanded="$_showHint ? 'true' : 'false'"
      >
        Toggle hint
      </button>
      <p style="display: none" data-show="$_showHint">
        Check whether the UI needs a backend process or only local browser state.
      </p>
    </div>
  </section>
</body>
</html>
```

Here `_choice` and `_showHint` stay in `_` signals because each person reads and answers independently. Use `pi.state` only when the value must sync live across viewers or with the agent, such as recording shared votes or checklist items.
