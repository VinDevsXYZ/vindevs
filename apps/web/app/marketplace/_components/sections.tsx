import { SectionTabs } from "../../../components/page-structure";

const sections = [
    { href: "/marketplace", label: "All listings" },
    { href: "/marketplace/assets", label: "Assets" },
    { href: "/marketplace/community", label: "Community" },
    { href: "/marketplace/talent", label: "Freelance jobs" },
    { href: "/marketplace/studios", label: "Studio work" },
];

export function MarketplaceSections({ current }: { current: string }) {
    return (
        <SectionTabs
            current={current}
            links={sections}
            label="Marketplace sections"
        />
    );
}
