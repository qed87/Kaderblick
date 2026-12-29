import { type ReactNode, useState } from 'react';

export type Column<Row> = {
  key: string;
  label: string;
  /** Wert zum Sortieren; `null` steht immer am Ende. */
  value: (row: Row) => number | string | null;
  show?: (row: Row) => ReactNode;
  /** Bei Noten ist der erste Klick aufsteigend: Die beste steht oben. */
  ascending?: boolean;
};

type Sort = { key: string; ascending: boolean };

export function sortRows<Row>(rows: readonly Row[], column: Column<Row>, ascending: boolean): Row[] {
  const direction = ascending ? 1 : -1;
  return rows.toSorted((a, b) => {
    const [first, second] = [column.value(a), column.value(b)];
    if (first === null || second === null) return first === second ? 0 : first === null ? 1 : -1;
    if (typeof first === 'string' || typeof second === 'string') return direction * String(first).localeCompare(String(second), 'de');
    return direction * (first - second);
  });
}

type SortableTableProps<Row> = {
  caption: string;
  columns: readonly [Column<Row>, ...Column<Row>[]];
  /** In der Reihenfolge, die bei gleichen Werten gilt. */
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  initial: Sort;
  /** Zelle der ersten Spalte, meist ein Link. */
  rowHeader: (row: Row) => ReactNode;
};

/** Tabelle mit fester erster Spalte; ein Klick auf einen Spaltenkopf sortiert. */
export function SortableTable<Row>({ caption, columns, rows, rowKey, initial, rowHeader }: SortableTableProps<Row>) {
  const [sort, setSort] = useState(initial);
  const sorted = sortRows(rows, columns.find(({ key }) => key === sort.key) ?? columns[0], sort.ascending);
  const [, ...others] = columns;
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label={caption}>
      <table>
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => {
              const active = column.key === sort.key;
              return (
                <th key={column.key} scope="col" aria-sort={active ? (sort.ascending ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" onClick={() => setSort({ key: column.key, ascending: active ? !sort.ascending : (column.ascending ?? false) })}>
                    {column.label}
                    <span aria-hidden="true">{active ? (sort.ascending ? ' ↑' : ' ↓') : ''}</span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => (
            <tr key={rowKey(row)}>
              <th scope="row">{rowHeader(row)}</th>
              {others.map((column) => (
                <td key={column.key}>{column.show ? column.show(row) : (column.value(row) ?? '–')}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
