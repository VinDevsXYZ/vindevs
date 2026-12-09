import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { getDocumentExportData } from "@/services/DocumentService";
import { stripToPlainText } from "@/utils/htmlSanitizer";
import PDFDocument from "pdfkit";
import {
    Document as DocxDocument,
    HeadingLevel,
    Packer,
    Paragraph,
    TextRun,
} from "docx";

const toLines = (value: string) => {
    const newline = String.fromCharCode(10);
    return value
        .split(newline)
        .map((line) => line.trim())
        .filter(Boolean);
};

const safeFileName = (value: string) =>
    value
        .split(" ")
        .join("-")
        .replaceAll(".", "")
        .replaceAll(",", "")
        .slice(0, 60) || "document";

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const documentId = String(req.params.documentId ?? "").trim();
    if (!documentId) {
        return res.status(400).json({ success: false, error: "Document ID missing." });
    }
    const format =
        typeof req.query?.format === "string" ? req.query.format.toLowerCase() : "pdf";

    try {
        const { document, sections } = await getDocumentExportData(
            documentId,
            session.user.id
        );
        const fileBase = safeFileName(document.title || "document");
        const overviewText = stripToPlainText(document.content || "");
        const tagList = (document.tags ?? []).filter(Boolean).join(", ");
        const reviewedLabel = document.lastReviewedAt
            ? new Date(document.lastReviewedAt).toLocaleDateString()
            : "Not reviewed";
        const audienceLabel = document.audience || "All staff";

        if (format === "docx") {
            const children: Paragraph[] = [
                new Paragraph({
                    text: document.title || "Untitled document",
                    heading: HeadingLevel.TITLE,
                }),
                new Paragraph({
                    children: [
                        new TextRun({
                            text: "Department: " + (document.departmentLabel || document.department),
                            bold: true,
                        }),
                    ],
                }),
                new Paragraph({
                    text: "Status: " + (document.status || "Active"),
                }),
                new Paragraph({
                    text: "Confidentiality: " + (document.confidentiality || "Internal"),
                }),
                new Paragraph({
                    text: "Audience: " + audienceLabel,
                }),
                new Paragraph({
                    text: "Tags: " + (tagList || "None"),
                }),
                new Paragraph({
                    text: "Last reviewed: " + reviewedLabel,
                }),
            ];

            toLines(overviewText).forEach((line) => {
                children.push(new Paragraph({ text: line }));
            });

            if (sections.length) {
                sections.forEach((section) => {
                    children.push(
                        new Paragraph({
                            text: section.title || "Section",
                            heading: HeadingLevel.HEADING_2,
                        })
                    );
                    toLines(stripToPlainText(section.content || "")).forEach((line) => {
                        children.push(new Paragraph({ text: line }));
                    });
                });
            }

            const docx = new DocxDocument({
                sections: [{ children }],
            });
            const buffer = await Packer.toBuffer(docx);
            res.setHeader(
                "Content-Type",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            );
            res.setHeader(
                "Content-Disposition",
                'attachment; filename="' + fileBase + '.docx"'
            );
            return res.end(buffer);
        }

        const pdf = new PDFDocument({ margin: 54 });
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", 'attachment; filename="' + fileBase + '.pdf"');
        pdf.info.Title = document.title || "Document";
        pdf.pipe(res);
        pdf.font("Helvetica-Bold").fontSize(22).fillColor("#1c2333");
        pdf.text(document.title || "Untitled document");
        pdf.moveDown(0.4);
        pdf.font("Helvetica").fontSize(10).fillColor("#4f5d75");
        pdf.text("Department: " + (document.departmentLabel || document.department));
        pdf.text("Status: " + (document.status || "Active"));
        pdf.text("Confidentiality: " + (document.confidentiality || "Internal"));
        pdf.text("Audience: " + audienceLabel);
        pdf.text("Tags: " + (tagList || "None"));
        pdf.text("Last reviewed: " + reviewedLabel);
        pdf.moveDown(0.6);
        pdf.strokeColor("#d7dce8")
            .lineWidth(1)
            .moveTo(pdf.page.margins.left, pdf.y)
            .lineTo(pdf.page.width - pdf.page.margins.right, pdf.y)
            .stroke();
        pdf.moveDown(0.8);
        pdf.font("Helvetica").fontSize(11).fillColor("#101217");
        toLines(overviewText).forEach((line) => {
            pdf.text(line);
        });
        if (sections.length) {
            sections.forEach((section) => {
                pdf.addPage();
                pdf.font("Helvetica-Bold").fontSize(16).fillColor("#1c2333");
                pdf.text(section.title || "Section");
                pdf.moveDown(0.6);
                pdf.font("Helvetica").fontSize(11).fillColor("#101217");
                toLines(stripToPlainText(section.content || "")).forEach((line) => {
                    pdf.text(line);
                });
            });
        }
        pdf.end();
        return undefined;
    } catch (error) {
        console.error("Document export failed:", error);
        return res.status(403).json({
            success: false,
            error: error instanceof Error ? error.message : "Export failed.",
        });
    }
}
