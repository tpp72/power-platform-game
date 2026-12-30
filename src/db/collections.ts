import type { Document, IndexDescription } from "mongodb";
import {
  any, bool, date, dateOrNull, id, idOrNull, int, list, obj, oneOf, signedInt, strict, text, textOrNull,
  type Schema,
} from "./fields.ts";

export interface CollectionDef {
  fields: Record<string, Schema>;
  /** Cross-field rules that $jsonSchema cannot express. */
  rules?: Document[];
  indexes: IndexDescription[];
  /** false for the append-only or internal collections that are never soft-deleted. */
  softDelete?: boolean;
}

const LIVE = { deleted_at: null };
const MAX_STEPS = 15;
const MAX_CANVAS_BYTES = 64 * 1024;

const contentStatus = oneOf("draft", "published", "retired");
const stepNo = int(1, MAX_STEPS);

const index = (key: IndexDescription["key"], partial?: Document): IndexDescription => ({
  key,
  ...(partial ? { partialFilterExpression: partial } : {}),
});
const unique = (key: IndexDescription["key"], partial?: Document): IndexDescription => ({
  ...index(key, partial),
  unique: true,
});

const stepNumbersAreUnique: Document = {
  $eq: [{ $size: "$steps" }, { $size: { $setUnion: ["$steps.step_no", []] } }],
};
const canvasFits = (field: string): Document => ({
  $allElementsTrue: [
    {
      $map: {
        input: "$steps",
        in: { $lte: [{ $ifNull: [{ $bsonSize: `$$this.${field}` }, 0] }, MAX_CANVAS_BYTES] },
      },
    },
  ],
});

