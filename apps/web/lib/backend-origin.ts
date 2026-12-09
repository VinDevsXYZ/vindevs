export const backendOrigin = new URL(
    process.env.VINDEVS_BACKEND_ORIGIN ?? "http://127.0.0.1:3100",
).origin;
