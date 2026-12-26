# Limt VRAM Guard

![Limt VRAM Guard panel preview](preview.svg)

A visible safety valve for local ComfyUI. Limt VRAM Guard watches VRAM and system RAM and calls ComfyUI's native `/free` only when ComfyUI is genuinely idle and the pressure is attributable to it. While a job is running it warns and waits; it never takes VRAM away from a generation or kills a process.

## Where to find it

- **Right sidebar**: a **VRAM Guard** button in the conversation header opens a dedicated tab that stays available while you browse other conversations.
- **Settings**: the **Limt VRAM Guard** section in DSH settings opens the same panel.
- **Slash commands**: `/vram status|clean|threshold|start|stop|logs` remain available for keyboard or scripted use.

## What the panel does

- **Live snapshot**: VRAM and RAM percentage, used and total capacity, alert thresholds and threshold state. It refreshes every five seconds; each sample is a read-only dry-run and never triggers cleanup.
- **Busy state and ownership**: distinguishes idle, generating and unreachable ComfyUI states, and shows the queue, ComfyUI PIDs, its dedicated VRAM, other processes' VRAM and its working set. Pressure from unrelated programs is not blamed on ComfyUI.
- **Guard control**: start the independent Python guard or request its cooperative exit with a stop marker. Closing or restarting DSH does not stop the guard or affect ComfyUI.
- **Safe cleanup once**: the button asks for confirmation. Even then the backend requires an idle, known ComfyUI state with material ComfyUI memory ownership and re-checks the queue before POST. Busy or unknown states are refused with an explanation.
- **Thresholds and logs**: save VRAM and RAM limits from the panel. If the guard is already running, stop and start it to apply the new values. The panel shows the latest 60 log lines plus feedback and raw output for actions.

## Safety boundaries

- No PyTorch, CUDA or driver upgrade, and no edits to existing workflows.
- No Python or ComfyUI process termination; degradation means warnings, cooldowns and waiting.
- Cleanup uses only ComfyUI's native release endpoint. Manual cleanup relaxes pressure gates, never the busy-generation guard.
- This version does not automatically restart ComfyUI.

## Enablement and dependencies

Python is required to run the standalone `vram_guard.py`, and the local ComfyUI HTTP service must be reachable. DSH serves the panel through the same-origin `/api/dsh-limt-vram` route using the host's login authorization; no extra network port is opened.

Disabling or uninstalling removes the visual panel, `/vram` commands and API. A guard already launched by the plugin may keep running independently; stop it from the panel or command first, or let it consume its stop marker and exit. ComfyUI is unaffected, and logs and thresholds remain in the `limt-vram` directory under the DSH data directory.
