import type { ObjectId } from "mongodb";

/** Shapes of the rows the server reads. `src/db/collections.ts` stays the source of truth for validation. */
export interface Base { _id: ObjectId; created_at: Date; updated_at: Date }
export interface Deletable extends Base { deleted_at: Date | null; deleted_by: ObjectId | null }

export type Difficulty = "easy" | "medium" | "hard";
export type StepType = "place" | "set" | "formula" | "fix" | "choose";
export type Canvas = Record<string, unknown>;
export type Tier = "bronze" | "silver" | "gold";
export type Metric =
  | "stages_passed" | "bosses_won" | "three_star_stages" | "clues_found" | "best_streak" | "no_purchase_passes";

export interface UserProfile extends Deletable {
  auth_user_id: string; nickname: string; nickname_key: string; avatar: string | null;
  role: "player" | "editor" | "admin"; status: "active" | "suspended"; settings: Record<string, unknown>;
  email_verified: boolean; is_guest: boolean; guest_expires_at: Date | null;
  erase_due_at: Date | null; erased_at: Date | null;
}
export interface Consent extends Deletable {
  user_id: ObjectId; terms_version: string; accepted_at: Date; withdrawn_at: Date | null;
}
export interface UserStats extends Deletable { user_id: ObjectId; total_points: number; level: number }
export interface AuditLog extends Base {
  actor_id: ObjectId | null; action: string; target: { collection: string; id: ObjectId | null };
  old_value: unknown; new_value: unknown; reason: string | null; at: Date;
}
export interface World extends Deletable { code: string; name: string; order_no: number }
export interface Stage extends Deletable { world_id: ObjectId; order_no: number; is_boss: boolean; step_count: number }
export interface SceneObject { id: string; x: number; y: number; kind?: string }
export interface SceneVersion extends Deletable {
  stage_id: ObjectId; version_no: number; map_file: string; objects: SceneObject[];
  /** Object id to clue slot. Never sent to the browser. */
  clue_binding: Record<string, number>;
  spawn_sets: unknown[]; status: "draft" | "published" | "retired";
}
export interface Clue extends Deletable { stage_id: ObjectId; slot_no: number; body: string }
export interface Mission extends Deletable { stage_id: ObjectId; title: string; current_version_id: ObjectId | null }
export interface MissionStep {
  step_no: number; type: StepType; difficulty: Difficulty; time_limit_s: number;
  public_data: Record<string, unknown>;
  /** Never sent to the browser before the step is answered. */
  grading_data: Record<string, unknown>;
}
export interface MissionVersion extends Deletable {
  mission_id: ObjectId; version_no: number; start_canvas: unknown; dataset: unknown;
  status: "draft" | "in_review" | "published" | "retired"; author_id: ObjectId; reviewer_id: ObjectId | null;
  steps: MissionStep[];
}
export interface Cutscene extends Deletable {
  stage_id: ObjectId; moment: "intro" | "after_step_5" | "after_step_10" | "ending";
  condition: "always" | "advantage" | "disadvantage" | "passed" | "failed";
  frames: unknown[]; lines: unknown[]; status: "draft" | "published" | "retired";
}
export interface MascotLine extends Deletable { moment: string; mood: string; body: string; status: string }
export interface StageRun extends Deletable {
  user_id: ObjectId; stage_id: ObjectId; clues_this_run: ObjectId[];
  end_reason: "door" | "hearts_empty" | "skipped" | "abandoned" | null; ended_at: Date | null;
}
export interface PlayerStage extends Deletable {
  user_id: ObjectId; stage_id: ObjectId; run_completed: boolean; passed_at: Date | null;
  best_stars: number; rounds_finished: number;
}
export interface PlayerClue extends Deletable {
  user_id: ObjectId; clue_id: ObjectId; source: "found" | "bought"; price: number; attempt_id: ObjectId | null;
}
export interface AttemptStep {
  step_no: number; opened_at: Date | null; deadline_at: Date | null; answered_at?: Date | null; draft: Canvas | null; answer: Canvas | null;
  /** null until the step is settled. A settled step without an answer ran out of time. */
  is_correct: boolean | null; points: number;
}
export interface AttemptResult {
  passed: boolean; correct_count: number; best_streak: number; stars: number;
  gross_points: number; clue_cost: number; net_points: number;
  bonuses: { source_type: string; points: number }[]; expired: boolean;
  total_points: number; level_before: number; level_after: number;
  achievements: { achievement_id: ObjectId; tier: Tier; badge_id: ObjectId }[];
}
export interface Attempt extends Deletable {
  user_id: ObjectId; stage_id: ObjectId; mission_version_id: ObjectId; rule_version_id: ObjectId;
  round_no: number; clue_cost: number; last_seen_at: Date; status: "active" | "finished";
  finished_at: Date | null; result: AttemptResult | null; steps: AttemptStep[];
}
export interface Level { level: number; name: string; min_points: number; perk: string | null }
export interface RuleVersion extends Deletable {
  version_no: number;
  /** round_quarters: multiplier for round 1, 2, 3… in quarters; later rounds use the last value. */
  points: { easy: number; medium: number; hard: number; round_quarters: number[] };
  bonuses: { first_pass: number; first_three_stars: number; first_boss_win: number };
  /** By stage order, plus `boss`. */
  clue_prices: Record<string, number>;
  pass_rules: { normal: number; boss: number };
  /** Correct answers needed for 1, 2 and 3 stars. */
  star_rules: { thresholds: number[] };
  levels: Level[]; active_from: Date;
}
export interface PointLedger extends Base {
  user_id: ObjectId; world_id: ObjectId | null; points: number;
  source_type: "attempt_net" | "first_pass" | "first_three_stars" | "first_boss_win" | "admin_adjustment";
  source_key: string; effective_at: Date;
}
export interface LeaderboardScore extends Deletable {
  period_type: "week" | "month" | "all"; period_key: string; world_id: ObjectId | null;
  user_id: ObjectId; points: number; reached_at: Date;
}
export interface Campaign extends Deletable {
  name: string; starts_at: Date; ends_at: Date; claim_until: Date; count_existing: boolean;
  status: "draft" | "published" | "paused" | "closed";
}
export interface RewardTier extends Deletable {
  campaign_id: ObjectId; required_level: number; required_points: number;
  reward_type: "in_game" | "digital_code" | "physical"; badge_id: ObjectId | null; quota: number; claimed_count: number;
}
export interface RewardClaim extends Deletable {
  tier_id: ObjectId; user_id: ObjectId; status: "pending" | "approved" | "rejected" | "delivered" | "cancelled";
  reviewer_id: ObjectId | null; reason: string | null; claimed_at: Date; delivered_at: Date | null;
}
export interface RewardCode extends Deletable { tier_id: ObjectId; code_encrypted: string; claim_id: ObjectId | null }
export interface Badge extends Deletable { name: string; description: string; image_file: string | null; status: string }
export interface Achievement extends Deletable {
  name: string; metric: Metric; bronze_target: number; silver_target: number; gold_target: number;
  bronze_badge_id: ObjectId; silver_badge_id: ObjectId; gold_badge_id: ObjectId;
  status: "draft" | "published" | "retired";
}
export interface UserAchievement extends Deletable {
  user_id: ObjectId; achievement_id: ObjectId; progress: number; tier: Tier | null;
}
export interface UserBadge extends Deletable {
  user_id: ObjectId; badge_id: ObjectId; source: "achievement" | "reward"; display_slot: number | null; received_at: Date;
}
export interface RateLimit extends Base { key: string; count: number; expires_at: Date }

