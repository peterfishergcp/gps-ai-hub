# Public Sector Spreadsheet Audit, Budget Model & Cleanup Reference

Clean-room pattern catalog for `agy-sheets-pro`. Use these exact formulas, schema layouts, and styling tokens when auditing `.xlsx`/Google Sheets workbooks or building new budget models.

---

## 1. Visual Brand & Formatting Standard (Civic Public Sector Palette)

| Element | Hex Token | Usage |
| :--- | :--- | :--- |
| **Civic Navy** | `#053254` | Header banners, summary table headers (`#FFFFFF` bold text), executive card accents |
| **Civic Gold** | `#D5A245` | Editable `Assumptions` parameter cells, rule dividers, informational badges |
| **Civic Rust** | `#C1452C` | Formula error flags (`#REF!`, `#DIV/0!`), unfavorable variance alerts (`>= threshold`), high-severity audit findings |
| **Surface / Canvas** | `#F4F6F8` / `#FFFFFF` | Alternating subtle zebra rows, clean card backgrounds (`#1E293B` body text) |

Standard number formats:
- **Currency (Accounting):** `$#,##0.00;($#,##0.00);"-"`
- **Percentages:** `0.0%`
- **Dates:** `yyyy-mm-dd` (ISO-8601)
- **Whole Counts / IDs:** `#,##0` (or `@` plain text for zero-padded fund/object codes like `"0410"`, `"0052"`)

---

## 2. Deterministic Formula Audit Checklist

Check these 6 defect classes in order on every sheet:

| Check ID | Defect Class | Detection Signal | Fix Pattern |
| :--- | :--- | :--- | :--- |
| **AUD-01** | **Error Values** | Cell value matches `#REF!`, `#DIV/0!`, `#VALUE!`, `#NAME?`, `#N/A`, `#NUM!`, `#NULL!`, `#SPILL!`, `#ERROR!` | Fix broken reference or wrap safe division/lookup in `=IFERROR(..., 0)` (only when zero is semantically valid—flag `#REF!`/`#NAME?` root cause directly!). |
| **AUD-02** | **Hardcoded Literal in Formula Column** | Numeric literal (`t="n"`, no `<f>`) in a column where `>= 70%` of sibling rows contain formulas | Restore column formula pattern or document explicit manual override with justification note. |
| **AUD-03** | **Inconsistent Row/Col Formula** | Normalized R1C1 formula shape differs from surrounding rows in the same table block | Align formula structure across the table and verify `$` absolute anchors on `Assumptions!$C$4` lookups. |
| **AUD-04** | **Subtotal Double-Counting** | Grand total `=SUM(D2:D50)` spans rows containing `=SUM(...)` or `=SUBTOTAL(...)` subtotals | Replace section totals and grand total with `=SUBTOTAL(9, ...)` or sum explicit subtotal cells cleanly. |
| **AUD-05** | **Truncated `SUM` Range** | Non-empty numeric rows immediately below/above `SUM(D2:D48)` are excluded before the total row | Expand range to full contiguous block or convert table to structured range reference. |
| **AUD-06** | **External Links & Volatile Calls** | Formulas containing `[OtherFile.xlsx]` or heavy `INDIRECT`/`OFFSET` chains | Replace with internal workbook `Summary` / `Line Items` references via `SUMIFS` + `INDEX/MATCH`. |

---

## 3. Standard 4-Tab Public-Sector Budget Schema

### Tab 1: `Assumptions`
| Row | Parameter | Example Value | Cell Ref | Notes |
| :--- | :--- | :--- | :--- | :--- |
| 2 | Fiscal Year | `FY 2027` | `$B$2` | Agency fiscal cycle label |
| 3 | Fringe Benefit Rate | `34.5%` | `$B$3` | Applied to permanent salaries |
| 4 | Indirect / F&A Rate | `12.0%` | `$B$4` | Cap check per grant/fund rules |
| 5 | Vacancy Savings Factor | `4.0%` | `$B$5` | Projected salary lapse adjustment |
| 6 | Variance Alert Threshold (%) | `5.0%` | `$B$6` | Conditional highlight trigger (`#C1452C`) |
| 7 | Variance Alert Threshold ($) | `$25,000` | `$B$7` | Material dollar overrun trigger (`#C1452C`) |

