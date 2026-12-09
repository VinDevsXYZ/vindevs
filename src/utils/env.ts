import env from "env-var";

const getString = (key: string, required = false) =>
    required ? env.get(key).required().asString() : env.get(key).asString();

const configuration = {
    app: {
        BASE_URL: getString("WEB_BASEURL", true),
    },
    roblox: {
        id: getString("ROBLOX_CLIENTID", true),
        secret: getString("ROBLOX_CLIENTSECRET", true),
    },
    servers: {
        MAIN: getString("VINDEVS_MAIN_SERVER_ID", true),
    },
    channels: {
        verificationLogging: getString("CHANNEL_VERIFICATION_LOGGING"),
        susLogging: getString("CHANNEL_SUSLOGGING"),
    },
};

export default configuration;
