/** The page of this site this one is framed in, or null: the curator's preview frames the draft, and one that asks to sign in stays in that frame. */
export function framedBy(self: Window = window): Window | null {
  try {
    return self.top !== null && self.top !== self && self.top.location.origin === self.location.origin ? self.top : null;
  } catch {
    // Another site's page, which nothing here may be framed by.
    return null;
  }
}
