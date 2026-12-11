# Theme variants

Per-creature visual variants live here. Each variant is a single CSS file.

## Contract

1. Variant filename matches the variant slug, e.g. `verbena.css`, `nwo.css`.
2. The actor opts in via flag: `actor.flags.wodsystem.themeVariant = "{slug}"`.
3. The sheet root carries `data-theme="{creature}" data-variant="{slug}"`.
4. Variant CSS scopes its overrides under `[data-variant="{slug}"]`:

```css
[data-variant="verbena"] {
  --wod-color-creature-primary:   #2d5016;
  --wod-color-creature-secondary: #74a85a;
  --wod-color-creature-ornament:  url("./ornaments/verbena.svg");
}
```

5. Missing variants fall back silently to the base creature theme — no error, no console warning.
6. Variants may ONLY override the three `--wod-color-creature-*` tokens. Anything else belongs in `tokens.css` or the base creature theme.

## When to add a variant

Variants exist to express in-fiction sub-identity (Mage Tradition, Technocratic Convention, Demon Faction, etc.). They are NOT for personal preference (use the per-user accent override for that).

Adding a variant is a separate post-overhaul story — Story 12-3 only ships the scaffold + this contract.
