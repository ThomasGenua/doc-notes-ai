# Ontario physician coding reference

GPTDoc uses a versioned Ministry of Health reference for OHIP lookup and draft suggestions. A physician must confirm each suggestion. Fee applicability depends on specialty, setting, time, documentation and other payment rules in the Schedule.

| Ontario Ministry of Health publication | Edition used | Coverage |
| --- | --- | --- |
| [Diagnostic Codes – Ontario Health Insurance Plan](https://www.ontario.ca/files/2026-03/moh-diagnostic-codes-en-2026-03-13.pdf) | February 2026, announced March 13, 2026 in [INFOBulletin 260314](https://www.ontario.ca/document/ohip-infobulletins-2026/bulletin-260314-new-diagnostic-codes-and-updated-descriptions). The Ministry gives no separate effective date. | 578 distinct three-digit identifiers across 586 rows. Pages 4–39 contain 563 distinct physician identifiers. Pages 40–41 contain 21 physiotherapy rows. |
| [Schedule of Benefits — Physician Services Under the Health Insurance Act](https://www.ontario.ca/files/2026-08/moh-schedule-benefit-effective-2026-07-01.pdf) | Published July 22, 2026, effective July 1, 2026 | 2,588 physician fee codes with a descriptor, source section and PDF page. Includes family practice, specialist consultation and assessment, and other named services. |
| [OHIP Physician Fee Schedule Master](https://ontario.ca/files/2026-11/moh-ohip-fee-schedule-master-text-2026-11-09.txt) | Effective November 1, 2026 | Every included fee identifier was active in this master. The Ministry publishes current editions on its [Schedule of Benefits page](https://www.ontario.ca/page/ohip-schedule-benefits-and-fees). |

The lookup retains leading zeros, alternate published diagnostic descriptions and the physiotherapy context. Physician suggestions use the physician rows. The diagnostic publication also contains a four-digit supplement on pages 42–43, outside the three-digit physician lookup.

Fee rows come from the priced listings in the Schedule. The importer pairs a code with its descriptor and follows aligned continuation lines. It also resolves grouped primary-care listings for periodic health visits and counselling. Source section and page locate the listing for review. The table omits entries whose descriptors could not be reliably associated with their codes, including other indented variants. It does not contain payable rates or implement billing rules.

The checked-in [data table](../server/src/ohip/data.ts) records publication URLs, dates and SHA-256 hashes. To reproduce it, download the three linked publications, install PyMuPDF and run the [importer](../scripts/import-ohip.py) from the repository root.

```sh
python scripts/import-ohip.py diagnostic.pdf physician-schedule.pdf fee-master.txt
```
