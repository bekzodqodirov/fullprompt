# Lgotalar: a lower duty by TNVED code

Asked by the owner on 2026-12-28: «tenved kodlarda ligota bolsa shuni korsatib berolmayabti», then «bu ozbekistoning
qonunchilik bazalarida yegishimiz kerak boladi». Migration 0173, DECISIONS #2109-#2114.

## The rule

- `calc_lgotas` is one row per act and code prefix: the lower duty (0 = free), «QQS yo'q», the exceptions, the condition, the act
  with its link, the first and the last day.
- The calculation SHOWS a row and never takes it. «Lgotani qo'llash» is a person's press through the ordinary rate door
  (`setGroupRates`): it clears the ✅, writes the act into the block's note, and is refused on unsaved drafts, an ended act, a row
  switched off or a block that has another code by now.
- Zero is the exemption tick, so the additional duty for a missing certificate goes too. A lower percentage replaces the whole law,
  the «at least $3» half included. VAT moves only when the act says so.
- The AI never applies one and never prices with one. The bot's estimate stays at the ordinary duty.
- An act shows «N gacha» in amber in its last 45 days, and «tugagan» for 180 days after its end.

## What is in the list, and where it was read

Every row was compared with the table of its source on 2026-12-28 (codes, rates, exceptions, dates). It still enters
«tekshirilmagan» until the VED presses «Tekshirdim» on `/hisoblash/lugatlar`: the condition is a person's to judge.

| Key | Act | Rows | Last day |
|---|---|---|---|
| `pp5262` | [PP-5262](https://lex.uz/ru/docs/5686220), as amended by [PP-407](https://lex.uz/ru/docs/8639999) of 27.11.2026 | 129 | 31.12.2029 |
| `tmp2026` | the temporary lower rates from 17.02.2026 ([spot.uz](https://www.spot.uz/ru/2026/02/17/tariff-materials/)) | 39 | **31.12.2026** |
| `pp251` | PP-251 of 07.07.2026, trucks and semi-trailers | 5 | 31.12.2027 |
| `up145` | [UP-145](https://lex.uz/ru/docs/6041645), annex 1, food | 28 | **31.12.2026** |
| `up41` | [UP-41](https://lex.uz/ru/docs/6412580), food | 43 | **31.12.2026** |
| `vm352` | [Decree 352](https://lex.uz/docs/5445273) of 04.06.2021, annex 1, as amended 20.07.2026: equipment, free of duty AND VAT | 719 | 31.12.2028 |
| `pp3818lig` | [PP-3818](https://lex.uz/ru/docs/3802366), annex 1, note ***: jewellers' alloy | 1 | 01.10.2027 |
| `pp3818zar` | the same annex, note ****: finished jewellery at 10 % instead of 20 % | 2 | **01.01.2027** |

`vm352`: the act has no end of its own, but a decree of September 2026 ends every open-ended customs exemption on 01.01.2029
([spot.uz](https://www.spot.uz/ru/2026/09/02/customs-preference/)). New equipment only, made no more than 3 years before clearance, proven by the maker's papers; spare parts only under the same
contract with it. The goods words are the act's own, put into Latin script and cut at 160 characters. Three cells of the act hold
several codes glued together and are split; the textile air conditioners (row 79-2) ended on 01.01.2026 and are left out,
and so is 8803, a heading the 2022 tariff no longer has. Older
equipment goes through a government commission and is not here.

A deploy adds rows whose `seed_key` is missing and changes nothing else, so an edit or a switched-off row stays as the VED left it.
A new act is a new list in `lgota-lists.json` with its own key, or a row typed on the screen.

## Not in the list

- UP-145, clause 1: until 01.01.2027 the doubled duty for countries without most-favoured treatment is not charged on its goods.
- UP-269: by the purpose of the goods, it names no codes.
- UP-4 of 12.01.2026 (named importers), the furniture act (lex.uz/docs/6379733), PP-193, PP-252: not read.
- The extension of the zero food duties to 01.01.2028 was only a draft on 25.12.2026 ([spot.uz](https://www.spot.uz/ru/2026/12/25/january-27)). It
  leaves out nine groups: condensed milk and cream, yoghurt, cheese and curd, apples, pears and quince, sugar confectionery, chocolate,
  pasta, mineral and sparkling water, soft drinks.
- A bill of 22.12.2026 would charge 1 % of the customs value to those freed of duty by presidential acts. Not in force when written.
