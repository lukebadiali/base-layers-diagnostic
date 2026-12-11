# Demo clients for the Client Knowledge Agent

There are two fictional BeDeveloped clients, each with 11 Session Capture Forms: the Review ("30-Day Commercial Audit") and Pillars 1 to 10. Both companies and all their people are made up. Luke Badiali and George Berrington appear as the BeDeveloped leads. Hugh will upload the forms to the live agent and compare its answers with the expected answers below.

Only the content is here, as JSON. Another step fills Luke's real .docx templates from it.

## Files

`content/<slug>__<pillar>.content.json`, where pillar is `review` or `1` to `10` (22 files):

```
ottermead__review  ottermead__1 ... ottermead__10
wrenfold__review   wrenfold__1  ... wrenfold__10
```

Check the files with `python3 -I functions/test/knowledge/demo/validate.py`. It needs no network.

### Field to template mapping (for the docx fill step)

| JSON | Form cell |
|---|---|
| `pillarField` | Session Details, Pillar (`Review: 30-Day Commercial Audit` or `Pillar N: <name>`) |
| `clientField` | Client. Always `DEMO - <name>`, so it matches the org name in the app and the upload's client check passes |
| `date` | Date (DD/MM/YYYY) |
| `sessionName` | Session |
| `attendees` | Attendees, one per line |
| `capturedBy` | Captured by (the same person as `lead`) |
| `summary` | Section 1, Summary |
| `discussion[].topic` / `.keyPoints` | Section 2, Topic / Key points. Client views and challenges are written into the key points ("Adrian's view: ...", "Challenge raised by Priya: ..."), because the template has only two columns |
| `recommendations[].area` / `.recommendation` / `.agreed` | Section 3, Area / Recommendation / Agreed?. The area is the template's own row label. Put `agreed` in the cell exactly as written: notes such as "Yes. Subject to LPAC consent" are intentional. Rows with no recommendation stay blank, and "Other" is never used |
| `actions[]` | Section 4 (the parser does not read it) |
| `nextDate` / `nextFocus` / `nextPreparation` | Section 5, Date / Focus / Preparation needed. Some dates carry a note, and one per client is `TBC` |

## The clients

Sessions run weekly from Monday 7 September 2026: Review on 07/09, Pillar 1 on 14/09, Pillar 2 on 21/09, then one pillar a week until Pillar 10 on 16/11.

### A. Ottermead Capital Partners (`ottermead`), org "DEMO - Ottermead Capital Partners"

Ottermead is a UK mid-market private equity house: London, about 25 staff, a £420m Fund II (2022 vintage, about 55% deployed), and Fund III targeting £600m with first close in Q3 2027. Its strategy is buy-and-build in UK compliance services. It has two platforms: Beaconfield Compliance Group (fire and life safety, £41m revenue, £7.2m EBITDA, 9 bolt-ons) and Clearwell Testing (water hygiene, £12m revenue).

People: Charlotte Fenwick (Managing Partner), Adrian Holt (Partner, Head of Origination) and Priya Raman (Investment Director). George leads most sessions. Luke leads the Review, Pillar 4, Pillar 8 and Pillar 10.

Story: 77% of bolt-ons come through corporate finance advisers, at 7.4x EBITDA against 5.6x for proprietary deals. The engagement builds a proprietary origination engine:
- P1 sets the bolt-on profile (£1.5m to £6m EBITDA, 60% or more recurring revenue, founder 55 or over), three segments, the "compliance services specialist" position and a 40% proprietary target.
- P2 turns that into a founder proposition: "Keep your name, your people and your say", backed by Beaconfield's numbers and an 8-page founder pack.
- P3 sizes 412 targets in Tier A and Tier B, plans regional founder dinners, adds a lead score and hires an origination associate.
- P4 sets founder-first meetings, a 12-question discovery guide and CLEAR coaching.
- P5 adds six deal stages and changes a segment.
- P6 chooses the Affinity CRM.
- P7 brings in an agency on £6,500 a month and the Q1 campaign "Succession without selling out".
- P8 sets up introducers: accountants and insurance brokers, with a fixed £25k fee.
- P9 covers founder NPS (+41), earn-out trackers and at-risk LPs.
- P10 costs the engine at £210k a year, sets Fund III terms and plans Beaconfield's exit at about £20m EBITDA by 2028.

