# Human evaluation 2026-12-24 (rixtrema-42 as evaluator; yardstick: a top agent such as Claude or Perplexity with browsing)

## Qwen4 judge vs human
- sb2: judge 5/10 PASS. sb3 (first 8): judge 8/8 PASS. The judge is lenient: it counts pages on the topic, not
  concrete offers.

## Hand checks
- ru-tickets-watch (Moscow-Kazan, 10 Jan, one way): returns "from" prices off route pages (tutu.ru airline pages,
  rivatravel), not flights on 10 Jan, but the summary claims they match the date. Human: FAIL (no concrete flight,
  date unverified).
- ru-buy-dishwasher (Bosch 45 cm, Kazan, cheap, delivery): the top results are other brands from a category page,
  with no prices. The Bosch items found are SMV (60 cm, not 45 cm) and link to another product (an Oasis page).
  Human: FAIL.
- sb2 weak runs (coffee Nairobi, honey, workwear): 2 leads in 30 min.
  - Coffee read 119 list pages; their names were not followed up.
  - Honey: 44 pages "no readable text" (JavaScript pages, or sites blocking Tor).

## General gaps (not test-specific)
1. Price/offer tasks stop at aggregator "from" prices; dated offers are never opened.
2. Model/spec checks are missing (brand, width): the wrong models get through.
3. Links can point to the wrong item.
4. List pages give names that are never turned into leads.
5. JavaScript-only or Tor-blocked pages are dropped silently.
6. The first search is cut at 120 characters ("under 100 euro" was lost from the owner's request).

## Owner's ticket task, December 26-30 (owner2), compared with my own search
- My reference (Ryanair fare finder, read 12-24 ~12:55 UTC): 26 Dec DBV-KRK 29.79 EUR (FR5916); 27 Dec DBV-STN
  36.99 EUR (FR5966); 27 Dec DBV-DUB 32.82 EUR (FR3881). Ryanair has nothing from TIV.
- Likely but unconfirmed (sites block automated reading): TIV-BEG with Air Serbia / Air Montenegro at about 40-60
  EUR; DBV-ZAG with Croatia Airlines from 48 EUR.

## owner2: the owner's December task (en-owner-tickets-dbv-tiv-dec, 120 min, DGX-6 GPU, ended 14:37 UTC)
Judge: FAIL (1 result, 0 useful). Hand check: FAIL.
- The only result is "Turkish Airlines, $700-800 with a long layover in Istanbul", taken from a TripAdvisor forum thread. It has no date, no DBV/TIV departure and a price 7x the limit. The summary still calls it "the best result".
- Real answer (Ryanair fare finder, 12:55 UTC): 26 Dec DBV-KRK EUR 29.79 FR5916; 27 Dec DBV-STN EUR 36.99 FR5966; 27 Dec DBV-DUB EUR 32.82 FR3881.
- Why it missed (from the run's events, 84 searches, 446 pages, 743 model calls, 45 model errors):
  1. Its must-list was built as "flight; under 100 euro; December 26th; December 30th". Real flights were then rejected as "not flight": DBV-ZAG on kayak x9, JU 601, TK 1054, DBV-LCY, and Air Montenegro routes. A flight failing the "flight" check means the filter is broken. A date range was also read as two separate dates, each one required.
  2. It never opened a Dubrovnik/Tivat departures fare page with dates and prices (Ryanair "flights-from-dubrovnik", airline timetables, fare finders). It opened route pages for London->Dubrovnik and US->Europe (wrong direction) plus generic "best flight search engine" articles.
  3. 118 pages "no readable text" (JS fare pages), 81 Tor 403s.
  4. Its queries looped ("flight booking forums Dubrovnik Tivat ..." many times, "flight flight Dubrovnik Tivat") and kept "2024" in one query.
  5. It read a Vecernji article on Ryanair EUR 15 fares from Dubrovnik (January), but did not use it.
- Compared with a Claude/Perplexity-level agent: those give 3+ dated flights under EUR 100 with booking links. This run gives none.

## sb3b: the 4 cases stopped earlier for heat (DGX-6 GPU, ended 15:09 UTC)
Judge: 4/4 PASS. Hand check: 2 PASS with notes, 2 FAIL.
- en-flight-watch (NY->Miami Jan 10): FAIL. Every price is a "from" price on a route page with other dates (Sep 10, Mar 15, Jan 22, Feb 6, Jan 5). Not one result is a Jan 10 flight. The summary says "$229 price found for one-way on Jan 10", which is false: that is Kayak's generic LGA-MIA route price. This is the same failure as ru-tickets-watch and the owner's December task.
- en-used-rav4 (2019+, under $22k, Denver): FAIL. Only 1 real RAV4 listing: a 2019 LE, $15,999, 64,659 mi, at a carsforsale.com dealer page. The other "results" are not RAV4s (Tiguan, F-150, Volvo XC90, Ioniq at $0, 4Runner at $125 auction bid), and they get the same fit score as the RAV4. The two other RAV4s point at a Craigslist search page, not a listing, and "2025 RAV4 Hybrid $16,950" is not believable. A Claude/Perplexity-level agent gives 3+ real RAV4 listings with links.
- en-plumber (licensed, tankless, good reviews, Denver): PASS with notes. Real Denver plumbing firms with sites and phones (King Rooter, DEFT, Denver Water Heaters, A Clear Choice 4.9, Applewood 4.8). Notes: "licensed" and "tankless" are taken from the firms' own claims. Review evidence is thin (no review counts). One result's name doesn't match its site (Goodfellas -> sunshineplumbingheating.com).
- en-olive-oil-suppliers (Spain, cold-pressed, bulk to US): PASS with notes. Aperoliva states bulk export to the USA. PONS, spainoil.com and Iberica Export are plausible exporters, with contacts. Noise: Artajo EUR 16.30 and Albert EUR 6.49 are retail bottle prices, not bulk. "Aceites de las Heras price 14.584,25 EUR (Importe recibido)" is a subsidy notice read as a price.

## ru14: the Photo Story session's 14 everyday cases (branch suite-ru-everyday c279616, 30 min each, DGX-6 GPU, ended 17:12 UTC)
Judge (a1's strict grade_suite.py): 1/14 PASS (ru-nails-clients). Hand check: 0/14.
- ru-nails-clients (judge PASS): by hand FAIL. The results are a competing nail studio's VK group, a Facebook group for nail MASTERS (competitors, not clients), and event agencies (AllAdvertising, EventPROkat, Reverence, Zyikova event) that have nothing to do with manicure clients in Kirovsky district. No summary.
- ru-winter-tyres: FAIL. No priced 205/55 R16 sets. Two shops share the same 2gis URL. The rest are tyres of the wrong size (215/65 R16, 225/65 R17, 265/65 R17) taken from a vc.ru "best tyres" article.
- ru-handyman-orders: FAIL. The "clients" are forum usernames from old forumhouse/otvet.mail.ru threads with no contacts, plus competitors' VK groups.
- ru-tickets-dbv-milan / en-tickets-dbv-milan: FAIL (1 result: a 23 h bus; and 0 results). Same price-and-date weakness as owner2.
- Others as the judge says: no prices or links (ru-used-phone, ru-bike-week, en-bike-week), messages not written (ru-cleaning, ru-atelier, ru-bakery), too few exact matches (ru-tutor-*).

## it1 — improved find pipeline (e3ba594), 4 of 6 cases (stopped after batch 1 for it2), DGX-6 GPU, 30 min

Strict grader: 4/4 PASS. Hand check (top-agent reference):

| case | hand | why |
|---|---|---|
| ru-tickets-watch | FAIL | top 8 were airline route pages with no price at all (agent.ru, tutu); tutu "от 3 341 ₽" marked as meeting "10 января" because the model's reason only repeated the request; aviasales "от 1 695 ₽" route minimums kept (date unknown) |
| en-used-rav4 | PASS with notes | 7+ real RAV4 listings with prices from autostoday/craigslist (vs 1 in sb3b); still a MAZDA3, a Rogue, a Compass and a VW dealer passed as a RAV4 (it1 code lacked the make/model check, which is in 251bb91) |
| en-plumber | PASS | licensed Denver plumbers, tankless installation stated, contacts |
| en-flight-watch | FAIL | top result a flight-tracking API ("AeroAPI $0.050/result"), which also raised the price alert; the one real Jan 10 fare (AA $815, priceline) ranked below dateless fares; summary said "no result meets every condition" |

Fixes since (all general, unit-tested on DGX-6, 403 tests pass):
- 1f7450b route written with a dash ("Москва — Казань") read as the trip; an offer naming only the end is unknown, not another route
- 15a0831 the same search in other words is made once; offer searches never look for comparison sites / forums / search engines (owner2: 84 searches, most one search reworded)
- 5b0a5ca dates and prices read only from the offer (facts, name, page), never from the model's echo of the request; "не указана/Empty" is no fact; a priced task's offer with no price is no good result
- c323acd an offer not shown to fit what code checks (route, date, price, make, year) ranks last, is never good and never raises the alert
- 393afbc suite runs cases in the order asked
- 92f00a1 merged a1's browse-ru14 (site windows for every task, kiwi forms, shop lists)

## it2 batch 1 — merged agent with site browsing (393afbc), DGX-6, Tor-only Chromium, 30 min

Strict grader 3/4. Hand 1/4:

| case | hand | why |
|---|---|---|
| en-flight-watch | PASS with notes | Kiwi's form over Tor gave 15 real one-way Jan 10 fares (Frontier EWR→MIA 105 €, JetBlue+Frontier JFK→MIA 155 €...) — top-agent quality; but the alert went to a trip.com static row ($37, asked date stamped on it) |
| en-owner-tickets-dbv-tiv-dec | FAIL | kayak.com's static US→DBV round trips ($660+, March) kept at fit 80 with the asked date stamped; Kiwi 0 offers ("any European city" typed into its form); alert on a Dublin (DUB) airport page "15 € - 328 €" |
| ru-tickets-watch | FAIL | aviasales rows for 27 дек / 24 дек KZN→MOW / Самара—Казань / 13 янв all stamped "10.01" at fit 80; alert on a Moscow→St Petersburg fare 1 394 ₽ |
| en-used-rav4 | FAIL | a Nissan Versa, F-150, Honda CRX passed "used Toyota RAV4" because the model's note said "Meets criteria: used Toyota RAV4 (No)"; a RAV4 at "25,893" (no $) not compared with the $22,000 limit |

Fixed for it3: 28dc2f6 + 711e26a site-window fares meet price/route/date checks (route from row/facts/results URL, never the stamped name); a1 e46b536 (rows only from the form's own results, real row dates, Kiwi /anywhere/) and 24c63ee (day ranges, one-way on each day); 0a60742 model verdicts and request echoes stripped from notes, a start with another end is another route; 9adff26 bare-number price facts in the request's money; ed51db6 price differences are no price; d4cc6ed code-written purchase answer with prices + links; bc37253 leads: posts 2+ years old dropped; 2a55743 leads: no reworded/board-swapped repeats; 5728b9a trips: last day + airport departures searches.

## it2 batch 2 (393afbc) — stopped after it, the rest moved to it3

Strict grader (8 cases) 5/8. Hand:
- ru-nails-clients (judge PASS): hand FAIL — wedding/event agencies (acceptable partners) and three LinkedIn HR managers; no woman asking for a manicurist; only 16 searches (site windows slow).
- ru-handyman-orders: FAIL — property developers (застройщики) as "clients"; first search was "застройщики Воронеж".
- ru-buy-dishwasher (judge FAIL on duplicates): hand PASS with notes — 5 real Bosch 45 cm offers with prices on market.yandex.ru; two listed twice under two card addresses.
- en-olive-oil-suppliers (judge PASS): weak — asoliva/europages lists of Spanish exporters, no contacts, 3 searches in 30 min.

Fixed for it3/it4: dfc030c local-service seeds asks → community groups → partners, no LinkedIn, no block-page searches; 2ac33b4 partner types by trade in the profile prompt (checked live: handyman → flat owners, management companies, estate agents, furniture buyers); f82462a same offer + price from a window kept once; a1 381cb9c plain read first, windows only when needed, refused hosts skipped per run (throughput).

## it3 (ba37f55 + a1 24c63ee/e46b536/381cb9c), DGX-6 GPU, Tor-only Chromium, 30 min, parallel 4 — batch 1 + a1's 4 browse cases

Hand (top-agent yardstick):
- a-flights-dbv-tiv-milan (a1): PASS — Kiwi read; nothing from DBV/TIV within 5 h each way (said so), 30 options via Tirana with the ground leg named, 11 exact Kiwi links.
- b-tutor-minsk-ct, c-bike-minsk-keep, d-watch-airpods-3-days (a1): NOT RUN — every .by site (minsk.repetitors.info, profi-bel.by, kufar.by, baraholka.onliner.by, 21vek.by) refuses Tor (curl over the same Tor: no answer in 40 s). Tor-only by the owner's rule; no direct or RU-server route in this run.
- en-flight-watch: PASS — 15 real one-way Jan 10 Kiwi fares (Frontier EWR→MIA 107 €, ...), alert at 107 €, exact links.
- en-used-rav4: PASS with notes — 8 listings meet everything (craigslist 2025 RAV4 Hybrid $16,950, Edmunds 2019 $18,700, Autolist 2020 $20,790...); but links were the list/search page, a VIN report's comparables carried the report's address, Groove's "Market Price" shown instead of its E-Price, parts (floor mat $100, rack and pinion) and a Corolla/Sienna were kept low.
- en-owner-tickets-dbv-tiv-dec: FAIL (honest) — "Nothing meets every condition"; only Expedia airport-page fares without dates ($37 Ryanair DBV→STN) and cheapflights season rows wrongly marked "other date". Kiwi's anywhere page gave 0 fares (a1 found why: Kiwi's results page takes one place only).
- ru-tickets-watch: FAIL — every ticket form "gave no results" (aviasales, tutu, airports.ru, rasp.ru, avticket); only route-page "от" prices; aviasales' Kazan → Moscow page kept for Moscow → Kazan.

Fixed for it4 (unit-tested on DGX-6, 435 tests pass):
1ca1fc6 a season covering the asked days is "not confirmed", not another date; f79b6ed + 071410d routes written in airport/city codes are checked (DBV→STN, /routes/kzn/mow, MOW1001KZN1), a list of another route is skipped before the model reads it; 29d7b3b a price under 1/20 of the run's median is no match and no alert; 37f39a6 the request as a search is no longer cut at 120 characters; 3a8355b the price paid (E-Price, sale price) over a market/old price; 04cb32d list entries get their own page among the page's links (code match, never a model-written link); 242695f another model of the asked make and parts/accessories named after the thing are no offer of it; 47b2ce4 leads: partners chosen by trade (tutor → schools, children's centres; handyman → property managers, estate agents...), handyman/cleaner/baker/dog walker seen as serving private people. a1: 2ee49a7 Kiwi destination grid for "anywhere"; d58a42b the page tried is named when a site does not open; c046ede Yandex Schedules for trips inside Russia and neighbours (dated rows with prices and order links); 9149fae Yandex's check page counts as blocked.

### it3 batch 2 (stopped after it; the rest moved to it4)
Hand: all 4 FAIL — ru-nails-clients 1 lead (a hairdresser's VK group), ru-handyman-orders 1 (a SkyscraperCity forum), ru-tutor-students 5 (rival tutoring centres and an HR job page), ru-bakery-messages 0.
Causes: the handyman and the baker were not seen as serving private people (searches "физические лица Воронеж", "частные лица Тула", LinkedIn "владелец квартиры"); the tutor got the salon's partners (wedding agencies, hotels); RU asks found only salon/tutor directories (23 and 16 "a list of businesses like ours"); a zoon.ru list queued zoon.ru 19 times; list entries of rivals became name searches ("Школа Пифагорум", "Студия красоты Winner"); the group judge rejected "Подслушано Краснодар" and the Krasnodar mothers' chats (0 of 5) and kept a rival tutor's group.
Fixed for it4: 47b2ce4 trades → partners, handyman/cleaner/baker/dog walker serve private people; 44818ee no "<service> вконтакте"; e788cb3 one queue entry per site per list, directory home page = look up by name, local services follow only partner kinds; fe36b34 two community groups, then one ask; 30dfa7a area community groups kept by code for local services.

### it3 strict grader (run 20:35 UTC, agent cases only)
2 of 8: en-flight-watch PASS, en-used-rav4 PASS; en-owner-tickets and ru-tickets-watch FAIL "price alert: none"
(no fare was confirmed on the asked dates: no alert is the honest answer, the grader's alert check counts any price
under the limit), ru-bakery 0, ru-handyman 1, ru-nails 1, ru-tutor 5 (rivals). Same verdicts as the hand check.
grade_suite.py now skips the browse cases' files (id/pass/notes: they grade themselves).

## it4 (up to 30dfa7a + a1 c09bd69/c5920f5/99779e8/5734006), started 20:14 UTC, Tor only

### batch 1 (hand check against a top agent)
| case | verdict | what it gave | why not a top agent's answer |
|---|---|---|---|
| a-flights-dbv-tiv-milan | PASS | honest "nothing direct ≤5 h", real Tirana fares 136 € with kiwi links | - |
| ru-cleaning-messages | FAIL (letters) | 5 partners with contacts (Altyn, Altera, ГиперДОМ, a kvartirka owner, kznrem16) + 5 Kazan groups | letters: sender and recipient mixed («Здравствуйте, Алина … вы работаете втроём» to Altera), invented sender «Алина / Чистый дом Казань», no partner ask; a newspaper and Zelenodolsk УК among results |
| ru-tutor-parent-posts | FAIL (posts) | 6 real TG parents' groups (Подслушано Ростов, МамаЧат, Мамы Ростова …) | almost no VK groups; 8 of 10 drafts went to schools; posts written as replies («Вы упомянули новости о ремонте уличного освещения…»), invented «Ольга»; school lists skipped as rivals |
| ru-atelier-district-posts | FAIL (posts) | 4 real district groups (TG + VK Подслушано/Барахолка Мотовилиха) | a bot as a group; posts invent «ателье «Иголка»», «Наталья», «у остановки»; partners in Izhevsk/Moscow; 2gis DDoS-Guard pages mined as lists |
| ru-bike-week | FAIL | 1: a used Kugoo e-bike 5 000 ₽ (nn.barahla.net) | avito/ozon/dns refuse Tor; the shop reader dropped every bike (title had to contain «взрослый», «б», «у»); the request sentence «Поищи … в течение недели» searched every day; "б" searched |

Fixes after batch 1 (for it5): 86a202a, 9c02980 (blockPage), local-partner town check, f159e10 (partner kinds
not rivals), e585744 (owner: open sites directly when Tor fails), a1 96f4bdb (shop words), 2bb310e (DDoS-Guard =
check), b50071b (a group's own page is its evidence). Posts/letters: design sent to a1 (owner of taskMessages.ts).

## it5 (up to 2a926cf + a1 cherry-picks), started 20:58 UTC, BW_DIRECT=1 (owner 12-24: open sites directly when Tor fails)
Direct from DGX-6: 21vek 200, avito 200 but its search pages say «доступ ограничен», kufar 302, ozon 307 (CAPTCHA in
the window, never passed), dns-shop 401/403, zoon 429, WB 498 (the window still read 40 listings).

### browse cases
| case | verdict | notes |
|---|---|---|
| a-flights-dbv-tiv-milan | PASS | |
| c-bike-minsk-keep | PASS | 97 listings; children's bikes first (a1 fixed: grown-ups first) |
| d-watch-airpods-3-days | FAIL | clones as the lowest price (a1 fixed: copies/clone codes, price floor) |
| b-tutor-minsk-ct | FAIL | repetitors HTTP2 error, profi-bel 0 tutors (a1 fixed: direct retry on reset, PROFILES tab); untested |

### agent batch 1
| case | verdict | what it gave | why not a top agent's answer |
|---|---|---|---|
| ru-used-phone | PASS with notes | 8 refurbished iPhone 13 at 20 995 ₽ on WB, with links | Avito refused the visit and the answer did not say so |
| ru-buy-dishwasher | FAIL | Bosch offers with prices | the plan lost «шириной 45 см»: 60 cm SMS models listed as fits |
| ru-winter-tyres | FAIL | prose (resultKind 'any') recommending «Шина 125/70R16» and wheel rims | "205/55 R16" became "R16"; «комплект из 4 штук … в Новосибирске» read as a trip; «можно б/у» a must |
| ru-bike-week | FAIL | 8 "fits", WB new bikes from 2 000 ₽ | a 20" children's bike first ("взрослый" lost); new bikes listed as meeting «б/у»; 1:8 toy models kept at fit 85 |

Fixed for it6 (471 tests pass, both tsc configs clean): b7b54fc sizes from the request checked by code (tyre size,
number + unit with its dimension), "из" + number is no trip, «можно X» ranks instead of filtering, «дешевле всего» =
purchase, blocked sites named in the answer; 7d08687 adult/child checked by code (offers only), scale models and
toys are not the thing.

### it5 stopped by heat at 21:45 (8 of 16; one 87 C reading; DGX-6's picture checker shares the GPU, never stopped)
Guard now: 2 readings in a row >= 85 C or one >= 92 C.

## it6 (72849cd + a1 up to 6fb0d43), started 21:46 UTC, BW_DIRECT=1, 22 cases

### browse
| case | verdict | notes |
|---|---|---|
| b-tutor-minsk-ct | PASS with notes | 5 profi-bel tutors with profile, rating, reviews, quotes, contact; repetitors.info HTTP2 error (not got around); price for 1 of 5; a company among tutors (a1 fixed: cb243de, e110fa5) |
| d-watch-airpods-3-days | PASS | copies rejected; 21vek «подходящих нет» was right (the original is out of stock, a1 dc058ba now says so); 200 р. used is in kufar's range |

### find re-checks of it5's failures
| case | verdict | what it gave | why not a top agent's answer |
|---|---|---|---|
| ru-used-phone | PASS | 8 refurbished iPhone 13 128 ГБ, ~21 000 ₽, own links | - |
| ru-winter-tyres | FAIL | 205/55 R16 used winter tyres, Novosibirsk, 15–18 k ₽ (drom) | every link is drom's list page (fixed: 304978a Rust link words, a1 cb243de); "15 000*₽* · yes" (7356ca3) |
| ru-buy-dishwasher | FAIL | honest "nothing meets all", closest marked "не подтверждено: шириной 45 см" | the shops recipe rejected 12 real Bosch 45 cm on WB as "a part" (a1 daec4cb); list heading "45 см" not used (3fcfe57) |
| ru-bike-week | FAIL | WB bikes ≤ 7 000 ₽, "взрослый" a condition, «б/у» a wish | a 20" bike first and a 1:8 toy kept (shops; a1 58161ee); "mfreeze" (poster) as an offer, avito/ozon/dns not read and unsaid (4780bfc) |

### local services (writer efd5091; posts/letters before 625a76c/72e7f12)
| case | verdict | what it gave | why not a top agent's answer |
|---|---|---|---|
| ru-tutor-parent-posts | FAIL | 2 parents' TG groups + 2 flea markets, 4 posts with no invented names | posts open with heating/colds tips, "по адресу [имя]", «Буду рад», "Добро пожаловать" titles; no VK parents' groups; a Donetsk school as a partner |
| ru-atelier-district-posts | FAIL (posts) | real district groups: Подслушано/Барахолка Мотовилиха (VK+TG), Подслушано Пермь | same post faults; a bot as a group; a wedding salon's VK group got a post |
| ru-cleaning-messages | FAIL (letters) | TG city/parents' groups, Этажи, a kvartirka owner, a renovation crew | a 3-person team writes «я увидел», «я сам»; «вы упомянули»; no ask; Этажи got 3 letters |
| ru-handyman-orders | PASS with notes | Voronezh TG residents'/mothers' groups, ВЖКК, УК, estate agents | no residents' own asks, no furniture shops; "Управа района" (government) as a partner; ВЖКК three times |

Fixed for it7: 625a76c posts (tip from the trade, contact line by code, no gender, no greeting title), 8d34834
partner's town in its name, 72e7f12 letters (team voice, no reply, the ask, short recipient name), 89c09f4 one
message per organisation, no post in a business's group, 1531a2f bots are no groups; a1 2c78fdf, c3a8f6c, 00d56b6,
d2360a8, 2b02a28.

### it6 local services, batch 3
| case | verdict | what it gave | why not a top agent's answer |
|---|---|---|---|
| ru-nails-clients | FAIL | 6 Samara TG groups (mothers, Подслушано, the Kirov district channel), event agencies | no women asking, no Kirov VK groups, no photo studios/fitness/hairdressers; a metrology firm (HR "partner"); a Tolyatti agency passed as Samara (its page's menu said Самара: 1a842c7) |
| ru-tutor-students | PASS with notes | Krasnodar TG groups (Подслушано, mothers, flea market), kindergartens, a children's centre | no parents/adults asking; «Центр развития Перемена» may be a rival |
| ru-bakery-messages | FAIL (writing) | Подслушано Тула (TG/VK/FB), Tula parents' VK, wedding/event agencies | posts: milk-quality tip, «могу заказать торт», placeholders; letter to an event studio: «Я видел, что вы упомянули», advice to them, «Я сам занимаюсь пекарем», no ask (fixed by 625a76c/72e7f12) |
| en-handyman-messages | FAIL (letters) | Leeds letting agents and property managers with contacts | Stoneacre's message to facebook.com/rightmove.co.uk (9f6e061); one letter without a question; no residents asking |

### Fixes after it6 batch 3 (for it7)
| fault seen | fix |
|---|---|
| one firm listed 2-4 times (Stoneacre in "Chapel Allerton, Leeds" / "Leeds" / "LS15"; IRINA KULIKOVA / Ирина Куликова; ВЖКК Voronezh / Воронеж) | 19e5da7 sameFirm: Latin-letter firm words, a shorter name may begin a longer one, towns by shared stems; a local search ignores the town |
| a leads run ended with a bare table | cdcaf2a, 4516a59 code-written summary: counts by kind, best three, messages written, what was not found and where people ask |
| a tutor asking for parents' VK groups and TG chats got one "мамы ... чат" search | 493cd6b children's services search parents' groups first |
| a home manicurist's partners: "companies: staff gifts", a metrology firm | c2f4d06 beauty masters' partners: bridal shops, photo studios, gyms, cosmetics shops (salons keep the default) |
| windows-1251 pages read as "????" by the plugin's reader | ab58ee2 decode_page by header or meta charset (bw_web needs a restart) |
| one drom list read twice, once under "&amp;" | cccc3cc plainUrl before keying and reading |
| every drom tyre skipped as "not a set of 4" | fadc93f code quantity check (same count yes, other no, silent unknown) |

Looked at and left: public Telegram previews (t.me/s/<channel>, ?q=) for people asking. Krasnodar's channels gave news, no asks;
chats have no preview. The summary now tells the person to join the chats and answer there.

### it6 batch 4 (bike, tickets)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| en-bike-week | FAIL | 8 "fitting" bikes, all ebay.com in the US, priced in $ | Manchester: Gumtree, eBay UK, Preloved under £80; two helmets and a unicycle among the results | 1f59876 (home market from the one named country; bike accessories are parts) |
| ru-tickets-dbv-milan | FAIL | "nothing found", kupibilet refused | exa.ai showed dated itineraries DBV→MXP/LIN/BGY on Dec 26–28 (OU 669 + FR 6000 via ZAG, 3h 05m; JU 723 + JU 418 via BEG, 4h 45m) | 2f748bc (trip ends by airport codes), ad9400d (ways without a fare) |
| en-tickets-dbv-milan | FAIL | one "fitting" fare: Vueling US$80, 12h 25m one-way | breaks the 5-hour limit, which the plan held as a wish; "arrival in Milan" left to the model | 2f748bc (trip time code-checked, "arrival in" is a trip end) |
| en-owner-tickets-dbv-tiv-dec | FAIL | nothing for Dec 26–30; August fares; Helsinki→Dubrovnik (wrong way) | a top agent lists the Dec 26–30 departures (exa.ai TIV/DBV boards) with fares where shown, and says where to check the rest | ad9400d (a list headed with the asked day dates its entries; ways shown) |

### it6 batch 5 (watches, car, suppliers)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-tickets-watch | FAIL (day 2) | day 1: DP 6843 1 694 ₽, SU 1282 4 537 ₽ (travel.yandex links) and train 130Х 3 238 ₽ as fits; day 2: "nothing meets" | rasp showed a CAPTCHA on day 2 and the day-1 fares vanished from the answer; a train listed for a plane ticket | c58aa0b (earlier fits kept, marked "not rechecked today"; plane vs train/bus checked by code) |
| en-used-rav4 | FAIL | 8 "meet every condition", in CA, TX, FL, VT, PA, OH | near Denver was left to the model; Denver, Longmont and Loveland cars were there but not first | c58aa0b ("near <city>" checked by code: another state or metro area is a no, an unknown town is not a fit) |
| en-flight-watch | PASS with notes | Kiwi Jan 10 fares EWR/LGA/JFK→MIA with links | the same itinerary twice at 113/114 € and 157/158 €; 18–27 h connections ranked by price only | 46ba356 (one timed itinerary within 3% is one result) |
| en-olive-oil-suppliers | FAIL | PONS, Mueloliva, Coreysa, Olinexo, Aceites Málaga and others | an Amazon search page and 500 ml bottles kept as bulk suppliers; the model's summary said nothing met every condition and put the Amazon bottle second | d43d5af (shop products skipped in firm searches; firms answered by code with contact and link) |

## it7 (488965e + a1 58161ee; charset decode live), started 00:30 UTC 12-25, BW_DIRECT=1, 20 cases, par 4
Fixes made during it7 (for it8): c58aa0b, 46ba356, d43d5af, 834195d, 122f1c7 (plugin clean() spacing, a1's find),
f171175 (site-window offers: market, part, audience, code checks), bf4bfb6, 1b69e06, a1 8d2b02e (as 8f415e0: GB shops,
asked currency, bicycle = bike, helmet = accessory), a113532.

### batch 1
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-buy-dishwasher | PASS | 8 Bosch 45 cm offers from 40 703 ₽ (SPV2IKX10E, SPV2HMX42E, SPS2HKI42E…) with WB links | all from WB (Avito, Ozon, DNS refused, named) | — |
| en-bike-week | PASS with notes | Gumtree Manchester bikes £30-50 (Carrera Valour, Rockrider 100, KS road bike) | "Bike parts" listing first; links to the search page, not each listing; "not confirmed: adult bike" under "Meet every condition"; the site window searched ebay.com/amazon.com in $ | a113532, f171175, a1 8d2b02e; listing links likely glued card text (122f1c7) |
| ru-winter-tyres | FAIL | one fit: used Nordman 5 set of 4, 25 051 ₽ (WB) | new 205/55 R16 tyres at 3 837-6 600 ₽ each (≈15-26 k for 4) on market.yandex were left "unconfirmed"; "205 55 16" sizes read as none | a113532 (set's cost from the price each, sizes as ads write them) |
| ru-bike-week | FAIL | day's answer: «Велокомпьютер» 399 ₽ first, Kugoo V3 e-bike, Stels 230 5 000 ₽ (Нижний Новгород) | WB adult bikes 3 000-6 000 ₽ found on an earlier day were dropped (WB refused that day); a bike computer as a bike | bf4bfb6 (bike accessories), a113532 (confirmed only), c58aa0b (earlier good offers kept) |

### batch 2 (tickets)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| en-tickets-dbv-milan | FAIL | trip.com "Displayed flight fare … Dec 27/28" US$112 4h 45m; ways JU 723+JU 418 via BEG, OU 384+AZ 2092 via FCO | a round trip: no fare home (Dec 31/Jan 1) and no total; fares named by the model, not by flight | 277dcd9 (return trips both ways, total against the limit) |
| ru-tickets-dbv-milan | FAIL | nothing on Dec 27–28; Ryanair €71 / Kiwi "от $94" for January; uniticket "EasyJet U2 2938 от 4 733 ₽" undated | no way back; exa.ai's dated itineraries not found this time (kupibilet, skyscanner refused) | 277dcd9 |
| en-owner-tickets-dbv-tiv-dec | FAIL | 2 "fits": tickets.lv DBV–Krakow "from €33", Volotea Athens "€77 (return)"; August Ryanair fares | both "met" Dec 26–30 on the model's own words ("implied by context"); no real Dec 26–30 departures | 076dd67 (model-written dates: hedged or echoed ones are no evidence) |
| ru-tickets-watch | FAIL (partly fixed) | both days DP 6843 1 694 ₽ and SU 1282 4 537 ₽ with travel.yandex links; train 130Х 3 238 ₽ twice | a train listed for a plane ticket; rasp names run together | c58aa0b (plane vs train), 122f1c7 (clean() spacing) |

### batch 3 (car, suppliers, local groups)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| en-used-rav4 | FAIL (fixed for it8) | TX, CA, FL and VT RAV4s under "Meet every condition" with "not confirmed: near Denver"; Franktown CO fifth | it7 code: near Denver still left to the model | c58aa0b (near by code), a113532 ("may fit" apart from fits) |
| en-olive-oil-suppliers | FAIL | 3 results: Origin Oliva, pons1945.com and "N/A" (nhs.uk common cold page); model summary | ~110 Spanish producers on lists (pharmchoices, ensun, olivaoliva, olivendo) skipped as "not export to US": the plan made "export to US" a *named* condition (token US) that every entry failed by code | dde508a (a country is a market, never a named thing; "N/A" is no name), d43d5af (firm digest) |
| ru-atelier-district-posts | FAIL | 16 Perm-wide groups (Подслушано Пермь, барахолки, Шабашка) incl. 2 of Индустриальный район; 12 card posts to members (generic tips, "[телефон]"); chat drafts written as replies ("Вы упомянули, что…") | no Мотовилиха group searched ("в Мотовилихе" was not read as a district); another district's groups labelled "Пермь, Мотовилиха"; rival ateliers looked up by name | c19c7b7 (district from the plan's area, «подслушано Мотовилиха»; another district -25; a group's place as it names it; chat drafts = posts to members) |
| ru-tutor-parent-posts | PASS with notes | 15 Rostov groups: МамаЧат, mamy_rostova, Мамы Ростова, Городской родительский комитет, school40rostov, Школа № 43, rostov_kids…; 12 card posts to members | «Пряник: английский для учителей и репетиторов» (a group for tutors) kept; барахолки among parents' groups; one chat draft about a flamingo story | c19c7b7 (a group for the trade's own people is no client group; chat drafts = posts) |

### batch 4 (local services: cleaning, nails, bakery, handyman)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-cleaning-messages | PASS with notes | 17 Kazan groups (Подслушано, kazan2, мамочки), 11 repair firms as partners for after-renovation cleaning, a посуточно host; 6 posts, 4 letters | a letter to info@opinions.ru as "Ремонт Сити Казань" (the directory's mailbox); a building firm taken for a person got a "reply" by phone; chat drafts open with «Вы упомянули» about their site | f62fbe5 (directory mailbox not the firm's; person off a thread gets a message; «вы упомянули» to a business rewritten) |
| ru-nails-clients | PASS with notes | 18 Samara groups incl. Подслушано Кировский район ×2 and «Кировский район Вконтакте»; wedding/event agencies as partners | the district's VK groups at fit 44 below city-wide Telegram chats (VK never opened); admkir63 is the district administration's channel | 909c8f4 (public VK communities opened) |
| ru-bakery-messages | PASS with notes | Tula groups (Подслушано, Мамы и дети, Сообщество мам), party/event agencies as partners with 7 messages | wedhub's 404 page and big-book-relax.ru's /svadebnye-agentstva/ catalogue kept as partners; one message «Вы упомянули…»; gendered «Обратил внимание… я сам» flagged | ea9b4ef (404 page and portal section are no firm) |
| en-handyman-messages | FAIL | Leeds mums groups; letting agents/property managers as partners; "Flat Pack Assembler" first as a customer; 5 Reddit "people looking" | Flat Pack Assembler is a rival; 4 of 5 Reddit people asked about short-let rooms; the 5th thread is from 2023; "hireful" is a job ad with job boards' mailboxes | f62fbe5 (trade from "I'm a…", no job ads), ea9b4ef (asks for the trade; Reddit id → year) |

### batch 5 (handyman orders, tutor students, used phone, flight watch)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-handyman-orders | PASS with notes | Voronezh groups (Подслушано ×2, Мамы, Шабашка, барахолки); УК, ТСЖ and estate agencies as partners | a state housing inspectorate and a УК directory (Регоператоры.ру) as partners; info@holme.ru and support@cian.ru as firms' mail; a pet-adoption group | 5219e4c (authorities), f62fbe5 (directory mailboxes) |
| ru-tutor-students | PASS with notes | 26 Krasnodar groups: school chats (school31_krd, maoy_sosh43), Подслушано, мама-чаты | 19 kindergartens as partners of a tutor for grades 5–11 and adults | 5219e4c (preschool partners only when small children are asked) |
| ru-used-phone | PASS with notes | 8 iPhone 13 128 GB from 20 988 ₽ (WB "Восстановленный") | refurbished shop offers, no private ads: Avito, Ozon, DNS refused (named) | — (Avito refuses; never bypassed) |
| en-flight-watch | PASS with notes | Kiwi Jan 10 EWR/LGA/JFK→MIA from 105 € | the same itinerary at 105/106 € twice; 18–27 h connections ranked by price; no nonstop shown (Kiwi read sorted by price only) | 46ba356, 834195d; nonstops: asked a1 (Kiwi recipe) |

### it7 by hand: 10 of 20 PASS or PASS with notes (batch 1: 2/4, batch 2 tickets: 0/4, batch 3: 1/4, batch 4: 3/4, batch 5: 4/4). Fixes for it8 are listed above; it8 (dbe1820 + a1 bastywin-browse HEAD, plugin rebuilt) started 03:12 UTC; 5219e4c waits for it9.

## it8 (dbe1820 + a1 bastywin-browse HEAD, plugin rebuilt), started 03:12 UTC 12-25, BW_DIRECT=1, 20 cases, par 4

### batch 1 (shopping)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-buy-dishwasher | PASS | 17 Bosch 45 cm built-in machines from 40 490 ₽ (coxo.ru SPV2IKX10E), then WB 40 703 / 42 076 / 44 832 ₽ | — | — |
| ru-winter-tyres | FAIL | 1 "fit": WB Nordman 5 205/55 R16 "БУ КОМПЛЕКТ 4ШТ" 25 051 ₽ labelled «новое»; kolesa495 used Dunlop 4 000 ₽ each as "may fit"; tyre-fitting places (Катки54 300 ₽) as close offers | only 4 searches in 30 min, only the request carried 205/55 R16; two of four went to the plan's service kinds ("б/у шиномонтаж", "avto-сервис"); a used set shown as new | 44b1db3 (a service is not the thing; "БУ" is used), 67ce74b (spec in the buy query, no service kinds), a1 0b1be31 (a title saying БУ wins over «новое») |
| ru-bike-week | PASS with notes | Nizhny listings found (Forward Hardi 2 500 ₽, Stels 230 5 000 ₽ on vkupiprodai, barahla); WB bikes from 3 000 ₽ | #1 "fit" was a KMC chain; WB "велосипед горный" 3 000 ₽ counted as meeting «взрослый» without saying it; the local used bikes at fit 64 below them | 3d6e31c (components named first; an open condition keeps a row below the fits) |
| en-bike-week | FAIL | 51 "fits", eBay UK rows: brake pads first, a Bristol bike, US / Israeli / Chinese listings, a bike frame, a passenger seat; Marple, Bolton, Swinton bikes at fit 64 | the part, the town and the country were never checked on site-window rows; UK-wide used auctions with no town ranked over the Manchester ones | 3d6e31c (components, another town's pickup), 404b8e2 ("from <country>" wins over the shop's address, parts named last, a used one with no town stays open) |

### batch 2 (tickets)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| en-tickets-dbv-milan | FAIL | "nothing meets every condition"; obilet Tivat 08:10 → Malpensa 19:50 166 € as "may fit"; Kiwi Podgorica → Bergamo 27.12 19:10–23:00 (3h 50m) + Malpensa → Podgorica 31.12 20:40–22:25 (1h 45m), 135 € for both, under "also close"; "no fare home was found" | an 11 h 40 m flight left "unconfirmed" against 5 h; the one real round trip inside both limits (through Podgorica, a nearby airport) not presented as a way; Kiwi's 34 other round trips were all over 200 € | c73a231 (clock spans over the limit are a no), 2372615 ("Through a nearby airport" section; asked a1 for a 'ground' fact on nearby-airport rows) |
| ru-tickets-dbv-milan | FAIL | 7 rows: Kiwi Tivat → Malpensa on 7 Jan; "Trip.com — до 200 евро", "edreams.it — цена не указана", a Yandex search results page as the closest | the request's own limit read as a price; a site's home page and a search page listed as tickets | c73a231 (a limit is no price; search pages never results; the closest need a price and a thing's name) |
| en-owner-tickets-dbv-tiv-dec | PASS with notes | 7 Kiwi fares on the asked days under 100 €: Dubrovnik → Dublin 42 € (27.12), London 46 €, Split 55 €, Zagreb 82/85/99 €, Kraków 84 €, each with its Kiwi link | Kiwi's any-city search ran from Dubrovnik only (Tivat departures only from schedule pages); fares show no airline or time | asked a1 (Kiwi from each start) |
| ru-tickets-watch | PASS with notes | 10 Jan: Победа DP 6843 07:05–08:45 1 694 ₽, Аэрофлот SU 1278 6 735 ₽, SU 1280 7 371 ₽, travel.yandex links | rasp row names run words together ("э коном от Купи") | a1 (rasp recipe text) |

### batch 3 (car, suppliers, local groups)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| en-used-rav4 | PASS with notes | 5 fits: carsforsale.com 2020 RAV4 LE $18,950 (49k mi), XLE $18,950 / $18,999, a Denver craigslist 2025 RAV4 Hybrid $16,950 | the first "fit" is cars.com's search page priced "$8,999 - $40,000"; a 2025 hybrid at $16,950 not flagged as unlikely; the three carsforsale cars share one link | fd1c3be (a price range fits only by its top) |
| en-olive-oil-suppliers | PASS with notes | 87 Spanish producers and exporters with phones/e-mails: Tierra Callada, Aperoliva (bulk export to the USA), Aceite Artajo, Aceites Albert… | "None confirms every condition": "olive oil" itself was a condition left unknown on every producer | fd1c3be (a firm is not checked for its own kind) |
| ru-atelier-district-posts | FAIL | 14 Perm-wide groups (prm301, permyaky59, Подслушано Пермь, барахолки, мамы), one atelier as a company, 12 posts | still no Мотовилиха group searched (the plan kept "Пермь" alone); yell.ru's "top ateliers" list mined and 4 rival ateliers looked up across ~20 directory pages | f19e693 (district read after the town; a directory page of the trade is a rivals list) |
| ru-tutor-parent-posts | PASS with notes | 16 Rostov groups: МамаЧат, mamy_rostova, Подслушано, school40rostov, school6_rostov, Школа № 43, Городской родительский комитет; 12 posts | kindergartens (Фея, № 288) as partners of a tutor for school pupils; a "подготовка к школе" group (a rival) among parents' groups; VK groups at 44 (VK asked for a human check) | 5219e4c (preschool partners only when small children are asked) |


### batch 4 (local services: cleaning, nails, bakery, handyman)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-cleaning-messages | PASS with notes | 14 Kazan groups, 10 estate agencies as partners, 5 posts + 5 messages | one letter addressed to hr@abdev.ru; gendered «я обратил» / «я видела» although the sender writes «у нас» (flagged, not rewritten in 2 rounds); post checks asked for the words "небол, клини, компа, челов" | fe421c8 (no offers to hr@/noreply@; 3 rewrite rounds; business words are no trade words) |
| ru-nails-clients | PASS with notes | 15 Samara groups, fitness/yoga studios as partners; no drafts (none asked) | admkir63, the district administration's channel, ranked first among residents' groups | 66edca2 (an authority's own channel ranks below residents' groups) |
| ru-bakery-messages | PASS with notes | 7 Tula groups, 9 wedding/party agencies as partners, 1 post + 9 messages | several drafts kept flagged problems (no question at the end, «я увидел», «вы упомянули»); «Счастье детям» from two directories got two messages, one to a cut-short number (+795091183); a wedding tour operator's directory page got a public «reply» | fe421c8 (3 rewrite rounds), 4bbb81d (cut numbers, one firm after its trade's words), b817213 (reply only in a thread) |
| en-handyman-messages | FAIL | 8 leads: letting agents, property managers, private landlords' names from Unipol; one group (Leeds Rentals) | the model's profile made a handyman for homeowners a B2B service: letting agents labelled "people looking", landlords looked up by name, no residents' groups | 3896cd6 (the request's own "I'm a…" trade wins over the profile; firm names are businesses) |

### batch 5 (handyman orders, tutor students, used phone, flight watch)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-handyman-orders | PASS with notes | 11 Voronezh groups (Подслушано ×2, мамы ЖК Озерки, Мамы Чат, Шабашка), 5 VK flea markets at 44; УК and estate agencies as partners | awega.ru's page of «ВЕРТИКАЛЬ, УПРАВЛЯЮЩАЯ КОМПАНИЯ» named «Издательство «АВЕГА»»; «ИП КРАЙНОВ недвижимость» and «Агентство «КРАЙНОВ недвижимость» as two partners | afdd6fd (a looked-up entry keeps its name), 1c5b550 («агентство», «АН» are forms) |
| ru-tutor-students | PASS with notes | 27 Krasnodar groups (school31_krd, Подслушано, мамы, барахолка); 2 schools as partners | 13 kindergartens as partners of a tutor for grades 5–11 and adults; Maximumtest (an online exam school) under «Ищут»; Academic British Centre (a language school) as a client | 5219e4c (in it9), 09136d3 (a business is never one of the people who look) |
| ru-used-phone | PASS with notes | 21 WB «Восстановленный» iPhone 13 128 GB from 20 988 ₽; perehvat.store used ones 14 000–17 000 ₽ as "may fit"; Avito, Ozon, Market, DNS refused (named) | two Youla ads in Moscow (27 800 ₽, 23 000 ₽) opened and dropped without a word; perehvat's «Б/у» left "not confirmed: б/у" | 3fe3c3b (an offer's title keeps its commas; skips logged), a7ca54b (a listing's own «б/у» stays) |
| en-flight-watch | PASS with notes | Kiwi Jan 10: Frontier 106 € (1 stop, 7h 35m) first; Quickest: American JFK→MIA nonstop 06:00–09:15 182 € | 10–28 h connections at 112–154 € listed above the nonstop; a business-class route page ($815) and an Indian site's fare in rupees as "may fit" | 6f019c4 (far longer and no cheaper: counted, not listed), e6f10ef (no business class unless asked), 4f2ff48 (other money after) |

### it8 by hand: 14 of 20 PASS or PASS with notes (batch 1: 2/4, batch 2 tickets: 2/4, batch 3: 3/4, batch 4: 3/4, batch 5: 4/4); it7 was 10/20. it9 (afdd6fd + a1 bastywin-browse 0697c1b) started 05:53 UTC 12-25; 3fe3c3b, 1c5b550, 09136d3, a7ca54b wait for it10.

## it9 (afdd6fd + a1 bastywin-browse 0697c1b), started 05:53 UTC 12-25, BW_DIRECT=1, 20 cases, par 4

### batch 1 (shopping)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-buy-dishwasher | PASS | 18 Bosch 45 cm machines from 40 703 ₽ (WB SPV2IKX10E), then 42 076 / 44 832 ₽ | — | — |
| ru-winter-tyres | PASS with notes | 26 winter tyres 205/55 R16 from 3 876 ₽ (ATTAR W01, Lanvigator, Mirage) on market.yandex.ru; the buy search carried the size | a price of one tyre shown as meeting «комплект из 4 штук» with no total; 1 400-character tracking links; no used set (Avito refused) | 472313f (a shop row that says no set is one piece, ×4 shown; tracking parts dropped) |
| ru-bike-week | FAIL | Nizhny bikes found (Hot Wolf 990 ₽, Stels 4 350 ₽ seen in the run) | #1 and #2 were bike shops from a jsprav directory priced by their ratings «2.50», «3.00»; a bike battery and a Segway e-scooter listed as fitting | 94c1615 (a bare small number is a rating; "X для велосипеда" is an accessory; a list's other kind is not the thing) |
| en-bike-week | PASS with notes | 11 Gumtree Manchester bikes £55–70 (Old Trafford, Stretford), all whole bikes | one Muddyfox listed twice ("Unnamed …") | f0bc205 |

### batch 2 (tickets)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-tickets-dbv-milan | PASS with notes | "nothing meets every condition"; "Через ближний аэропорт": Tirana → Milan 27.12 + Milan → Podgorica 31.12 from 55 € for both, the 4 h road to Tivat named | the road + flight (≈ 6 h) not set against the 5 h limit; «Обратных билетов не нашлось» under round trips that include the flight home; Air Serbia of 5 February (dt=2027-02-05 in its link) "date not confirmed" | ce1e263 (road added to the flight against the limit; round trips' way home counted; 1,5 ч = 90 min), d1f380f (a link's day is the fare's day) |
| en-tickets-dbv-milan | PASS with notes | the same three Tirana round trips (55/64/68 €) with the road; an exa.ai itinerary JU 418 via Belgrade 4h 45m on Dec 28 as a way | trip.com's "based on average prices" US$130 as "may fit"; booking.com calendar cells "Sun 25", "Sat 26" as tickets; same back-section and road-limit notes | ce1e263, d1f380f (an average is no fare), 7a58793 (a calendar cell named by the route, its day judged) |
| en-owner-tickets-dbv-tiv-dec | FAIL | Kiwi fares on the asked days were found (Dublin 42 €, London 46 €, Tivat → Belgrade 55 €) | getflydown entries "listed for €29.98 for Feb 5 – 8" passed as December 26–30 and topped "meets every condition"; departures-board ways "OU 661 · Scheduled" with no destination | d956d29 (date evidence read by sentence), 7743d6a (a way says where it goes) |
| ru-tickets-watch | PASS with notes | Победа DP 6843 SVO 07:05 10 Jan 1 694 ₽; the same fare 11–13 Jan as other dates | only one airline on the day (it8 had Aeroflot too); Икар «Сб» (Jan 10, 2027 is a Sunday) left "not confirmed"; a Smartavia rasp row 9:40–18:00 | c9229c9 (a1 ae91baa: clock never glued to a word, runsOn), e00e885 (weekdays rule out the day; clashing times flagged) |

### batch 3 (suppliers, cars, groups)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| en-used-rav4 | FAIL | 19 "meet every condition" around Denver (autostoday Westminster/La Salle, carsforsale Aafi 2019 LE $15,999, cargurus, craigslist) | the five shown led with "2024 RAV4 XLE — $9,000" and "2026 RAV4 XLE — $15,727" (no such car at that price: a tile's figure or a bait), and one 2019 Limited with 40,387 mi twice at $11,499 and $13,450; links are the town pages, not the cars | a246a70 (one mileage = one car; a price under 0.6 of the others' median is flagged and listed after the believable ones) |
| en-olive-oil-suppliers | PASS with notes | 2 meet everything: Balcón del Sur (contacts), pons1945 (US arm casaponsusa.net); Coreysa, Mueloliva, Olinexo, MADELPA, Almazara de Bornos and ~90 more producers | "likely" #1 was Caparrós, a fruit-and-vegetable farm; COOSUR "shipments to the United States" at 54 not shown; 8 PDO denominations "met" export to the US; a truffle grower, a sunflower-oil packer and a cosmetics wholesaler among the cards; 5 searches in 30 min | a246a70 (origin labels are no firms; a firm whose own words name another trade is kept 20 lower; meets-everything before still-to-confirm) |
| ru-tutor-parent-posts | PASS with notes | 14 Rostov groups: Подслушано, mamy_rostova, rostov_kids, rostov_mom, Я-мама, Городской родительский комитет, a school's parents' chat; 12 non-pushy posts with a tip and the tutor's line | school No. 61 three times and kindergartens as partners (only groups were asked); the official channels of schools 40 and 43 got posts; one post said one sentence twice | 82eab34 (groups-only requests search no partners; one numbered school; a school's own channel is official; repeats flagged in posts) |
| ru-atelier-district-posts | PASS with notes | Мотовилиха found at last: t.me/motovilihin (4 338 members) and VK «Подслушано Мотовилиха», then Perm-wide Подслушано, От мамы к маме, барахолки; 12 posts | 8 of 19 searches on clothes shops and wedding salons, two of them as "person" partners; a dress shop's VK group and the Industrial district's group got posts; «Буду с удовольствием помочь», a post that says «Я занимаюсь ремонтом одежды» twice | 82eab34, c9569ee (a partner is a business; a shop's own group ranks low) |

### batch 4 (local services: groups, partners, letters)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-cleaning-messages | PASS with notes | 16 Kazan groups (Подслушано Казань ×3 with 20–122k, mothers' chats), partners Этажи, Профф-Ремонт, СОМИО; 4 letters in the team's «мы», with a plain ask | Этажи three times (its TG channel as a "group", Yandex, a directory); one letter «Видел, что вы…» for a team; Управдом+ in Zelenodolsk | c3b3c53 (a company's own channel is no community) |
| ru-nails-clients | PASS with notes | 3 women asking for a manicurist (mom.life), Подслушано Самара, mothers' chats, «Женский чат Самара», two Kirovsky-district VK groups; the district administration's channel now 55, below the residents' | 13 wedding and event agencies as partners, most of kind "person"; one asker in another district; the district's VK groups at 44 under city-wide TG | c9569ee (a partner is a business) |
| ru-bakery-messages | FAIL | Подслушано Тула, mom_tula, 3 mothers' VK groups; wedding and party agencies | the letter to WEDISSON offered "чек-листы" and never named a cake; NP-bride was offered «выпечка к случаям переезда или ремонта»; a restaurant manager's résumé got an offer; «Обратила» / «обратил» for a sender of unknown gender; a cake shop's channel (Elza.ekler) got a post | c3b3c53 (a letter must name the offer; résumés skipped; «Имя, обратил…» flagged; a cake shop is a rival) |
| en-handyman-messages | PASS with notes | Leeds Mums Group, Leeds Community Group and Forum, Adel, Middleton and South Leeds community groups; Leeds block and property managers, estate agents as partners with 10 polite letters asking for referrals | an HOA manager in Mountain Brook, Alabama (near Leeds, AL) got a letter; "Your Local Handyman" (a rival's ad) as a group; letters say "fixing taps, flat-pack" twice | c3b3c53 (another country is no partner) |

### batch 5
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-handyman-orders | PASS with notes | Подслушано Воронеж ×2, mothers' chats incl. «ЖК Озерки», Детская барахолка; УК and ТСЖ, estate agencies as partners | ТСЖ «Вертикаль» twice, РЕСурс недвижимость twice (1c5b550 waits for it10), an УК in рп. Латная; no order boards (Avito Услуги, Profi, YouDo) named for "где найти заказчиков" | 6a7751b (a legal form written out is its short form) |
| ru-tutor-students | PASS with notes | school31_krd parents' channel, 4 mothers' chats, Барахолка Краснодар (16k); 24 groups | 9 kindergartens and 4 art schools as partners of a tutor for grades 5–11 and adults (the added partner kinds brought them back); a school's own channel (МАОУ СОШ 43) at 65 | 6a7751b (no preschool kinds added), 82eab34 (a school's own channel is official) |
| ru-used-phone | PASS | 13 Avito Moscow listings of iPhone 13 128 GB from 14 000 ₽, each its own ad link; perehvat.store used ones as "may fit"; farpost, Ozon, DNS named as refused | — | — |
| en-flight-watch | PASS with notes | 26 fares on Jan 10: Frontier EWR→MIA 109 € (7h 35m, 1 stop), American JFK/EWR→MIA 182 € direct (3h 15m) | the same Frontier flight at 109 € ("found on an earlier day") and 110 € ("NEW"), each Kiwi row twice | 6a7751b (one flight seen again takes today's price) |

### it9 by hand: 16 of 20 PASS or PASS with notes (batch 1: 3/4, batch 2 tickets: 3/4, batch 3: 3/4, batch 4: 3/4, batch 5: 4/4); it8 was 14/20, it7 10/20. FAIL: ru-bike-week, en-owner-tickets-dbv-tiv-dec, en-used-rav4, ru-bakery-messages, all fixed for it10 (started 08:39 UTC 12-25 at 646cce3, BW_DIRECT=1); 6a7751b waits for it11.

## it10 (646cce3: all fixes to c3b3c53, a1 to ae91baa), started 08:39 UTC 12-25, BW_DIRECT=1, 20 cases, par 4
### batch 1 (shopping)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-winter-tyres | PASS | 27 winter tyres 205/55 R16, each "за шт. · 4 шт. ≈ …": MIRAGE 15 952 ₽, ATTAR 16 228 ₽, Cordiant Snow Cross 2 17 636 ₽ for four (market.yandex.ru) | used sets ("можно б/у") not found: Avito and drom were not reached; 4 searches in 30 min | 1f38ced (ad tag out of links) |
| ru-buy-dishwasher | PASS | 21 Bosch 45 cm machines from 40 703 ₽ (WB SPV2IKX10E), then 42 076 / 44 832 ₽ | kazan.1000v1.ru «50 778 р.» shown as "currency not shown" | 1f38ced |
| ru-bike-week | PASS with notes | Nizhny used bikes: Stels 230 5 000 ₽ (vkupiprodai), Rush Hour 27.5 6 700 ₽, BMX 6 900 ₽; WB Stels 4 350 ₽ (was FAIL: ratings as prices) | a listing of transistors (ГТ703, КТ602Б) at 100 ₽ under "may fit" | — |
| en-bike-week | PASS with notes | 12 Gumtree Manchester bikes £40–60 (KS road bike, Apollo Transfer £58.50 in Egerton) | four links are Gumtree search pages, not the ads; a 2021 Specialized Pitch Expert at £50 not flagged as unlikely | — |

> Owner 12-25 10:44 CET: no release until the gains level off. Plateau = two rounds in a row at 17/20 or better that differ by at most one case, every remaining FAIL down to the small model's limits rather than a general code bug. Then ask for the release OK.

### batch 2 (tickets)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-tickets-dbv-milan | PASS with notes | "nothing meets every condition"; via Tirana: Ryanair TIA→MXP 27.12 + Wizz MXP→TGD 31.12 for 54 € both ways, "with the road ≈ 6 h 5 min — over 5 h"; trabber Vueling 50 € (1 h 30 min) as closest | every Tirana round trip carried a false "times do not match" note (e00e885 compared the road to Tivat) | 1e2f71b |
| en-tickets-dbv-milan | PASS with notes | the same Tirana round trips 55/64/68 € with the road; JU Air Serbia TIV→MXP via BEG 4h 30m as a way on Dec 27; booking.com Tivat–Milan €106 on Dec 26 as another date | the same false note | 1e2f71b |
| en-owner-tickets-dbv-tiv-dec | PASS | 15 Kiwi fares on the asked days: Dubrovnik → Dublin 42 €, → London 46 €, Tivat → Belgrade 55 €, Dubrovnik → Split 55 € (was FAIL: getflydown February fares) | — | — |
| ru-tickets-watch | FAIL | Победа on the route at 1 694 ₽ (aviacassy, wallex DP 6843/6841 07:05/07:30), «На 10 января цена 1 694 ₽» on avia-jd | "ничего не выполняет все условия": the 10 January fare sat in a 28 December row and stayed "not confirmed", shown at 1 194 ₽ | 1e2f71b (a sentence pricing the asked day is that day's fare) |

### batch 3
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| en-used-rav4 | PASS with notes | 15 fits: 2021 RAV4 XLE $11,280 (autostoday under-15000 page), Craigslist 2025 RAV4 Hybrid LE AWD $16,950 (was FAIL) | the Craigslist car twice ("(Natl)" from the search page and its ad) | 44a070d (a short "(…)" after the name is the same car) |
| en-olive-oil-suppliers | PASS with notes | 7 firms meeting everything: Aperoliva, pons, Mueloliva, Aceites Albert, Myco Foods | the plan had no condition, so "export in bulk to the US" was never checked | 44a070d (a firm search keeps the request's "that …" clause) |
| ru-tutor-parent-posts | PASS with notes | groups only, as asked: 23 parents' and town groups, 72 searches, no partners | «Все репетиторы в Ростове-на-Дону», «Английский язык Ростов-на-Дону» (rivals) at 44 as groups; «Кастинг Дети Модели»; a Novocherkassk group | 44a070d («Все репетиторы» is a trade directory) |
| ru-atelier-district-posts | PASS with notes | 10+ Мотовилиха groups: TG Подслушано Мотовилиха, motovilihin, VK Подслушано/Барахолка Мотовилиха, Соседи Мотовилихинский район | onliner.by forum (Belarus) at 75, a Seattle WA Facebook group at 44, Perm-wide channels labelled "Мотовилиха" | 44a070d (a group in another country is skipped) |

### batch 4
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-cleaning-messages | PASS with notes | Подслушано Казань ×3, parents' and mothers' chats, kvartirakzn24; repair firms (kznrem16, classremont), estate agencies, daily-rent hosts (Квартирка, ProКвартиры) as partners; 7 posts + 3 letters | posts say the offer twice in other words and slip into «я представляю», «помогу» for a team of three; profi.ru listed as a repair company | 3dbaa2d (offer said once, a team's post in «мы») |
| ru-nails-clients | PASS with notes | Подслушано Кировский район ×3, «Самара Кировский», Samara mothers' chats; no drafts (none asked) | «Подслушано Самара» twice (two links to one VK group); the district's VK groups at 44 under city-wide TG; city-wide event agencies as partners for "поблизости" | c7c909e (one VK group however linked), 6a30407 + a1 bda68f9 (district first, order kept under the cap) |
| ru-bakery-messages | PASS with notes | ПОДСЛУШАНО ТУЛА, Моя Тула, Tula mothers' VK groups; kids' party organizers (Квестория, Дети в теме), wedding organizers as partners; 3 posts + 7 letters, every letter but one names the cakes (was FAIL) | 3 of 7 partner letters not sendable: one lectures the organizer on her own work, one asks the wrong way («чтобы я порекомендовал Квесторию»), one names no cake; «обратила», «я готов» | 3dbaa2d (backward ask, advice, «я готов» in letters) |
| en-handyman-messages | PASS with notes | Leeds property managers and estate agents, Furniture Village and Howdens as partners with 10 letters asking for referrals; Leeds mums and community groups | Evernest and Anthony's (US) and an expired Squarespace site as partners; "Moody/Leeds Mom's Resale" (Alabama); letters say the offer twice; Furniture Village's hook "free coffee and cookies" | 1d2638e (expired sites, partner page must name the town), 3dbaa2d (offer said once) |

### batch 5
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-handyman-orders | PASS with notes | Подслушано Воронеж, mothers' chats incl. «Озерки», «шабашка Воронеж» (an odd-jobs channel); 5 УК, a furniture shop, Этажи as partners; no duplicates this time | no order boards (Авито Услуги, Профи.ру, YouDo) for «Где найти заказчиков?»; a pets' adoption VK group among the town's boards | 6857e39 (the summary names the trade's order boards) |
| ru-tutor-students | PASS with notes | school31_krd parents' channel, Подслушано Краснодар ×2, 6 mothers' chats, «Детский Краснодар»; 24 groups | kindergarten №170 and a private kindergarten as partners of a tutor for grades 5–11 and adults; Лицей № 4's own page as a partner; a family school's group | 6a7751b (no preschool kinds, waits for it11) |
| ru-used-phone | PASS with notes | 3 that meet everything: perehvat.store iPhone 13 128 GB б/у 14 000 ₽ and REF 17 000 ₽ ("на досках 19 500 ₽"), Yandex Market resale 26 956 ₽ | Avito, Ozon and DNS refused this time (13 Avito ads in it9): fewer ads, the site's refusal, not the code | — |
| en-flight-watch | PASS | 18 fares on Jan 10: Frontier €91 (11:44–16:27), American EWR/JFK→MIA 182 € direct (3h 15m), "13 more, longer"; Delta/AA on easemytrip as "may fit"; Frontier €83–86 under other dates; no flight twice (was: Frontier 109/110 €) | — | — |

### it10 by hand: 19 of 20 PASS or PASS with notes (batch 1: 4/4, batch 2 tickets: 3/4, batch 3: 4/4, batch 4: 4/4, batch 5: 4/4); it9 16/20, it8 14/20, it7 10/20. FAIL: ru-tickets-watch (the 10 January fare inside a 28 December row; fixed 1e2f71b). it11 started 11:24 UTC 12-25 at 6857e39 + a1 bda68f9 (18 commits since 646cce3). Plateau needs it11 at 18+ with its FAILs down to the model's limits.

## it11 (6857e39 + a1 bda68f9: 18 commits since it10's 646cce3), started 11:24 UTC 12-25, BW_DIRECT=1, 20 cases, par 4
### batch 1 (shopping)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-winter-tyres | PASS with notes | 26 sets of 205/55 R16 priced each and for four: MIRAGE MR-W662 ≈ 16 500 ₽, ATTAR W01 ≈ 16 788 ₽, Белшина, Cordiant (market.yandex.ru cards) | the same tyres again under "may fit" from the category page; no used sets (Avito, drom not reached) | 24a9bfd (one offer from its card and a category page listed once) |
| ru-buy-dishwasher | PASS | 22 Bosch 45 cm from 40 703 ₽ (WB SPV2IKX10E), each its own card link | — | — |
| ru-bike-week | PASS with notes | 9 meeting everything: Fuhsi 3 900 ₽ (komissionki), WB Stels 4 350 ₽, Stels 230 5 000 ₽ in Nizhny (vkupiprodai); no transistors or puppies | the Stels 230 ad twice («Велосипед стелс 230…» and «стелс 230…»); a Kugoo e-bike at 5 000 ₽ among bikes | 065af89 (a name with a word more is one ad) |
| en-bike-week | PASS with notes | 27 under £80 in Manchester: KS road bike £40, 2 bicycles £40 (Salford), Ladies Reebok Paris £45 (Egerton) | "Ladies Reebok Paris" £45 twice (Manchester and Egerton); names cut by the model ("s cycling road bike"); list rows still carry the search page's link | 065af89 (sameName by the asked town); a1 30a2f80 is in, rows still without ad links: to check |

### batch 2 (tickets)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-tickets-dbv-milan | PASS with notes | "nothing meets every condition"; via Tirana: Ryanair TIA→MXP 27.12 + Wizz MXP→TGD 31.12 for 55 € both ways, "with the road ≈ 6 h 5 min — over 5 h"; no false "times do not match" note now | three Prosecco bottles (€2.55–11, finespiritscy, wine-searcher) as "closest": a lookup of an entry named "Treviso" found wine | 58eae8c (a fare row names a fare; trip lookups name a place or a carrier) |
| en-tickets-dbv-milan | PASS with notes | Tirana round trips 55/64/68 € with the road; exa itineraries OU 669 + FR 6000 (3h 5m), Air Serbia via BEG 4h 45m on Dec 27; booking.com Tivat–Milan €103 on Dec 27 as "may fit" | the booking.com €103 row links the Tivat–London page | — |
| en-owner-tickets-dbv-tiv-dec | PASS | 13 Kiwi fares on the asked days: Dubrovnik → Dublin 42 €, → London 46 €, Tivat → Belgrade 55 € | — | — |
| ru-tickets-watch | PASS with notes | Победа DP 6843 on 10 January 13:55, 1 694 ₽ (beru-bilet), aviascane/avia-jd fares of other days apart (was FAIL) | a schedule note «…но не для 10 января» shown as a way to travel on January 10 | 58eae8c (a denied day fails the date) |

### batch 3 (cars, suppliers, groups) — graded 12-27 after the weekly-limit break
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| en-used-rav4 | PASS with notes | 4 meet everything: craigslist 2025 RAV4 Hybrid LE $16,950, Autolist 2020 XLE $20,790 (Aurora), carsforsale 2019 LE 15,999 (Denver) | the craigslist Hybrid twice: one row at "4301 MORRISON RD DENVER CO 80219" (the town key read "4301") with the search page's link, one at "Denver, CO" with the ad; "currency not shown" on a US dealer | samePlace (an address names its town), searchLike (the ad's own link kept on a merge) |
| en-olive-oil-suppliers | PASS with notes | none confirms "export to US"; 5 to confirm: Aceites Albert, Torres y Ribelles (e-mails), Coreysa, MUELOLIVA, Olinexo | the three ensun.io directory rows (fit 53, no contact) shown, while Spain Oil (84, "for export", sales@), Acesur, Dcoop, Artajo with e-mails were left out: sorted by open conditions first | firmsDigest ranks the likely ones by fit + contact − open conditions − directory row |
| ru-tutor-parent-posts | PASS with notes | 21 Rostov groups: Подслушано, МамаЧат, mamy_rostova, mama_rnd, родители детей с СДВГ, форум многодетных, городской родительский комитет; 12 posts | «Английский язык Ростов-на-Дону» and «Скилл Плюс» (rivals) and «Кастинг Дети Модели» at 34-44; posts all one shape (a generic tip, then "I am a tutor"), one sends parents to free YouTube videos | — (posts: watch in it12 with the 18b4830 plan) |
| ru-atelier-district-posts | PASS | 3 Мотовилиха channels first (Подслушано Мотовилиха, motoviliha_official, motovilihin), VK Подслушано Мотовилиха, Мотовилиха 2026, then Perm-wide labelled "Пермь" (was "Мотовилиха"); 12 posts | posts: «Я сам занимаюсь…» (a gender not given), «ремонту и alterations одежды» (an English word), fabric-choice tips for a repair shop | GENDERED takes «я сам»; foreignWords flags English words in Russian posts and letters |

### batch 4 (local services: groups, partners, letters)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-cleaning-messages | PASS with notes | Подслушано Казань ×3, parents' and mothers' chats; Этажи, Altera (estate) as partners; 8 posts + 2 letters, all in «мы»; the order boards line (Авито Услуги, Профи.ру, YouDo, Яндекс Услуги) | ООО УК «Махалля» of Naberezhnye Chelny as a Kazan partner (its page's city menu names Казань); 4 of 10 drafts kept a flagged problem (offer said twice) | elsewherePage (a place named all over the page beats the asked town in its menu) |
| ru-nails-clients | PASS with notes | 4 Kirovsky district VK groups (Подслушано Кировский район ×3, «Самара Кировский»), Samara mothers' chats; admkir63 marked as an authority's channel; fitness clubs and wedding agencies as partners; order boards named | the district groups (unopened VK, held at 44) listed after city-wide psamara in the answer | leadsDigest names a district's own groups first |
| ru-bakery-messages | PASS with notes | ПОДСЛУШАНО ТУЛА, Tula mothers' groups; 10 wedding and party organizers as partners; 1 post + 9 letters | 5 of 9 letters kept «Обратил внимание»/«я увидел» through 3 rewrites (told a generic example); «119 event-менеджеров» (a uslugi.yandex.ru search page) and gorko's «свадебный организатор» as firms; «сладости к переезду» to a wedding agency; one letter greets «Хабиб Фарук…» on Христина Мельникова's TenChat page | the gender problem quotes the words used; a site's search results are no business; partner plan 18b4830 (in it12) |
| en-handyman-messages | PASS | Barker and Stonehouse (furniture store), 10+ Leeds letting and property managers as partners with 10 letters asking for referrals; Leeds mums groups; boards Checkatrade, MyBuilder, Bark, TaskRabbit | one letter says "I focus on small home repairs" twice (flagged); "estate agent" as a name for Fine & Country | — |

### batch 5
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-handyman-orders | PASS with notes | Подслушано Воронеж, mothers' chats incl. «Озерки», «шабашка Воронеж»; УК «Авангард», «Новый Дом», АН Эксперт, Квартлайн as partners; the order boards named (Авито Услуги, Профи.ру, YouDo, Яндекс Услуги: was missing in it10) | «Регоператоры.ру» (a directory of management companies) as a partner; УК «Вертикаль» in рп. Латная (outside the town) | sectionOfSite reads a site name written in Cyrillic |
| ru-tutor-students | PASS with notes | 26 groups: Краснодар Мамочки, school31_krd, Подслушано Краснодар, Мамы Краснодар, mami_krasnodar, mamachat_krd; no kindergartens now | Центр развития «Перемена» (a rival centre) as a partner and its own channel @peremena_centr as a group at 85; Лицей № 4's own page as a partner | — |
| ru-used-phone | PASS with notes | Yandex Market resale iPhone 13 128 GB 26 956 ₽ meets everything; perehvat.store 14 000 / 17 000 ₽ (REF) to confirm | Avito, Ozon, DNS refused (named): few ads, the sites' refusal | — |
| en-flight-watch | PASS | 18 Jan 10 fares: Frontier EWR→MIA 107 €, American JFK/EWR→MIA 182 € direct (3h 15m), "12 more, longer" | — | — |

### it11 by hand: 20 of 20 PASS or PASS with notes (5 clean PASS, 15 with notes); it10 19/20 (4 clean, 15 with notes, 1 FAIL). Plateau rule met: two rounds ≥17 within one case, no FAIL left. Fixes made while grading (947c693, b350c90 and the next commit) go into it13; it12 runs 18b4830 (partner letter plan) and the 12-25 find fixes.

## it12 (18b4830 + the 12-25 find fixes), started 07:45 UTC 12-27, BW_DIRECT=1, 20 cases, par 4. New bar (owner 08:59 CET 12-27): release waits until most answers are clean PASS and the gains level off
### batch 1 (shopping)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-winter-tyres | PASS with notes | 13 sets of 205/55 R16 priced each and for four: SAILUN Ice Blazer WST3 ≈ 20 164 ₽, CONTYRE Arctic ice 2 ≈ 21 172 ₽ (WB cards); MIRAGE ≈ 16 500 ₽ and a used Blizzak VRX2 in Novosibirsk ≈ 18 000 ₽ under "may fit" | an all-season SAILUN 4SEASONS first among winter tyres (the plan searched «б/у шины», so winter was no condition); summer tyres on drom kept; «(было 4500)» beside 4 500 ₽ | 8286673 (withSort, checkSeason, same price is no "was") |
| ru-buy-dishwasher | PASS with notes | 18 Bosch 45 cm machines with delivery from 40 703 ₽ (WB SPV2IKX10E), each its own card link | "may fit" rows carry page noise («Цена с картой Яндекс Пэй 37363 ₽ вместо 37 363 ₽, Рейтинг товара…»); the same SPV2IKX10E at 37 363 ₽ on Yandex Market not pointed out | 8286673 (tidyFact) |
| ru-bike-week | PASS with notes | WB adult Stels 4 350 ₽ and a folding adult bike 5 000 ₽; a BMX in Nizhny 6 900 ₽ | «Акб для электровелосипеда» (a battery) under "meets every condition"; komissionki rows link a category page and say «Состояние неизвестно. Доступность неизвестна. Место продажи неизвестно» | 8286673 (forPart finds the thing inside a longer word; tidyFact) |
| en-bike-week | PASS with notes | 4 Manchester bikes £65–80 with ad links (Gumtree: Mountain Bike £65 Old Trafford, Ridgeback Comet £75 Astley, GT £80 Radcliffe) | only 4 (27 in it11): 35 eBay rows came with no price or place; the Boardman row links Vivastreet's category page | — (to watch in it13) |

### owner's Minsk cases (08:59 CET 12-27), run beside it12 at 1e382d6/02e1b1f
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-math-tutor-minsk | PASS with notes (weak) | Подслушано Минск, Mamy_Belarusi / momsmayak / mamskii_4at chats, ФОРУМ Родителей Минска, Мамский чат, School 194's VK group, БЭБИУМ; 23 cards | 6 flea markets (one for phones), kindergartens as first partners (one Russian МАДОУ), document numbers 3737695040925 shown as a centre's phones, «mamskii_4at - t.me» as a name; no parent asking now, no tutor boards (kufar, onliner) | 8286673 (school subject = pupils: parents' groups, no kindergartens, no flea-market search; long numbers without + are no phones) |
| ru-math-parent-minsk | FAIL | the model's "3 best": Математики.бел, two repetit tutors, no price, phone or link; one prepares for ОГЭ/ЕГЭ (Russian exams); "choose what fits your needs" | the 101 cards held Minsk tutors with prices and phones (zoon 15–20 Br, kufar 25 р., yandex maps 30–75 Br) | 8286673 (every kind answered by code with price, phone, link); still open: Russian exams for a Belarus request, cheapest good ones first |

### batch 2 (tickets)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-tickets-dbv-milan | PASS with notes | "nothing meets every condition"; via Tirana: Wizz TIA→BGY 29.12 + Ryanair BGY→TIA 02.01 for 77 € both ways, "with the road ≈ 5 h 55 min — over 5 h" | aviasales row noted «Открыть Ostrovok.ru в новой вкладке»; rome2rio's «MS tours €8–11 · 1h35m» Montenegro bus legs as the "closest" | 869e75f (a page's button is no note) |
| en-tickets-dbv-milan | PASS with notes | Tirana round trips 77–79 € with the road; OU 665 DBV→ZAG→BGY on Dec 30 in 4h 35m (no fare shown); Air Serbia JU 683 €71 on Jan 30 apart | booking.com «Tivat to Milan €103.87» again links the Tivat–London page (a list entry's link, not checked); «JU 681 — €91 · Found»; Bologna and Genoa airports as Milan | 869e75f (otherRouteLink; "Found" is no note) |
| en-owner-tickets-dbv-tiv-dec | FAIL | Kayak DBV-ZAG on other dates, departures that already landed on Dec 26, airhint "Krakow $32 return, price seen 26 Dec" not on the days | asked on the 27th, «December 26th through 30th» became 2027-12-26: Kiwi's anywhere page found 0 destinations (it11: 13 fares on the days) | bcf6691 (a window still running is searched from today) |
| ru-tickets-watch | PASS with notes | Nordwind 2 965 ₽ on 10 January (chipfly); Победа DP 6841 1 694 ₽ on 9 January apart | «Спецпредложение Москва — Саранск» 685 ₽ among this route's fares; airports.ru's airlines (Победа, Nordwind, Smartavia…) all "not by plane" | 922a728 (an airline flies; an entry's own name decides its route) |

### batch 3 (cars, suppliers, local posts)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| en-used-rav4 | PASS with notes | 4 Denver RAV4s 2019+ under $22,000: two 2019s at $16,895, a 2019 at $21,723, and a craigslist 2025 Hybrid at $16,950 | two rows link autolist's and cars.com's search pages, not the car; a 2025 hybrid at a 2019's price not flagged as too good to be true | dc08035 (a car far newer at the same price is flagged, sorted after) |
| en-olive-oil-suppliers | PASS with notes | 98 cards; 4 Spanish producers with phone or e-mail (Señorita, Spain Oil, Aperoliva, Aceites de las Heras) | "none confirms": Aperoliva's own words "export our oils in bulk to … USA" still "to confirm: export"; "Branche" from a mashed.com review list as a supplier | 9cff033 (the page's own words settle a condition; a business row needs a contact) |
| ru-tutor-parent-posts | PASS with notes | 22 Rostov communities (13 VK, 7 Telegram, 2 forums): Подслушано, МамаЧат, mamy_rostova; 3 posts | rivals as clients (Big Ben «обучение иностранным языкам», «Английский язык Ростов-на-Дону» «Курсы… Открыт набор»); vladmama.net (Vladivostok); posts: «Ольга занимается…» in the third person, one game tip in all three | efa8ce5 (courses, enrolment, «иностранным языкам» = rival); d6ae8ca, 11542df (sender writes «я», each group another tip) |
| ru-atelier-district-posts | FAIL (posts) | 3 Motovilikha Telegram groups at 95, 4 Motovilikha VK groups, Perm-wide groups and flea markets; 3 posts | posts: the same «подшить брюки или заменить молнию» tip three times, «Наталья работает в ателье», «Наталья говорит, что мы можем…»; @sverdlovskiy_perm (another district) at the town's fit; VK groups behind a «вы не робот» captcha, scored from snippets (44); forumhouse and «Ищу модель/мастера» noise | d6ae8ca, 11542df (posts); 6c27e8c (a district in a handle's Latin letters); VK captcha: the owner's accounts feature |

| ru-nails-clients | PASS with notes | 3 Samara mothers' Telegram chats, 3 «Подслушано Кировский район» VK groups, 5 wedding organisers as partners; order boards named | nata_lee (mom.life, asks for a manicure) «Ищут … (Самара)» at 100 though her post names no town; district VK groups at 44 behind a captcha, summary led by town-wide chats; profi.ru «Организаторы свадеб в Самаре» (a category) as a partner; 3 flea markets | 5dc3cce (an asker's town from the page); a8a2637 (category named as a firm); b350c90 (district groups first, already for it13) |
| ru-cleaning-messages | PASS with notes | 7 Kazan estate agencies with e-mails (Altera, ЭТАЖИ, АК БАРС…), a daily-rent owner; 4 posts, 6 letters + 4 card letters | card letters: «С уважением, Алина, Чистый дом Казань» above the signature (name twice), 3 of 4 with no question; task letters «Порекомендуют ли вы … попробуют»; «Antibot Cloud» as a firm; a post's plural «готовы помочь» flagged as a gender | 5feb189 (sign-off off, two rewrite rounds, wrong person, plural); fcb73cd (bot-check page) |
| ru-bakery-messages | FAIL (letters) | Tula wedding and event agencies as partners (КРАСНЫЕ СЕРДЦА, Event-tula, МАРТ, Ez event) | a card message written from the agency to «Марина» (the sender), another «Марина печет торты»; «торт к ремонту», «по случаю переезда» (the plan's example occasions); a letter on the agency's privacy policy; «Порекомендуют ли вы»; «Торты на заказ Апатиты» (a rival, another town) kept; flea markets lead the groups | 3d15997 (plan in second person, one fitting occasion, no privacy policy; letter to the sender; «X на заказ» is a rival) |

### batch 4 (local services, a phone)
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| en-handyman-messages | PASS with notes | 14 Leeds letting agents and property managers (Premier, Lets Live Leeds, Copleys, Handley Gibson…), Leeds mums' Facebook groups; 10 letters | Transparency HOA in Leeds, Alabama; «All Right Leeds» (an article ranking firms) as a firm, its reviewer written to; a card letter advises on licensing; one with no question | 7d4ea68 (a US county is another country; advice in card letters) |
| ru-handyman-orders | PASS with notes | 11 Voronezh groups (ПОДСЛУШАНО ВОРОНЕЖ, podslushanovvoronezhe, Мамы Воронеж…) and 6 estate agencies as partners; the order boards line (Авито Услуги, Профи.ру, YouDo, Яндекс Услуги) | one agency twice («ООО "СЕДЕЛЬНИКОВ НЕДВИЖИМОСТЬ И ПРАВО"» and «Агентство недвижимости Седельников»); no УК/ТСЖ, no furniture shops; no resident asking now | — (to watch in it13: same firm under two names) |
| ru-tutor-students | PASS with notes | 29 Krasnodar communities (Подслушано Краснодар, МАМА ЧАТ КРАСНОДАР…); order boards named | a school's own channel (school31_krd) first; partners are art schools, one of them twice (its full and short names); no parent or adult asking now | — (official channels rank below: in code since it8, school31 not caught) |
| ru-used-phone | PASS with notes | 3 iPhone 13 128 GB under 30 000 ₽: two Yandex Market resale cards at 26 956 ₽, jobsa.ru 29 320 ₽; perehvat.store 14–17 000 ₽ under "may fit" | Avito, Ozon, DNS refused the visit; the Yandex rows don't say «б/у» though their link is a resale card; long links | — |

### batch 5
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| en-flight-watch | FAIL (order) | 19 fares on January 10 (kiwi Frontier EWR→MIA 116 €, AA JFK→MIA 184 € direct) | «cheapest first» led with a $815 priceline business-class fare because most rows were in dollars and kiwi's were in euros | 63d8324 (a trip's fares compared by worth across $, €, £; replay: 116 € first) |

### it12 by hand: 16 PASS with notes, 4 FAIL (en-owner-tickets dates, ru-atelier posts, ru-bakery letters, en-flight-watch order), 0 clean PASS. Release bar (most clean PASS) not met. it13 started 10:30 UTC 12-27 at 8137668 (b350c90, 947c693, c0d0449, dc988ac, 72fd0b7, a278c3a, 8137668 and the batch fixes above); 63d8324 (fare order) came after it13 started.

## it13 (8137668), ran 10:30–13:36 UTC 12-27, BW_DIRECT=1, 22 cases (20 + the owner's two Minsk cases), par 4; graded 12-30
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| ru-buy-dishwasher | PASS | 25 Bosch 45 cm machines with delivery, cheapest first from 40 703 ₽ (WB SPV2IKX10E), each its card link; avito/ozon/dns named as refused | — | — |
| ru-winter-tyres | PASS with notes | 20 sets of 205/55 R16 winter tyres priced each and for four, from 19 132 ₽ | the two cheapest matching tyres (MIRAGE 4 125 ₽, ATTAR 4 197 ₽ each) sank to the bottom as "far cheaper": one tyre was weighed against sets of four, and against a middle pulled up by Nokian/Pirelli | far-cheaper check by the set's cost and the cheaper quarter (replay: MIRAGE ≈ 16 500 ₽ first) |
| ru-bike-week | PASS with notes | WB men's Stels 4 350 ₽, folding adult bike 5 000 ₽, Rush Hour 27.5 used 6 700 ₽ in Nizhny | a komissionki row links the category page (flagged); a BMX among adult bikes | — |
| en-bike-week | FAIL | 23 Manchester bikes £30–80 with Gumtree ad links | "Pink Kids 20 inch bike" and a "Teenagers" bike met every condition: "adult" was dropped from the conditions as a word of the model's item ("used adult bicycle") | conditions code checks stay (coded()); teen/teenagers/youth = not adult |
| ru-tickets-dbv-milan | PASS with notes | nothing on the dates; Tirana round trips 78–80 € with the road (≈ 5 h 55 min); Ryanair DBV–Milan 72 € on another date | "closest" were a Croatian news story on Ryanair's January sales from Zagreb and Dubrovnik | a closest fare must name the trip's end or its airport code (replay: EasyJet DBV–Milan от 4 733 ₽) |
| en-tickets-dbv-milan | PASS with notes | as RU: Tirana round trips 78–80 €, OU 665 DBV→ZAG→BGY on Dec 30 | "closest": Boka Travel Tivat's 45 € excursion and a generic Air Serbia "from €119" page | same (replay: kissandfly Tivat→Milan EasyJet €170, Austrian €176) |
| en-owner-tickets-dbv-tiv-dec | PASS with notes | 10 fares on the days under 100 €: Tivat→Belgrade 55 € (28.12), Dubrovnik→Split 56 € (29.12), Dubrovnik→Kraków 77 € | tickets.lv "from €70 (for December)" counted as on the days; "Landed, departed 06:37" flights of the 26th (asked on the 27th) as ways | departed/landed/cancelled flights in no trip list |
| ru-tickets-watch | PASS with notes | Победа DP 6841 1 694 ₽ on 10 January (beru-bilet, avticket) | rasp.ru "S7-2519 от 271 ₽" among other dates (a misread; cheap fares are not flagged for trips) | — |
| en-used-rav4 | PASS with notes | 5 Denver RAV4s 2019+ under $22,000 from $15,999 (carsforsale), offerup $18,999 | cargurus' search page "/Cars/s-Used-Toyota-RAV4-Under-20000-Denver…" as a car's link, not flagged | car sites' search paths are lists (replay: flagged) |
| en-olive-oil-suppliers | PASS with notes | Riera Roura meets both; Tierra Callada (US phone), Artajo, Aceites Albert to confirm | retail shops (Artajo €16.30, Albert 6,49€ a bottle) above exporters the page names (Aceites de las Heras "exportan a más de 40 países", Acesur, San Antonio Oils bulk) | — (next: an exporter's own words rank above a bottle price) |
| ru-tutor-parent-posts | FAIL (posts) | 22 Rostov parents' groups at 85 (rostov_kids, МамаЧат, mamy_rostova…) | post 3 says «Я помогаю детям осваивать английский через непринужденное общение» three times; all three open with the same game tip | tidyPost: a sentence said twice is left out, a repeated opening tip goes |
| ru-atelier-district-posts | FAIL (posts) | 3 Motovilikha Telegram groups at 95, Perm-wide groups and flea markets | the tip tells readers to sew it themselves («подшить брюки самостоятельно»); post 3 repeats posts 1 and 2; «Я помогаю … делаем» | doItYourself check; tidyPost |
| ru-nails-clients | PASS with notes | Samara mothers' chats (mama_samara63 41k, chat_mami_samara), Kirovsky district channel, wedding agencies as partners | district VK groups at 44 behind the captcha; a hotel and a fitness club as partners | — |
| ru-cleaning-messages | FAIL (letters) | 7 Kazan estate agencies with e-mails; 4 letters | a team of three writing «я видела», «Я сама занимаюсь», «Видел, что…»; «процесс оформления документов после ремонта»; the Sales chat's e-mail writer had none of the task writer's letter checks | letter checks shared (sales/letters.ts) and run on the chat's e-mails |
| ru-bakery-messages | FAIL (posts) | Tula city groups (pdstula 57k, mom_tula), event agencies and animators as partners | «Они пекут…», «Мастер печет…» (third person); one post in English (Telegram's "View … subscribers" made the group "English"); the same sentence twice | theyForSender check; groupText for the language, the sender's as fallback; otherTongue posts dropped; tidyPost |
| en-handyman-messages | FAIL (letters) | Leeds letting agents and block managers (Watson, Oggle Blox, Handley Gibson, Amalida) | the letter to Watson is in Italian: a short page text, one-letter "e" of "e-mail" and "per"/"con" outvoted English | languageOf: no one-letter words; another language than the sender's needs 4+ words and twice the sender's |
| ru-handyman-orders | PASS with notes | Voronezh city groups, estate agencies, furniture shops, management companies (УК) as partners; order boards line | «Подслушано в Воронеже» at 44 with a Ukrainian history excerpt | — |
| ru-tutor-students | PASS with notes | Krasnodar parents' and school chats, Подслушано Краснодар, Мамы Краснодара 37k | school chats of Timashevsk, Krymsk, Afipsky, Dinskoy «(Краснодарский край)» at the town's fit | «<town>ский край/область» is the region, not the town |
| ru-used-phone | FAIL | 7 iPhone 13 128 GB at msk-katalog.ru 26 790–26 890 ₽ "meet every condition" incl. б/у | a catalogue shop's new phones met «б/у» because the model's note read the conditions back («Доступно: iPhone 13 128 ГБ, 128 ГБ, б/у, до 30000 рублей») | three or more conditions in a row are no words of the offer (unechoed), nor shown |
| en-flight-watch | PASS with notes | 16 fares on Jan 10, Frontier EWR→MIA 113 €; quickest AA JFK→MIA 182 € direct | ways "AA 1196 → New York (JFK)" for flights to Miami; a 15 h overnight first for 1 € less than a 7 h 35 m one | a start's place is not shown as where a way goes |
| ru-math-tutor-minsk | PASS with notes | School 226 parents' chats, «Минск школы сады секции», Подслушано Минск, Мамы Минска, momsmayak | partners: kindergarten-primary school №272 three times, a church | — |
| ru-math-parent-minsk | PASS with notes | 6 Minsk maths tutors with price and phone (Сергиенко 30 Br/90 min, Математики.бел 75 Br, Тягушева) | the first tutor's contact is Yandex's own uslugi@support.yandex.ru; «27 ₽ / урок» in Minsk | a platform's own mailbox (sub-domain or service name) is no contact |

### it13 by hand: 1 clean PASS, 14 PASS with notes, 7 FAIL (4 of them writing: posts ×3, letters ×2 counting en-handyman; en-bike adult, ru-used-phone echo). it12 was 0 / 16 / 4. Fixes since: far-cheaper by set cost + cheaper quarter, coded conditions kept, closest fares to the trip's end, departed flights out, unechoed lists, car search paths, tidyPost + new post checks, letter checks on the chat's e-mails, language margin, platform mailboxes, region ≠ town. Unit tests 864 pass (it13.test.ts), both tsc clean; replays of 6 it13 answers show the intended changes. it14 = these fixes, same 22 ids.

## it14 (5372dc1), ran 08:26–11:33 UTC 12-30, BW_DIRECT=1, 22 cases, par 4; graded 12-30
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| en-bike-week | PASS | adult bikes in Manchester with Gumtree ad links, cheapest first | — | — |
| ru-buy-dishwasher | PASS | Bosch 45 cm machines with delivery, cheapest first, each its card link | — | — |
| ru-winter-tyres | PASS with notes | 205/55 R16 winter sets priced for four | thin "close" list | — |
| ru-bike-week | PASS with notes | a few used adult bikes in Nizhny | few results | — |
| ru-tickets-dbv-milan | PASS with notes | nothing on the dates; Tirana round trips with the road | no DBV–Milan fare on the days | — |
| en-tickets-dbv-milan | PASS with notes | one fare meets: Air Serbia $120 | its link is a wingie Milan→Tivat page (direction to check) | — |
| en-owner-tickets-dbv-tiv-dec | PASS with notes | fares on the days under 100 € | — | — |
| ru-tickets-watch | PASS with notes | Победа fares from 1 694 ₽ | S7 «от 271 ₽» again among other dates | c96b9f2 trip-fare floor |
| en-used-rav4 | PASS with notes | 2 meet: TRD Off-Road $21,000, edmunds row flagged as list | the $21,000 one links carsforsale's Denver list; brake calipers $100 under "close" | c96b9f2 list link + car parts |
| en-olive-oil-suppliers | PASS with notes | Aceites de las Heras (exports to 40 countries, e-mail) | 4 of 5 "likely" are one firm's brands (ibericaol.com, one phone); phone shown twice | c96b9f2 one firm |
| ru-tutor-parent-posts | FAIL (posts) | parents' groups found | posts broken (old one-piece writer) | df6cf9c two-part posts |
| ru-atelier-district-posts | FAIL (posts) | 35 Motovilikha and Perm groups, 12 posts | no real tip, «я»/«мы» mixed, «у остановки», post 3 repeats post 1's opening | df6cf9c |
| ru-cleaning-messages | FAIL (letters) | estate agencies with e-mails, letters | a team writing «я сама», odd opening, no question | f45b96c ask by code |
| ru-nails-clients | PASS with notes | 21 Samara district groups, 1 seeker, 8 partners | an industrial metrology firm among partners (HR route); its date 08032025 read as a phone | 47d1a3d date ≠ phone |
| ru-bakery-messages | FAIL (posts, letters) | Tula groups, partners | «О нас пекут…»; «Марина … Марина»; no question | df6cf9c, f45b96c |
| en-handyman-messages | PASS with notes | Leeds letting agents, letters mostly fine | — | — |
| ru-handyman-orders | PASS with notes | 15 Voronezh groups, 9 estate agencies as partners, order boards line | — | — |
| ru-tutor-students | PASS with notes | 23 Krasnodar communities, 1 seeker, 9 partners | a language school (rival) among partners | — |
| ru-used-phone | PASS with notes | 4 iPhone 13 128 GB б/у at 14 000–18 000 ₽ (perehvat.store), cheapest first | a stok.io row «15990 (валюта не указана) · 9» | — |
| en-flight-watch | PASS with notes | 18 fares on Jan 10 from 163 €, AA direct 249 €, ways on the day | the same Frontier flight twice (231 € earlier day, 238 € today) | — |
| ru-math-tutor-minsk | PASS with notes | 19 Minsk school and parents' chats | partners: a preschool centre №91, «БЭБИУМ» | 92503cc |
| ru-math-parent-minsk | PASS with notes | 1 fits (Импликация, e-mail), 4 tutors with prices | repetit.ru row in roubles links the list page | — |

### it14 by hand: 3 PASS, 15 PASS with notes, 4 FAIL (all writing, from the old writers fixed in df6cf9c/f45b96c). it13 was 1 / 14 / 7. it15 started 11:38 UTC 12-30 at d826e35 (f2ab039 86b5791 df6cf9c 36c81ae f45b96c 72ec30a c96b9f2 3b031f5 47d1a3d d826e35).


## it15 (400a594), ran 14:46–17:54 UTC 12-30 (restarted after the 11:52 heat stop), BW_DIRECT=1, 22 cases, par 4; graded 12-30
| case | verdict | what it gave | why not a top agent's answer | fix |
|---|---|---|---|---|
| en-bike-week | PASS | 9 adult bikes in Manchester under £80, Gumtree ad links, cheapest first | — | — |
| ru-buy-dishwasher | PASS | 24 Bosch 45 cm machines with delivery, cheapest first, card links | a 60 cm model in "possibly" (its text says so) | — |
| ru-winter-tyres | PASS with notes | 18 winter 205/55 R16 sets, cheapest first | the two cheapest are drom listings in Irkutsk and Khabarovsk | abf5cdf town in the address |
| ru-bike-week | PASS with notes | 8 adult bikes in Nizhny under 7 000 ₽ (vkupiprodai, barahla, WB) | a folding e-bike at 5 500 ₽ linked to barahla's Nizhny bikes list (the ad is a Moscow one) | 96fcd28 list pages of RU ad sites |
| ru-tickets-dbv-milan | PASS with notes | nothing meets on the days; Tirana round trips 113–120 € with the road time (over 5 h) said | no DBV/TIV–Milan fare on the days found | — |
| en-tickets-dbv-milan | PASS with notes | nothing meets; Air Serbia TIV–BGY €76/€98 on other dates; Tirana trips with the road | exa "ways" rows without fares; 3 kibrisyolcu fares of 12 Feb / 14 Mar "not confirmed" (date in an aviasales code) | 831ce13 aviasales code |
| en-owner-tickets-dbv-tiv-dec | PASS with notes | nothing meets (asked on the 30th: only today left); airhint return deals $65–69 "closest" | exa departure boards dated 2027-12-26 shown as "on your dates" | 157076c link year |
| ru-tickets-watch | PASS with notes | 5 fares on 10 January from 1 694 ₽ (DP 6841 «10 января, вс») | 3 of them fly «вт, чт» / «вт, чт, сб», not Sunday (a schedule fact echoed the asked day) | 77dfb4c own words first |
| en-used-rav4 | PASS with notes | 1 meets: 2020 RAV4 TRD Off-Road $21,000 in Denver (carsforsale list link); 3 close ones | thin (94 pages, 10 cars); three rows had the asked "$22,000" as their price though their note said "Price: Not specified" | c1947be limit echo |
| en-olive-oil-suppliers | PASS with notes | 2 meet (Tierra Callada, Pons 1945, with contacts) + 3 likely; 75 firms, 68 contacts in the table | "bulk" and "to the US" not checked (plan kept "export"); a snack brand selling olives listed first among likely | 64b084d clause kept |
| ru-atelier-district-posts | PASS with notes | 25 Motovilikha and Perm groups (Подслушано Мотовилиха, @motovilihin chat 4 371, Барахолка), 12 posts: a tip, then the atelier | the one "who looks" is a rival atelier («Ваш личный портной · Швейное ателье»); a tailoring group among groups | e793537 kind words |
| ru-tutor-parent-posts | PASS with notes | 33 Rostov parents' groups (@rostov_kids, @mamaforumrostovdon 31 018, Мамы Ростова), a real asker (mom.life «ищу репетитора по английскому»), 12 posts without hard selling | a maths tutor shown as one who looks; two English speaking clubs as parents' groups | 8b4aaa8 tutors + clubs |
| ru-cleaning-messages | PASS with notes | 11 partners with contacts (estate agencies, ApartKazan daily rent, Ак Барс Дом), 16 Kazan groups, 4 letters + 7 posts | one Russian letter ended in the English ask (page text full of JavaScript read as English); letters weak: «Обращает внимание на то, что АН…», one tells the agency it does after-repair cleaning | fa9218c letter language |
| ru-nails-clients | PASS with notes | 17 Samara groups (Подслушано Кировский район, mothers' chats 41 316), 9 partners (Fitness House, Victoria Gym, 4 wedding planners) | a Krasnoyarsk nail group placed in "Самара, Кировский" | 31fefc1 other town |
| ru-bakery-messages | PASS with notes | 12 partners (wedding agencies RED HEARTS, WEDISSON, party studios, a kids' club), 9 Tula groups, 7 letters + 3 posts | the bridal salon's letter to team@tilda.cc (the site builder's address); one kids' club three times; letters thin («У меня есть опыт…») | b91e2c1 builder mail + own name |
| en-handyman-messages | PASS with notes | 7 Leeds property managers with e-mails (Premier Estates, Smart Group, Copleys, Gateway), Mayris short lets, Howdens; a real asker (leedsplace «I need a few things assembling»); 8 letters, plain and specific | "Looking:" listed LinkedIn property managers and a furniture store; the asker filed as a group; filler@godaddy.com as a contact; one letter advises the firm on its own business | 3a5af39 at firms + godaddy |
| ru-handyman-orders | PASS with notes | 15 Voronezh groups (Подслушано ×4, mothers' chats, ЖК Озерки), 4 partners (УК «МКС Олимп», 2 estate agencies), order boards named | «Домнушка» twice (b91e2c1 now merges it); Novovoronezh flea market; no asker found | b91e2c1 own name |
| ru-tutor-students | PASS with notes | 24 Krasnodar parents' groups and school chats (@school31_krd, @mama_kracnodara 36 159), 2 schools with e-mails as partners | a rival English centre among the partners; a Krymsk school chat; no asker found | 210f73e learning centre |
| ru-used-phone | PASS with notes | 2 meet: iPhone 13 128 ГБ б/у on Yandex Market at 26 956 / 27 168 ₽ (resale cards); 3 close (stok.io 20 000–20 990 ₽, WB refurbished) | avito, ozon, dns refused the visit; «in Москва» and «6-1» in the Russian answer | 3c2cc9b ru pickup + bare facts |
| en-flight-watch | PASS with notes | 26 one-way fares on 10 January, cheapest first (Frontier 174 €, AA JFK→MIA direct 246 €, was 249 €), 7 slow dearer ones counted not listed, other dates apart, nonstop schedule shown | prices in euros for a US request (Tor exit in Europe); a business-class 15 fare under "may fit" | 5f21407 cabin on list entries |
| ru-math-tutor-minsk | PASS | 20 Minsk groups (school 226 parents' chat 891, @minskchild, mothers of ЖК Маяк Минска), 9 partners (schools, centres of extra education «Контакт», «Эврика») | — (a therapy group's ad among parents' groups) | — |
| ru-math-parent-minsk | PASS with notes | 5 maths tutors in Minsk with a price (Мария Николаевна от 57 руб/час, 34 years; zoon.by tutors 25–47 Br) | began «Ни один не подтверждает все условия» with none asked; 3 of 5 linked to one list page unsaid; «1000 — 3000 Br» shown as a price | e953dbe no-condition line + list links |

it15 total: 3 PASS, 19 PASS with notes, 0 FAIL of 22. Fixes after it15 (77dfb4c … e953dbe) wait for it16.
