// j+k adventures: "at most five a day from one connection", for the boxes anyone can fill in without an account.
// Like a doorman counting heads from each door. The internet address is never stored: it's scrambled together with
// the day (scramble in server/interest.js), so it can't be read back or matched up from one day to the next.

import { firestoreGet, firestoreCommit } from './firebase.js';
import { scramble } from './interest.js';

// folder: where the counts are kept. label: keeps one form's scrambles apart from another's
// { reached: true when this connection has had its share today, count(): add one }
export async function visitorLimit(env, request, { folder, label, max }, fetchFn) {
  const day = new Date().toISOString().slice(0, 10);
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const path = folder + '/' + (await scramble(env, label + '|' + day + '|' + ip));
  const had = await firestoreGet(env, path, fetchFn);
  return {
    reached: !!had && had.count >= max,
    count: () => firestoreCommit(env, [{ add: path, field: 'count', data: { day } }], fetchFn)
  };
}
