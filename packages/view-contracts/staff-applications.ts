/**
 * /staff/applications — the hiring pipeline for department leaders.
 *
 * Four outcomes, and only one of them is an error:
 *   - not signed in            -> 401
 *   - no staff snapshot        -> 403
 *   - no server configured     -> 403
 *   - staff, but leads nothing -> 200 with `manageable: false`
 *
 * That last one is not a refusal. A staffer who is not a department leader can
 * still read the open roles and apply; they just cannot manage the pipeline.
 * Modelling it as an error would turn "you can still apply" into a dead end.
 *
 * Only HIRING departments appear. Closed departments such as administration
 * take no applications, so there is no pipeline and no form to manage.
 */

export type StaffApplicationGuild = {
    id: string;
    name: string;
    selected: boolean;
};

export type StaffApplicationDepartment = { key: string; label: string };

export type StaffApplicationsViewData =
    | { manageable: false }
    | {
          manageable: true;
          guilds: StaffApplicationGuild[];
          selectedGuildId: string;
          selectedGuildName: string;
          /** The reviewer's own id, so the board can mark their own actions. */
          viewerId: string;
          /** Hiring departments this account leads in the selected guild. */
          departments: StaffApplicationDepartment[];
          counts: {
              departments: number;
              /** Pending, UnderReview and Interview together. */
              active: number;
              total: number;
          };
      };
