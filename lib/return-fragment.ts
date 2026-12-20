const ANCHOR = /^#[A-Za-z][\w-]{0,63}$/;
export function withFragment(path: string, fragment: string): string {
  return !path.includes("#") && ANCHOR.test(fragment) ? path + fragment : path;
}
