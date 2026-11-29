# Game module cut-over to HIU TMC Game Hub

Study OS now hands the `garden` tab over to the Game Hub when `VITE_GAME_HUB_URL` is set (Vercel env, build time).

- Unset: behaviour unchanged (in-app Garden + social hub).
- Set: the tab shows a "moved to Game Hub" card; the button opens the Hub with the same SSO bridge as the ecosystem home (`ecosystem_sso` fragment).
- Data does not move: Garden and Y Quán state stay in the shared Supabase project; the Hub is the only place that plays them. Old components stay in the tree for a compatibility window and are removed in a later PR after the Hub has been live for a few weeks.
- Rollback: unset `VITE_GAME_HUB_URL` and redeploy.

## Game area disabled in Study OS (2026-11-29)

Owner decision: Study OS no longer shows any game entry. The build-time flag
`VITE_GAMES_ENABLED` (see `src/config/features.ts`) defaults to **off**:

- The "Game YHCT" buttons (desktop secondary nav, mobile "Công cụ khác" sheet) are hidden.
- `/garden` deep links, browser back/forward and any `go('garden')` call land on the home tab.
- The game module (Garden, HIU Y Quán, Game Hub card) never renders.
- Profile hides the HIU Y Quán title block and does not call the game RPC.
- The SEO description no longer mentions the game.

Nothing is deleted: game components, Supabase tables, RPCs and learner game data stay as they are.
No migration is involved. `scripts/games-disabled-check.mjs` guards the default.

Re-enable: set `VITE_GAMES_ENABLED=true` in the Vercel project and rebuild.
