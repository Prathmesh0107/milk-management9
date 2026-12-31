// RFC 4180 quoting, plus spreadsheet formula neutralization for user-entered strings.
export function cell(value: unknown) {
  let text = value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (typeof value === 'string' && /^[\s\u0000-\u001f]*[=+@\-]/u.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
export function csv(rows: object[]) {
  const fields = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return [
    fields.map(cell).join(','),
    ...rows.map((r) => fields.map((k) => cell((r as Record<string, unknown>)[k])).join(',')),
  ].join('\r\n');
}
export function download(name: string, parts: BlobPart[]) {
  const link = document.createElement('a');
  link.download = name + '.csv';
  link.href = URL.createObjectURL(new Blob(['\ufeff', ...parts], { type: 'text/csv;charset=utf-8' }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
