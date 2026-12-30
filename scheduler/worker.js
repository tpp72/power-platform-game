/** Jobs due at a given time: unfinished rounds every 5 minutes, the other two once an hour. */
export function dueJobs(time) {
  const hourly = new Date(time).getUTCMinutes() < 5;
  return ["expire-attempts", ...(hourly ? ["delete-guests", "count-achievements"] : [])];
}

const worker = {
  async scheduled(controller, env) {
    if (!env.CRON_SECRET) throw new Error("ยังไม่ได้ใส่ CRON_SECRET");
    const results = await Promise.all(dueJobs(controller.scheduledTime).map(async (job) => {
      try {
        const response = await fetch(`${env.GAME_URL}/api/v1/jobs/${job}`, {
          headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
          redirect: "manual", // the secret must not follow a redirect to another host
        });
        return { job, status: response.status };
      } catch {
        return { job, status: 0 };
      }
    }));
    console.log(JSON.stringify(results));
    const failed = results.filter(({ status }) => status !== 200);
    // Throwing marks the run as failed in the Cloudflare dashboard.
    if (failed.length) throw new Error(failed.map(({ job, status }) => `${job} ${status}`).join(", "));
  },
};
export default worker;