### Tab 2: `Line Items` (Columns `A:N`)
- `A`: `Fund_Code` (text `@` so leading zeros stay intact)
- `B`: `Program_Name`
- `C`: `Cost_Center`
- `D`: `Object_Category` (`Personnel`, `Fringe`, `Contractual`, `Equipment`, `Supplies`, `Travel`, `Indirect`)
- `E`: `Line_Description`
- `F`: `FY_Adopted` (currency input)
- `G`: `Budget_Amendments` (currency input)
- `H`: `Amended_Budget` -> `=F2+G2`
- `I`: `YTD_Actuals` (currency input)
- `J`: `Encumbrances` (currency input)
- `K`: `Obligated_Total` -> `=I2+J2`
- `L`: `Remaining_Balance` -> `=H2-K2`
- `M`: `Burn_Pct` -> `=IFERROR(K2/H2, 0)`
- `N`: `Alert_Flag` -> `=IF(OR(L2<0, AND(H2>0, (K2-H2)>=Assumptions!$B$7, (K2-H2)/H2>=Assumptions!$B$6)), "OVER_THRESHOLD", IF(L2<H2*0.1, "WATCH", "OK"))`

### Tab 3: `Variance` (By Program & Fund)
- Pull unique `Fund_Code` / `Program_Name` keys.
- `Amended_Budget`: `=IFERROR(SUMIFS('Line Items'!$H$2:$H$500, 'Line Items'!$B$2:$B$500, $A5), 0)`
- `Obligated_Total`: `=IFERROR(SUMIFS('Line Items'!$K$2:$K$500, 'Line Items'!$B$2:$B$500, $A5), 0)`
- `Variance_Dollars` (`Amended - Obligated`): `=B5-C5`
- `Variance_Pct`: `=IFERROR((C5-B5)/B5, 0)`
- `Status_Lookup`: `=IFERROR(INDEX(Assumptions!$B$6:$B$6, 1), 0.05)` threshold comparison -> highlights `#C1452C` Civic Rust when unfavorable variance exceeds threshold.

### Tab 4: `Summary` (Executive View)
- Top KPI Strip (`Amended Budget`, `YTD Actuals`, `Encumbrances`, `Total Obligated`, `Remaining Unobligated`, `Overall Burn %`) referencing `=SUBTOTAL(9, 'Line Items'!H2:H500)` (or total of `Variance` summary column cleanly with zero overlapping ranges).
- Category Rollup Table (`SUMIFS` across the 7 `Object_Category` values).
- Top 5 Cost Drivers ranked by `Amended_Budget` / `Obligated_Total` using `LARGE` / `INDEX-MATCH` or sorted summary rows.

---

## 4. `.xlsx` <-> Google Sheets & CSV Normalization Rules

1. **String-Safe Codes First:** Preserve `Fund_Code`, `Object_Code`, `Cost_Center`, and `ZIP` columns as text (`@`) before importing CSV into Excel or Google Sheets so `"00412"` never collapses to `412`.
2. **Merged Cell Unmerging:** For each merged horizontal/vertical header or grouped category cell (`A5:A12`), clear the merge and propagate the parent value down `A5:A12` before sorting or filtering.
3. **Currency & Accounting Negatives:** Trim `$`, `,`, and `CHAR(160)` non-breaking spaces; convert `($1,234.56)` -> `-1234.56` as numeric float/decimal (2 decimal places for USD).
4. **Google Sheets Formula Compatibility Notes:**
   - Standard `SUMIFS`, `IFERROR`, `INDEX/MATCH`, `SUBTOTAL(9, ...)`, `TRIM`, `CLEAN`, and `TEXT` evaluate identically in both Excel and Google Sheets.
   - Replace Excel structured table refs (`tblBudget[[#This Row],[Amount]]`) with explicit A1 ranges (`'Line Items'!H2:H500`) before Google Sheets conversion for predictable portability.
   - Flag `.xlsm` VBA macros cleanly—macros do not run in Google Sheets without explicit Apps Script redesign (require separate user review).
