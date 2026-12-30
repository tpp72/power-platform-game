import { z } from "zod";
import type { Settings } from "../../shared/api-types.ts";

export const DEFAULT_SETTINGS: Settings = {
  sound: true, music: true, volume: 80, reduce_motion: false, assist_mode: false, skip_dialogue: false,
  joystick: null, action_button: null,
};
const position = z.strictObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).nullable();
export const settingsPatch = z.strictObject({
  sound: z.boolean(), music: z.boolean(), volume: z.int().min(0).max(100), reduce_motion: z.boolean(),
  assist_mode: z.boolean(), skip_dialogue: z.boolean(), joystick: position, action_button: position,
}).partial();
