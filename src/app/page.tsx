import Image from "next/image";
import hero from "./images/hero.png";
import powerApps from "./images/planet-power-apps.png";
import powerAutomate from "./images/planet-power-automate.png";
import powerBi from "./images/planet-power-bi.png";
import styles from "./page.module.css";
import { StartButtons } from "./start-buttons";

export default function Home() {
  return (
    <main className={styles.page}>
      <div className={styles.frame}>
        <div className={styles.scene}>
          <Image className={styles.powerBi} src={powerBi} alt="" sizes="(min-width: 600px) 58vw, 65vw" loading="eager" />
          <Image className={styles.powerApps} src={powerApps} alt="" sizes="20vw" loading="eager" />
          <Image className={styles.powerAutomate} src={powerAutomate} alt="" sizes="15vw" loading="eager" />
          <div className={styles.platform} />
          <Image
            className={styles.hero}
            src={hero}
            alt="น้องนายน์ในชุดนักบินอวกาศโบกมือทักทาย"
            sizes="(min-width: 600px) 35vw, 50vw"
            preload
            fetchPriority="high"
          />
        </div>

        <div className={styles.intro}>
          <p className={styles.brand}>9Expert</p>
          <h1>
            นายน์นักสืบ
            <br />
            อวกาศ
          </h1>
          <p className={styles.lead}>
            ยานเสียกลางกลุ่มดาว ช่วยน้องนายน์แก้ปัญหาด้วย Power BI, Power Apps และ Power Automate
            แล้วซ่อมยานให้บินได้อีกครั้ง
          </p>
          <StartButtons />
        </div>

        <footer className={styles.footer}>เกมโดย 9Expert ไม่ใช่ผลิตภัณฑ์ของ Microsoft</footer>
      </div>
    </main>
  );
}
