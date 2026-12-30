import type { Difficulty, Id, StepType, Tier, Time } from "./api-types.ts";

/**
 * Contract between the back office and `/api/v1/admin`. Types only. See docs/admin-api.md.
 * Never use these in the game itself: they include solutions, clue positions and emails.
 */
export interface Page<T> { items: T[]; /** Pass as `cursor` for the next page; null on the last one. */ next_cursor: string | null }
interface Row { id: Id; created_at: Time; updated_at: Time }
export type ContentStatus = "draft" | "published" | "retired";
export type StaffRole = "player" | "editor" | "admin";
export type VerifySecondStep = { code: string } | { backup_code: string };
export interface WithReason { reason: string }

// ---- Missions ----
export interface AdminStep {
  step_no: number; type: StepType; difficulty: Difficulty; time_limit_s: number;
  public_data: Record<string, unknown>; grading_data: Record<string, unknown>;
}
export type VersionStatus = "draft" | "in_review" | "published" | "retired";
export interface AdminMissionVersion extends Row {
  mission_id: Id; version_no: number; status: VersionStatus; author_id: Id; reviewer_id: Id | null;
  start_canvas: unknown; dataset: unknown; steps: AdminStep[];
  /** What still has to be fixed before it can be sent for review. */
  problems: string[];
}
export interface AdminMission extends Row {
  stage_id: Id; title: string; current_version_id: Id | null; step_count: number;
  /** Newest first. */
  versions: AdminMissionVersion[];
  review_notes: { version_id: Id; comment: string; reviewer_id: Id; at: Time }[];
}
export interface AdminMissionRow extends Row {
  stage_id: Id; title: string; current_version_id: Id | null;
  versions: Pick<AdminMissionVersion, "id" | "mission_id" | "version_no" | "status" | "author_id" | "updated_at">[];
}
export interface CreateMission { stage_id: Id; title: string; start_canvas?: unknown; dataset?: unknown; steps?: AdminStep[] }
/** Send `base_updated_at` from the version on screen to be told when someone else changed it. */
export interface EditMission { title?: string; start_canvas?: unknown; dataset?: unknown; steps?: AdminStep[]; base_updated_at?: Time }
export interface Playtest { step_no: number; answer: Record<string, string | number> }
export interface PlaytestResult { step_no: number; is_correct: boolean; solution_canvas: unknown; explanation: string | null }
export interface ReviewRow {
  id: Id; mission_id: Id; stage_id: Id; title: string; version_no: number; author_id: Id; submitted_at: Time; can_review: boolean;
}

// ---- Content ----
export interface AdminWorld extends Row { code: string; name: string; order_no: number }
export interface AdminStage extends Row { world_id: Id; order_no: number; is_boss: boolean; step_count: number }
export interface AdminClue extends Row { stage_id: Id; slot_no: 1 | 2 | 3; body: string }
export interface AdminScene extends Row {
  stage_id: Id; version_no: number; status: ContentStatus; map_file: string;
  objects: { id: string; x: number; y: number; kind?: string }[];
  /** Object id to clue slot. Objects left out are empty. */
  clue_binding: Record<string, number>; spawn_sets: Record<string, unknown>[];
}
export interface AdminCutscene extends Row {
  stage_id: Id; moment: "intro" | "after_step_5" | "after_step_10" | "ending";
  condition: "always" | "advantage" | "disadvantage" | "passed" | "failed"; frames: unknown[]; lines: unknown[]; status: ContentStatus;
}
export interface AdminMascotLine extends Row { moment: string; mood: string; body: string; status: ContentStatus }
export interface AdminBadge extends Row { name: string; description: string; image_file: string | null; status: ContentStatus }
export type AdminAchievement = Row & {
  name: string; status: ContentStatus;
  metric: "stages_passed" | "bosses_won" | "three_star_stages" | "clues_found" | "best_streak" | "no_purchase_passes";
} & Record<`${Tier}_target`, number> & Record<`${Tier}_badge_id`, Id>;
/** `admin/{key}` lists and creates these. Leave id, times, status and version_no out when sending. */
export interface AdminContent {
  worlds: AdminWorld; stages: AdminStage; clues: AdminClue; scenes: AdminScene; cutscenes: AdminCutscene;
  "mascot-lines": AdminMascotLine; badges: AdminBadge; achievements: AdminAchievement;
}

// ---- Excel ----
export interface ImportedRow {
  row_no: number; stage_id: Id; world: string; stage: number; reference_url: string | null; step: Omit<AdminStep, "step_no">;
}
export interface ImportSummary extends Row {
  uploaded_by: Id; file_name: string; status: "uploaded" | "confirmed" | "cancelled"; confirmed_at: Time | null; row_count: number; error_count: number;
}
export interface ImportDetail extends Omit<ImportSummary, "row_count" | "error_count"> {
  rows: ImportedRow[]; errors: { row_no: number; column: string; message: string }[];
}