export interface Rows {
  user_profile: UserProfile; consent: Consent; user_stats: UserStats; audit_log: AuditLog; world: World; stage: Stage;
  scene_version: SceneVersion; clue: Clue; mission: Mission; mission_version: MissionVersion; cutscene: Cutscene;
  mascot_line: MascotLine; stage_run: StageRun; player_stage: PlayerStage; player_clue: PlayerClue; attempt: Attempt;
  rule_version: RuleVersion; point_ledger: PointLedger; leaderboard_score: LeaderboardScore; campaign: Campaign;
  reward_tier: RewardTier; reward_claim: RewardClaim; reward_code: RewardCode; badge: Badge; achievement: Achievement;
  user_achievement: UserAchievement; user_badge: UserBadge; rate_limit: RateLimit;
  import_batch: ImportBatch; system_lock: SystemLock;
}
export interface ImportRow {
  row_no: number; stage_id: ObjectId; world: string; stage: number; reference_url: string | null;
  step: Omit<MissionStep, "step_no">;
}
export interface ImportBatch extends Deletable {
  uploaded_by: ObjectId; file_name: string; rows: ImportRow[]; errors: { row_no: number; column: string; message: string }[];
  status: "uploaded" | "confirmed" | "cancelled"; confirmed_at: Date | null;
}
export interface SystemLock extends Base { name: string; version: number }
export type TableName = keyof Rows;
/** Collections whose rows belong to one player. */
export type OwnedTable = {
  [K in TableName]: Rows[K] extends { user_id: ObjectId } ? K : never;
}[TableName];
