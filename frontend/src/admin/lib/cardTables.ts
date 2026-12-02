// On a phone the admin's record lists (orders, products, returns...) are not squeezed into columns: each row becomes a
// card with a "LABEL value" line per cell (styles.css, `table.list.stack` under 783px). The label is the column's heading,
// which a cell does not carry by itself, so this copies it onto every cell as `data-label`. It runs once and again whenever
// the page changes (the lists load, sort, filter and page after they appear), so no screen has to know about it.

const ARROWS = /[▲▼▴▾↑↓⇅]/g;

/** The heading text of each column of a table, "" for a column with no words (a checkbox, a photo). */
function headings(table: HTMLTableElement): string[] {
  const row = table.tHead?.rows[0];
  if (!row) return [];
  return Array.from(row.cells, (cell) => (cell.textContent ?? "").replace(ARROWS, "").replace(/\s+/g, " ").trim());
}

/** Gives every cell of every `table.list.stack` under `root` the heading of its column. */
export function labelTableCells(root: ParentNode = document) {
  for (const table of root.querySelectorAll<HTMLTableElement>("table.list.stack")) {
    const labels = headings(table);
    for (const body of Array.from(table.tBodies)) {
      for (const row of Array.from(body.rows)) {
        // a row that is one wide cell ("No orders found.") has no columns to name
        if (row.cells.length === 1 && row.cells[0].colSpan > 1) continue;
        Array.from(row.cells).forEach((cell, index) => {
          const label = labels[index] ?? "";
          if (cell.dataset.label !== label) cell.dataset.label = label;
          // a long heading wraps to two lines on a card, which needs a taller cell (styles.css)
          if (label.length > 13) cell.dataset.wide = "";
        });
      }
    }
  }
}
