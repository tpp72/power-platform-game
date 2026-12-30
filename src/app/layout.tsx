import type { Metadata, Viewport } from "next";
import { Anuphan, Chakra_Petch } from "next/font/google";
import { googleSans } from "./fonts";
import "./globals.css";

/** Button labels. */
const label = Chakra_Petch({
  variable: "--font-label",
  weight: "600",
  subsets: ["latin", "thai"],
});

const body = Anuphan({
  variable: "--font-body",
  subsets: ["latin", "thai"],
});

export const metadata: Metadata = {
  title: "นายน์นักสืบอวกาศ",
  description:
    "เกม 2D บนเว็บที่พาคุณช่วยน้องนายน์ซ่อมยานกลางกลุ่มดาว พร้อมเรียนรู้ Power BI, Power Apps และ Power Automate ทีละด่าน",
};

export const viewport: Viewport = {
  themeColor: "#101a5c",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="th" className={`${label.variable} ${body.variable} ${googleSans.variable}`}>
      <body>{children}</body>
    </html>
  );
}
