import { toast } from 'sonner';

function isIosBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIPhoneIPad = /iPad|iPhone|iPod/.test(ua);
  const isIPadOS = navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1;
  return isIPhoneIPad || isIPadOS;
}

/**
 * Triggers a cross-platform Blob download that works cleanly on iOS Safari,
 * iOS Chrome, Android Chrome, and Desktop browsers without blocking popups.
 */
export function saveBlobDownload(blob: Blob, filename: string, mimeOverride?: string): void {
  const finalBlob = mimeOverride && blob.type !== mimeOverride ? new Blob([blob], { type: mimeOverride }) : blob;
  const url = URL.createObjectURL(finalBlob);

  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener noreferrer';
    link.style.display = 'none';

    // iOS Chrome & older iOS Safari may ignore download attribute on synthetic links for PDFs
    if (isIosBrowser() && typeof link.download === 'undefined') {
      link.target = '_blank';
    }

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    if (isIosBrowser()) {
      toast.info(`If "${filename}" opens in preview, tap Share → Save to Files.`, { duration: 4000 });
    }
  } finally {
    // Delay revocation so iOS Safari / Android Chrome finish reading the blob stream
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }, 15000);
  }
}

export function savePdfDocument(doc: { output: (type: 'blob') => Blob; save?: (name: string) => void }, filename: string): void {
  const cleanName = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
  try {
    const blob = doc.output('blob');
    saveBlobDownload(blob, cleanName, 'application/pdf');
  } catch {
    doc.save?.(cleanName);
  }
}

export function saveXlsxWorkbook(
  XLSX: { write: (wb: any, opts: { bookType: 'xlsx'; type: 'array' }) => ArrayBuffer; writeFile?: (wb: any, name: string) => void },
  workbook: any,
  filename: string
): void {
  const cleanName = filename.toLowerCase().endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  try {
    const arrayBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([arrayBuffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    saveBlobDownload(blob, cleanName);
  } catch {
    XLSX.writeFile?.(workbook, cleanName);
  }
}
