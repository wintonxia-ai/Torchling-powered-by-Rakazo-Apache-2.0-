import { read } from "@e965/xlsx";
import { sheetPage } from "./sheet-page";

let book: ReturnType<typeof read>;
self.onmessage = ({
  data,
}: {
  data: { bytes?: ArrayBuffer; sheet: number; row: number; col: number };
}) => {
  try {
    if (data.bytes)
      book = read(new Uint8Array(data.bytes), {
        type: "array",
        cellHTML: false,
        cellFormula: false,
        cellText: true,
        dense: true,
      });
    self.postMessage(sheetPage(book, data.sheet, data.row, data.col));
  } catch {
    self.postMessage(null);
  }
};
