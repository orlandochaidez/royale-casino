/**
 * The hub has NO message API that can move credits. This listener exists only to drop and count
 * messages that embedded games (or anything else) post to the hub window, so tests can prove they
 * were seen and ignored. It never reads amounts, never calls the wallet, never replies.
 */
let ignored = 0;
export function installMessageGuard() {
  window.addEventListener('message', () => {
    ignored++;
  });
}
export const ignoredMessageCount = () => ignored;
