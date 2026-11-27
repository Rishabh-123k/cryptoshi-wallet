---
name: cryptoshi-design-to-code
description: Implement or restyle a cryptoshi web page (idt/app/web/src) from its Figma frame, using the project's design tokens and existing components. Use it when turning a Figma screen into React and Tailwind, applying the design system, or checking the app against Figma.
---

# Figma → cryptoshi React

> **Status (2026-11-26):** Figma is paused because the Starter plan's MCP call limit was reached. Design now happens directly in code using `idt/docs/design-spec.md` and the `@theme` tokens. Only use the Figma steps below if the user re-enables Figma.

## Sources of truth
- `idt/docs/design-spec.md`: the tokens (and the proposed `@theme` block), the component → React name map, and the frame → route map with node IDs.
- Figma file `aDy4LwExhGl1jdyNvyK91M`, with pages "Tokens", "Components", "Screens" and "Captures (reference)".
- Code:
  - `web/src/styles.css` holds the Tailwind v4 `@theme` tokens.
  - `web/src/components/ui.tsx` has the primitives, `charts.tsx` has SurvivalChart, BucketPanels and the price charts, and `controls.tsx` has the form controls.
  - `AppShell.tsx` holds the nav, and the routes are in `main.tsx`.

## Workflow
1. Load the Figma design-to-code skill (`skill://figma/figma-design-to-code/SKILL.md` via ReadMcpResourceTool) before calling `get_design_context`. Call `create_session` first.
2. Look up the frame's node ID in design-spec.md, then call `get_design_context({fileKey, nodeId, clientLanguages:"typescript", clientFrameworks:"react,tailwind"})`.
3. Treat the output as a reference, not code to paste:
   - Map raw hex, px and font values to the `@theme` tokens. If a value has no matching token, add a token rather than hardcoding the value.
   - Reuse components from `ui.tsx` and `charts.tsx`. Only add a component when the design spec names one that doesn't exist yet, and put it in `components/`.
   - Keep the data wiring (hooks, api.ts) unchanged. Restyling must never change trade or order behaviour, confirm tokens or DRY_RUN handling.
4. Verify:
   - Run `npm test` and `npm run typecheck` in `idt/app`.
   - Open the route in the signed-in browser and compare it with `get_screenshot` of the frame.
5. Log the change in CHANGELOG.md, naming the route and the Figma node ID.
