/**
 * iMobile — the bank's clock is IST (Asia/Kolkata).
 *
 * A hosting container almost always runs UTC, and every wall-clock value this app
 * produces belongs to an Indian customer: the day the seed dates its "today" rows on,
 * the IST day bounds behind "Today" / "transactions today", and the server-rendered
 * statement and console timestamps. Left to the host they all sat 5½ hours behind the
 * customer's own day — which is why a payment made at 00:37 on 8 October (IST) counted
 * as neither "today" nor the 8th anywhere the server decided, while the customer's phone
 * said otherwise.
 *
 * Pinning it here, before any other module reads a Date, makes the deployed site behave
 * exactly like a development machine in India and keeps the day arithmetic consistent
 * with what is displayed (src/format.js and public/customer/core.js pin the same zone for
 * rendering). Import this module for its side effect, first, ahead of any module that
 * touches Date — server.js and src/seed.js do, so a reseed also writes IST wall clocks.
 */
process.env.TZ = 'Asia/Kolkata';
