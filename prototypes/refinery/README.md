# Refinery layout prototypes (throwaway)

Two tappable phone layouts of the Refinery screen, built to answer #824 ("the UI of the refinery screen really bad"). They are not game code and nothing in `src/` uses them. The numbers are made up and run fast; the taps are real; no PixelLab art.

- `flow-first.html` — the scene is the screen. One canvas holds the whole flow: three pitheads, their hoppers, the kilns/saws/glassworks, the spare-rock chute to the yard, and the five stockyard bays. Live rates sit on the flow; tapping a hopper, a maker or a bay opens its numbers (recipe, buffers, workers, key). The buy keys and Expand stay in a bar at the foot.
- `maker-first.html` — the makers are the screen. Three full-width bands, one per maker, each with its own little scene, its buffer bars inline, its workers and its buy key; a thin chain strip on top says only where each maker's rock comes from and what it makes; the yard is a compact strip at the foot. Tapping a band opens its recipe line.

Both start from the same fake state (12 workers, 4 kilns, 2 saws, 2 furnaces, three levels open, 420K stone in the yard) so the layouts can be compared, not the numbers. **Stop transport** on either one starves the makers and shows the standing state; **Reset** restores it; **+Hire**, the maker keys and **Expand the stockyard** all work.

Open either file in a browser, or from the desktop app's file panel. Nothing here is committed to `main` as game code.

What Flemming answered: not asked yet. He picks one (or neither) after tapping both.
