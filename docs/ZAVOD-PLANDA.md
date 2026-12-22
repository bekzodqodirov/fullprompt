# Zavod reyslari planda — planning cargo that is still at a factory

Agreed 2026-12-22. The owner: «planga zavotdan kelayotgan reylarni qoshish imkoni ham kerak»; to the four questions
and the three suggestions: **«2 hammassi yulduzcha. ha sen taklifingni qosh»**. BUILT, migration 0155 `plan_factory`.

## 1. His answers

- **2.1 a** — the cargo comes to the warehouse, is received there, and goes onto the planned truck **by itself**. There is
  no road from the factory straight abroad: a carton exists only once a warehouse received it.
- **2.2 a** — every live trip to the plan's origin is offered, also one that has not set off («hali chiqmagan»).
- **2.3 a** — what is picked is the whole trip or one owner's WHOLE load on it. A load is never split.
- **2.4 a** — more cartons than the factory said: all of them go onto this truck, and the logists are told.
- **Suggestions** — an unsaid kg / m³ is «noma'lum» and never 0; the agent's sheet has its own «zavoddan yo'lda» block;
  what did not come by «Yuklash tugadi» is «kelmadi» and may go into the next plan.

This reverses answer 2 a of `docs/YOLDAGI-YUK.md` (factory trips as information only).

## 2. The words

- **load** — (plan version, trip, owner): an owner is a client, or a marking nobody claimed yet.
- **offered** — on a plan the agent has not approved. Reserves nothing: two plans may offer one load.
- **owed** — approved; the truck waits for it. A load owed to one truck is drawn disabled, with that truck's name, in
  every other plan.
- **came** / **missed** — how it ended. `settle` works both ways and is idempotent: a voided prixod makes a load owed again
  while its trip is open.
- **awaited** — the load's lines that are still OPEN on the trip, never «promised − came»: a factory that said 100 and
  brought 90 leaves nothing to wait for once its line is answered.

## 3. How it moves

1. The editor lists the trips to the origin under the shelf. «Σ» counts the known kg and m³ and says when it is not all.
2. Submit re-reads the open loads and writes the promise. Approval takes the origin's road lock, refuses
   `factory_taken` / `factory_gone`, makes the rest owed, and claims at once what was received in between.
3. Receiving a prixod through its trip (the receive door, or tying it on the card) reserves every loose shelf carton of
   that owner onto the truck — one plan line per lot. A lot a person had already planned on that truck stays theirs.
4. A recount of the lot moves the truck with it. A void or a detach gives back cartons that are only planned.
5. «Yuklash tugadi» and cancelling the truck close its loads. A truck does not depart while one is still owed
   (`factory_owed_open`).
6. The logists hear about a count that differs from the factory's, in one message per truck.

## 4. Rules a change must keep

- `planning/factory.ts` is the ONE writer of both tables (`tests/unit/factory-wire.test.ts`).
- Locks: trip → `roadLock(origin)` → load rows → cartons; a prixod's costs before its cartons.
- `planFactoryReady()` is asked on the pool, before the transaction (#714). A server without 0155 draws and does what it
  did before.
- The factory's own words stay beside a load as they were at submit; money, stickers and customs papers never read them.

## 5. Stated, not built

- A carton reserved this way cannot be packed into a yashik: crating takes shelf cargo only.
- A prixod voided after its trip was closed: its next prixod is put on the truck by hand.
- The annul (super admin) refuses while the cartons stand on a live plan, as it does for every plan.
- When the plan's origin changes in the editor, the picks of the old warehouse are named and must be dropped first.
