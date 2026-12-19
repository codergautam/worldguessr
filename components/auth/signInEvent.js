// Which GA4 event a sign-in, or a first username save, reports.
//
// Google Ads imports the GA4 `sign_up` event as its conversion and bids to a
// cost per sign_up, so `sign_up` must fire exactly ONCE per account, at the
// moment the account is complete (it has a username):
//   - Email + code: the account is created WITH its name (api/emailVerify.js
//     answers isNewAccount), so that verify is the sign_up.
//   - Google / Apple: api/googleAuth.js creates the account WITHOUT a name.
//     Signing in only reports `login` (needs_username while the name is
//     missing, on every visit until it is set); the sign_up is the first
//     successful api/setName.js save in components/setUsernameModal.js.
// Renames (components/accountView.js) never report sign_up.
//
// Pure on purpose: test/signInEvent.test.js pins the rules.

// The event for a successful sign-in response (the googleAuth / emailVerify
// shape). method: 'google' | 'apple' | 'email'.
export function signInEvent(method, data) {
  if (method === 'email' && data?.isNewAccount) {
    return { name: 'sign_up', params: { method } };
  }
  return {
    name: 'login',
    params: data?.username ? { method } : { method, needs_username: true },
  };
}

// Did this email verify create the account? api/emailVerify.js answers
// isNewAccount: false on a replay: components/utils/retryFetch.js re-sends
// the request to the fallback host when the first one takes over 4s (or gets
// a 5xx), the first one still creates the account, and the re-send finds it.
// A verify sent from the new-account step (sentUsername set) whose account
// came back with exactly that name was created by this signup: the name is
// only ever written by that create (it is checked as free first).
export function emailVerifyCreatedAccount(data, sentUsername) {
  if (data?.isNewAccount) return true;
  return !!sentUsername && data?.username === sentUsername;
}

// The event for a username save from SetUsernameModal, or null.
// res: the postJson result ({ ok, data }). api/setName.js answers
// firstUsername: true only when it set the account's FIRST name; false means
// the account already had one (a second tab that still showed the modal), so
// it is not a new account. A server from before that field existed answers
// without it: the modal only opens for an account with no name, so a plain
// success there is still the first name. A forced-rename request that waits
// for a moderator (pendingReview) is never a sign-up.
export function firstUsernameSignUpEvent(res, method) {
  if (!res?.ok) return null;
  if (res.data?.pendingReview || res.data?.firstUsername === false) return null;
  return { name: 'sign_up', params: method ? { method } : {} };
}

// True the first time it runs for accountId in this browser, then false.
// A second tab that still shows SetUsernameModal and saves the SAME name gets
// firstUsername: true again: api/setName.js cannot tell it from a retried
// save of this tab. No accountId, or no storage: true (send).
export function claimSignUpOnce(accountId) {
  if (!accountId) return true;
  const key = `wg_sign_up_sent_${accountId}`;
  try {
    if (window.localStorage.getItem(key)) return false;
    window.localStorage.setItem(key, '1');
  } catch (e) { /* storage blocked: send */ }
  return true;
}
