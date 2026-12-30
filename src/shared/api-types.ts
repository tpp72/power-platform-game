/**
 * Contract between the browser and `/api/v1`. Types only, safe to import from Client Components.
 * Ids are 24-character strings and times are ISO 8601 in UTC. See docs/api.md.
 */
export type Id = string;
export type Time = string;

export type ApiErrorCode =
  | "unauthenticated" | "bad_origin" | "forbidden" | "suspended" | "account_deleted" | "consent_required"
  | "signup_required" | "stage_locked" | "run_required" | "email_unverified" | "not_eligible"
  | "not_found" | "invalid_input" | "formula_error" | "rate_limited" | "server_error"
  | "nickname_taken" | "run_ended" | "stage_not_ready" | "step_not_ready" | "steps_remaining"
  | "two_factor_required" | "wrong_code" | "wrong_status" | "stale" | "duplicate" | "own_work" | "content_invalid" | "in_use"
  | "stage_minimum" | "schedule_overlap" | "parent_deleted"
  | "attempt_finished" | "clue_owned" | "campaign_paused" | "campaign_over" | "sold_out";
export interface ApiErrorBody { error: { code: ApiErrorCode; message: string; details?: unknown } }

export type WorldCode = "power-bi" | "power-apps" | "power-automate";
export type StepType = "place" | "set" | "formula" | "fix" | "choose";
export type Difficulty = "easy" | "medium" | "hard";
export type Tier = "bronze" | "silver" | "gold";

export interface PublicConfig {
  terms_version: string;
  sign_in: { email: true; google: boolean; microsoft: boolean };
  /** false until an email service is chosen: verification and reset emails are not sent. */
  email_delivery: boolean;
}

// ---- Account ----
export interface Settings {
  sound: boolean; music: boolean; volume: number; reduce_motion: boolean; assist_mode: boolean; skip_dialogue: boolean;
  /** On-screen controls, as fractions of the screen from 0 to 1. */
  joystick: { x: number; y: number } | null;
  action_button: { x: number; y: number } | null;
}
export interface LevelProgress {
  total_points: number; level: number; level_name: string;
  /** null at the highest level. */
  next: { level: number; name: string; min_points: number; points_needed: number } | null;
}
export interface Me extends LevelProgress {
  id: Id; nickname: string; avatar: string | null; role: "player" | "editor" | "admin";
  status: "active" | "suspended"; settings: Settings;
  is_guest: boolean; guest_expires_at: Time | null;
  /** null for a Guest. */
  email: string | null; email_verified: boolean;
  consent: { required_version: string; accepted: boolean };
  badges: BadgeView[];
}
export interface UpdateMe { nickname?: string; avatar?: string | null; settings?: Partial<Settings> }

// ---- Map and run ----
export interface MapStage {
  id: Id; order_no: number; is_boss: boolean; step_count: number;
  state: "locked" | "open" | "passed";
  /** Why the stage is locked. */
  lock_reason: "signup_required" | "previous_stage" | null;
  /** false while the stage has fewer than two published missions. */
  ready: boolean;
  stars: number; clues_owned: number; clues_total: number;
  /** true when the player may go straight to the mission without running again. */
  run_completed: boolean; rounds_finished: number;
  active_attempt_id: Id | null;
}
export interface GameMap { worlds: { id: Id; code: WorldCode; name: string; order_no: number; stages: MapStage[] }[] }

export interface ClueCard { id: Id; slot_no: number; body: string; source: "found" | "bought" }
export interface StageClues {
  clues: ClueCard[];
  missing: { slot_no: number; price: number }[];
}
export interface SceneObject { id: string; x: number; y: number; kind?: string; opened: boolean }
export interface RunView {
  id: Id; stage_id: Id; hearts: number;
  /** null when the stage has no published scene: finish the run with `skipped`. */
  scene: { map_file: string; objects: SceneObject[] } | null;
}
export interface SearchResult {
  found: boolean;
  /** true when the player already had this clue, so no obstacle is added. */
  already_owned: boolean;
  clue: ClueCard | null;
  /** Obstacles to add. The same `index` always means the same obstacles, so add each index once. */
  spawn: { index: number; set: unknown } | null;
}

// ---- Mission ----
export type Canvas = Record<string, unknown>;
/** place, fix: slot id to component id. set: field id to value. formula: `{ formula }`. choose: `{ choice }`. */
export type Answer = Record<string, string | number>;

