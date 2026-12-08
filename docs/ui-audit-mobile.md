# UI audit (mobile, 390x844): read-worthy

Scope: public landing and login of https://read.playingaws.com, plus the browser extension popup (static review). Routes behind login not audited (no QA session). Method: `audit-mobile.mjs` (DOM asserts). iOS real device not verified.

Passed: no horizontal scroll, no overflowing elements, `viewport-fit=cover`, safe-area CSS present, no `100vh`, no inputs <16 px, no clickable without `cursor:pointer`.

| Route           | Finding                                                                                                          | Severity | File:line                                                       | Status |
| --------------- | ---------------------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------- | ------ |
| all             | Meta viewport has `maximum-scale=1.0`, which blocks pinch-zoom (accessibility)                                   | P1       | frontend/index.html:12                                          | Fixed  |
| /               | Header "Sign in" / "Sign up" links below 44 px high                                                              | P1       | frontend/src/pages/LandingPage.tsx:49,55                        | Fixed  |
| /               | "Source on GitHub" link below 44 px                                                                              | P2       | frontend/src/pages/LandingPage.tsx:262                          | Fixed  |
| /               | Screenshot captions use `text-xs` (12 px) in grey-400 (low contrast on white, below AA 4.5:1)                    | P2       | frontend/src/pages/LandingPage.tsx:98,162                       | Fixed  |
| /               | "Open source · MIT" badge text 12 px                                                                             | P2       | frontend/src/pages/LandingPage.tsx:198                          | Fixed  |
| /               | 3 `<img>` without width/height (layout shift): logo, 2 screenshots                                               | P2       | frontend/src/pages/LandingPage.tsx:34,92,156                    | Fixed  |
| /login          | "Continue with Google", "Sign in" submit, "Forgot your password?", "Sign up" and "Back to home" below 44 px high | P1       | frontend/src/pages/auth/GoogleSignIn.tsx, LoginPage.tsx:224,314 | Fixed  |
| /login          | "or" divider 12 px, grey-400                                                                                     | P2       | frontend/src/pages/auth/GoogleSignIn.tsx:25                     | Fixed  |
| /login          | Logo `<img>` without dimensions                                                                                  | P2       | frontend/src/pages/auth/LoginPage.tsx                           | Fixed  |
| extension popup | Text of 11-12 px in several rules (below 12/14 px guideline for secondary/body)                                  | P2       | browser-extension/src/popup.css:60,114,134,142,149              | Fixed  |

All findings fixed. Re-audit at 390 px (local dev server): `/` and `/login` show 0 small tap targets, 0 text <14 px, 0 images without dimensions. Routes behind login were not audited (no QA session); iOS real device not verified. Pending safe-area: none touched.
