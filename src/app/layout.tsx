import type { Metadata, Viewport } from "next";
import { Anuphan, Mitr } from "next/font/google";
import { googleSans } from "./fonts";
import "./globals.css";

const display = Mitr({
  variable: "--font-display",
  weight: "500",
  subsets: ["latin", "thai"],
});

const body = Anuphan({
  variable: "--font-body",
  subsets: ["latin", "thai"],
});

export const metadata: Metadata = {
  title: "เกม Power Platform กับน้องนายน์",
  description:
    "เกม 2D บนเว็บที่พาคุณช่วยน้องนายน์กู้เมืองแห่งข้อมูล พร้อมเรียนรู้ Power BI, Power Apps และ Power Automate ทีละด่าน",
};

export const viewport: Viewport = {
  themeColor: "#bfe38f",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="th" className={`${display.variable} ${body.variable} ${googleSans.variable}`}>
      <body>{children}</body>
    </html>
  );
}
