# Refinery layout prototypes (#824)

Three throwaway tappable phone layouts of the Refinery screen built inside the real phone frame proportions (`Stone / Brick / Cut / Glass / Parts` top strip, Workers/Transport/Hire bar, 4-tab bottom bar) with fake numbers, real taps, and no PixelLab art:

- **A · Uniform rows** — bounded animated Refinery hall drawing all three open makers (`Kilns`, `Saws`, `Glassworks`), three identical-grammar full-width maker rows (explicit per-level recipe, visual input buffer bars, fat `−`/`+` workers beside the buy key), and a compact Stockyard expand + unattended-night forecast footer (dropping the duplicate 5-bay Stockyard canvas and stale Slice 1 bypass chute).
- **B · Workbench** — taller interactive Refinery hall + 3 maker selector tabs driving one focused workbench at a time, keeping the 5-bay Stockyard strip at the foot.
- **C · Quick-staff** — compact hall + three direct-staff maker strips with an inline accordion for recipe and buy key, keeping the 5-bay Stockyard strip at the foot.

**What Flemming answered (5 Dec 2026):** chose **A · Uniform rows** ("and for #824 let's go with the uniform rows"). Implemented in `#824`.
