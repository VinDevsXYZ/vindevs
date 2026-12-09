/* Configs */
import { Prisma } from "@utils/prisma";
import type {
    Prisma as PrismaTypes,
    UserInfraction,
    UserProfile,
    Vouch,
} from "@/../generated/prisma";
const normalizeLegacyTokenBalance = async (
    userid: string,
    profileData: ProfileWithRelations,
    includeOptions: PrismaTypes.UserProfileInclude,
) => {
    const hasTokenBalance = typeof profileData.vinTokensBalance === "number";
    if (hasTokenBalance) {
        return profileData;
    }

    const legacyBalance =
        typeof profileData.vinylsBalance === "number"
            ? profileData.vinylsBalance
            : 0;

    return (await Prisma.userProfile.update({
        where: { discordId: userid },
        data: {
            vinTokensBalance: legacyBalance,
            vinylsBalance: 0,
        },
        include: {
            ...includeOptions,
        },
    })) as ProfileWithRelations;
};

type FetchProfileOptions = {
    infractions?: boolean;
    vouches?: boolean;
};

type ProfileWithVouches = UserProfile & {
    vouchesGiven: Vouch[];
    vouchesReceived: Vouch[];
};

type ProfileWithInfractions = UserProfile & {
    infractionsReceived: UserInfraction[];
};

type ProfileWithRelations =
    | UserProfile
    | ProfileWithVouches
    | ProfileWithInfractions
    | (UserProfile & {
          vouchesGiven: Vouch[];
          vouchesReceived: Vouch[];
          infractionsReceived: UserInfraction[];
      });

export function fetchProfile(userid: string): Promise<UserProfile>;
export function fetchProfile(
    userid: string,
    additionalOptions: { vouches: true; infractions?: false },
): Promise<ProfileWithVouches>;
export function fetchProfile(
    userid: string,
    additionalOptions: { infractions: true; vouches?: false },
): Promise<ProfileWithInfractions>;
export function fetchProfile(
    userid: string,
    additionalOptions: { infractions: true; vouches: true },
): Promise<UserProfile & ProfileWithVouches & ProfileWithInfractions>;
/**
 * Will fetch a user's profile, and create one if non-existent.
 * @param {string} userid The Discord ID of the user.
 * @returns
 */
export async function fetchProfile(
    userid: string,
    additionalOptions?: FetchProfileOptions,
) {
    // Include Options
    const includeOptions = {
        vouchesGiven: additionalOptions?.vouches ?? false,
        vouchesReceived: additionalOptions?.vouches ?? false,
        infractionsReceived: additionalOptions?.infractions ?? false,
    } satisfies PrismaTypes.UserProfileInclude;

    let profileData: ProfileWithRelations | null =
        (await Prisma.userProfile.findUnique({
            where: {
                discordId: userid,
            },
            include: {
                ...includeOptions,
            },
        })) as ProfileWithRelations | null;

    if (!profileData) {
        try {
            profileData = (await Prisma.userProfile.create({
                data: {
                    discordId: userid,
                },
                include: {
                    ...includeOptions,
                },
            })) as ProfileWithRelations;
        } catch (error) {
            profileData = (await Prisma.userProfile.findUnique({
                where: {
                    discordId: userid,
                },
                include: {
                    ...includeOptions,
                },
            })) as ProfileWithRelations | null;

            if (!profileData) {
                throw error;
            }
        }
    }

    profileData = await normalizeLegacyTokenBalance(
        userid,
        profileData,
        includeOptions,
    );

    // Return Profile Data
    return profileData as ProfileWithRelations;
}
