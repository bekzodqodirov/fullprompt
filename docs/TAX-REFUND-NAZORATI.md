# Tax refund nazorati — how far each refund has gone

Asked 2026-12-25, answered the same day, BUILT (migration 0169, DECISIONS #2071-#2077). Sits on
`docs/TAX-REFUND-BITIMSIZ.md` (the yes/no mark) and REVERSES two of its answers: 4a («Jo'natish» only reminds) and 8a (the
papers are not tracked).

## His words and what they became

| His answer | Built |
|---|---|
| 1 a — the group is opened after the cargo reaches the warehouse | no row = 🔴 «guruh yo'q», named in the morning at once |
| 2 b — one group per FACTORY | the row names the factory; the group's name `GSR · <zavod> · 退税` is derived, never stored |
| 3 b — 2-3 agents, a given agent for a given partiya | `tax_refund_agents`; the agent stands on the PRIXOD, the factory's newest one is preselected |
| 4 a, b — he or the logist adds the agent | `mayMoveTrack` = `mayOpenBatchVed` (`plans.manage` ∨ `ved.docs`), never warehouse-scoped |
| 5 — inside China to the border: the agent; border to Uzbekistan: the papers | `trackNeedFor`: CN → CN `agent`, CN → anywhere else `papers`, not from CN nothing |
| 6 a — held, only a permitted person lets it go | `mayOverrideTrackGate` = unscoped `plans.manage`, with a typed reason in the truck's History |
| 7 — the money goes back to the factory, the factory says it is done | 🟢 is pressed by hand; no amount is kept |
| 8 b — no link for the agent | none |

## Rules a change must keep

- Stages: no row 🔴 → `group` 🟠 → `agent` 🟡 → `papers` 🔵 → `refunded` 🟢; `failed` ⚫ needs a reason. One writer,
  `receipts/tax-refund-track.ts`, compare-and-set on the stage the presser saw.
- The gate is `trackGateFor`, over the cartons LOADED, inside `departBatch`'s transaction; the probe is asked on the pool before
  it. 🟢 and ⚫ hold no truck. A server without 0169 departs as before.
- A truck straight from Yiwu to Tashkent leaves China, so it needs the papers.
- Who may pass is decided in the action; a reason posted by anybody else is dropped.
- The morning message (09:10, `TaxRefundPending`, mute group «Tax refund»): no group while the cargo is still in China; group 1 day,
  agent 3 days, papers 10 days without a move. The logist's home row counts the same list.

- The agent's Excel and both packing lists name each prixod's group (`trackGroupName`), count the tax-refund prixods and the ones
  on their client's own invoice, and list them by group on a second sheet: `documents/tax-refund-groups.ts` (2026-12-26,
  DECISIONS #2098-#2100). The customs invoice keeps its ✔.

## Stated, not built

- WeChat is not read: a personal group has no door for a program. A person presses the stage.
- No amount of the refund. No link for the agent (8 b).
- Prixods marked before the deploy start at 🔴; the ones already out of China are listed, never nagged about.