// ---- Reports. Rates run from 0 to 1 and are null without data. ----
interface Range { from: Time; to: Time }
export interface OverviewReport extends Range {
  new_members: number; new_guests: number; active_players: number; rounds_started: number; rounds_completed: number; completion_rate: number | null;
}
export interface StageReport extends Range {
  items: {
    stage_id: Id; world_id: Id; world: string; order_no: number; is_boss: boolean; deleted: boolean; rounds_started: number; rounds_completed: number;
    pass_rate: number | null; average_points: number | null; clues_found: number; clues_bought: number;
    runs: Partial<Record<"door" | "hearts_empty" | "skipped" | "abandoned" | "open", number>>;
    /** The step open when a round was left; 0 means before the first one. */
    quit_at: { step_no: number; count: number }[];
  }[];
}
export interface QuestionReport extends Range {
  total: number;
  /** Flagged ones first, then the hardest. At most 500. */
  items: {
    mission_id: Id; mission_title: string; version_no: number; stage_id: Id; step_no: number; type: StepType | null; prompt: string;
    players: number; answers: number; correct_rate: number; average_ms: number | null; common_wrong: { answer: string; count: number }[];
    flag: "too_hard" | "too_easy" | null;
  }[];
}
interface Suspect { user_id: Id; nickname: string; status: "active" | "suspended"; is_guest: boolean }
export interface AnomalyReport extends Range {
  points_threshold: number; median_points: number;
  fast_answers: (Suspect & { fast_answers: number; correct_answers: number; average_ms: number })[];
  high_points: (Suspect & { points: number })[];
}

// ---- Players, points, rules and log ----
export interface AdminPlayerRow {
  id: Id; nickname: string; avatar: string | null; role: StaffRole; status: "active" | "suspended"; is_guest: boolean; email_verified: boolean; created_at: Time;
}
export interface LedgerEntry extends Row {
  user_id: Id; world_id: Id | null; points: number; source_key: string; effective_at: Time;
  source_type: "attempt_net" | "first_pass" | "first_three_stars" | "first_boss_win" | "admin_adjustment";
}
export interface AuditEntry extends Row {
  /** null when a scheduled job or a command line script acted. */
  actor_id: Id | null; action: string; target: { collection: string; id: Id | null }; old_value: unknown; new_value: unknown; reason: string | null; at: Time;
}
export interface AdminPlayer extends AdminPlayerRow {
  email: string | null; total_points: number; level: number;
  /** The latest 50. */
  ledger: LedgerEntry[];
  claims: (Row & { tier_id: Id; user_id: Id; status: ClaimStatus; reviewer_id: Id | null; reason: string | null; claimed_at: Time; delivered_at: Time | null })[];
  answer_speed: { correct_answers: number; fast_answers: number; average_ms: number | null; suspicious: boolean }; history: AuditEntry[];
}
/** Make `request_id` with crypto.randomUUID() once per form and keep it when trying again. */
export interface AdjustPoints extends WithReason { request_id: string; user_id: Id; points: number; entry_id?: Id }
export interface AdjustedPoints { entry: LedgerEntry; total_points: number; level: number }
export interface RuleSet {
  points: { easy: number; medium: number; hard: number; round_quarters: number[] };
  bonuses: { first_pass: number; first_three_stars: number; first_boss_win: number };
  clue_prices: Record<string, number>; pass_rules: { normal: number; boss: number }; star_rules: { thresholds: number[] };
  levels: { level: number; name: string; min_points: number; perk: string | null }[];
}
export interface AddRules extends RuleSet, WithReason { active_from?: Time }
export interface RulesList { current_id: Id; items: (Row & RuleSet & { version_no: number; active_from: Time })[] }

// ---- Campaigns and claims ----
export interface AdminCampaignRow extends Row {
  name: string; starts_at: Time; ends_at: Time; claim_until: Time; count_existing: boolean; status: "draft" | "published" | "paused" | "closed";
}
export interface AdminTier extends Row {
  campaign_id: Id; required_level: number; required_points: number; reward_type: "in_game" | "digital_code" | "physical"; badge_id: Id | null;
  quota: number; claimed_count: number; /** null unless the reward is a code. */ codes_free: number | null;
}
export interface AdminCampaign extends AdminCampaignRow { tiers: AdminTier[] }
export interface CreateCampaign { name: string; starts_at: Time; ends_at: Time; claim_until?: Time; count_existing?: boolean }
export interface CreateTier { required_level: number; reward_type: AdminTier["reward_type"]; badge_id?: Id | null; quota: number }
export type ClaimStatus = "pending" | "approved" | "rejected" | "delivered" | "cancelled";
export interface AdminClaimRow {
  id: Id; status: ClaimStatus; reason: string | null; reviewer_id: Id | null; claimed_at: Time; delivered_at: Time | null; tier_id: Id;
  required_level: number | null; reward_type: AdminTier["reward_type"] | null; campaign_id: Id | null; campaign_name: string;
  user_id: Id; nickname: string; player_status: "active" | "suspended" | "deleted" | null;
}
export interface AdminClaim extends AdminClaimRow { player: AdminPlayer | null }

// ---- Deleted rows ----
export type DeletedType = keyof AdminContent | "missions" | "campaigns" | "reward-tiers" | "players";
export interface Restore extends WithReason {
  /** New values for the fields named in a `duplicate` answer. */
  values?: { name?: string; code?: string; order_no?: number; slot_no?: number; nickname?: string };
}
