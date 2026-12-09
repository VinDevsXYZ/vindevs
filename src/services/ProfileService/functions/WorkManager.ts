export const WorkScenarios: Array<WorkScenarioType> = [
    {
        scenario: "Meme Curator",
        outcome: "You spent hours finding the dankest memes for the server.",
    },
    {
        scenario: "Virtual Assistant",
        outcome: "You helped users find the right channels and information.",
    },
    {
        scenario: "Bug Hunter",
        outcome: "You found and reported bugs in the server bots.",
    },
    {
        scenario: "Event Organizer",
        outcome: "You helped plan and organize a server event.",
    },
    {
        scenario: "Chat Moderator",
        outcome: "You kept the chat clean and friendly for everyone.",
    },
    {
        scenario: "Server Greeter",
        outcome: "You welcomed new members to the server with enthusiasm.",
    },
    {
        scenario: "Content Creator",
        outcome: "You created engaging content for the server.",
    },
    {
        scenario: "Community Manager",
        outcome: "You helped resolve conflicts and improved server atmosphere.",
    },
];

export type WorkScenarioType = {
    scenario: string;
    outcome: string;
};