export interface StepResult {
  step_no: number; is_correct: boolean; timed_out: boolean; points: number; answer: Answer | null;
  /** The correct work for this step. Same shape as an answer. */
  solution_canvas: Answer; explanation: string;
}
export interface CutsceneView {
  moment: "intro" | "after_step_5" | "after_step_10" | "ending";
  condition: "always" | "advantage" | "disadvantage" | "passed" | "failed";
  frames: unknown[]; lines: unknown[];
}
export interface OpenStep {
  step_no: number; type: StepType; difficulty: Difficulty; time_limit_s: number;
  /** Shape depends on `type`. See docs/api.md. */
  public_data: Record<string, unknown>;
  opened_at: Time; deadline_at: Time;
  /** Use this for the countdown instead of the device clock. */
  remaining_ms: number;
  draft: Canvas | null;
}
export interface AttemptView {
  id: Id; stage_id: Id; status: "active"; round_no: number; mission_title: string;
  start_canvas: unknown; dataset: unknown;
  total_steps: number; correct_count: number;
  /** Correct answers in a row so far. */
  streak: number;
  points_so_far: number; clue_cost: number;
  /** The round is closed when the player stays away until this time. */
  resumable_until: Time;
  results: StepResult[];
  /** The step being timed now, or null. */
  open_step: OpenStep | null;
  /** The step to open next. null while a step is open or when every step is settled: then call finish. */
  next_step_no: number | null;
  cutscene: CutsceneView | null;
}
export interface SubmitResult {
  result: StepResult; streak: number; correct_count: number; points_so_far: number;
  next_step_no: number | null;
  /** Boss stages only, after steps 5 and 10. Time does not run while it plays. */
  cutscene: CutsceneView | null;
}
export interface ClueSale { clue: ClueCard; price: number; clue_cost: number }
export interface AttemptResultView {
  id: Id; stage_id: Id; status: "finished"; round_no: number; finished_at: Time;
  /** true when the round closed because the player stayed away too long. */
  expired: boolean;
  passed: boolean; stars: number; correct_count: number; total_steps: number; best_streak: number;
  gross_points: number; clue_cost: number; net_points: number;
  bonuses: { source_type: "first_pass" | "first_three_stars" | "first_boss_win"; points: number }[];
  total_points: number; level_before: number; level_after: number;
  achievements: { id: Id; name: string; tier: Tier; badge: BadgeView }[];
  results: StepResult[];
  cutscene: CutsceneView | null;
}
export interface ActiveAttempts {
  attempts: AttemptView[];
  /** Rounds that ran out and were closed by this call. Show their results once. */
  just_expired: AttemptResultView[];
}

// ---- Points and ranking ----
export interface PointEntry {
  id: Id; points: number; at: Time; world: WorldCode | null; stage_id: Id | null;
  source_type: "attempt_net" | "first_pass" | "first_three_stars" | "first_boss_win" | "admin_adjustment";
}
export interface PointHistory extends LevelProgress { entries: PointEntry[]; next_cursor: string | null }
export type Period = "week" | "month" | "all";
export interface RankRow { rank: number; nickname: string; avatar: string | null; level: number; points: number; is_me: boolean }
export interface Leaderboard {
  period: Period; period_key: string; world: WorldCode | null; rows: RankRow[];
  /** The caller's own row, also when outside the first 100. null when not ranked. */
  me: RankRow | null;
}

// ---- Campaigns, achievements and badges ----
export interface BadgeView { id: Id; name: string; description: string; image_file: string | null }
export type ClaimStatus = "pending" | "approved" | "rejected" | "delivered" | "cancelled";
export interface RewardTierView {
  id: Id; required_level: number; required_points: number; reward_type: "in_game" | "digital_code" | "physical";
  badge: BadgeView | null; quota: number; remaining: number;
  /** null for a caller without an account. */
  my: {
    claim_status: ClaimStatus | null; can_claim: boolean;
    reason: "guest" | "staff" | "suspended" | "email_unverified" | "level_not_reached" | "reached_before_start"
      | "sold_out" | "paused" | null;
  } | null;
}
export interface CampaignView {
  id: Id; name: string; starts_at: Time; ends_at: Time; claim_until: Time; count_existing: boolean;
  /** claiming: over, but rewards can still be claimed until `claim_until`. */
  phase: "running" | "claiming" | "paused";
  tiers: RewardTierView[];
}
/** Both empty during free play: show nothing about rewards. */
export interface CurrentCampaigns { campaign: CampaignView | null; claiming: CampaignView[] }
export interface RewardView {
  id: Id; tier_id: Id; campaign_name: string; reward_type: "in_game" | "digital_code" | "physical";
  badge: BadgeView | null; status: ClaimStatus; reason: string | null; claimed_at: Time; delivered_at: Time | null;
  /** The player's own code, only after approval. */
  code: string | null;
}
export interface AchievementView {
  id: Id; name: string; metric: string; progress: number; tier: Tier | null;
  tiers: { tier: Tier; target: number; reached: boolean; badge: BadgeView }[];
}
export interface MyAchievements {
  achievements: AchievementView[];
  badges: (BadgeView & { source: "achievement" | "reward"; received_at: Time; display_slot: number | null })[];
}
export interface MascotLine { moment: string; mood: string; body: string }
