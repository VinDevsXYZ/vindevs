import type { Metadata } from "next";
import {
    PolicyDocument,
    PolicyList,
    section,
} from "../../../components/policy-document";
import { getLegalView } from "../../../lib/legal-view";

const path = "/legal/privacy";
export async function generateMetadata(): Promise<Metadata> {
    const { shell } = await getLegalView(path);
    return { title: shell.title, description: shell.description };
}

export default async function PrivacyPage() {
    const { shell, data } = await getLegalView(path);
    const { controllerName, contactEmail } = data;
    const dataCollected = (
        <PolicyList
            items={[
                "Discord account information (user ID, username, avatar, guild memberships, and roles) provided when you sign in through Discord OAuth.",
                "Roblox account identifiers returned through Roblox Open Cloud OAuth when you link your profile.",
                "Content you submit to VinDevs properties, including marketplace listings, portfolios, vouches, moderation reports, purchase disputes, legacy case files, and scam investigations.",
                "Metadata that helps us keep the community safe such as moderation actions, timestamps, IP addresses provided by Roblox OAuth, and device information automatically logged by our infrastructure.",
                "VinSec safety telemetry that we collect on our own properties, including pseudonymized network identifiers, browser and storage capability signals, and coarse interaction summaries such as typing cadence, scrolling, navigation, and form-completion patterns. We store hashes or aggregate metrics where practical instead of raw fingerprint materials.",
                "Billing metadata required to fulfill paid services and asset purchases; payments are processed by third-party gateways and we never store full card numbers.",
                "Organization records when you create, join, or are invited to one, membership, role, permissions and invitations. Section 9 sets out exactly what is stored and for how long.",
            ]}
        />
    );
    const usage = (
        <PolicyList
            items={[
                "Operate, secure, and personalize the VinDevs network of Discord bots, dashboards, staff tooling, and Roblox API integrations.",
                "Verify that Discord members control the Roblox accounts they claim, so that verification roles, autoroles, and reputation systems remain trustworthy across servers.",
                "Review and publish marketplace posts, purchase disputes, scam investigations, and moderation actions that are required to meet Roblox community safety expectations.",
                "Comply with applicable platform rules (Discord Developer Terms, Roblox Terms of Use) and respond to lawful requests from platform providers or government authorities.",
                "Communicate important updates about the service, including policy changes, incidents, dispute resolutions, or required follow-up for linked accounts.",
            ]}
        />
    );
    const sharing = (
        <PolicyList
            items={[
                "Discord – so that slash commands, role synchronization, webhooks, and incidents can be delivered to the servers where you interact with the bot.",
                "Roblox – exclusively to validate OAuth sessions and confirm that the user ID returned by Roblox belongs to the Discord member who initiated linking.",
                "Payment providers when you start a payment: Stripe for card payments, and PayPal or Roblox where those are offered for a purchase. They receive what they need to take the payment and issue the invoice, and we receive back the reference, the status, and the billing details you gave them. Money taken for a protected deal settles into the platform's own Stripe balance, not a separate or trust account, and refunds are issued back to the original payment method by a member of staff.",
                "Infrastructure processors such as hosting providers, analytics tools, or DDoS protection. These vendors are contractually restricted from using your information for any purpose other than providing services to VinDevs.",
                "Law enforcement or platform trust & safety teams when we believe disclosure is necessary to investigate fraud, protect users, or comply with law.",
            ]}
        />
    );
    const rights = (
        <PolicyList
            items={[
                "Request a copy or correction of the information we hold about you. Use the contact details below and include both your Discord ID and Roblox ID (if linked).",
                "Disconnect Roblox at any time using the /unlink command or directly from Roblox's authorized applications settings.",
                "Request deletion of non-essential data, subject to any obligations we have to retain records needed for fraud prevention, moderation history, or legal compliance.",
                "Opt out of promotional email or Discord announcements by adjusting notification settings within your account or unsubscribing from broadcast channels.",
            ]}
        />
    );
    const security = (
        <PolicyList
            items={[
                "Role-based access controls limit who can access verification data, moderation queues, and payment evidence.",
                "Transport Layer Security (TLS) protects all data in transit between the dashboard, Roblox OAuth, Discord APIs, and our internal services.",
                "Audit trails record moderation and staff actions so we can investigate misuse and satisfy Roblox/Discord compliance reviews.",
                "Automated monitoring detects unusual linking volumes, suspicious marketplace posts, attempts to tamper with OAuth tokens, and repeated abuse patterns across first-party device and behavior signals.",
            ]}
        />
    );
    const retention = (
        <PolicyList
            items={[
                "Linked account data is retained for as long as your Discord profile remains active within the VinDevs network. You may unlink at any time to remove Roblox metadata.",
                "Marketplace, portfolio, purchase dispute, scam investigation, and legacy case files are retained to preserve historical context for staff decisions and fraud prevention.",
                "Payment records are stored for the duration required by tax, accounting, and payment-processor obligations (typically 7 years).",
                "Moderation evidence and staff notes may be stored indefinitely where necessary to defend against abuse or platform violations.",
            ]}
        />
    );
    const organizations = (
        <PolicyList
            items={[
                "For each organization we store its name, handle, owner, plan state, and the payment records behind any plan it has bought (date, amount, status, and the payment provider's reference).",
                "For each member we store a membership row: your Discord user ID, your role, any extra permissions granted to you, your status, an optional job title, who invited you, when you joined, and a last-seen timestamp used for presence inside the organization.",
                "Organization activity records what was done and by whom: the actor's Discord ID, the action, its category, the item it happened to, and the time.",
                "An invitation sent to a Discord ID creates a pending membership row that person accepts from Profile → Organizations. It works even if that Discord ID has never signed in to VinDevs; the pending row surfaces on their first login.",
                "An invitation link stores only a SHA-256 hash of the link token, never the token itself, alongside the role and permissions it grants, who created it, its expiry, and, once used, when it was accepted and by whom.",
                "The invitation record has a field for an email address, and today nothing fills it: the invite form does not ask for one, and VinDevs sends no email at all. An invite link is shown once to the person who created it, for them to pass on.",
            ]}
        />
    );
    const organizationRetention = (
        <PolicyList
            items={[
                "Invitation links last 7 days. Unredeemed links that have expired are deleted the next time that organization creates an invitation.",
                "A used invitation keeps the record of when it was accepted and by whom, because that is the audit trail for how someone gained access.",
                "If you leave an organization, your membership row is kept with the status “left” and your role and permissions cleared, so historical activity still resolves to a name rather than an unknown ID. Suspending a member keeps the row and its history too.",
                "Archiving an organization deletes nothing. Every membership, document, listing and activity record is retained, the organization is hidden from switchers and from discovery, and it becomes read-only. Restoring it brings back exactly what was there.",
                "When a paid plan lapses, the organization returns to the free tier and paid capabilities switch off. No member, document, listing or activity record is deleted by that change.",
            ]}
        />
    );
    const children =
        "VinDevs is not directed to children under the age of 13. By linking a Roblox or Discord account you confirm that you meet the minimum age requirements set by both platforms. If a parent or guardian believes a child has provided us information without consent, contact us and we will promptly remove the data.";
    const updates =
        "We may update this Privacy Policy to reflect changes in Roblox, Discord, or VinDevs operations. Material changes will be announced through the dashboard changelog and the Discord announcement channels before the new policy takes effect.";
    const contact = (
        <>
            Questions about this Privacy Policy or your data rights can be
            directed to {controllerName} at{" "}
            <a href={`mailto:${contactEmail}`}>{contactEmail}</a>. You may also
            open a staff ticket inside the VinDevs Discord server or send postal
            correspondence to the VinDevs administrative office listed on our
            website.
        </>
    );
    const sections = [
        section(
            "1. Scope",
            <>
                <p>
                    This policy applies to every VinDevs-operated property,
                    including Discord bots, the VinDevs dashboard at{" "}
                    {data.siteUrl}, Roblox authentication flows, and server
                    automations operated through our service.
                </p>
            </>,
        ),
        section("2. Information We Collect", dataCollected),
        section("3. How We Use Information", usage),
        section("4. When We Share Information", sharing),
        section(
            "5. Legal Basis for Processing",
            <>
                <p>
                    We rely on legitimate interest to operate a secure creative
                    marketplace, fulfill contracts you enter (marketplace posts,
                    asset purchases, sponsorships), and comply with platform
                    obligations. Where consent is required (for example Roblox
                    OAuth or email updates) we only process data after you
                    provide it.
                </p>
            </>,
        ),
        section("6. Your Rights", rights),
        section("7. Security", security),
        section("8. Data Retention", retention),
        section(
            "9. Organizations & Invitations",
            <>
                <p>
                    An organization is shared space, so what one member does is
                    visible to the others. This is what an organization holds
                    about the people in it.
                </p>
                {organizations}
                <p>Retention inside an organization works like this:</p>
                {organizationRetention}
            </>,
        ),
        section(
            "10. Children's Privacy",
            <>
                <p>{children}</p>
            </>,
        ),
        section(
            "11. International Transfers",
            <>
                <p>
                    VinDevs operates globally. When data is transferred outside
                    your region we rely on standard contractual clauses or
                    equivalent safeguards required by the destination
                    jurisdiction.
                </p>
            </>,
        ),
        section(
            "12. Changes to This Policy",
            <>
                <p>{updates}</p>
            </>,
        ),
        section(
            "13. Contact",
            <>
                <p>{contact}</p>
            </>,
        ),
    ];
    return (
        <PolicyDocument
            path={path}
            signedIn={Boolean(shell.sessionUser)}
            title="How we handle your data"
            intro="This Privacy Policy explains what information we collect when you use VinDevs bots, dashboards, marketplace tools, organizations, and Roblox integrations; how we use that information; and the choices available to you."
            sections={sections}
        />
    );
}
