import { PassThrough } from 'node:stream';
import ExcelJS from 'exceljs';

const WORD_COLUMNS = [
  ['Kata', 'word', 24],
  ['ID Kategori', 'categories', 30],
  ['Bahasa', 'language', 12],
  ['Wilayah', 'region', 22],
  ['Arti', 'meaning', 48],
  ['Status', 'status', 15],
  ['Nama Kategori', 'categoryLabels', 42],
  ['Sumber', 'source', 42],
  ['Slang', 'isSlang', 10],
  ['Nama Diri', 'isProperNoun', 13],
  ['Ofensif', 'isOffensive', 10]
];

function setupSheet(sheet, columns, lastColumn) {
  sheet.columns = columns.map(([header, key, width]) => ({ header, key, width }));
  sheet.autoFilter = `A1:${lastColumn}1`;
  const header = sheet.getRow(1);
  header.height = 25;
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF205540' } };
  header.alignment = { vertical: 'middle' };
  header.commit();
}

export async function createSambungKataWorkbook(words, categories) {
  const stream = new PassThrough();
  const chunks = [];
  stream.on('data', (chunk) => chunks.push(chunk));
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
    stream,
    useStyles: true,
    useSharedStrings: false
  });
  workbook.creator = 'Meja Main';

  const labels = new Map(categories.map((category) => [category.id, category.label]));
  const wordSheet = workbook.addWorksheet('Kata', { views: [{ state: 'frozen', ySplit: 1 }] });
  setupSheet(wordSheet, WORD_COLUMNS, 'K');
  for (const word of words) {
    wordSheet.addRow({
      word: word.word,
      categories: word.categories.join('|'),
      language: word.language,
      region: word.region || '',
      meaning: word.meaning || '',
      status: word.status,
      categoryLabels: word.categories.map((id) => labels.get(id) || id).join('|'),
      source: word.source || '',
      isSlang: Boolean(word.isSlang),
      isProperNoun: Boolean(word.isProperNoun),
      isOffensive: Boolean(word.isOffensive)
    }).commit();
  }
  wordSheet.commit();

  const categorySheet = workbook.addWorksheet('Kategori', { views: [{ state: 'frozen', ySplit: 1 }] });
  setupSheet(categorySheet, [
    ['ID Kategori', 'id', 28],
    ['Nama Kategori', 'label', 40],
    ['Jumlah Kata', 'count', 16]
  ], 'C');
  for (const category of categories) {
    categorySheet.addRow({ id: category.id, label: category.label, count: category.count }).commit();
  }
  categorySheet.commit();

  await workbook.commit();
  return Buffer.concat(chunks);
}
