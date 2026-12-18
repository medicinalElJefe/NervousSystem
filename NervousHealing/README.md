# Ω‑Stabilis Pilot (WebAudio + Canvas)

This is a phone-friendly prototype that:
- Uses a deterministic 12×12×12 (1728-point) lattice visualization (no random geometry).
- Drives motion + audio from uploaded spreadsheet-derived parameters in `omega_stabilis_data.json`.
- Provides a single 8‑minute regulation session (Arrival → Coherence → Embodiment → Release).
- Makes **no medical claims**; designed for relaxation/grounding.

## Run it (recommended)
Browsers restrict `fetch()` from local files, so run a tiny server:

### Option A (Python)
1) Open Terminal in this folder
2) Run:
   `python -m http.server 8000`
3) Visit:
   http://localhost:8000

### Option B (Node)
`npx http-server -p 8000`

## Files
- `index.html` – UI
- `style.css` – styles
- `app.js` – visualization + audio engine
- `omega_stabilis_data.json` – generated from your Excel uploads
- `app.test.js` – Node.js checks using simulated browser and audio APIs

## Validate
With Node.js installed, run from this folder:

```
node --check app.js
node --test app.test.js
```

These checks do not replace testing sound, graphics, or accessibility in a real browser.

## Notes on “accuracy”
The visualization is “accurate” in the sense that it is:
- exactly 1728 states (12×12×12) projected deterministically,
- parameterized only by values in your Ω‑Master table (D1..D12) and selected archetype label,
- designed to limit visual intensity and use gradual audio transitions.

## Safety
Do not use if you have photosensitive epilepsy or seizure risk from light patterns.
Stop if you feel discomfort, dizziness, headache, panic, or visual sensitivity.
Not medical care.


## Controls (human-safe defaults)
- Comfort: start low; affects safe volume + gentle contrast.
- Advanced: Volume cap and Motion (reduce motion if dizzy or overstimulated).
- Show lattice edges: turn off for a simpler visual.

Session logs are stored in the browser's local storage and can be exported as JSON. They are not encrypted by the app and can be cleared with browser site data. Audio is scheduled to fade out at eight minutes, but the completion prompt may wait until a backgrounded or suspended browser tab runs its next animation frame.