### B. Wrenfold Pell Consulting (`wrenfold`), org "DEMO - Wrenfold Pell Consulting"

Wrenfold Pell is a UK boutique operations and people consultancy: Leeds and London, 40 staff, £6.8m revenue in FY26, 14% EBITDA. 68% of revenue comes from social housing associations, mostly bought through two public frameworks, and one of those frameworks expires in March 2028. The founders want £10m revenue by FY29 and may sell in 2030 or 2031.

People: Martin Ashdown (Managing Director and Co-founder), Fiona Pell (Client Services Director and Co-founder) and Sam Kerrigan (Head of Marketing). Luke leads most sessions. George leads Pillar 3, Pillar 6 and Pillar 8.

Story: the engagement diversifies Wrenfold Pell into facilities management (FM) and moves it from projects to recurring revenue:
- P1 chooses FM and sets the ICP, the "frontline workforce specialists" position and a 6-week Workforce Health Check at £18,500.
- P2 builds the proposition from 20 projects (17% agency spend cut, payback in 4.5 months) and its materials.
- P3 plans demand: 140 priority accounts, a quarterly "Frontline Workforce Index" and roundtables instead of trade show stands.
- P4 trains four principals to sell, with light MEDDICC and CLEAR coaching.
- P5 adds five stages and targets £600k of FM pipeline by March 2027.
- P6 moves the CRM to HubSpot.
- P7 builds a marketing and sales rhythm around the roundtables.
- P8 sets up a referral-only partnership with Kelvane Rostering.
- P9 creates a "Workforce Partner" retainer at £6,500 a month.
- P10 builds the FY29 model and changes the Health Check price.

## Deliberate "latest wins" changes

| Client | Earlier decision | Later form that changes it | New position |
|---|---|---|---|
| Ottermead | P1 (14/09), Market segmentation: fire and life safety, **water hygiene testing**, security systems integration | P5 (12/10), Pipeline health row: water hygiene is replaced, because outreach produced only 2 conversations | fire and life safety, security systems integration, **lift and pressure-system inspection**. P8 (02/11) repeats the new list in the introducer brief |
| Wrenfold Pell | P1 (14/09), Pricing and value: Health Check **£18,500** (P2 sales materials repeat £18,500) | P10 (16/11), Pricing and packaging row: £18,500 works out at about £544 a day against a standard £1,050 | **£24,000 from 1 January 2027**, with 50% credited against a programme signed within 60 days |

Because the change sits on a different pillar's form, both records stay current, as one record per client per pillar. The agent has to prefer the later session date. A correct answer gives the new position, and ideally says what it replaced.

Some open points from the Review are later settled. These are not reversals, but they are useful checks:
- Ottermead: the Review asked for a CRM within a £30k budget; P6 confirms Affinity within it.
- Wrenfold Pell: the Review left principals selling Pending; P4 agrees it. The Review left the HubSpot cost open; P6 agrees £14,200 a year. The Review rejected a partnerships manager; P8 has Martin owning partnerships.

## Test questions: Ottermead Capital Partners

