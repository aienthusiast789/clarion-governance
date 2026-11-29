import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/parse-document/route";

// Made-up bytes only: the route must refuse Excel files by name, without reading them.
async function upload(name: string) {
  const form = new FormData();
  form.append("file", new File(["made-up content"], name));
  const res = await POST(new NextRequest("http://localhost:3000/api/parse-document", { method: "POST", body: form }));
  return { status: res.status, body: await res.json() };
}

describe("document upload", () => {
  for (const name of ["sheet.xlsx", "OLD.XLS"]) {
    it(`refuses ${name} and suggests CSV`, async () => {
      const { status, body } = await upload(name);
      expect(status).toBe(400);
      expect(body.error).toContain("Excel uploads are turned off");
      expect(body.error).toContain("CSV");
    });
  }

  it("lists only PDF and DOCX for other unsupported files", async () => {
    const { status, body } = await upload("picture.png");
    expect(status).toBe(400);
    expect(body.error).toContain(".pdf and .docx");
    expect(body.error).not.toContain(".xlsx");
  });
});
