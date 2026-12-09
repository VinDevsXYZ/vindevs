"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

export function ViewRetryButton({ reset }: { reset: () => void }) {
    const router = useRouter();
    const [pending, startTransition] = useTransition();

    return (
        <button
            type="button"
            className="vd-primary min-h-(--vd-target) px-4 font-semibold"
            disabled={pending}
            onClick={() =>
                startTransition(() => {
                    router.refresh();
                    reset();
                })
            }
        >
            {pending ? "Trying again" : "Try again"}
        </button>
    );
}