| # | Type | Question | Expected answer (source) |
|---|---|---|---|
| 1 | Fact | What profile did we agree for bolt-on targets? | Founder- or family-owned UK compliance services businesses, £1.5m to £6m EBITDA, at least 60% recurring maintenance or inspection revenue, founder 55 or over or with no succession plan (P1, 14/09) |
| 2 | Latest wins | Which segments are we targeting for proprietary origination? | Fire and life safety, security systems integration, and lift and pressure-system inspection. Water hygiene testing was dropped on 12/10 (P5), which replaced the P1 list. **Wrong if it lists water hygiene as current** |
| 3 | Fact | Which CRM did we choose, and when does it go live? | Affinity, about £22,000 a year for 10 seats, live by 30 November, within the £30,000 budget set at the Review (P6, 19/10) |
| 4 | Who | Who ran the session on founder meetings and deal execution, and who was there? | Luke Badiali on 05/10, with Adrian Holt and Priya Raman. Charlotte sent apologies (P4) |
| 5 | Who | Who owns the CRM data? | Priya Raman, who runs a monthly hygiene check (P6) |
| 6 | Not agreed | Did we agree to pay more for proprietary deals? | No. The premium of up to 1x EBITDA was rejected. Entry stays at 5.5x to 6.5x EBITDA, competing on speed and certainty (P1) |
| 7 | Not agreed | How will we pay introducers? | Not 1% of EV capped at £75k, which was rejected. A fixed £25,000 introduction fee on completion instead (P8, 02/11) |
| 8 | Pending | What is still open on Fund III? | The 100% transaction and monitoring fee offset is Pending, awaiting the placement agent's advice (P10). LP red/amber/green health scoring is Pending, with Charlotte to decide who maintains it (P9). Agreed terms: 2% management fee, 20% carry over an 8% hurdle |
| 9 | Pending | Is the M&A Barometer happening? | Pending. A quarterly "Compliance Services M&A Barometer" was proposed, depending on the agency budget (P3, 28/09) |
| 10 | Cross-pillar | How does the 40% proprietary target run through the engagement? | Set in P1, subject to investment committee on 21/09, and confirmed approved in P2. It is the shared target with the agency, measured on founder first meetings (P7). It is modelled at 25%, 40% and 55% in the scenarios (P10). Today it is 23% (7 of 31) |
| 11 | Cross-pillar | What does the origination engine cost, and why is it worth it? | About £210k a year: associate £70k, agency £78k, Affinity £22k, events £40k. Proprietary deals cost 1.8x EBITDA less, about £5.4m on a £3m EBITDA bolt-on. Charlotte approved the budget for 2027 (P10) |
| 12 | Fact | What did the founder survey show? | 23 of 31 founders replied, NPS +41. The main complaints were finance-system integration in the first 90 days and earn-out reporting. The target is +50 (P9) |
| 13 | Not agreed | Do platform CEOs get access to the bolt-on pipeline? | No. Partners only, and the CEOs get a monthly summary (P6) |
| 14 | Fact | How often do we meet on origination and marketing? | Monthly. A fortnightly stand-up was rejected while the agency is on trial (P7) |
| 15 | Next session | When is the next session, and what should we prepare? | TBC. It is a quarterly review of origination results once Affinity is live. Prepare the weekly Affinity dashboard, the first founder dinner results and the placement agent's view on fee offset (P10) |

## Test questions: Wrenfold Pell Consulting

