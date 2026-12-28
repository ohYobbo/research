---
name: minimax-design-system
description: Use when building, styling, or reviewing any web UI — pages, components, marketing / docs / pricing surfaces — that should follow the MiniMax brand design language. Covers its black-and-white monochrome palette with vibrant product-card accent colors, DM Sans typographic scale, pill-shaped buttons and tabs, 32px gradient product cards, and 3-column documentation layout. Reference for design tokens (colors, typography, spacing, radius) and component specs.
---

# MiniMax Design System

## Overview

MiniMax's visual language is a deliberate duality: **stark black-and-white** for structure and CTAs, broken open by **vibrant per-product accent colors** for identity moments. One typeface (DM Sans) across every surface, pill-shaped controls everywhere, flat-with-borders depth.

The full, authoritative specification — every color value, type token, spacing step, radius, and component spec — lives in **`DESIGN.md`** (in this skill's folder). **Read `DESIGN.md` before implementing** any non-trivial component; the quick reference below is only an orientation map.

## When to Use

- Building a new page, section, or component for a MiniMax-styled surface (marketing, model showcase, docs, pricing).
- Translating a design into code and needing exact token values.
- Reviewing UI for brand consistency (button shape, color usage, type scale).
- Setting up theme config (Tailwind/CSS variables) that should mirror the system tokens.

**Not for:** non-MiniMax projects, or generic UI where no brand language applies.

## Quick Reference (orientation only — confirm in `DESIGN.md`)

| Aspect | Anchor |
|---|---|
| Primary / CTA | `#0a0a0a` near-black, white text |
| Canvas / surface | `#ffffff` canvas, `#f7f8fa` surface, `#e5e7eb` hairline |
| Product accents | coral `#ff5530`, magenta `#ea5ec1`, blue `#1456f0`, purple `#a855f7` |
| Typeface | DM Sans only (fallback Inter); weights 400/500/600/700, no italics |
| Hero display | 80px / weight 600 / line-height 1.10 / letter-spacing -2px |
| Body | 16px / 400 / line-height 1.50 |
| Buttons & tabs & badges | always `rounded-full` (9999px) |
| Card radius | gradient product cards 32px (`hero`), white cards 16px (`xl`) |
| Spacing base | 4px unit; section rhythm 64–96px; card padding 24–32px |
| Depth | flat with 1px hairline border by default; shadows reserved for overlays |

## Core Rules

- **Black is the dominant CTA.** Reserve brand accent colors (coral / magenta / blue / purple) ONLY for per-product identity moments — never for generic buttons or body text.
- **Pill everything.** Every button, pill tab, and badge uses `rounded-full`. Squared corners signal a third-party widget.
- **One typeface.** DM Sans handles every role; never introduce a second display face. Emphasis comes from weight, not italics.
- **Radius contrast is the signature.** Pair 32px gradient cards with 16px white cards in the same viewport.
- **Flat by default.** White cards use a 1px hairline border, not heavy shadows.
- **Product-color encoding is fixed:** each model line owns its color (coral M2.7, magenta Music, blue Hailuo, purple Speech) — assignments, not free choices.

## Implementation Notes

- Token references in `DESIGN.md` use `{colors.*}`, `{typography.*}`, `{spacing.*}`, `{rounded.*}` placeholders — resolve them to the literal values listed in the frontmatter token tables; do not paraphrase.
- Component specs (`button-primary`, `product-card-coral`, `data-table`, etc.) include default and pressed/active states; hover states are intentionally undocumented.
- Known gaps (dark mode, animation timings, syntax highlighting) are listed at the end of `DESIGN.md` — implement those with sensible defaults and flag them.
