import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import ExcelJS from "exceljs";
import { anydocExtractor } from "./anydoc";
import { ExtractError } from "./types";

// ---------- docx fixture（最小 OOXML 包，Heading1/2 样式映射标题） ----------

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const DOC_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style>
</w:styles>`;

async function makeDocx(bodyXml: string): Promise<Buffer> {
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>${bodyXml}</w:body></w:document>`;
  const zip = new JSZip();
  zip.file("[Content_Types].xml", CONTENT_TYPES);
  zip.file("_rels/.rels", RELS);
  zip.file("word/document.xml", document);
  zip.file("word/styles.xml", STYLES);
  zip.file("word/_rels/document.xml.rels", DOC_RELS);
  return zip.generateAsync({ type: "nodebuffer" });
}

const P = (t: string) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`;
const H = (level: 1 | 2, t: string) =>
  `<w:p><w:pPr><w:pStyle w:val="Heading${level}"/></w:pPr><w:r><w:t>${t}</w:t></w:r></w:p>`;
const CELL = (t: string) => `<w:tc>${P(t)}</w:tc>`;
const DOCX_TABLE =
  `<w:tbl><w:tr>${CELL("表头A")}${CELL("表头B")}</w:tr>` +
  `<w:tr>${CELL("甲1")}${CELL("乙1")}</w:tr></w:tbl>`;

// ---------- xlsx fixture（exceljs 现造） ----------

async function makeXlsx(
  build: (wb: ExcelJS.Workbook) => void,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  build(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ---------- pdf fixture（带合法 xref 表的最小 PDF，偏移精确计算） ----------
// anydoc 的 pdf-inspector 要求结构合法（此前手写无 xref 的 fixture 会被判 malformed）。

function buildPdf(objects: string[]): Buffer {
  const header = "%PDF-1.4\n";
  let body = "";
  const offsets: number[] = [];
  objects.forEach((obj, i) => {
    offsets.push(header.length + body.length);
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xrefStart = header.length + body.length;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    xref += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  const trailer = `trailer\n<</Root 1 0 R/Size ${objects.length + 1}>>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(header + body + xref + trailer, "latin1");
}

function textPdf(text: string): Buffer {
  const stream = `BT /F1 18 Tf 72 700 Td (${text}) Tj ET`;
  return buildPdf([
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ]);
}

/** 有一页但无任何内容流 → 无文字层（扫描件/图片型的等价形态）。 */
function noTextPdf(): Buffer {
  return buildPdf([
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>",
  ]);
}

// ---------- pptx fixture（最小演示文稿包，单页两段文本） ----------

