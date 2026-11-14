# FOX service-position identity

STATUS: CURRENT — schema **6**, post-audit development source. This is the technical authority for stored identity versus operator labels; owner instructions use only the visible labels.

| Stored canonical code | Operator / new-checkout label |
|---|---|
| M1–M12 | B1–B12 (Brenda) |
| M13 | J11 (Jashtë, diagonal entrance position) |
| SH1–SH4 | SH1–SH4 (Shanku) |
| T1–T10 | J1–J10 (Jashtë) |

Exactly 27 canonical codes and 27 distinct visible labels. B/J labels are not valid inputs to a canonical-ID API. J11 is a valid operator label; it is not an additional database position. M14/T11 and presentation labels supplied as canonical IDs are rejected.

`src/domain/definitions.ts` owns canonical records. For compatibility its M13 canonical area remains MAIN; that internal classification does not mean the table is physically indoors. `src/presentation/tableIdentity.ts` maps it to outside J11. `src/presentation/floorPlan.ts` retains the approved outside/diagonal geometry at (173,803), 45°. Physical review slot IDs B01–B13 / S01–S04 / R01–R10 are sketch annotations, not database/order IDs. Coordinates stay in presentation only.

Orders, checkout, reservations and finance retain canonical identity. UI labels never require a database rename or migration. Tests use independent literal oracles for the stored set and visible mapping.

New checkout receipt JSON retains canonical `tableCode` and captures immutable `tableDisplayCode` from the same pure mapper. Reprint uses the stored snapshot, not today's mapping. Historical documents without that optional field retain their original stored label, including older M/T or B/J content; hashes and payload bytes are not rewritten. See [Receipt printing](RECEIPT_PRINTING.md).
