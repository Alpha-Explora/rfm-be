import { Injectable, Logger } from '@nestjs/common';
import * as XLSX from 'xlsx';

export type IncomingDocument = { name: string; type?: string; content: string; encoding?: string };

export type ExtractionResult = {
  documentsScanned: number;
  charsExtracted: number;
  fields: Record<string, number>;
  perDocument: { name: string; type: string; chars: number }[];
  combinedText: string;
};

/**
 * Code-level document reader. Decodes uploaded documents (PDF / Excel / Word /
 * CSV / JSON / text) and extracts the financial fields — all in plain code, no
 * LLM involved, so reading documents costs nothing on the model side.
 */
@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  async extract(documents: IncomingDocument[]): Promise<ExtractionResult> {
    let combinedText = '';
    const perDocument: ExtractionResult['perDocument'] = [];

    for (const doc of documents ?? []) {
      const buffer = Buffer.from(doc.content ?? '', doc.encoding === 'text' ? 'utf-8' : 'base64');
      if (!buffer.length) continue;
      const text = await this.toText(doc, buffer);
      if (text) {
        combinedText += `\n\n===== ${doc.name} =====\n${text}`;
        perDocument.push({ name: doc.name, type: doc.type ?? 'unknown', chars: text.length });
      }
    }

    return {
      documentsScanned: perDocument.length,
      charsExtracted: combinedText.length,
      fields: extractFields(combinedText),
      perDocument,
      combinedText,
    };
  }

  private async toText(doc: IncomingDocument, buffer: Buffer): Promise<string> {
    const name = (doc.name ?? '').toLowerCase();
    const type = (doc.type ?? '').toLowerCase();
    try {
      if (type.includes('pdf') || name.endsWith('.pdf')) {
        const mod: any = await import('pdf-parse');
        const pdf = mod.default ?? mod;
        if (typeof pdf === 'function') {
          const result = await pdf(buffer);
          return String(result?.text ?? '');
        } else {
          const ParserClass = pdf.PDFParse || pdf;
          const parser = new ParserClass({ data: buffer });
          const result = await parser.getText();
          await parser.destroy();
          return String(result?.text ?? '');
        }
      }
      if (type.includes('spreadsheet') || type.includes('excel') || name.endsWith('.xlsx') || name.endsWith('.xls')) {
        const wb = XLSX.read(buffer, { type: 'buffer' });
        return wb.SheetNames.map((n) => `# ${n}\n${XLSX.utils.sheet_to_csv(wb.Sheets[n])}`).join('\n\n');
      }
      if (type.includes('word') || type.includes('officedocument.wordprocessing') || name.endsWith('.docx')) {
        const mod: any = await import('mammoth');
        const mammoth = mod.default ?? mod;
        const result = await mammoth.extractRawText({ buffer });
        return String(result?.value ?? '');
      }
      // Scanned / image documents → OCR (free, local, no API).
      if (type.startsWith('image/') || /\.(png|jpe?g|tiff?|bmp|webp|gif)$/.test(name)) {
        return await this.ocr(buffer, doc.name);
      }
      // csv / json / txt / anything else → treat as UTF-8 text
      return buffer.toString('utf-8');
    } catch (error) {
      this.logger.warn(`Failed to parse ${doc.name}: ${error instanceof Error ? error.message : 'unknown'}`);
      return buffer.toString('utf-8').slice(0, 50000);
    }
  }

  // Optical Character Recognition via Tesseract.js (free, runs locally; first
  // run downloads the eng language data + WASM core once, then caches).
  private async ocr(buffer: Buffer, name: string): Promise<string> {
    this.logger.log(`Running OCR on ${name}…`);
    const mod: any = await import('tesseract.js');
    const tesseract = mod.default ?? mod;
    const recognize = tesseract.recognize ?? mod.recognize;
    const result = await recognize(buffer, 'eng');
    const text = String(result?.data?.text ?? '').trim();
    this.logger.log(`OCR of ${name} produced ${text.length} chars`);
    return text;
  }
}

// ── Field extraction (code, no LLM) ──────────────────────────────────────────
const ALIASES: Record<string, string[]> = {
  gross_monthly_income: ['gross_monthly_income', 'monthly_income', 'income', 'annual_income', 'person_income'],
  total_monthly_debt_payments: ['total_monthly_debt_payments', 'monthly_debt', 'debt_payments', 'loan_amnt'],
  total_available_credit: ['total_available_credit', 'available_credit', 'credit_limit'],
  total_outstanding_credit: ['total_outstanding_credit', 'outstanding_balance', 'current_balance'],
  total_monthly_expenses: ['total_monthly_expenses', 'monthly_expenses', 'expenses'],
  payment_history_score: ['payment_history_score', 'payment_history'],
  credit_age_years: ['credit_age_years', 'credit_age', 'credit_history_length'],
  credit_mix_score: ['credit_mix_score', 'credit_mix'],
  recent_inquiries: ['recent_inquiries', 'inquiries', 'credit_inquiries'],
  fico_score: ['fico_score', 'fico', 'credit_score'],
};

function extractFields(text: string): Record<string, number> {
  // Merge anything parseable from embedded JSON / CSV first, then regex fallback.
  const flat: Record<string, unknown> = {};
  for (const block of text.split(/===== .* =====/)) {
    Object.assign(flat, tryJson(block), tryCsv(block));
  }
  const out: Record<string, number> = {};
  for (const [canonical, aliases] of Object.entries(ALIASES)) {
    for (const alias of aliases) {
      // structured value
      const v = flat[alias];
      const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v.replace(/[$,%]/g, '')) : NaN;
      if (!isNaN(n)) { out[canonical] = n; break; }
      // free-text "label: 12345"
      const label = alias.replace(/_/g, '[\\s_-]*');
      const m = text.match(new RegExp(`${label}\\s*[:=,]\\s*\\$?(-?[\\d,.]+)`, 'i'));
      if (m?.[1]) { out[canonical] = Number(m[1].replace(/,/g, '')); break; }
    }
  }
  return out;
}

function tryJson(text: string): Record<string, unknown> {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return {};
  try { return flatten(JSON.parse(match[0])); } catch { return {}; }
}

function tryCsv(text: string): Record<string, unknown> {
  const lines = text.trim().split('\n').filter((l) => Boolean(l) && !l.trim().startsWith('#'));
  if (lines.length < 2 || !lines[0].includes(',')) return {};
  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  const values = lines[1].split(',').map((v) => v.trim());
  const record: Record<string, unknown> = {};
  headers.forEach((h, i) => { const num = parseFloat(values[i]); record[h] = isNaN(num) ? values[i] : num; });
  return record;
}

function flatten(value: unknown, output: Record<string, unknown> = {}): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const key = k.trim().toLowerCase().replace(/\s+/g, '_');
      if (typeof v === 'object' && v !== null) flatten(v, output);
      else output[key] ??= v;
    }
  }
  return output;
}