/** System Design, section 3.1 and 3.7. */
export const collections: Record<string, CollectionDef> = {
  // ---- Players ----
  user_profile: {
    fields: {
      // Better Auth owns this id and it changes when a Guest signs up. Players are identified by _id.
      auth_user_id: { bsonType: ["objectId", "string"] },
      nickname: text(40),
      nickname_key: text(40),
      avatar: textOrNull,
      role: oneOf("player", "editor", "admin"),
      status: oneOf("active", "suspended"),
      settings: obj,
      email_verified: bool,
      is_guest: bool,
      guest_expires_at: dateOrNull,
      erase_due_at: dateOrNull,
      erased_at: dateOrNull,
    },
    rules: [
      { $or: [{ $eq: ["$is_guest", false] }, { $eq: ["$role", "player"] }] },
      { $or: [{ $eq: ["$is_guest", false] }, { $eq: [{ $type: "$guest_expires_at" }, "date"] }] },
    ],
    indexes: [
      unique({ nickname_key: 1 }, LIVE),
      unique({ auth_user_id: 1 }),
      index({ guest_expires_at: 1 }, { is_guest: true }),
      index({ erase_due_at: 1 }, { erased_at: null }),
    ],
  },
  consent: {
    fields: { user_id: id, terms_version: text(40), accepted_at: date, withdrawn_at: dateOrNull },
    indexes: [unique({ user_id: 1, terms_version: 1 })],
  },
  user_stats: {
    fields: { user_id: id, total_points: int(), level: int(1) },
    indexes: [unique({ user_id: 1 })],
  },
  audit_log: {
    softDelete: false,
    fields: {
      actor_id: idOrNull, // null when a scheduled job acted
      action: text(80),
      target: strict({ collection: text(80), id: idOrNull }),
      old_value: any,
      new_value: any,
      reason: textOrNull,
      at: date,
    },
    indexes: [index({ "target.id": 1, at: -1 })],
  },

  // ---- Content ----
  world: {
    fields: { code: text(40), name: text(120), order_no: int(1) },
    indexes: [unique({ code: 1 }, LIVE), unique({ order_no: 1 }, LIVE)],
  },
  stage: {
    fields: { world_id: id, order_no: int(1), is_boss: bool, step_count: int(1, MAX_STEPS) },
    indexes: [unique({ world_id: 1, order_no: 1 }, LIVE)],
  },
  scene_version: {
    fields: {
      stage_id: id,
      version_no: int(1),
      map_file: text(500),
      objects: list(obj),
      clue_binding: any,
      spawn_sets: list(any, 3),
      status: contentStatus,
    },
    indexes: [
      unique({ stage_id: 1, version_no: 1 }, LIVE),
      unique({ stage_id: 1 }, { status: "published", ...LIVE }),
    ],
  },
  clue: {
    fields: { stage_id: id, slot_no: int(1, 3), body: text() },
    indexes: [unique({ stage_id: 1, slot_no: 1 }, LIVE)],
  },
  mission: {
    fields: { stage_id: id, title: text(200), current_version_id: idOrNull },
    indexes: [],
  },
  mission_version: {
    fields: {
      mission_id: id,
      version_no: int(1),
      start_canvas: any,
      dataset: any,
      status: oneOf("draft", "in_review", "published", "retired"),
      author_id: id,
      reviewer_id: idOrNull,
      steps: list(
        strict({
          step_no: stepNo,
          type: oneOf("place", "set", "formula", "fix", "choose"),
          difficulty: oneOf("easy", "medium", "hard"),
          time_limit_s: int(1),
          public_data: obj,
          grading_data: obj, // never send to the browser
        }),
        MAX_STEPS,
      ),
    },
    rules: [stepNumbersAreUnique, { $ne: ["$author_id", "$reviewer_id"] }],
    indexes: [unique({ mission_id: 1, version_no: 1 }, LIVE)],
  },
  cutscene: {
    fields: {
      stage_id: id,
      moment: oneOf("intro", "after_step_5", "after_step_10", "ending"),
      condition: oneOf("always", "advantage", "disadvantage", "passed", "failed"),
      frames: list(any),
      lines: list(any),
      status: contentStatus,
    },
    indexes: [unique({ stage_id: 1, moment: 1, condition: 1 }, { status: "published", ...LIVE })],
  },
  mascot_line: {
    fields: { moment: text(60), mood: text(60), body: text(300), status: contentStatus },
    indexes: [index({ moment: 1, status: 1 })],
  },
  import_batch: {
    fields: {
      uploaded_by: id,
      file_name: text(255),
      rows: list(any),
      errors: list(any),
      status: oneOf("uploaded", "confirmed", "cancelled"),
      confirmed_at: dateOrNull,
    },
    rules: [{ $or: [{ $ne: ["$status", "confirmed"] }, { $eq: [{ $size: "$errors" }, 0] }] }],
    indexes: [index({ uploaded_by: 1, created_at: -1 })],
  },

  // ---- Play ----
  stage_run: {
    fields: {
      user_id: id,
      stage_id: id,
      clues_this_run: list(id, 3),
      end_reason: { enum: ["door", "hearts_empty", "skipped", "abandoned", null] },
      ended_at: dateOrNull,
    },
    rules: [{ $eq: [{ $eq: ["$end_reason", null] }, { $eq: ["$ended_at", null] }] }],
    indexes: [unique({ user_id: 1, stage_id: 1 }, { ended_at: null })],
  },
  player_stage: {
    fields: {
      user_id: id,
      stage_id: id,
      run_completed: bool,
      passed_at: dateOrNull,
      best_stars: int(0, 3),
      rounds_finished: int(),
    },
    indexes: [unique({ user_id: 1, stage_id: 1 })],
  },
  player_clue: {
    fields: { user_id: id, clue_id: id, source: oneOf("found", "bought"), price: int(), attempt_id: idOrNull },
    rules: [{ $or: [{ $ne: ["$source", "bought"] }, { $ne: ["$attempt_id", null] }] }],
    indexes: [unique({ user_id: 1, clue_id: 1 })],
  },
  attempt: {
    fields: {
      user_id: id,
      stage_id: id,
      mission_version_id: id,
      rule_version_id: id,
      round_no: int(1),
      clue_cost: int(),
      last_seen_at: date,
      status: oneOf("active", "finished"),
      finished_at: dateOrNull,
      result: { bsonType: ["object", "null"] }, // summary shown on the result page, written once at the end
      steps: list(
        strict({
          step_no: stepNo,
          opened_at: dateOrNull,
          deadline_at: dateOrNull,
          answered_at: dateOrNull,
          draft: any,
          answer: any,
          is_correct: { bsonType: ["bool", "null"] },
          points: int(),
        }, ["answered_at"]), // rounds stored before this field existed stay valid
        MAX_STEPS,
      ),
    },
    rules: [
      stepNumbersAreUnique,
      canvasFits("draft"),
      canvasFits("answer"),
      { $eq: [{ $eq: ["$status", "finished"] }, { $ne: ["$finished_at", null] }] },
    ],
    indexes: [
      unique({ user_id: 1, stage_id: 1 }, { status: "active" }),
      unique({ user_id: 1, stage_id: 1, round_no: 1 }),
      index({ last_seen_at: 1 }, { status: "active" }),
      index({ created_at: 1 }), // reports
    ],
  },

  // ---- Points and ranking ----
  rule_version: {
    fields: {
      version_no: int(1),
      points: obj,
      bonuses: obj,
      clue_prices: obj,
      pass_rules: obj,
      star_rules: obj,
      levels: list(strict({ level: int(1), name: text(60), min_points: int(), perk: textOrNull })),
      active_from: date,
    },
    indexes: [unique({ version_no: 1 }), index({ active_from: -1 })],
  },
  point_ledger: {
    softDelete: false,
    fields: {
      user_id: id,
      world_id: idOrNull,
      points: signedInt,
      source_type: oneOf("attempt_net", "first_pass", "first_three_stars", "first_boss_win", "admin_adjustment"),
      source_key: text(200),
      effective_at: date,
    },
    indexes: [unique({ source_key: 1 }), index({ user_id: 1, effective_at: 1 })],
  },
  leaderboard_score: {
    fields: {
      period_type: oneOf("week", "month", "all"),
      period_key: text(20),
      world_id: idOrNull, // null = overall ranking
      user_id: id,
      points: int(),
      reached_at: date,
    },
    indexes: [
      unique({ period_type: 1, period_key: 1, world_id: 1, user_id: 1 }),
      index({ period_type: 1, period_key: 1, world_id: 1, points: -1, reached_at: 1, user_id: 1 }),
    ],
  },

  // ---- Campaigns and rewards ----
  campaign: {
    fields: {
      name: text(200),
      starts_at: date,
      ends_at: date,
      claim_until: date,
      count_existing: bool,
      status: oneOf("draft", "published", "paused", "closed"),
    },
    rules: [{ $lt: ["$starts_at", "$ends_at"] }, { $lte: ["$ends_at", "$claim_until"] }],
    indexes: [index({ status: 1, starts_at: 1, ends_at: 1 })],
  },
  reward_tier: {
    fields: {
      campaign_id: id,
      required_level: int(1),
      required_points: int(),
      reward_type: oneOf("in_game", "digital_code", "physical"),
      badge_id: idOrNull,
      quota: int(1),
      claimed_count: int(),
    },
    rules: [{ $lte: ["$claimed_count", "$quota"] }],
    indexes: [],
  },
  reward_claim: {
    fields: {
      tier_id: id,
      user_id: id,
      status: oneOf("pending", "approved", "rejected", "delivered", "cancelled"),
      reviewer_id: idOrNull,
      reason: textOrNull,
      claimed_at: date,
      delivered_at: dateOrNull,
    },
    indexes: [unique({ tier_id: 1, user_id: 1 }), index({ status: 1, claimed_at: 1 })],
  },
  reward_code: {
    fields: { tier_id: id, code_encrypted: text(), claim_id: idOrNull },
    indexes: [
      unique({ claim_id: 1 }, { claim_id: { $type: "objectId" } }),
      index({ tier_id: 1 }, { claim_id: null, ...LIVE }),
    ],
  },

  // ---- Achievements and badges ----
  badge: {
    fields: { name: text(120), description: text(500), image_file: textOrNull, status: contentStatus },
    indexes: [unique({ name: 1 }, LIVE)],
  },
  achievement: {
    fields: {
      name: text(120),
      metric: oneOf(
        "stages_passed", "bosses_won", "three_star_stages", "clues_found", "best_streak", "no_purchase_passes",
      ),
      bronze_target: int(1),
      silver_target: int(1),
      gold_target: int(1),
      bronze_badge_id: id,
      silver_badge_id: id,
      gold_badge_id: id,
      status: contentStatus,
    },
    rules: [{ $lt: ["$bronze_target", "$silver_target"] }, { $lt: ["$silver_target", "$gold_target"] }],
    indexes: [],
  },
  user_achievement: {
    fields: {
      user_id: id,
      achievement_id: id,
      progress: int(),
      tier: { enum: ["bronze", "silver", "gold", null] },
    },
    indexes: [unique({ user_id: 1, achievement_id: 1 })],
  },
  user_badge: {
    fields: {
      user_id: id,
      badge_id: id,
      source: oneOf("achievement", "reward"),
      display_slot: { bsonType: ["int", "null"], minimum: 1, maximum: 3 },
      received_at: date,
    },
    indexes: [
      unique({ user_id: 1, badge_id: 1 }),
      unique({ user_id: 1, display_slot: 1 }, { display_slot: { $type: "int" } }),
    ],
  },

  // ---- Internal ----
  rate_limit: {
    softDelete: false,
    fields: { key: text(200), count: int(), expires_at: date },
    // Counters are the only game rows MongoDB removes by itself.
    indexes: [unique({ key: 1 }), { key: { expires_at: 1 }, expireAfterSeconds: 0 }],
  },
  system_lock: {
    softDelete: false,
    fields: { name: text(80), version: int() },
    indexes: [unique({ name: 1 })],
  },
};

