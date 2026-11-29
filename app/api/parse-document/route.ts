import { NextRequest, NextResponse } from "next/server";
import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";
import path from "path";
import { estimateTokens } from "@/lib/pricing";

// pdf-parse (built on pdfjs-dist) tries to spin up a "fake worker" by
// dynamically importing a relative path that Next.js's server bundler
// doesn't preserve — it lands in .next/server/... with no pdf.worker.mjs
// next to it, and the import fails. Pointing it at the real file's
// absolute path on disk (still present in node_modules at runtime) fixes
// this without needing a custom webpack config. Set once, not per-request.
PDFParse.setWorker(path.join(process.cwd(), "node_modules", "pdf-parse", "dist", "worker", "pdf.worker.mjs"));

/**
 * Parses an uploaded document into plain text, server-side. This exists
 * because these are binary formats — a browser's FileReader.readAsText()
 * can't meaningfully read a PDF or DOCX (it just produces garbled bytes,
 * see the client-side binary-detector in the Playground for that case).
 * Plain text formats (.txt/.md/.csv/.json) don't need this endpoint at
 * all — they're still read directly in the browser, faster, no round trip.
 *
 * A generous but real cap (5MB) applies to the upload itself, and the
 * extracted text is separately capped (~50,000 tokens) so a huge document
 * doesn't silently blow past what's reasonable to send as reference
 * content — truncated with a clear note rather than failing outright.
 */

const MAX_UPLOAD_BYTES = 5_000_000;
const EXCEL_OFF_MESSAGE = "Excel uploads are turned off. Export the sheet as a CSV file and upload that instead.";
const MAX_EXTRACTED_TOKENS = 50_000;

function truncateIfNeeded(text: string): { text: string; truncated: boolean } {
  const estimated = estimateTokens(text);
  if (estimated <= MAX_EXTRACTED_TOKENS) return { text, truncated: false };
  // ~4 chars/token estimate, same convention as lib/pricing.ts
  const maxChars = MAX_EXTRACTED_TOKENS * 4;
  return { text: text.slice(0, maxChars), truncated: true };
}

export async function POST(req: NextRequest) {
  const formData = await req.formData();
  const file = formData.get("file") as File | null;

  if (!file) {
    return NextResponse.json({ error: "No file provided" }, { status: 400 });
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      { error: `File is ${(file.size / 1_000_000).toFixed(1)}MB — over the ${MAX_UPLOAD_BYTES / 1_000_000}MB limit.` },
      { status: 400 }
    );
  }

  const filename = file.name.toLowerCase();
  const buffer = Buffer.from(await file.arrayBuffer());

  try {
    let extractedText: string;

    if (filename.endsWith(".pdf")) {
      const parser = new PDFParse({ data: new Uint8Array(buffer) });
      const result = await parser.getText();
      await parser.destroy();
      extractedText = result.text;
    } else if (filename.endsWith(".docx")) {
      const result = await mammoth.extractRawText({ buffer });
      extractedText = result.value;
    } else if (filename.endsWith(".xlsx") || filename.endsWith(".xls")) {
      // Turned off: the spreadsheet library had unfixed security warnings on
      // the npm registry, and this route reads files from anyone who can reach it.
      return NextResponse.json({ error: EXCEL_OFF_MESSAGE }, { status: 400 });
    } else {
      return NextResponse.json(
        { error: `Unsupported file type. This endpoint parses .pdf and .docx — for plain text files, upload is handled directly in the browser instead.` },
        { status: 400 }
      );
    }

    if (!extractedText || !extractedText.trim()) {
      return NextResponse.json(
        { error: `No extractable text found in "${file.name}" — it may be a scanned/image-only PDF, an empty document, or password-protected.` },
        { status: 422 }
      );
    }

    const { text, truncated } = truncateIfNeeded(extractedText.trim());

    return NextResponse.json({
      text,
      truncated,
      estimatedTokens: estimateTokens(text),
      filename: file.name,
    });
  } catch (err) {
    return NextResponse.json(
      { error: `Failed to parse "${file.name}": ${err instanceof Error ? err.message : "unknown error"}` },
      { status: 422 }
    );
  }
}
