# WV Sheets Pro — Budget Blueprint & Formula Audit Reference

## 1. Formula Audit Defect Taxonomy

| Priority | Defect Pattern | Example | Deterministic Fix |
| :--- | :--- | :--- | :--- |
| **Critical** | Broken reference / name / division error | `#REF!`, `#DIV/0!`, `#VALUE!`, `#NAME?` | Restore deleted target range or wrap denominator in `=IFERROR(num/den, 0)` with explicit zero-denominator note. |
| **Critical** | Subtotal double-counting | `=SUM(D2:D40)` includes `=SUM(D2:D12)` at `D13` | Use `=SUBTOTAL(9, D2:D40)` with `=SUBTOTAL(9, ...)` subtotals, or `=SUMIFS(...)` summing detail rows only. |
| **High** | Hardcoded value in a formula column | `E14` contains `45000` while `E5:E25` use `=C14*D14` | Replace literal with the column formula and document any intentional override in `Assumptions` or `Notes`. |
| **High** | Truncated or shifted range | `=SUM(C2:C48)` omits rows `49:52` | Expand range dynamically (`C2:C52`) or convert to `SUMIFS` against a clean category key. |
| **Medium** | Mixed relative/locked references | Dragged formula shifts lookup table `A2:D20` to `A3:D21` | Lock lookup ranges with `$A$2:$D$20` in `INDEX/MATCH` and `SUMIFS`. |
| **Medium** | Numbers stored as text | `"$1,250.00"` or `" 420 "` skipped by `SUM` | Strip currency symbols/spaces and cast to numeric values; keep notes in a text column. |

## 2. 4-Tab West Virginia Agency Budget Blueprint

### Color & Format Tokens
- **Header Banner / Table Headers:** `#053254` (Civic Navy) fill, `#FFFFFF` bold text
- **Assumption Input Cells:** `#FFFDF5` fill, `1px solid #D5A245` (Civic Gold) border, blue input font `#1D4ED8`
- **Formula Cells:** `#000000` / `#0F172A` font, `$#,##0.00` currency or `0.0%` percentage
- **Cross-Tab Link Cells:** `#166534` dark green font (optional convention for cross-sheet references)
- **Unfavorable Variance Alert:** `#FEF2F2` fill with `#C1452C` (Civic Rust) bold text
- **Zebra Striping:** `#F4F6F8` alternating with `#FFFFFF`

### Tab Schemas & Core Formula Patterns

1. **`Assumptions`**
   - Key-value parameters (`B4: Fiscal Year`, `B5: Agency / Division`, `B6: Fringe Benefit Rate`, `B7: Indirect Cap %`, `B8: Unfavorable Variance Alert Threshold %`).
2. **`Line Items`**
   - Columns: `A: Line ID | B: Fund | C: Appropriation Unit | D: Object Class | E: Description | F: Adopted Budget | G: Revisions | H: Revised Budget | I: YTD Actuals | J: Encumbrances | K: Remaining Forecast | L: Projected Year-End | M: Projected Variance | N: Notes`
   - `H (Revised Budget)`: `=F2+G2`
   - `L (Projected Year-End)`: `=I2+J2+K2`
   - `M (Projected Variance)`: `=H2-L2` *(positive = favorable remaining balance; negative = projected overrun)*
3. **`Variance`**
   - Aggregated by `Appropriation Unit` (Col `A`):
   - `Adopted`: `=SUMIFS('Line Items'!$F$2:$F$200, 'Line Items'!$C$2:$C$200, $A5)`
   - `Revised`: `=SUMIFS('Line Items'!$H$2:$H$200, 'Line Items'!$C$2:$C$200, $A5)`
   - `YTD + Encumbered`: `=SUMIFS('Line Items'!$I$2:$I$200, 'Line Items'!$C$2:$C$200, $A5)+SUMIFS('Line Items'!$J$2:$J$200, 'Line Items'!$C$2:$C$200, $A5)`
   - `Projected Year-End`: `=SUMIFS('Line Items'!$L$2:$L$200, 'Line Items'!$C$2:$C$200, $A5)`
   - `$ Variance`: `=C5-E5`
   - `% Variance`: `=IFERROR(F5/C5, 0)`
   - `Burn %`: `=IFERROR(D5/C5, 0)`
   - `Status`: `=IF(F5<0, "Over Budget", IF(H5>Assumptions!$B$8, "Watch", "On Track"))`
4. **`Summary`**
   - Links directly to `Variance` grand totals (`=SUBTOTAL(9, ...)` or direct cell links to `Variance` total row) and displays Top 5 Variance Drivers via `INDEX/MATCH` or sorted summary rows.

## 3. Excel-to-Google-Sheets Portability Rules

| Excel Pattern | Portable Google Sheets + Excel Equivalent |
| :--- | :--- |
| `XLOOKUP(k, A:A, B:B, 0)` | `IFERROR(INDEX(B:B, MATCH(k, A:A, 0)), 0)` *(works in older Excel & all Sheets)* |
| External `[Other.xlsx]Sheet1!A1` | Import tab or use `IMPORTRANGE` (Google Sheets only; flag for manual re-link) |
| Merged category cells | Unmerge and fill down category names into every detail row before `SUMIFS` |
| Leading `=`, `+`, `-`, `@` in untrusted notes | Prefix with `'` during CSV/XLSX cleanup to prevent formula injection |