/**
 * Better Auth owns these collections, but version 1.7 cannot create its indexes with the mongodb 8 driver.
 * The names match the ones it looks for, so it accepts them as its own.
 */
export const authIndexes: Record<string, IndexDescription[]> = {
  user: [{ key: { email: 1 }, name: "user_email_uidx", unique: true }],
  session: [{ key: { token: 1 }, name: "session_token_uidx", unique: true }, { key: { userId: 1 }, name: "session_userId_idx" }],
  account: [{ key: { userId: 1 }, name: "account_userId_idx" }],
  twoFactor: [{ key: { userId: 1 }, name: "twoFactor_userId_idx" }, { key: { secret: 1 }, name: "twoFactor_secret_idx" }],
  verification: [{ key: { identifier: 1 }, name: "verification_identifier_idx" }],
};

/** Rows that must exist before the app runs. */
export const LOCKS = ["campaign_schedule"];

export function validatorFor(def: CollectionDef): Document {
  const fields: Record<string, Schema> = {
    _id: id,
    ...def.fields,
    created_at: date,
    updated_at: date,
    ...(def.softDelete === false ? {} : { deleted_at: dateOrNull, deleted_by: idOrNull }),
  };
  const schema = { $jsonSchema: strict(fields, ["_id"]) };
  return def.rules?.length ? { $and: [schema, ...def.rules.map((rule) => ({ $expr: rule }))] } : schema;
}

/** Declared indexes plus one per reference field that no full (non-partial) index already starts with. */
export function indexesFor(name: string): IndexDescription[] {
  const def = collections[name]!;
  const covered = new Set(
    def.indexes.filter((i) => !i.partialFilterExpression).map((i) => Object.keys(i.key as Document)[0]),
  );
  // audit_log keeps ids only as history, so they are not looked up.
  const refs = Object.entries(name === "audit_log" ? {} : def.fields)
    .filter(([field, schema]) => field.endsWith("_id") && [id, idOrNull].includes(schema) && !covered.has(field))
    .map(([field]) => index({ [field]: 1 }));
  // Same keys with a different filter need different names.
  return [...def.indexes, ...refs].map((spec) => ({ ...spec, name: indexName(spec) }));
}

function indexName(spec: IndexDescription): string {
  const base = Object.entries(spec.key as Document).map(([key, dir]) => `${key}_${dir}`).join("_");
  const suffix = `${spec.unique ? "_uq" : ""}${spec.partialFilterExpression ? "_partial" : ""}`;
  return base + suffix;
}
