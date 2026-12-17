# DESIGN.md — Kitab Gandul TTS Studio

## Identity & Mood
Kitab Gandul TTS Studio is an editorial, manuscript-inspired local web studio for reading scanned Kitab Kuning PDFs and photos, translating them into Javanese Pesantren Makna Gandul, and listening to dual-voice Arabic + Javanese audio.
- **Theme:** Light manuscript parchment (serves long Arabic + Javanese reading comfort; no unmotivated dark neon).
- **Liveliness Dials:**
  - `ENERGY`: `1` (Calm, dignified pesantren manuscript feel; smooth state transitions, zero bouncy clutter)
  - `CAMERA` / `RHYTHM`: `2` (Clear asymmetric 2-column studio split: compact control rail on left, generous reading folio on right)
  - `DENSITY`: `2` (Focused controls, crisp Arabic-Javanese pair rows, and integrated audio player without dashboard card-bloat)

## Color Tokens
```css
:root {
  --bg-parchment: #FBF7EE;
  --bg-surface: #FFFFFF;
  --bg-subtle: #F3ECE0;
  --border-warm: #D8CDB9;
  --ink-primary: #1E1B16;
  --ink-secondary: #574F43;
  --accent-emerald: #1B5E3A;
  --accent-emerald-hover: #14472C;
  --accent-gold: #7A5414;
  --danger-ink: #9E2A2B;
}
```

## Typography
- **UI & Controls:** `Plus Jakarta Sans`, `Segoe UI`, sans-serif
- **Editorial Headings:** `Newsreader`, `Georgia`, serif
- **Arabic Matan:** `Amiri`, `Traditional Arabic`, serif (`dir="rtl"`, `line-height: 2.1`, generous font size `1.45rem+` so harakat never clip)
- **Javanese Makna Gandul:** clear readable sans/serif at `1rem`, `line-height: 1.65`

## Structural Rules
- No generic blue-purple gradients, no glowing orbs, no stacked glassmorphism, no background grid noise.
- Single primary emerald CTA (`#1B5E3A`), flat borders (`1px solid #D8CDB9`), minimal elevation (only the main reading folio uses a subtle grounded shadow).
- Full keyboard accessibility (`:focus-visible` 2px emerald outline), clear empty/loading/error/success states, and real working Bun backend executing `run_kitab_pipeline.py` in WSL2.
