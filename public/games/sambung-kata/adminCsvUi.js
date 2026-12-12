import { parseWordCsv, csvImportBatches } from './csv.js?v=4';

export function bindAdminCsv({ getKey, importBatch, refresh, report }) {
  const file = document.getElementById('sambung-admin-csv-file');
  const preview = document.getElementById('sambung-admin-csv-preview');
  const importButton = document.getElementById('sambung-admin-csv-import');
  let parsed = null;
  let busy = false;
  file?.addEventListener('change', async () => {
    parsed = null;
    importButton.disabled = true;
    const selected = file.files?.[0];
    if (!selected) { preview.textContent = 'Pilih berkas CSV untuk memeriksa isi sebelum impor.'; return; }
    if (selected.size > 15 * 1024 * 1024) { preview.textContent = 'Ukuran CSV maksimal 15 MB.'; return; }
    try {
      const result = parseWordCsv(await selected.text());
      if (result.errors.length) {
        preview.textContent = `${result.errors.length} baris perlu diperbaiki. Belum ada kata yang diimpor.\n${result.errors.slice(0, 8).join('\n')}`;
        return;
      }
      parsed = result;
      preview.textContent = `${result.entries.length.toLocaleString('id-ID')} kata · ${result.categories.length} kategori siap diimpor.\nContoh: ${result.entries.slice(0, 5).map((e) => `${e.word} (${e.categories.join(', ')})`).join(' · ')}`;
      importButton.disabled = false;
    } catch (err) { preview.textContent = err.message; }
  });
  importButton?.addEventListener('click', async () => {
    if (!parsed || busy) return;
    busy = true;
    importButton.disabled = true;
    file.disabled = true;
    const totals = { inserted: 0, updated: 0, skipped: 0 };
    let completed = 0;
    try {
      for (const batch of csvImportBatches(parsed, { maxEntries: 1000, maxBytes: 240000 })) {
        const result = await importBatch(batch);
        for (const key of Object.keys(totals)) totals[key] += result[key] || 0;
        completed += batch.entries.length;
        preview.textContent = `Mengimpor ${completed.toLocaleString('id-ID')} / ${parsed.entries.length.toLocaleString('id-ID')} kata…`;
      }
      preview.textContent = `Impor selesai: ${totals.inserted} kata baru, ${totals.updated} kata diperbarui, ${totals.skipped} dilewati. Kategori baru sudah tersedia dalam pilihan permainan.`;
      parsed = null;
      file.value = '';
      await refresh();
    } catch (err) {
      preview.textContent = `Impor terhenti setelah ${completed} baris: ${err.message}. ${totals.inserted} kata baru telah tersimpan. Berkas yang sama dapat diimpor ulang tanpa menduplikasi kata.`;
    } finally {
      busy = false;
      file.disabled = false;
      importButton.disabled = !parsed;
    }
  });
  document.querySelectorAll('[data-sambung-csv-download]').forEach((button) => {
    button.addEventListener('click', async () => {
      if (button.disabled) return;
      button.disabled = true;
      try {
        const kind = button.dataset.sambungCsvDownload;
        const isExcel = kind === 'excel';
        const query = isExcel ? 'format=xlsx' : `kind=${encodeURIComponent(kind)}`;
        const response = await fetch(`/api/sambung-kata/admin/export?${query}`, { headers: { 'x-admin-key': getKey() } });
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(data.error || 'Gagal mengunduh kamus.');
        }
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement('a');
        link.href = url;
        link.download = isExcel ? 'sambung-kata-kamus.xlsx' : `sambung-kata-${kind}.csv`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (err) { report(err.message); }
      finally { button.disabled = false; }
    });
  });
}
