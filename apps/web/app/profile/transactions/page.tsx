import { AppLink } from "../../../components/app-link";
import { PageHeading } from "../../../components/page-structure";
import { SiteHeader } from "../../../components/site-header";
import { getView } from "../../../lib/view-api";

type TransactionsView = {
    payments: {
        id: string;
        amountUsd?: number | null;
        status: string;
        kind?: string | null;
        createdAt: string;
    }[];
    purchases: {
        id: string;
        amountUsd?: number | null;
        status: string;
        createdAt: string;
        listing?: { title?: string | null } | null;
    }[];
    sales: {
        id: string;
        amountUsd?: number | null;
        status: string;
        createdAt: string;
        listing?: { title?: string | null } | null;
    }[];
    totalPaymentsUsd: number;
    totalPurchaseUsd: number;
    totalSalesUsd: number;
    assetBalanceUsd: number;
    minPayoutUsd: number;
    payoutEligible: boolean;
    payoutBlocker: string | null;
};

export const metadata = { title: "Transactions" };

const usd = (amount: number | null | undefined) =>
    typeof amount === "number" ? `$${amount.toFixed(2)}` : "$0.00";

const blockerText: Record<string, string> = {
    "pending-request": "A payout request is already pending review.",
    "open-dispute": "Resolve open disputes before requesting a payout.",
    "recent-dispute": "Payouts pause for 7 days after a resolved dispute.",
    "below-minimum": "Balance has not reached the minimum payout threshold yet.",
};

export default async function ProfileTransactionsPage() {
    const { shell, data } = await getView<TransactionsView>(
        "/profile/transactions",
    );

    return (
        <>
            <SiteHeader
                signedIn
                returnTo="/profile/transactions"
                userName={shell.sessionUser?.username}
                avatarUrl={shell.sessionUser?.avatarUrl}
            />
            <main className="vd-shell-width vd-page">
                <PageHeading
                    title="Transactions"
                    description="Review payments, asset purchases, sales, and payout availability."
                    actions={
                        <AppLink href="/profile" className="vd-quiet-button">
                            Back to profile
                        </AppLink>
                    }
                />

                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {[
                        ["Available balance", usd(data.assetBalanceUsd)],
                        ["Total sales", usd(data.totalSalesUsd)],
                        ["Asset purchases", usd(data.totalPurchaseUsd)],
                        ["Payments", usd(data.totalPaymentsUsd)],
                    ].map(([label, value]) => (
                        <div key={label} className="vd-card grid gap-1 p-4">
                            <dt className="text-xs text-ink-muted">{label}</dt>
                            <dd className="text-xl font-semibold tabular-nums">
                                {value}
                            </dd>
                        </div>
                    ))}
                </dl>

                <section className="vd-card grid gap-2 p-4">
                    <h2 className="!text-lg">Payout status</h2>
                    <p className="text-sm text-ink-muted">
                        {data.payoutEligible
                            ? "Your balance meets the requirements for a payout."
                            : (data.payoutBlocker &&
                                  blockerText[data.payoutBlocker]) ||
                              `Minimum payout is ${usd(data.minPayoutUsd)}.`}
                    </p>
                </section>

                <section className="grid gap-3">
                    <h2>Recent payments</h2>
                    {data.payments.length ? (
                        <ul className="vd-card divide-y divide-line-subtle px-4">
                            {data.payments.map((row) => (
                                <li
                                    key={row.id}
                                    className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                                >
                                    <span>{row.kind || "Payment"}</span>
                                    <span className="tabular-nums text-ink-muted">
                                        {usd(row.amountUsd)} · {row.status}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="vd-card p-4 text-sm text-ink-muted">
                            No payments recorded yet.
                        </p>
                    )}
                </section>

                <div className="grid gap-4 md:grid-cols-2">
                    <section className="grid gap-3">
                        <h2>Purchases</h2>
                        {data.purchases.length ? (
                            <ul className="vd-card divide-y divide-line-subtle px-4">
                                {data.purchases.map((row) => (
                                    <li
                                        key={row.id}
                                        className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                                    >
                                        <span className="break-anywhere">
                                            {row.listing?.title || "Asset"}
                                        </span>
                                        <span className="tabular-nums text-ink-muted">
                                            {usd(row.amountUsd)} · {row.status}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <p className="vd-card p-4 text-sm text-ink-muted">
                                No purchases yet.
                            </p>
                        )}
                    </section>

                    <section className="grid gap-3">
                        <h2>Sales</h2>
                        {data.sales.length ? (
                            <ul className="vd-card divide-y divide-line-subtle px-4">
                                {data.sales.map((row) => (
                                    <li
                                        key={row.id}
                                        className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                                    >
                                        <span className="break-anywhere">
                                            {row.listing?.title || "Asset"}
                                        </span>
                                        <span className="tabular-nums text-ink-muted">
                                            {usd(row.amountUsd)} · {row.status}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <p className="vd-card p-4 text-sm text-ink-muted">
                                No sales yet.
                            </p>
                        )}
                    </section>
                </div>
            </main>
        </>
    );
}
