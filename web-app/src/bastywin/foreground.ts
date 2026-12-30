/**
 * Answers the person is waiting for right now, outside the app's own chat (a phone message being heard and answered).
 * Background jobs (Long search, Sales searches, message drafts) wait between their steps while one is written, as
 * they do while the app's chat streams: on a computer's CPU they shared it with the phone answer and slowed it to
 * about 2 tokens a second (12-30 real-app Forta test, 3 CPUs, two searches running: 4 min for one answer).
 */
let answering = 0

export function foregroundBusy(): boolean {
  return answering > 0
}

export async function inForeground<T>(work: () => Promise<T>): Promise<T> {
  answering++
  try {
    return await work()
  } finally {
    answering--
  }
}
