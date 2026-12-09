declare module "mammoth" {
    export type MammothMessage = {
        type?: string;
        message?: string;
    };

    export type MammothResult = {
        value: string;
        messages: MammothMessage[];
    };

    export function convertToHtml(options: { buffer: Buffer }): Promise<MammothResult>;
}
