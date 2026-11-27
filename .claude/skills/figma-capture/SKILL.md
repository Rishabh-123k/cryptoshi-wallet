---
name: figma-capture
description: Capture running cryptoshi pages from localhost:5173 into the cryptoshi Figma file with generate_figma_design. Use it when the user wants to push, re-capture or screenshot app pages into Figma.
---

# Capturing localhost pages into Figma

- Figma file: `aDy4LwExhGl1jdyNvyK91M` (https://www.figma.com/design/aDy4LwExhGl1jdyNvyK91M). The raw captures live on the "Captures (reference)" page.
- Call `create_session(fileKey, description)` first and pass its `sessionId` on every call. Generate one fresh `promptId` UUID (`uuidgen`) per user request.

## Steps
1. Temporarily add `<script src="https://mcp.figma.com/mcp/html-to-design/capture.js" async></script>` to the `<head>` of `idt/app/web/index.html`. Log it as IN PROGRESS in the changelog.
2. Make sure the dev stack is up (see the cryptoshi-run skill). Authenticated routes need the user's signed-in default browser.
3. For each page:
   - Call `generate_figma_design({fileKey, sessionId, promptId})` and read the ID from "Capture ID generated: `<id>`".
   - Run `open "http://localhost:5173<path>#figmacapture=<id>&figmaendpoint=<urlencoded https://mcp.figma.com/mcp/capture/<id>/submit?bindVariables=true&promptId=<promptId>>&figmadelay=2500"`.
   - Poll `generate_figma_design({fileKey, sessionId, captureId})` every 5s. It is done when the text contains `node-id=X-Y`; the new frame is node `X:Y`. "pending" or "processing" means keep polling, for up to about 3 minutes.
4. Rename the frames with `use_figma` (load the figma-use skill first): `(await figma.getNodeByIdAsync(id)).name = "..."`. Then lay them out in a grid with a 200px gap.
5. Remove the script tag and log the revert.

## Gotchas
- **Open pages one at a time.** Opening several capture tabs within about 1.5s of each other left about half of them stuck in "pending". Open the next tab only after the previous capture returns a node ID.
- Each capture ID is single-use. If one fails, request a new ID; never reuse the URL (it returns 409).
- Captures are raw frames, not components. Use them as layout references; designed screens live on the "Screens" page.
