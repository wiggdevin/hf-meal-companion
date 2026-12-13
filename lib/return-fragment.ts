/** An in-page anchor the app could have linked to: an id, nothing else. A sign-in provider's
 *  `#access_token=…` or `#error=…` is not one, so it never travels in a return path. */
const ANCHOR = /^#[A-Za-z][\w-]{0,63}$/;

/**
 * `path` with the page's own fragment put back. A fragment never reaches the server, so a signed-out
 * redirect names only the path and query; the browser still holds the rest. The result is not
 * validated here: callers pass it on to `safePath`.
 */
export function withFragment(path: string, fragment: string): string {
  return !path.includes("#") && ANCHOR.test(fragment) ? path + fragment : path;
}
