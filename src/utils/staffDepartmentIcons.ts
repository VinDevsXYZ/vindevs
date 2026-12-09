import type { StaffDepartmentKey } from "@/services/StaffService/definitions";

// Web paths of the department icon set (line-art PNGs on transparent
// backgrounds, resized copies of assets/*.png). Departments without an icon
// yet fall back to their monogram tile wherever these are consumed.
export const STAFF_DEPARTMENT_ICONS: Partial<
    Record<StaffDepartmentKey, string>
> = {
    moderation: "/assets/departments/moderation.png",
    administration: "/assets/departments/administration.png",
    scam_investigation: "/assets/departments/scam_investigation.png",
    marketplace: "/assets/departments/marketplace.png",
    admissions_evaluators: "/assets/departments/admissions_evaluators.png",
};

export const getStaffDepartmentIcon = (
    department: string,
): string | null =>
    STAFF_DEPARTMENT_ICONS[department as StaffDepartmentKey] ?? null;

export const VINDEVS_BRAND_MARK = "/assets/brand/mark.svg";
