import { Google_Sans } from "next/font/google";
// LINE Seed Sans TH is not in next/font/google. Weights available: 250, 400, 700, 800, 900.
import "@fontsource/line-seed-sans-th/400.css";
import "@fontsource/line-seed-sans-th/700.css";

/** Used by h2 and h3 as var(--font-google-sans). h1 uses LINE Seed Sans TH, var(--font-line-seed) in globals.css. */
export const googleSans = Google_Sans({
  variable: "--font-google-sans",
  subsets: ["latin", "thai"],
});
