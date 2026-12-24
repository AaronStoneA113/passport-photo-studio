---
name: passport-photo
theme: ToolChest Dark-First Studio (Obsidian & Amber)
stack: Single-File HTML + CSS + Vanilla JS
---

# DESIGN.md — Passport Photo Studio (`onlypassport`)

## 1. Visual Theme & Atmosphere
Offline 300 DPI passport photo and A4 print-sheet studio. Uses the ToolChest dark-first palette (`#0b0d10`) with amber accents (`#f59e0b`), a dedicated `--canvas-bg` stage, and a `body.light` theme toggle (`☀` / `☾`).

## 2. Colours & Palette Roles

### Dark Default (`:root`)
- **Canvas (`--bg`):** `#0b0d10` (`color-scheme: dark`)
- **Surface (`--surface` / `--surface-2`):** `#13161b` / `#1b1f26`
- **Border (`--border`):** `#2a303b`
- **Text (`--text` / `--muted`):** `#eef1f6` / `#9aa3b2`
- **Accent (`--accent` / `--accent-soft`):** `#f59e0b` / `rgba(245, 158, 11, 0.14)`
- **Preview Stage (`--canvas-bg`):** `#060709`
- **Status (`--red`):** `#ef4444`

### Light Theme (`body.light`)
- **Canvas (`--bg`):** `#f3f5f8` (`color-scheme: light`)
- **Surface (`--surface` / `--surface-2`):** `#ffffff` / `#f8fafc`
- **Border (`--border`):** `#d8dee6`
- **Text (`--text` / `--muted`):** `#111827` / `#64748b`
- **Accent (`--accent` / `--accent-soft`):** `#d97706` / `rgba(217, 119, 6, 0.12)`
- **Preview Stage (`--canvas-bg`):** `#e5e9f0`

## 3. Typography Rules
- **Font:** `Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`

## 4. Layout & Standardised Spacing
- **Header (`header`):** `min-height: 54px`, `padding: 8px 18px`, `1px solid var(--border)` bottom divider.
- **Standardised Controls:** `--ctrl-h: 34px`, `--ctrl-r: 7px`; `#themeToggleBtn` uses square `34px × 34px` icon sizing.
- **Scrollbars:** Thin `6px` rounded thumbs on `.sidebar` and `.workspace`.

## 5. Component Stylings & Elevation
- **Print Sheet (`#sheetCanvas`):** Uses soft elevation in light mode (`box-shadow: 0 12px 32px rgba(15, 23, 42, 0.16)`) over `--canvas-bg`.
- **Preview Stage:** Must adapt `--canvas-bg` dynamically with `body.light` while keeping exported/printed photos true-colour.

## 6. Do's and Don'ts
- **Do** keep everything self-contained (CSP: `default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'`).
- **Don't** introduce external CSS/JS dependencies or unstyled native controls.
