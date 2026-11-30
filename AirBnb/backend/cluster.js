// Entry point. WEB_CONCURRENCY=1 (default) runs the app in this process; N>1 forks N workers
// sharing the port. Sessions are already in MongoDB. Exactly one worker runs the job loop.
// WebSockets across workers need REDIS_URL (app.js disables them otherwise; clients use SSE).
const cluster = require('node:cluster');
const n = Math.max(1, Number(process.env.WEB_CONCURRENCY || 1) | 0);
if (n === 1 || !cluster.isPrimary) {
  if (cluster.isWorker && process.env.JOB_WORKER !== '1') process.env.WORKER_INLINE = 'false';
  require('./app.js').run();
} else {
  let jobWorker = null;
  const spawn = () => {
    const wantsJobs = !jobWorker;
    const w = cluster.fork({ JOB_WORKER: wantsJobs ? '1' : '0' });
    if (wantsJobs) jobWorker = w.id;
    return w;
  };
  for (let i = 0; i < n; i++) spawn();
  cluster.on('exit', (w, code) => {
    if (w.id === jobWorker) jobWorker = null;
    if (!stopping && code !== 0) {
      console.error(JSON.stringify({ event: 'worker_exit', code }));
      setTimeout(spawn, 1000);
    }
  });
  let stopping = false;
  for (const sig of ['SIGTERM', 'SIGINT'])
    process.once(sig, () => {
      stopping = true;
      for (const w of Object.values(cluster.workers)) w.process.kill('SIGTERM');
    });
}
