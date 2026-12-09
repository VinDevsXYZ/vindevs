"use client";

export const FREE_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
export const PHOTO_ACCEPT =
    ".png,.jpg,.jpeg,.webp,.gif,image/png,image/jpeg,image/webp,image/gif";
export const MODEL_ACCEPT = ".glb,.gltf,.obj,.fbx,.stl,.ply";

const PHOTO_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const MODEL_EXTS = new Set([".glb", ".gltf", ".obj", ".fbx", ".stl", ".ply"]);

function getExtension(fileName: string): string {
    const dot = fileName.lastIndexOf(".");
    return dot >= 0 ? fileName.slice(dot).toLowerCase() : "";
}

export async function uploadStandardFile(
    file: File,
    kind: "image" | "model",
): Promise<{ url: string; originalName: string; size: number }> {
    const ext = getExtension(file.name);
    if (kind === "image" && !PHOTO_EXTS.has(ext)) {
        throw new Error(
            "Unsupported photo format. Use .png, .jpg, .jpeg, .webp, or .gif.",
        );
    }
    if (kind === "model" && !MODEL_EXTS.has(ext)) {
        throw new Error(
            "Unsupported 3D model format. Use .glb, .gltf, .obj, .fbx, .stl, or .ply.",
        );
    }
    if (file.size <= 0) {
        throw new Error("Selected file is empty.");
    }
    if (file.size > FREE_UPLOAD_MAX_BYTES) {
        const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
        throw new Error(
            `${file.name} (${sizeMb} MB) exceeds the 10 MB free upload limit. Paste an external link for free or upgrade to 500 MB Storage Pro.`,
        );
    }

    const endpoint =
        kind === "image"
            ? `/api/images/import?scope=standard&filename=${encodeURIComponent(file.name)}`
            : `/api/models/import?scope=standard&filename=${encodeURIComponent(file.name)}`;
    const nameHeader =
        kind === "image" ? "X-Image-Original-Name" : "X-Model-Original-Name";

    const response = await fetch(endpoint, {
        method: "POST",
        headers: {
            [nameHeader]: file.name,
            "Content-Type": file.type || "application/octet-stream",
        },
        body: file,
    });

    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.success) {
        throw new Error(
            payload?.error ??
                (response.status === 413
                    ? "File exceeds the 10 MB free upload limit. Use an external link or 500 MB Storage Pro."
                    : "Could not upload file. Try again."),
        );
    }

    const resolvedUrl: string = payload.file?.url || payload.file?.path || "";
    if (!resolvedUrl) {
        throw new Error("Upload succeeded, but no file URL was returned.");
    }

    return {
        url: resolvedUrl,
        originalName: payload.file?.originalName || file.name,
        size: payload.file?.size || file.size,
    };
}
