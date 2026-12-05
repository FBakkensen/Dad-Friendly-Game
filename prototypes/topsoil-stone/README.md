# Topsoil vs. Stone clarity prototypes (#823)

Three throwaway tappable phone prototypes of the Mine screen and Transport sheet across Early (Topsoil only), Mid (+Kilns), and Late (3 levels: Topsoil, Granite, Crystal Caves) states, with live fake numbers, driver stall toggle, and no PixelLab art:

- **A · Inline tags** — quietest footprint: Topsoil's plate (`Raw rock → Stone (1 rock → 1 stone at Stockyard)` / `Raw rock → Stone (1:1) · Kilns (2→1 brick)`), each multi-level Drilling row (`Rock → Stone · Kilns` / `Saws` / `Glass`), and the single-level Hoisting pithead line (`Pithead rock → Stone` / `Pithead rock → Stone/Kilns`) explicitly connect raw rock to Stone and its maker, while Transport labels `Mine → Stockyard` as `1 rock → 1 stone` with level-named pithead sources (`Topsoil pithead … rock` / `All pitheads … rock`).
- **B · Pithead strip** — adds a dedicated surface Pithead buffer strip on the Mine showing every open level's waiting rock and destination cue (`Hauled by Transport → Stone (1:1) or Refinery`), keeping level rows clean at the cost of extra vertical height.
- **C · Grouped runs** — keeps the Mine height unchanged with `Level 1 · Topsoil` tags and splits Transport's Open runs list into **From Mine pitheads (raw rock)** and **From Stockyard (finished goods)**.

**What Flemming answered (5 Dec 2026):** chose **A · Inline tags** (`"a"`), and approved **Option 1** (`"option 1"`) for the 424px-safe copy during PR `#829` review. Implemented in `#823`.
