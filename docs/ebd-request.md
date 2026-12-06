# eBird Basic Dataset (EBD): access request

The dashboard runs on the eBird API alone. The EBD would add two things the API cannot
give:

1. **Complete checklist records** with group identifiers (true shared-checklist
   grouping) and observer IDs, with no 200-per-request cap.
2. **A historical baseline**: how often each species is reported in the peninsula in
   late November and early December, and who birds there year-round.

Timing: the EBD is released monthly (around the 15th) with data up to the end of the
previous month, so the congress (30 Nov – 5 Dec 2026) will be in the
**mid-January 2027** release at the earliest.

The account has no EBD access yet. Request it at <https://ebird.org/data/request>.
The form asks for the following; here is suggested text:

* **Organization:** Swiss Ornithological Institute (Vogelwarte)
* **Project title:** IOC 2026 Mérida: eBird activity during the International Ornithological Congress
* **Description of use:**
  > Non-commercial outreach dashboard summarising eBird activity in the Yucatán
  > Peninsula (MX-YUC, MX-ROO, MX-CAM) around the 29th International Ornithological
  > Congress (Mérida, 30 Nov – 5 Dec 2026): numbers of checklists, observers and
  > species, birding effort, species highlights, and a comparison with the same weeks
  > in previous years. The EBD (sampling events and observations for the Yucatán
  > Peninsula, all years) will provide the historical baseline (seasonal frequency of
  > each species, typical effort) and complete checklist records (group identifiers,
  > effort) that the eBird API does not expose. Results are shown only as aggregated
  > statistics on a static website, with full attribution to eBird and the Cornell Lab
  > of Ornithology.
* **Project type:** NGO/Governmental
* **Use cases:** Websites, web-based platforms…; Educational and artistic materials…

Once access is granted, use the *Custom download* with region *Yucatán* (and
*Quintana Roo*, *Campeche*), all species, all dates, with the sampling event data, and
unzip it into `data/ebd/` (git-ignored).
