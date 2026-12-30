"use client";

import { useState } from "react";
import styles from "./page.module.css";

/** The map and sign-in pages do not exist yet, so both buttons say so instead of leading to a missing page. */
export function StartButtons() {
  const [notice, setNotice] = useState("ลองด่านแรกของทุกดาวได้โดยไม่ต้องสมัคร");

  return (
    <>
      <div className={styles.buttons}>
        <button type="button" className={styles.start} onClick={() => setNotice("เกมกำลังพัฒนา ยังไม่เปิดให้เล่น")}>
          เริ่มเล่นเลย
        </button>
        <button type="button" className={styles.signIn} onClick={() => setNotice("ระบบสมาชิกกำลังพัฒนา ยังไม่เปิดให้เข้าสู่ระบบ")}>
          เข้าสู่ระบบ
        </button>
      </div>
      <p className={styles.notice} role="status">
        {notice}
      </p>
    </>
  );
}
