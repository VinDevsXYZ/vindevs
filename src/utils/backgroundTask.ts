export const runDetachedTask = (
    label: string,
    task: () => Promise<unknown>
) => {
    void task().catch((error) => {
        console.error(`${label}:`, error);
    });
};
