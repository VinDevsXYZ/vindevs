import PDFDocument from "pdfkit";
import { readFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";
import type { GameStudioEscrowTask } from "@contracts/game-projects";
import { getLegalEntity } from "@/services/LegalEntity";

const C = {
    ink: "#182333",
    muted: "#526174",
    line: "#dbe2ea",
    blue: "#2467c9",
    paper: "#f5f7fa",
};
let logo: Buffer | undefined;
function brandMark() {
    // Same cropped, original brand artwork used by the site, embedded at print resolution.
    return (logo ??= new Resvg(
        readFileSync(
            new URL(
                "../../../public/assets/brand/mark-dark.svg",
                import.meta.url,
            ),
        ),
        { fitTo: { mode: "width", value: 320 } },
    )
        .render()
        .asPng());
}
function timestamp(iso?: string | null) {
    const date = iso ? new Date(iso) : new Date();
    return (
        new Intl.DateTimeFormat("en-GB", {
            timeZone: "Asia/Kuala_Lumpur",
            dateStyle: "medium",
            timeStyle: "short",
        }).format(Number.isFinite(date.getTime()) ? date : new Date()) + " MYT"
    );
}
function signature(
    doc: PDFKit.PDFDocument,
    value: string,
    x: number,
    y: number,
    width: number,
) {
    if (value.startsWith("data:image/png;base64,")) {
        try {
            doc.image(Buffer.from(value.split(",")[1], "base64"), x, y, {
                fit: [width, 40],
                align: "center",
                valign: "center",
            });
            return;
        } catch {
            value = "Signature image unavailable";
        }
    }
    doc.font("Helvetica-Oblique")
        .fontSize(15)
        .fillColor(C.ink)
        .text(value || "Pending signature", x, y + 10, {
            width,
            align: "center",
            height: 36,
            ellipsis: true,
        });
}

export async function renderVinDevsDealPdf({
    kind,
    projectName,
    escrowTask,
}: {
    kind: "contract" | "invoice";
    projectName: string;
    escrowTask: GameStudioEscrowTask;
}): Promise<Buffer> {
    const doc = new PDFDocument({
        size: "A4",
        margins: { top: 48, bottom: 68, left: 48, right: 48 },
        bufferPages: true,
        info: {
            Title: `VinDevs ${kind === "contract" ? "E-Contract" : "Invoice"} - ${escrowTask.taskTitle}`,
            Author: "VinDevs XYZ LLC",
            Subject: projectName,
        },
    });
    const chunks: Buffer[] = [];
    const done = new Promise<Buffer>((resolve, reject) => {
        doc.on("data", (chunk: Buffer) => chunks.push(chunk));
        doc.on("end", () => resolve(Buffer.concat(chunks)));
        doc.on("error", reject);
    });
    const W = doc.page.width,
        left = 48,
        width = W - 96,
        bottom = doc.page.height - 84;
    const contract = escrowTask.contract;
    const ref =
        (kind === "contract"
            ? contract?.contractNumber
            : contract?.invoiceNumber) ||
        `VD-${kind === "contract" ? "CTR" : "INV"}-${escrowTask.id.slice(0, 8).toUpperCase()}`;
    const entity = getLegalEntity();
    const company = entity?.legalName || "VinDevs XYZ LLC";
    const address =
        entity?.address?.join(", ") ||
        "19901 Dover, The Green STE B, Delaware, USA";
    const money = new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
    }).format(escrowTask.amountUsd || 0);
    let y = 28;
    const text = (
        value: string,
        size = 10,
        bold = false,
        align: "left" | "center" = "left",
        color = C.ink,
    ) => {
        doc.font(bold ? "Helvetica-Bold" : "Helvetica")
            .fontSize(size)
            .fillColor(color);
        doc.text(value, left, y, { width, align, lineGap: 2 });
        y = doc.y;
    };
    const rule = () => {
        doc.lineWidth(0.6)
            .strokeColor(C.line)
            .moveTo(left, y)
            .lineTo(W - left, y)
            .stroke();
    };
    const ensure = (height: number) => {
        if (y + height <= bottom) return;
        doc.addPage();
        doc.image(brandMark(), left, 28, { fit: [24, 24] });
        doc.font("Helvetica-Bold")
            .fontSize(10)
            .fillColor(C.ink)
            .text("VinDevs", left + 32, 35, { width: 150 });
        doc.font("Helvetica")
            .fontSize(8)
            .fillColor(C.muted)
            .text(ref, W - 248, 36, { width: 200, align: "right" });
        y = 64;
        rule();
        y += 20;
    };
    const heading = (value: string) => {
        ensure(56);
        text(value, 9, true, "left", C.blue);
        y += 9;
    };
    // Wrap by measured height, preserving the full agreed scope across pages.
    const paragraph = (value: string, size = 9) => {
        doc.font("Helvetica").fontSize(size);
        const words = value.split(/\s+/);
        let line = "";
        for (const word of words) {
            const candidate = line ? `${line} ${word}` : word;
            if (line && doc.widthOfString(candidate) > width) {
                ensure(size + 6);
                text(line, size, false, "left", C.muted);
                line = word;
            } else line = candidate;
        }
        if (line) {
            ensure(doc.heightOfString(line, { width }) + 4);
            text(line, size, false, "left", C.muted);
        }
        y += 12;
    };
    doc.image(brandMark(), W / 2 - 18, y, { fit: [36, 36], align: "center" });
    y += 42;
    text("VinDevs", 20, true, "center");
    y += 5;
    text(
        kind === "contract"
            ? "E-CONTRACT & ESCROW AGREEMENT"
            : "CREDIT ALLOCATION INVOICE",
        10,
        true,
        "center",
        C.blue,
    );
    y += 10;
    text(company, 9, false, "center", C.muted);
    text(address, 8, false, "center", C.muted);
    y += 14;
    rule();
    y += 13;
    text(
        `${ref}   /   Issued ${timestamp(contract?.signedAt || escrowTask.createdAt)}`,
        8,
        false,
        "center",
        C.muted,
    );
    y += 12;
    text(escrowTask.taskTitle, 18, true, "center");
    y += 5;
    text(projectName, 10, false, "center", C.muted);
    y += 14;
    text(`${money} USD`, 24, true, "center");
    y += 5;
    const status = {
        released: "Released",
        mod_review: "Under review",
        refunded: "Refunded",
        pending: "Pending work",
    };
    text(
        status[escrowTask.status as keyof typeof status] || "Pending work",
        9,
        true,
        "center",
        C.muted,
    );
    y += 12;
    rule();
    y += 12;
    const gap = 24,
        col = (width - gap) / 2;
    const names = [
        contract?.clientLegalName || "Client name pending",
        contract?.developerLegalName || escrowTask.developerName,
    ];
    const labels = ["CLIENT / PROJECT OWNER", "CONTRIBUTOR / DEVELOPER"];
    const descriptions = [
        "Funding: VinDevs Credits",
        "Allocation: pending mutual approval",
    ];
    const namesHeight = Math.max(
        ...names.map((name) =>
            doc
                .font("Helvetica-Bold")
                .fontSize(11)
                .heightOfString(name, { width: col }),
        ),
    );
    ensure(namesHeight + 60);
    for (let i = 0; i < 2; i++) {
        const x = left + i * (col + gap);
        doc.font("Helvetica-Bold")
            .fontSize(8)
            .fillColor(C.blue)
            .text(labels[i], x, y, { width: col, align: "center" });
        doc.fontSize(11)
            .fillColor(C.ink)
            .text(names[i], x, y + 17, { width: col, align: "center" });
        doc.font("Helvetica")
            .fontSize(8)
            .fillColor(C.muted)
            .text(descriptions[i], x, y + 22 + namesHeight, {
                width: col,
                align: "center",
            });
    }
    y += namesHeight + 44;
    rule();
    y += 12;
    heading("AGREED SCOPE & DELIVERABLES");
    paragraph(
        contract?.scopeSummary ||
            `Deliverables for milestone "${escrowTask.taskTitle}" within game project "${projectName}". Payment credits of ${money} USD remain in pending balance until both parties confirm completion.`,
        9.5,
    );
    heading("LEGAL CAPACITY & PLATFORM TERMS");
    text(
        `1. Legal capacity & representation (${contract?.adultsConfirmed ? "confirmed" : "pending confirmation"})`,
        8.5,
        true,
    );
    y += 5;
    paragraph(
        "Both the Client and the Contributor expressly confirm that they are legal adults (18 years or older, or the age of majority in their jurisdiction), or are validly represented by an authorized parent, legal guardian, or business representative with full authority to enter into this agreement.",
        8.5,
    );
    ensure(70);
    text(
        `2. Platform responsibility & asset ownership (${contract?.platformDisclaimerConfirmed ? "confirmed" : "pending confirmation"})`,
        8.5,
        true,
    );
    y += 5;
    paragraph(
        `${company} operates strictly as a technical coordination and escrow-tracking platform. VinDevs is not a party to this transaction, is not responsible or liable for work quality, delays, disputes, or external obligations, and acquires or owns ZERO intellectual property, source code, art, models, or assets exchanged between the parties. All rights and obligations reside solely between the Client and the Contributor.`,
        8.5,
    );
    ensure(110 + namesHeight);
    heading("ELECTRONIC SIGNATURES");
    const values = [
        contract?.clientSignature || "",
        contract?.developerSignature || "",
    ];
    for (let i = 0; i < 2; i++) {
        const x = left + i * (col + gap);
        doc.roundedRect(x, y, col, 58, 4).fill(C.paper);
        signature(doc, values[i], x + 12, y + 8, col - 24);
        doc.lineWidth(0.6)
            .strokeColor(C.line)
            .moveTo(x, y + 62)
            .lineTo(x + col, y + 62)
            .stroke();
        doc.font("Helvetica-Bold")
            .fontSize(9)
            .fillColor(C.ink)
            .text(names[i], x, y + 69, { width: col, align: "center" });
        doc.font("Helvetica")
            .fontSize(8)
            .fillColor(C.muted)
            .text(
                i === 0 ? "Client signature" : "Contributor signature",
                x,
                y + 74 + namesHeight,
                { width: col, align: "center" },
            );
    }
    const pages = doc.bufferedPageRange();
    for (let i = 0; i < pages.count; i++) {
        doc.switchToPage(i);
        // Footer is outside the content frame; disable automatic pagination here.
        doc.page.margins.bottom = 0;
        const fy = doc.page.height - 48;
        doc.lineWidth(0.6)
            .strokeColor(C.line)
            .moveTo(left, fy - 10)
            .lineTo(W - left, fy - 10)
            .stroke();
        doc.font("Helvetica")
            .fontSize(7)
            .fillColor(C.muted)
            .text(`${company}  |  ${ref}`, left, fy, {
                width,
                align: "center",
                lineBreak: false,
            });
        doc.text(
            `Generated by VinDevs  /  ${i + 1} of ${pages.count}`,
            left,
            fy + 12,
            { width, align: "center", lineBreak: false },
        );
    }
    doc.end();
    return done;
}
