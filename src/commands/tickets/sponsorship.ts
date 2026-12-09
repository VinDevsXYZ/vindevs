// Configs
import Colours from "@utils/Colours";
import Configuration from "@/Configuration";

// Dependencies
import { Command } from "@sapphire/framework";
import {
    ContainerBuilder,
    TextDisplayBuilder,
    SectionBuilder,
    ButtonBuilder,
    ButtonStyle,
} from "discord.js";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";

export default class extends Command {
    /* Constructor */
    public constructor(
        context: Command.LoaderContext,
        options: Command.Options
    ) {
        super(context, { ...options });
    }

    /* Register Command */
    public override async registerApplicationCommands(
        registry: Command.Registry
    ) {
        await registerGuildChatInputCommand(
            registry,
            (builder) =>
                builder
                    .setName("sponsorship")
                    .setDescription(
                        "View sponsorship and partnership information."
                    ),
            {
                includeWebsiteGuilds: true,
                additionalGuildIds: [
                    Configuration.discordApp.servers.main,
                ],
            }
        );
    }

    /* Chat Input Run */
    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        await interaction.deferReply();

        // Create Container
        const viewContainer = new ContainerBuilder();

        // Create First Display
        const informationDisplay = new TextDisplayBuilder().setContent(
            [
                "## ✨ Sponsorship & Partnership Program ✨",
                "Enhance your server presence and reach with our exclusive sponsorship program or apply for a partnership!",

                "### 🌟 Sponsorship Benefits (Purchased)",
                "- **Featured Visibility** - Displayed prominently in <#1231933365079375892>.",
                "- **Event Hosting** - Host unlimited events in <#1231932079365947472>.",
                "- **Custom Role** - Receive the **Sponsored** role with custom name and color.",
                "- **Extra Permissions** - Change nicknames, send GIFs, attach images, and more.",
                "- **Priority Speaker** - Get priority in voice channels.",
                "- **Promotional Freedom** - Host giveaways requiring joining your server.",

                "### 📊 Partnership Requirements and Benefits (Applied)",
                "- **Server Size** - Minimum 1,000 members.",
                "- **Requirements** - Active community with a representative for your server.",
                "- **Benefits** - Receive the **Partnered** role and access to <#1231933434465615912>.",
                "- **Extra Permissions** - Change nicknames, send GIFs, attach images, and more.",
            ].join("\n")
        );

        // Sponsorship Display
        const sponsorshipContainer = new ContainerBuilder().setAccentColor(
            Colours.Orange.Gold
        );
        const sponsorshipDisplay = new TextDisplayBuilder().setContent(
            [
                "## Sponsorship Tier",
                "~~R$3,500/mo~~ **R$2,000** (ONE-TIME PURCHASE)",

                "### Included Benefits",
                "- Premium placement in sponsorship channel.",
                "- Exclusive sponsored events with staff promotion.",
                "- Custom role with unique color.",
                "- All ***standard*** partner benefits (except for the partnered role).",
            ].join("\n")
        );

        const sponsorshipButton = new ButtonBuilder()
            .setLabel("Purchase Sponsorship")
            .setEmoji("🎟️")
            .setStyle(ButtonStyle.Link)
            .setURL(
                "https://www.roblox.com/game-pass/1115987218/Sponsored-Role"
            );
        const sponsorshipSection = new SectionBuilder()
            .addTextDisplayComponents(sponsorshipDisplay)
            .setButtonAccessory(sponsorshipButton);

        // Partner Display
        const partnershipContainer = new ContainerBuilder().setAccentColor(
            Colours.Violet.Electric_Indigo
        );
        const partnershipDisplay = new TextDisplayBuilder().setContent(
            [
                "## Partnership Tier",

                "### Included Benefits",
                "- Access to the partnership channel.",
                "- Bot automated placements in partnered channels.",
                "- Partnered role with the purple color.",
            ].join("\n")
        );
        const partnershipButton = new ButtonBuilder()
            .setCustomId("PARTNERSHIP_APPLY")
            .setLabel("Apply for Partnership")
            .setEmoji("✉️")
            .setStyle(ButtonStyle.Primary);
        const partnershipSection = new SectionBuilder()
            .addTextDisplayComponents(partnershipDisplay)
            .setButtonAccessory(partnershipButton);

        // Assemble
        viewContainer.addTextDisplayComponents(informationDisplay);
        sponsorshipContainer.addSectionComponents(sponsorshipSection);
        partnershipContainer.addSectionComponents(partnershipSection);

        return await interaction.editReply({
            components: [
                viewContainer,
                sponsorshipContainer,
                partnershipContainer,
            ],
            flags: ["IsComponentsV2"],
        });
    }
}
