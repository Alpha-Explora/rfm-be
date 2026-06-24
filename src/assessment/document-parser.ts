import * as path from 'path';
import { PDFParse } from 'pdf-parse';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';

export type ClientDocumentPayload = {
  id?: string;
  name?: string;
  type?: string;
  size?: number;
  content?: string;
  encoding?: 'text' | 'base64';
};

export type ParsedClientDocument = {
  id: string;
  name: string;
  type: string;
  size: number;
  text: string;
  chunks: DocumentChunkPayload[];
};

export type DocumentChunkPayload = {
  chunkIndex: number;
  content: string;
  pageNumber?: number;
  sheetName?: string;
  rowStart?: number;
  rowEnd?: number;
  sourceLabel: string;
  confidence: number;
  metadata?: Record<string, unknown>;
};

export async function parseClientDocuments(input: unknown): Promise<ParsedClientDocument[]> {
  if (!Array.isArray(input)) return [];

  const documents: ParsedClientDocument[] = [];
  for (const [index, item] of input.entries()) {
    if (!item || typeof item !== 'object') continue;
    const doc = item as ClientDocumentPayload;
    const name = sanitizeName(doc.name || `document-${index + 1}`);
    const type = doc.type || inferMimeType(name);
    const content = doc.content || '';
    const size = Number(doc.size || content.length || 0);
    const id = doc.id || `${Date.now()}-${index}`;
    const buffer = doc.encoding === 'base64' ? Buffer.from(content, 'base64') : Buffer.from(content, 'utf-8');
    const extracted = await extractDocument(buffer, name, type);

    documents.push({
      id,
      name,
      type,
      size,
      text: extracted.text.trim().slice(0, 120_000),
      chunks: extracted.chunks,
    });
  }

  return documents;
}

export function buildAssessmentPayload(body: Record<string, unknown>, documents: ParsedClientDocument[]): string {
  const client = body.client && typeof body.client === 'object' ? body.client : {};
  const profileData = typeof body.data === 'string' ? body.data : JSON.stringify(body.data ?? {});

  return JSON.stringify({
    client,
    profile_data: parseLooseJSON(profileData),
    documents: documents.map((doc) => ({
      id: doc.id,
      name: doc.name,
      type: doc.type,
      size: doc.size,
      extracted_text: doc.text,
      citations: doc.chunks.slice(0, 20).map((chunk) => ({
        source: chunk.sourceLabel,
        confidence: chunk.confidence,
      })),
    })),
  });
}

async function extractDocument(buffer: Buffer, filename: string, mimeType: string): Promise<{ text: string; chunks: DocumentChunkPayload[] }> {
  const ext = path.extname(filename).toLowerCase();

  if (mimeType.includes('pdf') || ext === '.pdf') {
    const parser = new PDFParse({ data: buffer });
    try {
      const parsed = await parser.getText();
      const pages = parsed.pages?.length ? parsed.pages.map((page) => page.text || '') : splitByPageBreaks(parsed.text || '');
      const chunks = pages.flatMap((text, index) => chunkText(text, `${filename} p.${index + 1}`, {
        pageNumber: index + 1,
        confidence: 0.86,
        metadata: { parser: 'pdf-parse' },
      }));
      return { text: parsed.text || pages.join('\n\n'), chunks };
    } finally {
      await parser.destroy();
    }
  }

  if (isSpreadsheet(mimeType, ext)) {
    const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true });
    const chunks: DocumentChunkPayload[] = [];
    const text = workbook.SheetNames.map((sheetName) => {
      const sheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
      for (let start = 0; start < rows.length; start += 25) {
        const slice = rows.slice(start, start + 25);
        chunks.push({
          chunkIndex: chunks.length,
          content: JSON.stringify(slice, null, 2),
          sheetName,
          rowStart: start + 1,
          rowEnd: start + slice.length,
          sourceLabel: `${filename} · ${sheetName} rows ${start + 1}-${start + slice.length}`,
          confidence: 0.92,
          metadata: { parser: 'xlsx', rowCount: slice.length },
        });
      }
      return `Sheet: ${sheetName}\n${JSON.stringify(rows, null, 2)}`;
    }).join('\n\n');
    if (chunks.length === 0) chunks.push(...chunkText(text, `${filename} · spreadsheet`, { confidence: 0.8, metadata: { parser: 'xlsx' } }));
    return { text, chunks };
  }

  if (mimeType.includes('word') || ext === '.docx') {
    const parsed = await mammoth.extractRawText({ buffer });
    const text = parsed.value || '';
    return { text, chunks: chunkText(text, `${filename} · docx`, { confidence: 0.82, metadata: { parser: 'mammoth' } }) };
  }

  const text = buffer.toString('utf-8');
  return { text, chunks: chunkText(text, `${filename} · text`, { confidence: ext === '.csv' ? 0.88 : 0.76, metadata: { parser: 'text' } }) };
}

function chunkText(text: string, sourceLabel: string, options: Partial<DocumentChunkPayload> = {}): DocumentChunkPayload[] {
  const normalized = text.trim();
  if (!normalized) return [];
  const chunks: DocumentChunkPayload[] = [];
  const max = 1800;
  for (let start = 0; start < normalized.length; start += max) {
    const content = normalized.slice(start, start + max).trim();
    if (!content) continue;
    chunks.push({
      chunkIndex: chunks.length,
      content,
      pageNumber: options.pageNumber,
      sheetName: options.sheetName,
      rowStart: options.rowStart,
      rowEnd: options.rowEnd,
      sourceLabel: chunks.length ? `${sourceLabel} chunk ${chunks.length + 1}` : sourceLabel,
      confidence: options.confidence ?? 0.75,
      metadata: options.metadata,
    });
  }
  return chunks;
}

function splitByPageBreaks(text: string): string[] {
  const pages = text.split(/\f|\n\s*Page\s+\d+\s*\n/gi).map((page) => page.trim()).filter(Boolean);
  return pages.length ? pages : [text];
}

function isSpreadsheet(mimeType: string, ext: string): boolean {
  return mimeType.includes('spreadsheet')
    || mimeType.includes('excel')
    || ['.xlsx', '.xls', '.csv'].includes(ext);
}

function sanitizeName(name: string): string {
  return name.replace(/[^\w.\- ()]/g, '').slice(0, 160) || 'document';
}

function inferMimeType(name: string): string {
  const ext = path.extname(name).toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (ext === '.xls') return 'application/vnd.ms-excel';
  if (ext === '.docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (ext === '.csv') return 'text/csv';
  if (ext === '.json') return 'application/json';
  return 'text/plain';
}

function parseLooseJSON(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}
