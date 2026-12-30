// This is the only app file that deals with Excel files. It is the one place where the words sheet and row may appear.
import { TAB_NAMES, howToFill, type Cell, type Tabs } from "../lib/upload";
import { norm } from "../lib/normalize";

type Lines = Cell[][];

export async function makeExcel(tabs: Tabs): Promise<Blob> {
  const { default: writeExcelFile } = await import("write-excel-file/universal-single-thread");
  const bold = (line: Cell[]) => line.map((value) => ({ value: value as any, fontWeight: "bold" as const }));
  const make = (name: string, lines: Lines, headed: boolean) => ({
    sheet: name,
    data: (headed ? [bold(lines[0]), ...lines.slice(1)] : lines) as any,
    columns: lines[0].map(() => ({ width: 26 })),
  });
  const file: any = writeExcelFile([
    make(TAB_NAMES.howTo, howToFill(), false),
    make(TAB_NAMES.records, tabs.records, true),
    make(TAB_NAMES.preclinical, tabs.preclinical, true),
    make(TAB_NAMES.clinical, tabs.clinical, true),
    make(TAB_NAMES.additional, tabs.additional, true),
    make(TAB_NAMES.references, tabs.references, true),
  ] as any);
  return file.toBlob() as Promise<Blob>;
}

export async function readExcel(file: Blob): Promise<Partial<Tabs>> {
  const { default: readExcelFile } = await import("read-excel-file/universal-single-thread");
  const sheets = (await readExcelFile(await file.arrayBuffer())) as unknown as { sheet: string; data: Lines }[];
  const find = (name: string) => sheets.find((s) => norm(s.sheet) === norm(name))?.data;
  return {
    records: find(TAB_NAMES.records),
    preclinical: find(TAB_NAMES.preclinical),
    clinical: find(TAB_NAMES.clinical),
    additional: find(TAB_NAMES.additional),
    references: find(TAB_NAMES.references),
  };
}

export function saveBlob(blob: Blob, fileName: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
