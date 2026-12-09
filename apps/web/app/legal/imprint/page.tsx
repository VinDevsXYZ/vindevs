import type { Metadata } from "next";
import {
    PolicyDocument,
    PolicyList,
    section,
} from "../../../components/policy-document";
import { getLegalView } from "../../../lib/legal-view";

const path = "/legal/imprint";

export async function generateMetadata(): Promise<Metadata> {
    const { shell } = await getLegalView(path);
    return { title: shell.title, description: shell.description };
}

export default async function ImprintPage() {
    const { shell, data } = await getLegalView(path);
    const { entity, noticeEmail, planSellable, state } = data;
    const details = entity && [
        { label: "Registered legal name", value: entity.legalName },
        { label: "Trading name", value: entity.tradingName },
        { label: "Registered in", value: entity.jurisdiction },
        { label: "Company registration number", value: entity.companyNumber },
        { label: "VAT / sales-tax number", value: entity.vatNumber },
        { label: "Registered address", value: entity.address.join(", ") },
    ];
    const contact =
        entity &&
        [
            { label: "Legal notices", email: entity.contactEmail },
            { label: "Support", email: entity.supportEmail },
        ].filter(({ email }) => email);

    const sections = [
        section(
            "1. The trader",
            details ? (
                <>
                    <PolicyList
                        items={details
                            .filter(({ value }) => value)
                            .map(({ label, value }) => (
                                <>
                                    <strong>{label}:</strong> {value}
                                </>
                            ))}
                    />
                    {state === "partial" && (
                        <p>
                            Some of the details a buyer is entitled to before
                            paying are still missing above. Until they are
                            published here, ask through a staff ticket or by
                            email and we will supply them directly.
                        </p>
                    )}
                </>
            ) : (
                <>
                    <p>
                        The company details behind VinDevs are not published on
                        this site yet. Rather than show a name, registration
                        number or address we cannot stand behind, this page says
                        so plainly.
                    </p>
                    {!planSellable && (
                        <p>
                            Paid Organization plans are not on sale while this
                            page is incomplete. You can use VinDevs, including
                            the free Workroom tier, without paying anything.
                        </p>
                    )}
                    <p>
                        If you need the trader identity before you transact, for
                        an invoice, a company check, or a formal notice, ask
                        through a staff ticket in the VinDevs Discord server or
                        by email to{" "}
                        <a href={`mailto:${noticeEmail}`}>{noticeEmail}</a>, and
                        we will give you the details directly.
                    </p>
                </>
            ),
        ),
        section(
            "2. Contact",
            contact?.length ? (
                <PolicyList
                    items={contact.map(({ label, email }) => (
                        <>
                            <strong>{label}:</strong>{" "}
                            <a href={`mailto:${email}`}>{email}</a>
                        </>
                    ))}
                />
            ) : (
                <p>
                    Reach us through a staff ticket in the VinDevs Discord
                    server, or by email to{" "}
                    <a href={`mailto:${noticeEmail}`}>{noticeEmail}</a>.
                </p>
            ),
        ),
        section(
            "3. What this site is",
            <p>
                {data.siteUrl} is a marketplace where clients hire Roblox and
                Discord developers, developers publish portfolios and assets,
                and work runs through protected deals. Buyers and sellers
                contract with each other; VinDevs operates the platform, reviews
                listings, and records the state of a deal so a payment is not
                treated as delivered until the work is approved.
            </p>,
        ),
        section(
            "4. Payments",
            <PolicyList
                items={[
                    "Card payments are processed by Stripe. VinDevs never receives or stores your full card number.",
                    "Money taken for a protected deal settles into the platform's Stripe account. It is not held in a separate or trust account, and no third party supervises it.",
                    "Where a payment is taken for a paid plan or an asset, the receipt and the payment record are shown in the account that paid.",
                    "Refunds are issued back to the original payment method by a member of staff. Nothing on this platform moves money out automatically.",
                ]}
            />,
        ),
        section(
            "5. Related policies",
            <p>
                The rules that govern use of the service are in the{" "}
                <a href="/legal/terms">Terms of Service</a>, and what we do with
                your data is in the <a href="/legal/privacy">Privacy Policy</a>.
            </p>,
        ),
    ];
    return (
        <PolicyDocument
            path={path}
            signedIn={Boolean(shell.sessionUser)}
            title="Company details"
            intro="Who you are dealing with when you buy something on VinDevs, and how to reach the people responsible for this site."
            sections={sections}
        />
    );
}
