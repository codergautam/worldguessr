// Builds too long for one frame on a phone (country shapes, border levels)
// run as generators a few milliseconds at a time between frames, so no
// frame waits for them.

const SLICE_MS = 4;
const queue = [];
let timer = 0;

export function job(steps, onDone) {
  return { steps, onDone, done: false };
}

function step(j) {
  let r;
  try {
    r = j.steps.next();
  } catch (err) {
    // a failed job leaves the queue so the others still run
    j.done = true;
    cancel(j);
    setTimeout(() => { throw err; });
    return;
  }
  if (!r.done) return;
  j.done = true;
  cancel(j);
  j.onDone(r.value);
}

function pump() {
  timer = 0;
  const end = performance.now() + SLICE_MS;
  while (queue.length && performance.now() < end) step(queue[0]);
  if (queue.length) timer = setTimeout(pump, 0);
}

// Queues a job, at the front when `first`.
export function schedule(j, first = false) {
  if (j.done) return;
  cancel(j);
  if (first) queue.unshift(j);
  else queue.push(j);
  if (!timer) timer = setTimeout(pump, 0);
}

export function cancel(j) {
  const i = queue.indexOf(j);
  if (i >= 0) queue.splice(i, 1);
}

// Runs a job now for up to `ms`; true if it finished.
export function runFor(j, ms) {
  const end = performance.now() + ms;
  while (!j.done && performance.now() < end) step(j);
  return j.done;
}
