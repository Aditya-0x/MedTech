---
version: 2.0
name: MedVerifyAtmosphericSystem
colors:
  light:
    primary: "#006b58"
    primaryContainer: "#2bc2a3"
    primaryFixed: "#71f9d8"
    primaryFixedDim: "#50dcbc"
    background: "#fef8f5"
    surface: "#fef8f5"
    surfaceContainerLowest: "#ffffff"
    onSurface: "#1d1b1a"
    onSurfaceVariant: "#3c4a45"
    outline: "#6c7a75"
    error: "#ba1a1a"
  dark:
    primary: "#50dcbc"
    primaryContainer: "#005142"
    primaryFixed: "#71f9d8"
    primaryFixedDim: "#50dcbc"
    background: "#141312"
    surface: "#141312"
    surfaceContainerLowest: "#0f0e0d"
    onSurface: "#e5e2e0"
    onSurfaceVariant: "#d3c4bb"
    outline: "#9c8f88"
    error: "#ffb4ab"
typography:
  headline: "Anybody, serif"
  body: "Manrope, sans-serif"
  ui: "Plus Jakarta Sans, Manrope, -apple-system, BlinkMacSystemFont, sans-serif"
shapes:
  sm: "0.5rem"
  default: "1rem"
  md: "1.5rem"
  lg: "2rem"
  xl: "3rem"
  full: "9999px"
---

# DESIGN.md — Med-Verify Design System Specification

This specification documents Med-Verify's atmospheric frosted Glass UI tokens defined in [`client/src/index.css`](client/src/index.css) and implemented across [`GlassPrimitives.jsx`](client/src/components/GlassPrimitives.jsx), [`SidebarIcons.jsx`](client/src/components/SidebarIcons.jsx), and the conversational Claims & TruMeds views.

---

## Core Aesthetics

*   **Warm Sand & Deep Espresso Obsidian Surfaces:** Light mode uses `#fef8f5` warm paper tones paired with `#006b58` botanical emerald accents; Dark mode uses `#141312` deep charcoal surfaces with luminous `#50dcbc` / `#71f9d8` mint accents and subtle atmospheric radial glows (`App.jsx`).
*   **Frosted Translucent Surfaces (`GlassCard`):** Cards layer `bg-white/75 dark:bg-white/[0.04]` with `backdrop-blur-md` and hairline borders (`border-black/[0.08] dark:border-white/[0.08]`) for calm readability without heavy shadows.
*   **Abstract Geometric Navigation:** The left navigation rail ([`Sidebar.jsx`](client/src/components/Sidebar.jsx)) uses custom hairline geometric SVG glyphs (`SidebarIcons.jsx`) inside a borderless transparent rail on desktop, keeping the focus on the centered hero pill and conversation thread.
*   **Gemini-Inspired Composer & Privacy Review Sheet:** [`ClaimInput.jsx`](client/src/components/ClaimInput.jsx) renders a single-row `rounded-full` pill for text and expands smoothly to a calm `rounded-[28px]` card when a photo is attached — showing only a borderless `80–88px` `rounded-[18px]` photo tile (concentric corner radii, zero text badges). The `×` remove button stays always visible & thumb-sized (`28×28`) on touch devices (including iPads `>= 640px`) and hover-reveals (`24×24`) only under `@media (hover: hover) and (pointer: fine)` via `.photo-remove-btn`. Submitting an image opens the frosted [`ImageRedactorModal.jsx`](client/src/components/ImageRedactorModal.jsx) review/redaction/crop sheet (`Blackout | Pixelate | Crop` inline pill tabs, L-shaped crop handles, EXIF/GPS stripping, and one-click `Allow / Crop / Redact & Search/Verify`).

---

## Typography Hierarchy

*   **Display Headlines (`--font-headline`)**: `Anybody` — high-clarity display face used on hero greetings, verdict titles, and page headlines.
*   **UI Controls, Tabs & Labels (`--font-ui`)**: `Plus Jakarta Sans` — crisp geometric sans used for navigation items, pills, inputs, tabs (`Overview`, `Takeaways`, `Sources`, `Savings & Safety`, `Pharmacies`), and badges.
*   **Long-Form Copy (`--font-body`)**: `Manrope` — neutral body face used for plain-English explanations and descriptions.

---

## Guardrails

*   Support both Light and Dark themes via Tailwind `@custom-variant dark (&:where(.dark, .dark *));` and `.dark` CSS custom properties (`color-scheme: dark`).
*   Keep browser autofill transparent inside pill inputs (`input:-webkit-autofill` rules in `index.css`).
*   Preserve `prefers-reduced-motion` safeguards on `.animate-dot-wave`, `.animate-warm-fade-slide`, and `.animate-ambient-breathe`.
