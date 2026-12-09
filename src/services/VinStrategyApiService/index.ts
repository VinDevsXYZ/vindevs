import { VindbDatabase } from "@/utils/prisma";
import {
    prepareVinStrategyReadQuery,
    type PreparedVinStrategyQuery,
} from "./policy";

export type VinStrategyReadExecution = PreparedVinStrategyQuery & {
    source: "vindb";
    result: unknown;
};

export const executeVinStrategyReadQuery = async (
    input: unknown,
): Promise<VinStrategyReadExecution> => {
    const query = prepareVinStrategyReadQuery(input);
    const execution = await VindbDatabase.execute(
        query.model,
        query.operation,
        query.args,
        {
            // The local VinDB surface is the production source of truth. Do
            // not permit callers to select the legacy external primary:
            // primary reads update the VinDB manifest and would violate this
            // credential's strict no-write execution path.
            preferPrimary: false,
        },
    );

    return {
        ...query,
        source: "vindb",
        result: execution.result,
    };
};
