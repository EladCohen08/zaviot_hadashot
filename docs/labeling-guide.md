# Zaviot gold set: labeling guide (v1.1, 2026-12-03)

You group Hebrew news articles from ~40 Israeli outlets into **stories**, the way a reader of Google News
"Full Coverage" or Ground News would expect: one card per real-world development, with every outlet's article
about it under that card. Your labels become the ground truth that every clustering method is scored against,
so precision of definition matters more than speed. Built from the TDT rules of interpretation (LDC), the ECB+
event-identity slots and the SemEval-2022 Task 8 codebook.

## 1. The definition

A **story** is one *seminal development*: a specific thing that happened, was said, was decided, was revealed
or was published, at a specific time and place, by or to specific actors. The story also holds:
- its necessary preconditions and unavoidable consequences (casualties, damage, arrests on the spot, evacuations);
- follow-up reporting on the same development: new details, updated numbers, victims' names, photos, "what we
  know", eyewitnesses, the official's visit to the scene;
- direct reactions and statements about it (politicians, ministries, foreign governments, the outlet's analyst);
- opinion and analysis pieces whose primary focus is that development.

Two articles are in the same story when both are **primarily about** the same development. Compare the four
slots: **action** (what happened), **participants** (who), **time**, **place**. All four must be compatible.
Same people or same place or same day is not enough. A passing mention does not count: judge each article by
its primary focus (headline + lead).

Quick tests: (1) could the two headlines be swapped between the two articles? Then same story. (2) Would a
"Full Coverage" page for article A list article B? (3) Does B report a *new* development with its own news
hook? Then a different story, even if it follows from A.

**Calendar day is not the criterion; the new hook is.** A day-after article about the same development with
no new hook stays in the story. A new development (an arrest days after a murder, the indictment, the cabinet
vote after the proposal, a retaliatory strike) is a new story, even on the same day.

## 2. Rules of interpretation

| # | Case | Rule |
|---|---|---|
| R1 | Same development, different angle, outlet, framing or political slant | Same story. Framing, tone and slant never split a story. |
| R2 | Follow-up with new details, changed casualty numbers, names, photos, explainers of "what we know" | Same story. Evolving numbers do not split (2 jets downed at 08:00, 3 jets at 13:00 = same incident). Split only if the facts show a *different incident*. |
| R3 | A follow-up that is itself a new development (arrest, indictment, verdict, vote, resignation, retaliation, a new strike) | Different story. |
| R4 | Reactions and statements about X | Same story as X, when X is a specific development and the reaction answers it ("Lapid responds to the cabinet vote"). Exception: the reaction itself becomes the news (a coalition crisis, a resignation, an ambassador summoned, a lawsuit) = new story. A warning, threat or prediction about a general situation or a possible future event (Erdogan: "stop, a war on Iran will ignite the region") is its own statement occasion (R9), not a reaction. |
| R5 | Opinion / analysis / interview whose primary focus is X | Same story as X. If it spans several developments or a general trend: no story (singleton). |
| R6 | Live blog, "everything that happened tonight", news roundup, digest covering several developments | Tag `roundup`. It joins **no** story. Exception: a live blog dedicated to one development (one attack, one vote) joins that story. A headline that strings two unrelated developments together ("20 hurt in Beer Sheva impact; IDF strikes Tehran") is a roundup. |
| R7 | War and security days | One story per **distinct incident**: a specific strike or wave of strikes announced together, a specific barrage, a specific raid, a specific impact site, a specific announcement. Do not merge incidents because they share a front, an enemy or a day. Coverage that the outlets themselves report as one aggregate ("overnight the IDF struck 40 targets in Lebanon") is one story. An attack and the immediate response that outlets report together as one development ("Hezbollah joined the war: rockets on the north, IDF strikes Dahiyeh") is one story, judged by the primary focus; a response reported later as its own operation is a new story (R3). |
| R8 | Rocket / missile / drone launches and alerts | Articles about the **same launch or barrage** (same time within ~1 h, same origin or targeted area) = one story; its interceptions, impact sites and injuries join it. A *specific impact with casualties* that outlets cover in depth (named victims, the scene) may be its own story if the reporting is about that impact rather than the barrage; then all articles about that impact go there. |
| R9 | Statements by leaders (Trump, Netanyahu, ministers) | One statement occasion (one speech, interview, post, press conference) = one story, plus reactions to it. Different occasions = different stories, even on the same topic the same day. |
| R10 | Recurring releases: polls, CPI, interest-rate decision, weekly cabinet meeting, IDF daily briefing | Each release is its own story (*this* poll by *this* channel *tonight*); others citing it join it. Two channels' polls the same night = two stories. Previews and speculation before a decision ("what will the Bank of Israel do?") are not the decision story: singleton unless several previews are clearly about one specific report. |
| R11 | Explainers, backgrounders, features | If pegged to and focused on a current development: that story. Evergreen or trend pieces: singleton. |
| R12 | Non-events: weather, routine market wraps, lottery, horoscopes, TV listings, recipes, shopping, ads/PR, sports results tables, site boilerplate, machine-translated foreign junk | Tag `non-event`; they join no story. A specific sports event (a match, a transfer, an injury) is a normal story. A market move that outlets report as news ("biggest gain in 6 years today") is a normal story. |
| R13 | Near-duplicates and syndicated copies (same text on two sites) | Same story. |
| R14 | A different instance of the same type of event (two separate shootings, two different court rulings, two road accidents) | Different stories, even the same day and region. |
| R15 | Parallel moves by different actors in the same situation (El Al and Air Haifa each announce rescue flights; two banks each announce relief) | Each actor's announcement is its own story. An article covering several of them is a `roundup` (R6). |

**Bias warning.** Language models over-merge: they call "related" articles "the same". Related is not the
same. Same umbrella (the Iran war, the hostage deal, the Netanyahu trial, the 2026 budget) is not the same
story. When the action, time, place or participants differ, keep them apart. When you truly cannot decide
from the headline and lead, record the article in `uncertain` with both options; the adjudicator decides.

## 3. Worked examples (from days outside the gold set)

| A | B | Answer |
|---|---|---|
| ynet: 9 killed in a deadly missile impact in Beit Shemesh | Kan 11: The siblings Yaakov, Avigail and Sarah Biton were killed in the missile strike in Beit Shemesh | Same (R2: names of victims of the same impact) |
| ynet: 9 killed in a deadly missile impact in Beit Shemesh | gov.il: PM Netanyahu at the impact site in Beit Shemesh | Same (R2/R4: the visit is a reaction, no separate hook) |
| ynet: 9 killed in a deadly missile impact in Beit Shemesh | Israel Hayom: Beit Shemesh: Home Front Command chief of staff attacked by extremist Haredim | Different (R14: different action and participants; same town and day is not enough) |
| Kan 11: US fighter jet crashed in Kuwait, pilots ejected (08:00) | Davar: CENTCOM: three US fighter jets downed in Kuwaiti airspace in a "friendly" incident (13:16) | Same (R2: evolving numbers, same incident) |
| Kan 11: US fighter jet crashed in Kuwait | Tasnim: The US closes its embassy in Kuwait | Different (R3/R14: different action) |
| Haaretz: Trump: "the big wave of strikes" on Iran has not begun yet (17:24) | Ams: Trump: "Iran's army is disintegrating, masses ask for immunity" (00:24) | Different (R9: two statement occasions) |
| Ch14: TASE breaks records under the operation | ynet: War? The stock exchange posted its biggest gains in 6 years today | Same (R12 exception: a market move reported as news, same day) |
| Israel Hayom: Israeli drone maker enters Nasdaq, Trump's son on board | Maariv: Trump's son invests a huge sum in the Israeli company | Same (R1) |
| IH: Trump nears a decision on a broad war on Iran: "the boss is fed up" | ynet: Report: aircraft carrier to be stationed off Israel; options presented to Trump | Different (two different reports/developments, same umbrella) |
| Lapid: if Amit is not invited to Modi's Knesset visit, the opposition will boycott | Kikar: Shame: the Indian leader visits the Knesset while coalition and opposition fight | Same (R4: the dispute over the same visit) |
| Lapid opens political fire on Netanyahu's pardon | Ch13: How would a Bennett-Eisenkot union affect - and how many support a pardon? (poll) | Different (R10: a poll is its own story) |
| Walla op-ed: "Khamenei was eliminated, and good riddance" | (the story on Khamenei's killing in the same window) | Same (R5); singleton if that story is not in the window |
| "Everything that happened overnight: barrages, strikes, Trump" | any single development in it | Different: tag `roundup` (R6) |

## 4. Output format

Write one JSON file:

```json
{
  "labeler": "<your model name>",
  "stories": [
    {"event": "who / what / where / when in one line (English or Hebrew)",
     "umbrella": "a coarser topic, e.g. 'Iran war', 'Netanyahu trial', or null",
     "members": [12, 40, 41]}
  ],
  "tags": {"17": "roundup", "230": "non-event"},
  "uncertain": [{"idx": 55, "chosen": 3, "alternative": 8, "why": "same barrage? 2 h apart, different area"}]
}
```

- `members` are article indexes from the tool. Every index appears in at most one story.
- An article in no story and not tagged is a **singleton story** (covered by one article only). That is a
  real and common outcome: most articles are singletons.
- `chosen` / `alternative` in `uncertain` are positions in your `stories` list (or null = singleton).
- Stories with one member are allowed when you want to record the event line, but not required.

## Changelog
- v1.1 (2026-12-03, after the calibration of the first two windows): R4 narrowed (general warnings are their own
  statement occasion); R6 adds two-development headlines as roundups; R7 adds attack + immediate response reported
  as one development. Windows G2 and G6 were labelled with v1; adjudication of every window uses v1.1.
