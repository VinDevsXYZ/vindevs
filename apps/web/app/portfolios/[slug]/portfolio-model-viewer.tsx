"use client";

import { ModelCommenter } from "../../../components/model-commenter";

export function PortfolioModelViewer({ url }: { url: string }) {
    return (
        <ModelCommenter
            modelUrl={url}
            pins={[]}
            canComment={false}
            onAddPinComment={async () => {}}
        />
    );
}