| # | Type | Question | Expected answer (source) |
|---|---|---|---|
| 1 | Fact | Who is our ideal client in the new segment? | UK FM and outsourced support services companies, £80m to £600m revenue, 500 to 5,000 frontline staff, agency spend above 8% of labour cost. Buyers are the COO and the HR Director or CPO, with the CFO as economic buyer (P1, 14/09) |
| 2 | Latest wins | What do we charge for the Workforce Health Check? | £24,000 from 1 January 2027, with 50% credited against a full programme signed within 60 days. This replaced the £18,500 agreed in P1 (P10, 16/11). **Wrong if it says £18,500 is current** (P2 materials still say £18,500) |
| 3 | Fact | What did we agree on the CRM? | HubSpot Sales Hub Professional, 12 seats, £14,200 a year, live on 1 December (P6, 19/10) |
| 4 | Who | Who ran the demand generation session? | George Berrington on 28/09, with Martin Ashdown and Sam Kerrigan (P3) |
| 5 | Who | Who coaches the principal consultants, and how? | Luke Badiali, monthly, using CLEAR, from October to March, for four principals (P4) |
| 6 | Not agreed | Are we running paid LinkedIn ads? | No. £3,000 a month was rejected. Organic and outbound come first, to be revisited in Q2 2027 (P3) |
| 7 | Not agreed | Did we agree to stop bidding crowded framework mini-competitions? | No. Fiona said it is too risky while housing is 68% of revenue (P5) |
| 8 | Pending | What is still open on sales commission and systems? | Commission of 5% of first-year fees for principals is Pending, with Fiona to model it (P10). The HubSpot to Xero integration is Pending, with the finance manager to review it (P6) |
| 9 | Not agreed | Do we pay partners referral fees? | No. The 10% fee was rejected, and referrals are reciprocal only with no fees (P8) |
| 10 | Cross-pillar | How are we tracking the FM move? | FM is 25% of new sales by FY28, up from 6% (P1). £600k of FM pipeline by end of March 2027 (P5 and P7). The FM share is on the weekly HubSpot dashboard (P6) |
| 11 | Review settled | Did we decide whether principals should sell? | Yes. It was Pending at the Review, and in P4 (05/10) four principals were trained to sell, coached by Luke monthly with CLEAR |
| 12 | Fact | What is the Workforce Partner retainer? | £6,500 a month, 12-month minimum, offered to the top 10 clients, first three offers before Christmas. It includes a named principal, a quarterly workforce review and two days a month (P9) |
| 13 | Fact | What happened at the first roundtable? | London, 15 October: 9 FM COOs attended and 3 asked for discovery calls (P7) |
| 14 | Fact | What are the targets for FY29? | £10m revenue, 20% EBITDA, 35% recurring revenue (from 9%), and a 45% project margin floor (P10) |
| 15 | Next session | When is the session after the partnerships session? | The P8 form says TBC. It went ahead on 09/11 (P9). The P10 form gives 08/12/2026 for a quarterly progress review |

## Cross-client comparison questions (staff, both clients)

| # | Question | Ottermead | Wrenfold Pell |
|---|---|---|---|
| 1 | Which CRM is each client moving to, and at what cost? | Affinity, about £22k a year, live 30 Nov | HubSpot Sales Hub Professional, £14,200 a year, live 1 Dec |
| 2 | How does each client reward introducers or partners? | Fixed £25,000 fee on completion (1% rejected) | No fees, reciprocal referrals only (10% rejected) |
| 3 | What event format did each agree? | Four regional founder dinners a year (Manchester, Leeds, Bristol, Birmingham), co-hosted with the Beaconfield CEO | Two breakfast roundtables a quarter (Leeds, London) instead of trade show stands |
| 4 | What thought leadership did each agree, and is it agreed? | Quarterly M&A Barometer, **Pending** (agency budget) | Quarterly Frontline Workforce Index, **Yes**, first edition January 2027 |
| 5 | Which Base Layers scored weakest in each 30-day audit? | Revenue Operations & Systems (1), Marketing Campaigning & Alignment (1), Demand Generation (2) | Demand Generation (1), Partnerships & Channel Development (1), Revenue Operations & Systems (2) |

## Notes

- The names were chosen to be clearly fictional and not among the 10 eval clients. "Kelvane Rostering", "Beaconfield Compliance Group", "Clearwell Testing" and "Pennine Fire Protection" are also invented. Affinity, DealCloud, HubSpot, Capsule and Xero are real products, named only as tools the clients use.
- One TBC per client: Ottermead's TBC is on P10, and Wrenfold Pell's is on P8.
- Every form has at least one No and one Pending. Some Agreed? cells carry a short note, which the parser keeps as `agreedNote`.
