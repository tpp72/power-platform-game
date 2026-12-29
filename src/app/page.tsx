import type { ReactNode } from "react";
import styles from "./page.module.css";
import { TownMap } from "./town-map";
import { worlds } from "./worlds";

const steps: { title: string; detail: string; icon: ReactNode }[] = [
  {
    title: "ค้นหาคำใบ้",
    detail: "การ์ดความรู้ 3 ใบซ่อนอยู่ในกล่อง ป้าย และพุ่มไม้ เก็บกี่ใบก็ได้",
    icon: (
      <>
        <rect x="10" y="20" width="44" height="34" rx="4" fill="#e0a868" />
        <path d="M10 32 H54 M32 20 V54" />
        <rect x="24" y="6" width="18" height="24" rx="3" fill="#fff" transform="rotate(10 33 18)" />
      </>
    ),
  },
  {
    title: "หลบกับดัก",
    detail: "ระวังหนาม หลุม และบั๊ก คุณมีหัวใจ 3 ดวง ยิ่งเก็บคำใบ้ ทางยิ่งยาก",
    icon: (
      <>
        <path d="M22 18 L16 6 M42 18 L48 6 M12 34 H3 M52 34 H61 M16 46 L8 54 M48 46 L56 54" />
        <ellipse cx="32" cy="34" rx="21" ry="19" fill="#d8433f" />
        <circle cx="25" cy="30" r="4" fill="#fff" />
        <circle cx="39" cy="30" r="4" fill="#fff" />
      </>
    ),
  },
  {
    title: "เข้าประตูด่าน",
    detail: "พบชาวเมืองที่มีปัญหางานและรอให้คุณช่วย ถึงหัวใจหมดก็ยังได้ทำภารกิจ",
    icon: (
      <>
        <path d="M14 57 V25 a18 18 0 0 1 36 0 V57 Z" fill="#c98a4b" />
        <path d="M32 8 V57" />
        <circle cx="40" cy="36" r="3" fill="var(--bi)" />
      </>
    ),
  },
  {
    title: "ลากวางแก้ปัญหา",
    detail: "ประกอบรายงาน แอป หรือ Flow บนกระดานจำลอง แล้วดูผลได้ทันที",
    icon: (
      <>
        <rect x="6" y="8" width="24" height="18" rx="4" fill="var(--bi)" />
        <rect x="6" y="38" width="24" height="18" rx="4" fill="var(--apps)" />
        <rect x="38" y="23" width="22" height="18" rx="4" fill="var(--automate)" />
        <path d="M30 17 H49 V23 M30 47 H49 V41" fill="none" />
      </>
    ),
  },
];

export default function Home() {
  return (
    <>
      <main>
        <section className={styles.hero}>
          <div className={styles.heroInner}>
            <div className={styles.intro}>
              <p className={styles.gameName}>เกม Power Platform กับน้องนายน์</p>
              <h1>มาช่วยกันกู้เมืองแห่งข้อมูล</h1>
              <p className={styles.lead}>
                เดินสำรวจเมือง หาคำใบ้ หลบกับดัก แล้วลงมือแก้ปัญหาด้วย Power BI, Power Apps และ
                Power Automate ไม่ต้องมีพื้นฐานมาก่อน
              </p>
              <a className={styles.cta} href="#worlds">
                สำรวจ 3 ย่านของเมือง
              </a>
              <p className={styles.status}>เกมกำลังพัฒนา ยังไม่เปิดให้เล่น</p>
            </div>
            <TownMap />
          </div>
        </section>

        <section id="worlds" className={styles.section}>
          <h2>เมืองนี้มี 3 ย่านที่รอคุณอยู่</h2>
          <p className={styles.sectionLead}>
            เริ่มจากย่านไหนก่อนก็ได้ แต่ละย่านมี 5 ด่านและบอส 1 ตัว
          </p>
          <div className={styles.worlds}>
            {worlds.map((world) => (
              <article key={world.id} id={world.id} className={styles.world} data-world={world.id}>
                <header>
                  <h3>{world.name}</h3>
                  <p className={styles.district}>{world.district}</p>
                </header>
                <p className={styles.story}>{world.story}</p>
                <ol className={styles.stages}>
                  {world.stages.map((stage) => (
                    <li key={stage}>{stage}</li>
                  ))}
                  <li className={styles.boss}>
                    <strong>บอส</strong> {world.boss}
                  </li>
                </ol>
              </article>
            ))}
          </div>
        </section>

        <section className={styles.how}>
          <div className={styles.section}>
            <h2>หนึ่งด่านเล่นอย่างไร</h2>
            <ol className={styles.steps}>
              {steps.map((step) => (
                <li key={step.title}>
                  <svg className={styles.icon} viewBox="0 0 64 64" aria-hidden="true">
                    {step.icon}
                  </svg>
                  <div>
                    <h3>{step.title}</h3>
                    <p>{step.detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <p>
          เกมนี้ไม่ใช่ผลิตภัณฑ์ของ Microso555ft หน้าจอในเกมเป็นแบบจำลอง
          เล่นได้โดยไม่ต้องมีบัญชี Power Platform
        </p>
      </footer>
    </>
  );
}