async function makePptx(paras: string[]): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
<Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`,
  );
  zip.file(
    "ppt/presentation.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>`,
  );
  zip.file(
    "ppt/_rels/presentation.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
</Relationships>`,
  );
  const body = paras
    .map((t) => `<a:p><a:r><a:t>${t}</a:t></a:r></a:p>`)
    .join("");
  zip.file(
    "ppt/slides/slide1.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
<p:cSld><p:spTree>
<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
<p:sp><p:nvSpPr><p:cNvPr id="2" name="Content"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/>
<p:txBody><a:bodyPr/>${body}</p:txBody>
</p:sp></p:spTree></p:cSld></p:sld>`,
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

// ---------- 用例 ----------

describe("anydocExtractor.match", () => {
  it("命中五类扩展名（大小写不敏感）", () => {
    for (const n of ["a.docx", "a.xlsx", "a.pptx", "a.pdf", "a.csv", "A.DOCX"]) {
      expect(anydocExtractor.match(n), n).toBe(true);
    }
  });

  it("不吃旧格式与文本格式", () => {
    for (const n of ["a.doc", "a.xls", "a.ppt", "a.txt", "a.md", "noext"]) {
      expect(anydocExtractor.match(n), n).toBe(false);
    }
  });
});

describe("anydocExtractor：docx", () => {
  it("标题映射 #/##，正文保留，表格转 GFM 表（旧实现只能降级）", async () => {
    const buf = await makeDocx(
      H(1, "报告标题") + P("这是正文。") + H(2, "小节") + P("第二段。") + DOCX_TABLE,
    );
    const r = await anydocExtractor.extract(buf, "a.docx");
    expect(r.format).toBe("docx");
    expect(r.text).toContain("# 报告标题");
    expect(r.text).toContain("## 小节");
    expect(r.text).toContain("这是正文。");
    expect(r.text).toContain("| 表头A | 表头B |");
    expect(r.text).toContain("| 甲1 | 乙1 |");
    expect(r.warnings).toEqual([]);
  });

  it("空文档报错（anydoc 返回空串，空内容闸门拦截）", async () => {
    const buf = await makeDocx("");
    await expect(anydocExtractor.extract(buf, "a.docx")).rejects.toThrow(
      /未解析出/,
    );
  });

  it("损坏文件报用户可读错误", async () => {
    const buf = Buffer.from("not a zip at all");
    await expect(anydocExtractor.extract(buf, "a.docx")).rejects.toThrow(
      /DOCX 解析失败/,
    );
  });
});

describe("anydocExtractor：xlsx", () => {
  it("多 sheet 各转 markdown 表格，sheet 名作标题", async () => {
    const buf = await makeXlsx((wb) => {
      const s1 = wb.addWorksheet("销售");
      s1.addRow(["月份", "金额"]);
      s1.addRow(["一月", 100]);
      const s2 = wb.addWorksheet("库存");
      s2.addRow(["SKU", "数量"]);
      s2.addRow(["A1", 5]);
    });
    const r = await anydocExtractor.extract(buf, "a.xlsx");
    expect(r.format).toBe("xlsx");
    expect(r.text).toContain("## 销售");
    expect(r.text).toContain("| 月份 | 金额 |");
    expect(r.text).toContain("| 一月 | 100 |");
    expect(r.text).toContain("## 库存");
    expect(r.text).toContain("| A1 | 5 |");
  });

  it("单元格竖线转义、换行折叠，表格结构不破", async () => {
    const buf = await makeXlsx((wb) => {
      const s = wb.addWorksheet("S");
      s.addRow(["a|b", "c"]);
      s.addRow(["换\n行", "d"]);
    });
    const r = await anydocExtractor.extract(buf, "a.xlsx");
    expect(r.text).toContain("a\\|b");
    expect(r.text).toContain("| 换 行 | d |");
  });

  it("空工作簿报错", async () => {
    const buf = await makeXlsx((wb) => {
      wb.addWorksheet("empty");
    });
    await expect(anydocExtractor.extract(buf, "a.xlsx")).rejects.toThrow(
      /未解析出/,
    );
  });
});

describe("anydocExtractor：pptx", () => {
  it("抽取幻灯片文本", async () => {
    const buf = await makePptx(["幻灯片标题", "要点内容一"]);
    const r = await anydocExtractor.extract(buf, "a.pptx");
    expect(r.format).toBe("pptx");
    expect(r.text).toContain("幻灯片标题");
    expect(r.text).toContain("要点内容一");
  });
});

describe("anydocExtractor：pdf", () => {
  it("抽取文字层正文", async () => {
    const r = await anydocExtractor.extract(
      textPdf("Hello Extract World"),
      "a.pdf",
    );
    expect(r.format).toBe("pdf");
    expect(r.text).toContain("Hello Extract World");
  });

  it("无文字层（扫描件/图片型）明确报错（留待 OCR）", async () => {
    await expect(anydocExtractor.extract(noTextPdf(), "a.pdf")).rejects.toThrow(
      /扫描件/,
    );
  });

  it("损坏 PDF 报用户可读错误", async () => {
    const buf = Buffer.from("%PDF-1.4 broken", "latin1");
    await expect(anydocExtractor.extract(buf, "a.pdf")).rejects.toThrow(
      /PDF 解析失败/,
    );
  });
});

describe("anydocExtractor：csv", () => {
  it("转 markdown 表格（引号字段语义正确）", async () => {
    const buf = Buffer.from('名称,备注\n"苹果,红",含逗号\n', "utf8");
    const r = await anydocExtractor.extract(buf, "a.csv");
    expect(r.format).toBe("csv");
    expect(r.text).toContain("| 名称 | 备注 |");
    expect(r.text).toContain("| 苹果,红 | 含逗号 |");
  });

  it("空内容抛 ExtractError", async () => {
    await expect(
      anydocExtractor.extract(Buffer.from("", "utf8"), "a.csv"),
    ).rejects.toThrow(ExtractError);
  });
});
